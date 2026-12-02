// Chaos simulations of the off-chain shell (docs/verification.md, part 3): the operator and the watcher
// (src/agents.js) driven through a misbehaving RPC (test/helpers/chaos-proxy.js: latency, 502 HTML pages,
// lost responses to sent transactions, resets, hangs that end in client timeouts, lagging reads) and
// restarted mid-job. What must hold whatever the faults: no job is left stuck, every wrong claim is
// overturned, no honest claim or challenge is lost, and nobody's money is left owed.
//
// Local only: in-process ganache over HTTP on 127.0.0.1. No real network, no real keys.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ganache from 'ganache';
import { JsonRpcProvider, FetchRequest, Network, Wallet, ContractFactory, Contract, parseEther } from 'ethers';
import { load, pack, hexToBytes, bytesToHex } from '../src/tap02.js';
import { Operator, Challenger } from '../src/agents.js';
import { artifact, readGame, Turn, CLOSED } from '../src/chain.js';
import { chaosProxy, mulberry32 } from './helpers/chaos-proxy.js';
import { WalletBridge } from '../src/wallet.js';

process.env.OVERCLOCK_CACHE_DIR = mkdtempSync(join(tmpdir(), 'chaos-cache-'));

const vectors = JSON.parse(readFileSync(new URL('../vendor-tap02/vectors.json', import.meta.url)));
const byName = Object.fromEntries(vectors.valid.map((v) => [v.name, v]));
const BOND = parseEther('1');
const WINDOW = 600;
const ZERO = '0x0000000000000000000000000000000000000000';

let server, url, direct, keys, admin, cpu, oc, ocAddr, chainId;
const circuits = {};

const deploy = async (name, signer, ...args) => {
  const a = artifact(name);
  const ct = await new ContractFactory(a.abi, a.bytecode, signer).deploy(...args);
  await ct.waitForDeployment();
  return ct;
};
async function register(name) {
  const v = byName[name];
  const c = load(hexToBytes(v.netlist), v.nIn, v.nOut);
  const id = Number(await cpu.nextId());
  await (await cpu.store(v.netlist, v.nIn, v.nOut, c.nState, c.nGates)).wait();
  circuits[name] = { id, c, addr: (await cpu.getAddress()).toLowerCase() };
}
async function post(name = 'popcount8_3151', fee = parseEther('0.1')) {
  const { id, c, addr } = circuits[name];
  const rc = await (await oc.connect(admin).postJob(addr, id, bytesToHex(pack(new Array(c.nIn).fill(1))), bytesToHex(pack(new Array(c.nState).fill(0))), 1, false, { value: fee })).wait();
  return Number(rc.logs.map((l) => { try { return oc.interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === 'JobPosted').args.jobId);
}
const mine = async (seconds) => { await direct.send('evm_increaseTime', [seconds]); await direct.send('evm_mine', []); };
const events = async (name) => oc.queryFilter(oc.filters[name]());
// a provider the way the CLI makes one, but through `rpc` and with a short client timeout
const providers = [];
const providerFor = (rpc, timeout = 1500) => {
  const req = new FetchRequest(rpc);
  req.timeout = timeout;
  const p = new JsonRpcProvider(req, Network.from(chainId), { staticNetwork: true, batchMaxCount: 1, cacheTimeout: -1 });
  providers.push(p);
  return p;
};
const ocOn = (p) => new Contract(ocAddr, artifact('Overclock').abi, p);
const say = process.env.CHAOS_LOG ? (e) => console.error(`[${e.who}] ${e.what}`) : () => {};
const agent = (Kind, key, p, opts = {}) => new Kind({ oc: ocOn(p), signer: new Wallet(key, p), name: opts.name ?? Kind.name, retry: { baseMs: 50, maxMs: 400 }, gamePollMs: 50, log: say, ...opts });
const quietTick = async (a) => { try { await a.tick(); } catch { /* the CLI loop logs and carries on (bin/overclock.js loop) */ } };

before(async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  server = ganache.server({ logging: { quiet: true }, chain: { hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 8, defaultBalance: 100000 } });
  await server.listen(port);
  url = `http://127.0.0.1:${port}`;
  keys = Object.values(server.provider.getInitialAccounts()).map((a) => a.secretKey);
  direct = new JsonRpcProvider(url, undefined, { cacheTimeout: -1, batchMaxCount: 1 });
  chainId = Number((await direct.getNetwork()).chainId);
  admin = new Wallet(keys[0], direct);
  cpu = await deploy('MockProcessor', admin);
  // a treasury, a 2% protocol fee, a bond share of the fee: the money paths the contract really has
  oc = await deploy('Overclock', admin, BOND, WINDOW, WINDOW, ZERO, admin.address, 200, 5000, 0, ZERO);
  ocAddr = await oc.getAddress();
  await register('popcount8_3151');
});
after(async () => { for (const p of [...providers, direct]) p?.destroy(); await server?.close(); });

// ------------------------------------------------------------------------------------------------
// Restarts mid-job: a restarted process has none of the previous one's memory.

test('chaos: an operator restarted mid-dispute still answers the open game on its claim (and keeps its bond)', async () => {
  const jobId = await post();
  const op1 = agent(Operator, keys[1], direct, { name: 'op' });
  op1.only = new Set([jobId]);
  await op1.tick(); // commits, then claims the right result
  assert.equal((await oc.jobs(jobId)).claimant, new Wallet(keys[1]).address);
  // a griefer challenges the right claim; the operator process restarts before answering
  const griefer = new Wallet(keys[2], direct);
  await (await oc.connect(griefer).challenge(jobId, { value: await oc.bondFor(jobId) })).wait();
  const gameId = Number(await oc.gameCount()) - 1;
  const op2 = agent(Operator, keys[1], direct, { name: 'op (restarted)' });
  op2.only = new Set([jobId]);
  await op2.tick();
  const g = await readGame(oc, gameId);
  assert.equal(g.turn, Turn.Challenger, 'the restarted operator revealed in the open game');
  // the griefer gives up; the operator wins on time and finalizes
  await mine(WINDOW + 1);
  await (await oc.connect(griefer).timeout(gameId)).wait();
  const resolved = (await events('Resolved')).find((e) => Number(e.args.gameId) === gameId);
  assert.equal(resolved.args.winner, new Wallet(keys[1]).address, 'the honest operator won the game');
  await mine(WINDOW + 1);
  await op2.tick();
  assert.ok((await oc.jobs(jobId)).finalized, 'and finalized its claim');
});

test('chaos: an operator wins on time against a challenger that stops playing (at its pick, or at the leaf), then finalizes', async () => {
  // Before: only the challenger ever called timeout, so a griefer that challenged an honest claim and went
  // silent held the claim open (openGames > 0: no finalize) with the operator's bond and the fee locked.
  const jobId = await post();
  const me = new Wallet(keys[1]).address;
  const op = agent(Operator, keys[1], direct, { name: 'op' });
  op.only = new Set([jobId]);
  await op.tick(); // commits, then claims the right result
  const griefer = new Wallet(keys[2], direct);
  const challenge = async () => { await (await oc.connect(griefer).challenge(jobId, { value: await oc.bondFor(jobId) })).wait(); return Number(await oc.gameCount()) - 1; };
  const stalled = await challenge(); // the griefer will never pick in this one
  const toLeaf = await challenge(); // in this one it picks down to the leaf, then never resolves it
  for (let i = 0; i < 8 && (await readGame(oc, toLeaf)).turn !== Turn.Leaf; i++) {
    await op.tick(); // reveals in both games
    const g = await readGame(oc, toLeaf);
    if (g.turn === Turn.Challenger) await (await oc.connect(griefer).pick16(toLeaf, 0)).wait();
  }
  assert.equal((await readGame(oc, toLeaf)).turn, Turn.Leaf, 'the second game reached its leaf');
  assert.equal((await readGame(oc, stalled)).turn, Turn.Challenger, 'the first game waits for the griefer');
  await op.tick(); // nothing is late yet: no timeout is sent
  assert.equal((await oc.jobs(jobId)).openGames, 2n);
  await mine(WINDOW + 1);
  await op.tick();
  const resolved = (await events('Resolved')).filter((e) => [stalled, toLeaf].includes(Number(e.args.gameId)));
  assert.deepEqual(resolved.map((e) => [Number(e.args.gameId), e.args.winner, e.args.reason]).sort(), [[stalled, me, 'challenger timed out'], [toLeaf, me, 'challenger timed out']].sort());
  assert.equal((await oc.jobs(jobId)).openGames, 0n);
  await mine(WINDOW + 1); // each won game gives the claim a fresh window
  await op.tick();
  assert.ok((await oc.jobs(jobId)).finalized, 'the honest claim finalized');
});

test('chaos: a watcher restarted mid-dispute plays its open game to the end (no second challenge, no lost bond)', async () => {
  const jobId = await post();
  const liar = agent(Operator, keys[3], direct, { name: 'liar', lie: () => 3 });
  liar.only = new Set([jobId]);
  await liar.tick();
  const w1 = agent(Challenger, keys[4], direct, { name: 'watcher' });
  w1.only = new Set([jobId]);
  await w1.tick(); // challenges
  const games0 = Number(await oc.gameCount());
  await liar.tick(); // reveals: the watcher's turn now
  const w2 = agent(Challenger, keys[4], direct, { name: 'watcher (restarted)' });
  w2.only = new Set([jobId]);
  for (let i = 0; i < 12; i++) {
    await w2.tick();
    await liar.tick();
    if ((await readGame(oc, games0 - 1)).level === CLOSED) break;
  }
  assert.equal(Number(await oc.gameCount()), games0, 'the restarted watcher did not open a second game');
  const resolved = (await events('Resolved')).find((e) => Number(e.args.gameId) === games0 - 1);
  assert.ok(resolved, 'the game was resolved');
  assert.equal(resolved.args.winner, new Wallet(keys[4]).address, `the watcher won (${resolved.args.reason})`);
  assert.equal(await oc.strikes(jobId), 1n, 'the lie was overturned');
});

test('chaos: a challenge whose response is lost (the node sent it, the RPC answered 502) is adopted, not repeated', async () => {
  const jobId = await post();
  const liar = agent(Operator, keys[3], direct, { name: 'liar', lie: () => 2 });
  liar.only = new Set([jobId]);
  await liar.tick();
  const proxy = await chaosProxy(url, { p: { lost: 1 }, only: { lost: ['eth_sendRawTransaction'] } });
  try {
    const p = providerFor(proxy.url);
    const w = agent(Challenger, keys[5], p, { name: 'watcher' });
    w.only = new Set([jobId]);
    const games0 = Number(await oc.gameCount());
    await w.tick(); // the challenge is sent, its answer lost
    assert.equal(proxy.stats.lost, 1);
    assert.equal(Number(await oc.gameCount()), games0 + 1, 'the challenge did land');
    proxy.calm();
    for (let i = 0; i < 12 && (await readGame(oc, games0)).level !== CLOSED; i++) { await w.tick(); await liar.tick(); }
    assert.equal(Number(await oc.gameCount()), games0 + 1, 'no second challenge (and no second bond) was sent');
    const resolved = (await events('Resolved')).find((e) => Number(e.args.gameId) === games0);
    assert.equal(resolved?.args.winner, new Wallet(keys[5]).address, 'the watcher played the adopted game and won');
  } finally { await proxy.close(); }
});

test('chaos: a watcher whose pending() read lags behind its games() read does not pick from stale nodes (it would lose the bond)', async () => {
  const jobId = await post();
  // corrupt a leaf far from the left edge, so that picking from a stale (all-zero) reveal goes the wrong way
  const liar = agent(Operator, keys[3], direct, { name: 'liar', lie: () => 60 });
  liar.only = new Set([jobId]);
  await liar.tick();
  const selector = oc.interface.getFunction('pending').selector;
  const proxy = await chaosProxy(url, { p: { lag: 1 }, lagBlocks: 1, lagIf: (m) => m.method === 'eth_call' && m.params?.[0]?.data?.startsWith(selector) });
  try {
    // a long client timeout: this test is about lag, and a loaded machine (the full npm test) must not turn reads into timeouts
    const w = agent(Challenger, keys[5], providerFor(proxy.url, 10_000), { name: 'watcher' });
    w.only = new Set([jobId]);
    const games0 = Number(await oc.gameCount());
    await w.tick(); // challenges
    for (let i = 0; i < 30 && (await readGame(oc, games0)).level !== CLOSED; i++) {
      await liar.tick(); // reveals (one block): pending() one block back is the reveal before, or none
      await w.tick();
      await direct.send('evm_mine', []); // the lagging node catches up a block later
    }
    const resolved = (await events('Resolved')).find((e) => Number(e.args.gameId) === games0);
    assert.ok(proxy.stats.lag > 0, 'pending() was read from a lagging node');
    assert.equal(resolved?.args.winner, new Wallet(keys[5]).address, `the watcher won (${resolved?.args.reason})`);
  } finally { await proxy.close(); }
});

test('chaos: a wallet-approved transaction whose lookup gets a 502 page is still found, not reported as failed (a retry would send it twice)', async () => {
  const proxy = await chaosProxy(url, { p: { html502: 1 }, only: { html502: ['eth_getTransactionByHash'] } });
  try {
    const p = providerFor(proxy.url, 3000);
    const from = new Wallet(keys[5], direct);
    const bridge = new WalletBridge({ provider: p, chainId, rpcUrl: proxy.url });
    const link = await bridge.listen(0);
    const postTo = (path, body) => fetch(link + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    await postTo('/connect', { address: from.address, wallet: 'stub' });
    const sent = bridge.signer.sendTransaction({ to: from.address, value: 1n });
    let hash;
    for (let i = 0; i < 100 && !hash; i++) {
      const st = await (await fetch(link + '/state')).json();
      if (st.pending.length) {
        const r = st.pending[0];
        await postTo('/picked', { id: r.id, page: 'p' });
        hash = await direct.send('eth_sendTransaction', [{ from: r.tx.from, to: r.tx.to, data: r.tx.data, value: r.tx.value }]);
        await postTo('/result', { id: r.id, page: 'p', hash });
      } else await new Promise((r) => setTimeout(r, 50));
    }
    await new Promise((r) => setTimeout(r, 400)); // the first lookups get the 502 page
    assert.ok(proxy.stats.html502 > 0, 'the lookup was answered with a 502 page');
    proxy.calm();
    assert.equal((await sent).hash, hash);
    bridge.close();
  } finally { await proxy.close(); }
});

// ------------------------------------------------------------------------------------------------
// The simulation: several jobs, a liar, an honest operator and a watcher, all through a rough RPC,
// each restarted now and then; time moves on in steps of a fraction of the window.

async function simulate(seed) {
  const rand = mulberry32(seed);
  const lies = [await post(), await post()];
  const honest = [await post(), await post()];
  const all = new Set([...lies, ...honest]);
  const games0 = Number(await oc.gameCount());
  // the liar claims its jobs before the chaos starts (it is the one we want caught)
  const liarKey = keys[6], opKey = keys[1], watcherKey = keys[7];
  const liar0 = agent(Operator, liarKey, direct, { name: 'liar', lie: () => 3 });
  liar0.only = new Set(lies);
  await liar0.tick();
  for (const j of lies) assert.equal((await oc.jobs(j)).claimant, new Wallet(liarKey).address);

  const proxy = await chaosProxy(url, {
    seed,
    p: { html502: 0.06, lost: 0.25, reset: 0.04, hang: 0.03, lag: 0.15 },
    only: { lost: ['eth_sendRawTransaction'] },
    delayMs: 30,
  });
  const p = providerFor(proxy.url, 800);
  const make = {
    // the liar answers its games (it wants to win them); it does not finalize anything honest
    // (it keeps the faults it used across restarts, like a liar with a database, and never claims again)
    liar: () => Object.assign(agent(Operator, liarKey, p, { name: 'liar', lie: () => null }), { only: new Set(lies), mine: liar0.mine }),
    op: () => Object.assign(agent(Operator, opKey, p, { name: 'op' }), { only: all }),
    watcher: () => Object.assign(agent(Challenger, watcherKey, p, { name: 'watcher' }), { only: all }),
  };
  const agents = { liar: make.liar(), op: make.op(), watcher: make.watcher() };
  const restarts = { liar: 0, op: 0, watcher: 0 };
  try {
    // each agent ticks a few times per step of WINDOW / 8: a real one polls every few seconds, so it gets
    // many tries inside a window (the timeliness the protocol assumes of honest parties; docs/verification.md)
    for (let round = 0; round < 40; round++) {
      for (let k = 0; k < 3; k++) {
        for (const name of Object.keys(agents).sort(() => rand() - 0.5)) {
          if (k === 0 && rand() < 0.15) { agents[name] = make[name](); restarts[name]++; } // the process restarts
          await quietTick(agents[name]);
        }
      }
      await mine(Math.floor(WINDOW / 8));
      if (process.env.CHAOS_LOG) console.error(`--- round ${round} t=${(await direct.getBlock('latest')).timestamp}`);
      const done = await Promise.all([...all].map(async (j) => (await oc.jobs(j)).finalized));
      if (done.every(Boolean) && round > 10) break;
    }
    // the faults stop (an outage ends): within a few more windows everything must settle
    proxy.calm();
    for (let round = 0; round < 40; round++) {
      for (const a of Object.values(agents)) await quietTick(a);
      const jobs = await Promise.all([...all].map((j) => oc.jobs(j)));
      const open = [];
      for (let g = games0; g < Number(await oc.gameCount()); g++) if ((await readGame(oc, g)).level !== CLOSED) open.push(g);
      if (jobs.every((j) => j.finalized) && open.length === 0) break;
      await mine(Math.floor(WINDOW / 4));
    }
  } finally {
    await proxy.close();
  }
  return { lies, honest, games0, restarts, stats: proxy.stats, liar: new Wallet(liarKey).address, op: new Wallet(opKey).address, watcher: new Wallet(watcherKey).address };
}

for (const seed of [7, 1337]) {
  test(`chaos: seed ${seed}: through 502s, lost responses, resets, hangs, lag and restarts, every lie is caught and every job finalizes`, { timeout: 600_000 }, async () => {
    const r = await simulate(seed);
    const info = `seed ${seed}, faults ${JSON.stringify(r.stats)}, restarts ${JSON.stringify(r.restarts)}`;
    assert.ok(r.stats.lost + r.stats.html502 + r.stats.reset + r.stats.hang > 10, `faults were injected: ${info}`);
    // no stuck job: all finalized, every game closed
    for (const j of [...r.lies, ...r.honest]) {
      const job = await oc.jobs(j);
      assert.ok(job.finalized, `job ${j} finalized (${info})`);
      assert.notEqual(job.claimant, r.liar, `job ${j} did not finalize the liar's claim (${info})`);
    }
    const resolved = (await events('Resolved')).filter((e) => Number(e.args.gameId) >= r.games0);
    for (let g = r.games0; g < Number(await oc.gameCount()); g++) assert.equal((await readGame(oc, g)).level, CLOSED, `game ${g} closed (${info})`);
    // every lie overturned by the watcher; no honest party lost a game
    for (const j of r.lies) assert.ok(resolved.some((e) => Number(e.args.jobId) === j && e.args.winner === r.watcher && /wrong|timed out|does not match/.test(e.args.reason)), `the lie on job ${j} was overturned by the watcher (${info})`);
    const lost = resolved.filter((e) => e.args.winner === r.liar);
    assert.deepEqual(lost.map((e) => `${e.args.gameId}:${e.args.reason}`), [], `the liar won no game (${info})`);
    // nobody is left owed (pushes to plain accounts never fail)
    for (const a of [r.liar, r.op, r.watcher]) assert.equal(await oc.owed(a), 0n);
  });
}
