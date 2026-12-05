// The off-chain agents against the per-move deadline (moveTime, planned 300 s on mainnet): an honest agent must
// answer every open game in time, whatever else it is busy with.
//   - several games on one claim are all answered in one pass;
//   - a transaction that never gets mined is sent again with the same nonce and higher fees, and lands;
//   - an operator or watcher restarted while a long trace is being rebuilt answers the games whose trace is ready,
//     instead of letting one slow trace block every other game (the trace is built in the background).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ganache from 'ganache';
import { BrowserProvider, ContractFactory, Wallet, Transaction, parseEther, keccak256 } from 'ethers';
import { load, pack, hexToBytes, bytesToHex } from '../src/tap02.js';
import { traceBeat, buildTree } from '../src/trace.js';
import { Operator, Challenger, MIN_SEND_WAIT_MS } from '../src/agents.js';

const vectors = JSON.parse(readFileSync(new URL('../vendor-tap02/vectors.json', import.meta.url)));
const art = (n) => JSON.parse(readFileSync(new URL(`../build/${n}.json`, import.meta.url)));
const ZERO = '0x0000000000000000000000000000000000000000';
const BOND = parseEther('1');
const INPUTS = [1, 1, 1, 1, 0, 0, 0, 1];
const LIE_AT = 2 + 8 + 20;
const MOVE = 300;
const WINDOW = 3600;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ganache, behind a thin wrapper that can swallow the next raw transaction (it is "sent" but never reaches the chain)
const inner = ganache.provider({ logging: { quiet: true }, chain: { hardfork: 'shanghai' }, wallet: { totalAccounts: 8, defaultBalance: 100000 } });
const swallowed = [];
let swallowNext = false;
const wrapped = { request: async (a) => {
  if (a.method === 'eth_sendRawTransaction' && swallowNext) { swallowNext = false; swallowed.push(a.params[0]); return keccak256(a.params[0]); }
  return inner.request(a);
} };
const provider = new BrowserProvider(wrapped, undefined, { cacheTimeout: -1 });
const [poster, claimant, challenger, challenger2, challenger3, treasury] = await Promise.all([0, 1, 2, 3, 4, 5].map((i) => provider.getSigner(i)));
const warp = async (s) => { await provider.send('evm_increaseTime', [s]); await provider.send('evm_mine', []); };
const send = async (p) => (await p).wait();
const events = (oc, rc, name) => rc.logs.map((l) => { try { return oc.interface.parseLog(l); } catch { return null; } }).filter((e) => e?.name === name).map((e) => e.args);
const now = async () => (await provider.getBlock('latest')).timestamp;
const until = async (cond, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await cond()) return true; await sleep(25); } return false; };

const art2 = art('MockProcessor');
const cpu = await new ContractFactory(art2.abi, art2.bytecode, poster).deploy();
await cpu.waitForDeployment();
const v = vectors.valid.find((x) => x.name === 'popcount8_3151');
const pop = load(hexToBytes(v.netlist), v.nIn, v.nOut);
const popId = Number(await cpu.nextId());
await send(cpu.store(v.netlist, v.nIn, v.nOut, pop.nState, pop.nGates));
const honestTrace = traceBeat(pop, [], INPUTS);
const H = buildTree(honestTrace.leaves);
const lied = honestTrace.leaves.slice();
lied[LIE_AT] ^= 1;
const C = buildTree(lied);
const lieOnce = () => { let done = false; return () => (done ? null : ((done = true), LIE_AT)); };

async function stack() {
  const a = art('Overclock');
  const oc = await new ContractFactory(a.abi, a.bytecode, poster).deploy(BOND, WINDOW, MOVE, ZERO, treasury.address, 0, 0, 0, ZERO);
  await oc.waitForDeployment();
  const post = async () => {
    const rc = await send(oc.connect(poster).postJob(await cpu.getAddress(), popId, bytesToHex(pack(INPUTS)), '0x', 1, false, { value: parseEther('0.1') }));
    return events(oc, rc, 'JobPosted')[0].jobId;
  };
  const claim = (jobId, root, who = claimant) => send(oc.connect(who).claim(jobId, root, bytesToHex(pack(honestTrace.outputs)), '0x', { value: BOND }));
  const challenge = async (jobId, who = challenger) => events(oc, await send(oc.connect(who).challenge(jobId, { value: BOND })), 'Challenged')[0].gameId;
  const game = async (g) => { const x = await oc.games(g); return { turn: Number(x.turn), deadline: Number(x.deadline), level: Number(x.level) }; };
  return { oc, post, claim, challenge, game };
}

test('several games on one claim: one pass answers every one of them before its deadline', async () => {
  const s = await stack();
  const jobId = await s.post();
  const log = [];
  const cheat = new Operator({ oc: s.oc, signer: claimant, name: 'cheat', lie: lieOnce(), log: (e) => log.push(e) });
  await cheat.tick(); // claims, with one wrong gate
  const games = [];
  for (const who of [challenger, challenger2, challenger3]) games.push(await s.challenge(jobId, who));
  const before = await Promise.all(games.map(s.game));
  await warp(MOVE - 60); // nearly out of time: every game's first move is due within a minute
  assert.ok((await now()) < Math.min(...before.map((g) => g.deadline)));
  await cheat.tick();
  const after = await Promise.all(games.map(s.game));
  assert.equal(log.filter((e) => e.fn === 'reveal16').length, 3, 'one reveal per game');
  for (const [i, g] of after.entries()) {
    assert.equal(g.turn, 1, `game ${i}: the claimant has moved, the challenger is up`);
    assert.ok(g.deadline > before[i].deadline, `game ${i}: a fresh deadline`);
  }
  assert.ok(!log.some((e) => e.level === 'error'), JSON.stringify(log.filter((e) => e.level === 'error')));
});

test('a move transaction that never gets mined is replaced (same nonce, higher fees) and lands in time', async () => {
  const s = await stack();
  const jobId = await s.post();
  const key = Wallet.createRandom().privateKey;
  const wallet = new Wallet(key, provider);
  await send(poster.sendTransaction({ to: wallet.address, value: parseEther('10') }));
  const log = [];
  const cheat = new Operator({ oc: s.oc, signer: wallet, name: 'cheat', lie: lieOnce(), sendWaitMs: 300, log: (e) => log.push(e) });
  await cheat.tick(); // claims
  const g = await s.challenge(jobId);
  const before = await s.game(g);
  swallowed.length = 0;
  swallowNext = true; // the next transaction (the reveal) is lost on its way to the node
  await cheat.tick();
  assert.equal(swallowed.length, 1, 'the first copy never reached the chain');
  const lost = Transaction.from(swallowed[0]);
  const rc = log.find((e) => e.fn === 'reveal16' && e.gas);
  assert.ok(rc, 'the reveal landed');
  const landed = await provider.getTransaction(rc.tx);
  assert.equal(landed.nonce, lost.nonce, 'a replacement: the same nonce');
  assert.ok(landed.maxFeePerGas > lost.maxFeePerGas, 'with a higher fee');
  assert.notEqual(rc.tx, lost.hash);
  assert.ok(log.some((e) => e.level === 'error' && /sending it again with the same nonce/.test(e.what)), 'and it said so');
  const after = await s.game(g);
  assert.equal(after.turn, 1);
  assert.ok(after.deadline > before.deadline);
  assert.ok(MIN_SEND_WAIT_MS >= 20_000, 'the default wait has a floor of 20 s');
});

// an operator/watcher whose trace of one job (the gated one) takes as long as the test wants
const gate = () => { let open; const p = new Promise((r) => { open = r; }); return { p, open }; };
const slow = (Base, gated) => class extends Base {
  async buildTrace(c, job, ...rest) {
    if (Number(job.jobId) === gated.id) await gated.p;
    return super.buildTrace(c, job, ...rest);
  }
};

test('operator restarted while a long trace is being rebuilt still answers the other game, and the slow one once its trace is ready', async () => {
  const s = await stack();
  const [x, y] = [await s.post(), await s.post()];
  await s.claim(x, H.root);
  await s.claim(y, H.root);
  const gx = await s.challenge(x);
  const gy = await s.challenge(y);
  const log = [];
  const g = { id: Number(x), ...gate() };
  const op = new (slow(Operator, g))({ oc: s.oc, signer: claimant, name: 'restarted', gamePollMs: 50, log: (e) => log.push(e) }); // no memory of its claims
  await op.tick(); // starts rebuilding both traces in the background, answers neither yet
  const blocked = Symbol('blocked');
  const t2 = await Promise.race([op.tick().then(() => 'ok'), sleep(4000).then(() => blocked)]);
  assert.notEqual(t2, blocked, 'a tick never waits for the slow trace');
  assert.ok(await until(async () => (await s.game(gy)).turn === 1), 'game on the fast job answered while the slow trace is still running');
  assert.equal((await s.game(gx)).turn, 0, 'the slow one is still waiting for its trace');
  assert.ok(log.some((e) => /not ready yet/.test(e.what)), 'said why');
  await warp(MOVE / 2 + 10); // the slow game is now close to its deadline
  const dl = (await s.game(gx)).deadline;
  assert.ok((await now()) < dl);
  await op.tick();
  assert.ok(log.some((e) => e.level === 'error' && /NOT ready and the move is due/.test(e.what)), 'a loud warning as the deadline nears');
  g.open(); // the trace is done
  assert.ok(await until(async () => { await op.tick(); return (await s.game(gx)).turn === 1; }), 'the slow game is answered as soon as its trace is ready');
  assert.ok((await now()) < dl, 'before its deadline');
});

test('watcher restarted while a long trace is being rebuilt still plays the other game, and the slow one once its trace is ready', async () => {
  const s = await stack();
  const [x, y] = [await s.post(), await s.post()];
  const cheat = new Operator({ oc: s.oc, signer: claimant, name: 'cheat', lie: () => LIE_AT });
  await cheat.tick(); // claims both jobs with one wrong gate
  const gx = await s.challenge(x);
  const gy = await s.challenge(y);
  await cheat.tick(); // answers both games (reveals the top level)
  assert.equal((await s.game(gx)).turn, 1);
  assert.equal((await s.game(gy)).turn, 1);
  const log = [];
  const g = { id: Number(x), ...gate() };
  const w = new (slow(Challenger, g))({ oc: s.oc, signer: challenger, name: 'restarted', gamePollMs: 50, log: (e) => log.push(e) });
  await w.tick(); // finds its two games, starts rebuilding both traces in the background
  assert.ok(await until(async () => { await w.tick(); return (await s.game(gy)).turn === 0; }), 'the game on the fast job is played while the slow trace is still running');
  assert.equal((await s.game(gx)).turn, 1, 'the slow game is still waiting for its trace');
  assert.ok(log.some((e) => /not ready yet/.test(e.what)), 'said why');
  g.open();
  assert.ok(await until(async () => { await w.tick(); return (await s.game(gx)).turn === 0; }), 'the slow game is played once its trace is ready');
  assert.equal(await s.oc.gameCount(), 2n, 'and the claims were not challenged a second time while their traces were being rebuilt');
  assert.ok(!log.some((e) => e.level === 'error' && /could not/.test(e.what)), JSON.stringify(log.filter((e) => e.level === 'error')));
});
