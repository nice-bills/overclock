// The off-chain agents against the per-move deadline (moveTime, planned 300 s on mainnet): an honest agent must
// answer every open game in time, whatever else it is busy with.
//   - several games on one claim are all answered in one pass;
//   - a transaction that never gets mined is sent again with the same nonce and higher fees, and lands, again and again
//     until the move's deadline (the wait follows the time left); a node that calls a copy underpriced is answered with
//     2x the fees; a nonce a send left unmined is taken up again by the next send, which never takes the next nonce;
//     the Runner sends the same way;
//   - an operator or watcher restarted while a long trace is being rebuilt answers the games whose trace is ready,
//     instead of letting one slow trace block every other game (the trace is built in the background).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ganache from 'ganache';
import { BrowserProvider, ContractFactory, Wallet, Transaction, parseEther, keccak256 } from 'ethers';
import { load, pack, hexToBytes, bytesToHex } from '../src/tap02.js';
import { traceBeat, buildTree } from '../src/trace.js';
import { Operator, Challenger, TxSender, MIN_SEND_WAIT_MS, replaceWaitMs } from '../src/agents.js';
import { Runner } from '../src/runner.js';
import { Turn, CLOSED, readJob } from '../src/chain.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const vectors = JSON.parse(readFileSync(new URL('../vendor-tap02/vectors.json', import.meta.url)));
const art = (n) => JSON.parse(readFileSync(new URL(`../build/${n}.json`, import.meta.url)));
const ZERO = '0x0000000000000000000000000000000000000000';
const BOND = parseEther('1');
const INPUTS = [1, 1, 1, 1, 0, 0, 0, 1];
const LIE_AT = 2 + 8 + 20;
const MOVE = 300;
const WINDOW = 3600;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ganache, behind a thin wrapper a test can hook: `hook(request)` may answer instead of the node (a raw transaction
// "sent" but lost on its way, a node refusing a copy as underpriced, a load-balanced node that lags), or return undefined
const inner = ganache.provider({ logging: { quiet: true }, chain: { hardfork: 'shanghai' }, wallet: { totalAccounts: 8, defaultBalance: 100000 } });
const swallowed = []; // raw transactions that never reached the chain
let hook = null;
const wrapped = { request: async (a) => {
  if (hook) { const r = await hook(a); if (r !== undefined) return r; }
  return inner.request(a);
} };
const isRaw = (a) => a.method === 'eth_sendRawTransaction';
const swallow = (a) => { swallowed.push(a.params[0]); return keccak256(a.params[0]); };
const swallowNext = () => { hook = (a) => { if (isRaw(a)) { hook = null; return swallow(a); } }; };
const underpriced = () => Object.assign(new Error('replacement transaction underpriced'), { code: -32000 });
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

// an operator/watcher whose trace of one job (the gated one) takes as long as the test wants
const gate = () => { let open; const p = new Promise((r) => { open = r; }); return { p, open }; };
const slow = (Base, gated) => class extends Base {
  async buildTrace(c, job, ...rest) {
    if (Number(job.jobId) === gated.id) await gated.p;
    return super.buildTrace(c, job, ...rest);
  }
};

// a funded wallet: signs here, so the sender knows every copy's hash
async function funded() {
  const w = new Wallet(Wallet.createRandom().privateKey, provider);
  await send(poster.sendTransaction({ to: w.address, value: parseEther('10') }));
  return w;
}

test('several games on one claim, restarted operator, slow trace and a lost transaction: every game is answered in time', async () => {
  const s = await stack();
  const jobId = await s.post();
  const wallet = await funded();
  await s.claim(jobId, H.root, wallet);
  const games = [];
  for (const who of [challenger, challenger2, challenger3]) games.push(await s.challenge(jobId, who));
  const before = await Promise.all(games.map(s.game));
  await warp(MOVE - 60); // nearly out of time: every game's first move is due within a minute
  const dl = Math.min(...before.map((g) => g.deadline));
  assert.ok((await now()) < dl);
  const log = [];
  const g = { id: Number(jobId), ...gate() };
  const op = new (slow(Operator, g))({ oc: s.oc, signer: wallet, name: 'restarted', sendWaitMs: 300, sendPollMs: 20, gamePollMs: 50, log: (e) => log.push(e) }); // no memory of its claim
  const deadlines = [];
  const sendNow = op.sender.send.bind(op.sender);
  op.sender.send = (o) => { deadlines.push(o.deadline); return sendNow(o); };
  const blocked = Symbol('blocked');
  assert.notEqual(await Promise.race([op.tick().then(() => 'ok'), sleep(4000).then(() => blocked)]), blocked, 'a tick never waits for the slow trace');
  assert.equal(log.filter((e) => e.fn === 'reveal16').length, 0, 'nothing answered while the trace is being rebuilt');
  g.open();
  swallowNext(); // and the first reveal is lost on its way to the node
  const all = async () => (await Promise.all(games.map(s.game))).every((x) => x.turn === Turn.Challenger);
  assert.ok(await until(async () => { await op.tick(); return all(); }, 15000), 'all three answered');
  assert.equal(swallowed.length, 1);
  assert.equal(log.filter((e) => e.fn === 'reveal16' && e.gas).length, 3, 'one reveal per game');
  assert.ok(log.some((e) => /sending it again with the same nonce/.test(e.what)), 'the lost one was replaced');
  assert.ok((await now()) < dl, 'before the first deadline');
  assert.deepEqual(deadlines.slice(0, 3).sort(), before.map((x) => x.deadline).sort(), 'each reveal knows its game\'s deadline');
  for (const [i, x] of (await Promise.all(games.map(s.game))).entries()) assert.ok(x.deadline > before[i].deadline, `game ${i}: a fresh deadline`);
  assert.ok(!log.some((e) => e.level === 'error' && !/sending it again|NOT ready/.test(e.what)), JSON.stringify(log.filter((e) => e.level === 'error')));
});

test('a move transaction that never gets mined is replaced (same nonce, higher fees) and lands in time', async () => {
  const s = await stack();
  const jobId = await s.post();
  const wallet = await funded();
  const log = [];
  const cheat = new Operator({ oc: s.oc, signer: wallet, name: 'cheat', lie: lieOnce(), sendWaitMs: 300, log: (e) => log.push(e) });
  await cheat.tick(); // claims
  const g = await s.challenge(jobId);
  const before = await s.game(g);
  await warp(5); // block timestamps have a granularity of one second: the reveal's deadline must be told from the first
  swallowed.length = 0;
  swallowNext(); // the next transaction (the reveal) is lost on its way to the node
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
});

test('the wait before a replacement follows the time left to the deadline (a third of it, at most a third of moveTime, at least 10 s)', async () => {
  assert.equal(MIN_SEND_WAIT_MS, 10_000);
  const third = 100_000; // moveTime 300 s
  assert.equal(replaceWaitMs(third, 600_000), 100_000, 'far from the deadline: a third of moveTime');
  assert.equal(replaceWaitMs(third, 90_000), 30_000, 'a third of what is left');
  assert.equal(replaceWaitMs(third, 45_000), 15_000);
  assert.equal(replaceWaitMs(third, 12_000), 10_000, 'floor');
  assert.equal(replaceWaitMs(third, -5000), 10_000, 'overdue: still the floor');
  assert.equal(replaceWaitMs(300, 1_000_000), 300, 'a base below the floor (tests) is kept');
  const s = await stack();
  const sender = new TxSender({ oc: s.oc, signer: await funded() });
  assert.equal(await sender.sendWait(), 100_000, 'moveTime is 300 s on this contract');
  assert.equal(await sender.sendWait(60_000), 20_000);
});

test('a transaction nobody mines is replaced again and again until the deadline (not three times), fees rising each time', async () => {
  const s = await stack();
  const wallet = await funded();
  const log = [];
  const sender = new TxSender({ oc: s.oc, signer: wallet, name: 'w', sendWaitMs: 100, pollMs: 20, log: (e) => log.push(e) });
  swallowed.length = 0;
  hook = (a) => (isRaw(a) ? swallow(a) : undefined); // every copy is lost
  const t0 = Date.now();
  await assert.rejects(sender.send({ what: 'commits', fn: 'commitClaim', args: [keccak256('0x01')], deadline: (await now()) + 2 }), /no copy of the transaction was mined before its deadline/);
  hook = null;
  const took = Date.now() - t0;
  assert.ok(took >= 1500 && took < 6000, `gave up at the deadline, not before and not long after: ${took} ms`);
  assert.ok(swallowed.length >= 5, `${swallowed.length} copies sent (a fixed count of 3 would have stopped sooner)`);
  const txs = swallowed.map((r) => Transaction.from(r));
  assert.equal(new Set(txs.map((t) => t.nonce)).size, 1, 'one nonce');
  for (let i = 1; i < txs.length; i++) assert.ok(txs[i].maxFeePerGas > txs[i - 1].maxFeePerGas, `copy ${i} pays more`);
  assert.equal(new Set(txs.map((t) => t.hash)).size, txs.length, 'every copy has its own hash');
});

test('a copy of the transaction that was mined while its replacement was being sent is the one that counts (nonce too low)', async () => {
  const s = await stack();
  const wallet = await funded();
  const log = [];
  const sender = new TxSender({ oc: s.oc, signer: wallet, name: 'w', sendWaitMs: 200, pollMs: 20, log: (e) => log.push(e) });
  const before = await provider.getTransactionCount(wallet.address);
  const raws = [];
  // a load-balanced node that lags: the first copy is mined, but this node shows neither its receipt nor the new nonce
  // until the replacement has been refused
  let lag = true;
  hook = async (a) => {
    if (isRaw(a)) {
      raws.push(a.params[0]);
      if (raws.length === 1) return inner.request(a);
      lag = false; // the node says what a real one does about a nonce that is used: no
      throw Object.assign(new Error('nonce too low: next nonce 1, tx nonce 0'), { code: -32000 });
    }
    if (lag && a.method === 'eth_getTransactionReceipt') return null;
    if (lag && a.method === 'eth_getTransactionCount' && a.params[1] === 'latest') return `0x${before.toString(16)}`;
  };
  const rc = await sender.send({ what: 'commits', fn: 'commitClaim', args: [keccak256('0x02')] });
  hook = null;
  assert.equal(raws.length, 2, 'one replacement was tried');
  assert.equal(rc.hash, Transaction.from(raws[0]).hash, 'the receipt is the first copy\'s');
  assert.equal(await provider.getTransactionCount(wallet.address), before + 1, 'one transaction mined, no second one');
  assert.ok(log.some((e) => /sending it again/.test(e.what)));
});

test('a node that calls the replacement underpriced is answered with 2x the fees, and the copy lands', async () => {
  const s = await stack();
  const wallet = await funded();
  const log = [];
  const sender = new TxSender({ oc: s.oc, signer: wallet, name: 'w', sendWaitMs: 150, pollMs: 20, log: (e) => log.push(e) });
  const seen = [];
  let refused = 0;
  hook = (a) => {
    if (!isRaw(a)) return undefined;
    seen.push(Transaction.from(a.params[0]));
    if (seen.length === 1) return swallow(a); // the first copy is lost
    if (seen.length === 2) { refused++; throw underpriced(); } // the node wants a bigger bump
  };
  const rc = await sender.send({ what: 'commits', fn: 'commitClaim', args: [keccak256('0x03')] });
  hook = null;
  assert.equal(refused, 1);
  assert.equal(seen.length, 3, 'the original, the refused replacement, and the retry');
  const [first, refusedCopy, retry] = seen;
  assert.ok(refusedCopy.maxFeePerGas > first.maxFeePerGas, 'the replacement paid more, the node still said no');
  assert.ok(retry.maxFeePerGas >= 2n * refusedCopy.maxFeePerGas, 'the retry pays at least 2x what was refused');
  assert.equal(retry.nonce, first.nonce);
  assert.equal(rc.hash, retry.hash);
  assert.ok(log.some((e) => /underpriced/.test(e.what)));
});

test('a send that gave up with its nonce unmined (replacements refused): the next send re-prices that nonce first, and takes no later one', async () => {
  const s = await stack();
  const wallet = await funded();
  const log = [];
  const sender = new TxSender({ oc: s.oc, signer: wallet, name: 'w', sendWaitMs: 100, pollMs: 20, log: (e) => log.push(e) });
  const n0 = await provider.getTransactionCount(wallet.address);
  const [h1, h2] = [keccak256('0x04'), keccak256('0x05')];
  let n = 0;
  hook = (a) => { // the first copy is lost, every replacement is refused
    if (!isRaw(a)) return undefined;
    if (n++ === 0) return swallow(a);
    throw underpriced();
  };
  await assert.rejects(sender.send({ what: 'commits one', fn: 'commitClaim', args: [h1], deadline: (await now()) + 60 }), /underpriced/);
  hook = null; // the network is fine again
  assert.equal(await s.oc.claimCommits(h1), 0n, 'the first one is still not mined');
  await sender.send({ what: 'commits two', fn: 'commitClaim', args: [h2] });
  assert.notEqual(await s.oc.claimCommits(h1), 0n, 'the stuck nonce was filled by its own transaction');
  assert.notEqual(await s.oc.claimCommits(h2), 0n);
  assert.equal(await provider.getTransactionCount(wallet.address), n0 + 2, 'two nonces, no gap, nothing left stuck');
  assert.ok(log.some((e) => /left unmined by an earlier send/.test(e.what)));
  // and the same send again afterwards finds nothing to recover
  await sender.send({ what: 'commits three', fn: 'commitClaim', args: [keccak256('0x06')] });
  assert.equal(await provider.getTransactionCount(wallet.address), n0 + 3);
});

test('a retry of the call that was left unmined is answered by the recovered transaction: it is not sent (and paid) twice', async () => {
  const s = await stack();
  const wallet = await funded();
  const sender = new TxSender({ oc: s.oc, signer: wallet, name: 'w', sendWaitMs: 100, pollMs: 20 });
  const n0 = await provider.getTransactionCount(wallet.address);
  const h = keccak256('0x07');
  let n = 0;
  hook = (a) => { if (isRaw(a)) { if (n++ === 0) return swallow(a); throw underpriced(); } };
  await assert.rejects(sender.send({ what: 'commits', fn: 'commitClaim', args: [h], deadline: (await now()) + 60 }));
  hook = null;
  const rc = await sender.send({ what: 'commits', fn: 'commitClaim', args: [h] }); // the caller tries again
  assert.equal(rc.status, 1);
  assert.notEqual(await s.oc.claimCommits(h), 0n);
  assert.equal(await provider.getTransactionCount(wallet.address), n0 + 1, 'one transaction in all');
});

test('the Runner sends through the same sender: a lost transaction is replaced, and it shares the operators\' nonces', async () => {
  const s = await stack();
  const wallet = await funded();
  const log = [];
  const dir = mkdtempSync(join(tmpdir(), 'overclock-move-'));
  const runner = new Runner({ oc: s.oc.connect(wallet), signer: wallet, provider, queue: [], statePath: join(dir, 'state.json'), runsPath: join(dir, 'runs.json'), sendWaitMs: 300, sendPollMs: 20, log: (e) => log.push(e) });
  swallowed.length = 0;
  swallowNext();
  const h = keccak256('0x08');
  const rc = await runner.send({ key: 'k' }, 'commits', 'commitClaim', h);
  assert.equal(swallowed.length, 1);
  const lost = Transaction.from(swallowed[0]);
  const landed = await provider.getTransaction(rc.hash);
  assert.equal(landed.nonce, lost.nonce, 'a replacement: the same nonce');
  assert.ok(landed.maxFeePerGas > lost.maxFeePerGas);
  assert.notEqual(rc.hash, lost.hash);
  assert.ok(log.some((e) => e.key === 'k' && /sending it again with the same nonce/.test(e.what)));
  assert.notEqual(await s.oc.claimCommits(h), 0n);
  // an operator of the same key shares its lane: the runner's stuck transaction is its business too
  const op = runner.operator({ key: 'k', jobId: 0, txs: [], disputeTxs: 0, disputeGas: 0 });
  assert.equal(op.sender.signer, runner.txSender().signer);
});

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

// play a dispute: the cheat and a watcher take turns until `stop(game)`, never both in one step
async function play(s, g, cheat, watcher, stop = () => false) {
  for (let i = 0; i < 80; i++) {
    const x = await s.game(g);
    if (x.level === CLOSED || stop(x)) return x;
    await (x.turn === Turn.Claimant ? cheat : watcher).tick();
  }
  throw new Error('the dispute did not end');
}

test('watcher at the leaf with its trace not ready: says so, keeps the other work going, and proves the step once the trace is ready', async () => {
  const s = await stack();
  const id = await s.post();
  const cheat = new Operator({ oc: s.oc, signer: claimant, name: 'cheat', lie: lieOnce() });
  await cheat.tick();
  const log = [];
  const g = { id: Number(id), p: null, open: null };
  const reset = () => { g.p = new Promise((r) => { g.open = r; }); };
  reset();
  g.open();
  const w = new (slow(Challenger, g))({ oc: s.oc, signer: challenger, name: 'w', gamePollMs: 50, log: (e) => log.push(e) });
  await w.tick(); // finds the wrong claim and challenges it
  const game = 0;
  const leaf = await play(s, game, cheat, w, (x) => x.turn === Turn.Leaf);
  assert.equal(leaf.turn, Turn.Leaf, 'down to the one wrong step');
  w.traces.clear(); // its trace is gone (a restart, or released) and takes long to build again
  reset();
  const t = Symbol('blocked');
  assert.notEqual(await Promise.race([w.tick().then(() => 'ok'), sleep(4000).then(() => t)]), t, 'a tick does not wait for the trace');
  assert.equal((await s.game(game)).turn, Turn.Leaf, 'not proven yet');
  assert.ok(log.some((e) => /cannot prove the wrong step of game 0 yet/.test(e.what)), 'said why');
  assert.ok(!log.some((e) => /could not move/.test(e.what)), 'not an error');
  g.open();
  assert.ok(await until(async () => { await w.tick(); return (await s.game(game)).level === CLOSED; }), 'the step is proven once the trace is ready');
  assert.equal((await s.oc.jobs(id)).claimant, ZERO, 'the claim is overturned');
});

test('a watcher restarted while it cannot read its own game does not challenge the same claim a second time', async () => {
  const s = await stack();
  const id = await s.post();
  const cheat = new Operator({ oc: s.oc, signer: claimant, name: 'cheat', lie: lieOnce() });
  await cheat.tick();
  const w1 = new Challenger({ oc: s.oc, signer: challenger, name: 'w1' });
  await w1.tick(); // challenges: game 0
  assert.equal(await s.oc.gameCount(), 1n);
  const log = [];
  const w2 = new Challenger({ oc: s.oc, signer: challenger, name: 'w2', gamePollMs: 50, log: (e) => log.push(e) }); // restarted: knows nothing
  const sel = s.oc.interface.getFunction('games').selector;
  let failed = 0;
  hook = (a) => { // the first read of the game fails (a flaky RPC)
    if (a.method === 'eth_call' && !failed && String(a.params[0]?.data ?? a.params[0]?.input ?? '').startsWith(sel)) { failed++; throw Object.assign(new Error('503 service unavailable'), { code: -32000 }); }
  };
  await w2.tick();
  hook = null;
  assert.equal(failed, 1, 'the read did fail');
  assert.equal(await s.oc.gameCount(), 1n, 'no second challenge (and no second bond) on the same claim');
  assert.ok(log.some((e) => /could not take over game 0/.test(e.what)));
  assert.ok(log.some((e) => /cannot tell which claims it already plays/.test(e.what)), 'and it said why it checked nothing');
  // once the game can be read again, it is played: the dispute goes on and ends
  const end = await play(s, 0, cheat, w2);
  assert.equal(end.level, CLOSED);
  assert.equal(await s.oc.gameCount(), 1n);
});

test('the traces of a game that closed are dropped, by the watcher and by the operator', async () => {
  const s = await stack();
  const id = await s.post();
  const cheat = new Operator({ oc: s.oc, signer: claimant, name: 'cheat', lie: lieOnce() });
  await cheat.tick();
  const w = new Challenger({ oc: s.oc, signer: challenger, name: 'w' });
  await w.tick();
  const mine = (a) => [...a.traces.keys(), ...a.inflight.keys()].filter((k) => k.startsWith(`${id}:`));
  assert.ok(mine(w).length > 0 && mine(cheat).length > 0, 'both hold the trace while the game is on');
  const end = await play(s, 0, cheat, w);
  assert.equal(end.level, CLOSED);
  await w.tick(); // (the watcher dropped it when it proved the step)
  await cheat.tick(); // sees the game closed and its claim gone
  assert.deepEqual(mine(w), [], 'the watcher dropped it');
  assert.deepEqual(mine(cheat), [], 'the operator dropped it');
  assert.equal(w.games.size, 0);
});

test('a trace forgotten while it is still being built is not kept when it finishes', async () => {
  const s = await stack();
  const id = await s.post();
  await s.claim(id, H.root);
  const g = { id: Number(id), ...gate() };
  const w = new (slow(Challenger, g))({ oc: s.oc, signer: challenger, name: 'w' });
  const job = await readJob(s.oc, Number(id));
  const p = w.trace(job);
  await sleep(50);
  w.forget(Number(id)); // its game closed meanwhile
  g.open();
  await p;
  assert.deepEqual([...w.traces.keys()], [], 'not cached');
  assert.equal(w.dropped.size, 0);
});

test('a sender told to wait for 2 confirmations counts a transaction only once a second block is on top of it', async () => {
  const s = await stack();
  const sender = new TxSender({ oc: s.oc, signer: await funded(), name: 'w', confirmations: 2, sendWaitMs: 5000, pollMs: 20 });
  const t0 = Date.now();
  const later = sleep(400).then(() => provider.send('evm_mine', []));
  await sender.send({ what: 'commits', fn: 'commitClaim', args: [keccak256('0x09')] });
  assert.ok(Date.now() - t0 >= 350, 'waited for the second block');
  await later;
});

test('a node that answers the nonce one transaction behind (a cache, a lagging node) does not make the next send reuse a mined nonce', async () => {
  const s = await stack();
  const wallet = await funded();
  const sender = new TxSender({ oc: s.oc, signer: wallet, name: 'w', sendWaitMs: 5000, pollMs: 20 });
  const n0 = await provider.getTransactionCount(wallet.address);
  hook = (a) => (a.method === 'eth_getTransactionCount' && a.params[1] === 'pending' ? `0x${n0.toString(16)}` : undefined);
  await sender.send({ what: 'commits one', fn: 'commitClaim', args: [keccak256('0x0a')] });
  await sender.send({ what: 'commits two', fn: 'commitClaim', args: [keccak256('0x0b')] });
  hook = null;
  assert.equal(await provider.getTransactionCount(wallet.address), n0 + 2);
});
