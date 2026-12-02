// Security regressions found in the October 2026 audit, plus a randomized solvency invariant.
// Each test states what an attacker tries; on the contract deployed before the audit they fail.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import solc from 'solc';
import ganache from 'ganache';
import { BrowserProvider, ContractFactory, parseEther, keccak256 as ethersKeccak, AbiCoder, ZeroHash as ethersZero } from 'ethers';
const abiCoder = AbiCoder.defaultAbiCoder();
import { load, pack, hexToBytes, bytesToHex } from '../src/tap02.js';
import { traceBeat, traceJob, buildTree, Tree } from '../src/trace.js';
import { depsOf, sigPosOf, Bisector, revealNodes, span, rounds } from '../src/game.js';
import { Operator, Challenger } from '../src/agents.js';

const vectors = JSON.parse(readFileSync(new URL('../vendor-tap02/vectors.json', import.meta.url)));
const art = (n) => JSON.parse(readFileSync(new URL(`../build/${n}.json`, import.meta.url)));
const BOND = parseEther('1'); // the minimum bond
const BOND_BPS = 5000n; // a job's bond is BOND + 50% of its fee
const WINDOW = 3600;
const ZERO = '0x0000000000000000000000000000000000000000';

// A job poster that does real work when its result arrives (about 230K gas).
const RECEIVER = `
pragma solidity ^0.8.28;
interface IOC { function postJob(address, uint256, bytes calldata, bytes calldata, uint32, bool) external payable returns (uint256); }
contract HungryReceiver {
    uint256 public calls;
    mapping(uint256 => uint256[10]) internal sink;
    function post(IOC oc, address cpu, uint256 id, bytes calldata inputs) external payable returns (uint256) {
        return oc.postJob{value: msg.value}(cpu, id, inputs, "", 1, false);
    }
    function onOverclockResult(uint256 jobId, bytes calldata, bytes calldata) external {
        for (uint256 i; i < 10; i++) sink[jobId][i] = i + 1;
        calls++;
    }
}`;

let provider, signers, cpu, oc, popId, pop;
let attacker, accomplice, poster, operator, watcher;

async function deploy(a, signer, ...args) {
  const ct = await new ContractFactory(a.abi, a.bytecode, signer).deploy(...args);
  await ct.waitForDeployment();
  return ct;
}

const events = (rc, name) => rc.logs.map((l) => { try { return oc.interface.parseLog(l); } catch { return null; } }).filter((e) => e?.name === name).map((e) => e.args);
const send = async (p) => (await p).wait();
const bal = (a) => provider.getBalance(a);
// the contract's balance minus what it holds of slashed bonds (the treasury's part and the jackpot pool)
const kept = async () => (await oc.slashed()) + (await oc.jackpotPool()); // all slashed bonds still held
const free = async () => (await bal(oc.target)) - (await kept());
const cutOf = (b) => b - b / 2n; // the part of a losing bond that goes to the treasury
const bondOf = (jobId) => oc.bondFor(jobId);
const warp = async (s) => { await provider.send('evm_increaseTime', [s]); await provider.send('evm_mine', []); };

before(async () => {
  provider = new BrowserProvider(ganache.provider({ logging: { quiet: true }, chain: { hardfork: 'shanghai' }, wallet: { totalAccounts: 8, defaultBalance: 10000 } }), undefined, { cacheTimeout: -1 });
  signers = await Promise.all([...Array(8).keys()].map((i) => provider.getSigner(i)));
  [attacker, accomplice, poster, operator, watcher] = signers;
  cpu = await deploy(art('MockProcessor'), poster);
  oc = await deploy(art('Overclock'), poster, BOND, WINDOW, WINDOW, ZERO, signers[7].address, 0, BOND_BPS, 0, signers[5].address);
  const v = vectors.valid.find((x) => x.name === 'popcount8_3151');
  pop = load(hexToBytes(v.netlist), v.nIn, v.nOut);
  popId = Number(await cpu.nextId());
  await send(cpu.store(v.netlist, v.nIn, v.nOut, pop.nState, pop.nGates));
});

async function post(inputs, fee = 0n, from = poster) {
  const rc = await send(oc.connect(from).postJob(await cpu.getAddress(), popId, bytesToHex(pack(inputs)), '0x', 1, false, { value: fee }));
  return events(rc, 'JobPosted')[0].jobId;
}

async function claim(jobId, from, root, outputs) {
  return send(oc.connect(from).claim(jobId, root, bytesToHex(pack(outputs)), '0x', { value: await bondOf(jobId) }));
}

// Play a dispute down to its leaf, sixteen ways a move. C: the claimant's tree;
// choose(level, index, nodes) -> which of the revealed nodes to dispute. Checks the round count.
async function bisect(gameId, from, C, choose) {
  let level = C.depth, index = 0, n = 0;
  while (level > 0) {
    const nodes = revealNodes(C, level, index);
    await send(oc.connect(from.claimant).reveal16(gameId, nodes));
    const which = choose(level, index, nodes);
    await send(oc.connect(from.challenger).pick16(gameId, which));
    index = index * 2 ** span(level) + which;
    level -= span(level);
    n++;
  }
  assert.equal(n, rounds(C.depth));
  return index;
}

async function challenge(jobId, from) {
  return events(await send(oc.connect(from).challenge(jobId, { value: await bondOf(jobId) })), 'Challenged')[0].gameId;
}

const INPUTS = [1, 0, 1, 1, 0, 1, 1, 1];

test('a settled game cannot be resolved again to pay its winner twice', async () => {
  await post([0, 0, 0, 0, 0, 0, 0, 1], parseEther('5')); // someone else's fee, held by the contract
  const held = await free();
  // the attacker claims its own job honestly and challenges itself from a second account
  const jobId = await post(INPUTS, 0n, attacker);
  const t = traceBeat(pop, [], INPUTS);
  const H = buildTree(t.leaves);
  await claim(jobId, attacker, H.root, t.outputs);
  const gameId = await challenge(jobId, accomplice);
  // always pick the first node: leaf 0 is the constant 0, so the leaf check needs no proofs at all
  assert.equal(await bisect(gameId, { claimant: attacker, challenger: accomplice }, H, () => 0), 0);
  await send(oc.resolveLeaf(gameId, []));
  // ...then calls resolveLeaf again and again on the settled game
  for (let i = 0; i < 10 && (await bal(oc.target)) >= 2n * BOND; i++) {
    try { await send(oc.connect(attacker).resolveLeaf(gameId, [])); } catch { break; }
  }
  await warp(WINDOW + 1);
  await send(oc.finalize(jobId));
  assert.equal(await free(), held, 'the contract paid out money it did not owe');
});

test('a claimant who survives a challenge is paid the challenger\'s bond, not two bonds', async () => {
  await post([0, 0, 0, 0, 0, 0, 1, 1], parseEther('5'));
  const held = await free();
  const jobId = await post(INPUTS, 0n, attacker);
  const t = traceBeat(pop, [], INPUTS);
  const H = buildTree(t.leaves);
  await claim(jobId, attacker, H.root, t.outputs);
  // the accomplice disputes a result bit that is right, in one transaction, several times over
  const pos = sigPosOf(pop, 0, pop.nSignals - pop.nOut);
  const dep = [{ pos, bit: t.leaves[pos], siblings: H.proof(pos) }];
  for (let i = 0; i < 4; i++) {
    try { await send(oc.connect(accomplice).disputeOutput(jobId, 0, dep, { value: await bondOf(jobId), gasLimit: 2_000_000 })); } catch { break; }
  }
  await warp(WINDOW + 1);
  try { await send(oc.finalize(jobId)); } catch {}
  assert.equal(await free(), held, 'every failed dispute minted a bond out of other users\' money');
});

test('an old game cannot wipe a later honest claim on the same job', async () => {
  const inputs = [1, 1, 1, 1, 0, 0, 0, 1];
  const jobId = await post(inputs, parseEther('1'));
  const honest = traceBeat(pop, [], inputs);
  const lied = honest.leaves.slice();
  lied[30] ^= 1;
  const H = buildTree(honest.leaves), C = buildTree(lied);
  // a cheat claims, a watcher catches it
  await claim(jobId, attacker, C.root, honest.outputs);
  const gameId = await challenge(jobId, watcher);
  const b = new Bisector(H);
  const q = await bisect(gameId, { claimant: attacker, challenger: watcher }, C, (l, i, nodes) => b.choose(l, i, nodes));
  const deps = depsOf(pop, q).map((pos) => ({ pos, bit: honest.leaves[pos], siblings: b.siblings(pos, q) }));
  await send(oc.connect(watcher).resolveLeaf(gameId, deps));
  // an honest operator now claims the right result
  await claim(jobId, operator, H.root, honest.outputs);
  // anyone replays the old game against the new claim, with proofs from the honest tree
  const fresh = depsOf(pop, q).map((pos) => ({ pos, bit: honest.leaves[pos], siblings: H.proof(pos) }));
  await assert.rejects(send(oc.connect(attacker).resolveLeaf(gameId, fresh)));
  assert.equal((await oc.jobs(jobId)).claimant, operator.address, 'the honest claim was wiped and its bond paid away');
});

test('anyone finalizing cannot starve the poster\'s result callback of gas', async () => {
  const src = { language: 'Solidity', sources: { 'R.sol': { content: RECEIVER } }, settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'shanghai', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } };
  const r = JSON.parse(solc.compile(JSON.stringify(src))).contracts['R.sol'].HungryReceiver;
  const recv = await deploy({ abi: r.abi, bytecode: '0x' + r.evm.bytecode.object }, poster);
  const rc = await send(recv.post(oc.target, await cpu.getAddress(), popId, bytesToHex(pack(INPUTS)), { value: parseEther('0.1') }));
  const jobId = oc.interface.parseLog(rc.logs.find((l) => l.address.toLowerCase() === oc.target.toLowerCase())).args.jobId;
  const t = traceBeat(pop, [], INPUTS);
  await claim(jobId, operator, buildTree(t.leaves).root, t.outputs);
  await warp(WINDOW + 1);
  // find the least gas finalize succeeds with, and check the callback ran there
  const tryWith = async (gasLimit) => {
    const snap = await provider.send('evm_snapshot', []);
    let ok = false, calls = 0n;
    try {
      ok = (await (await oc.connect(attacker).finalize(jobId, { gasLimit })).wait()).status === 1;
      calls = await recv.calls();
    } catch {}
    await provider.send('evm_revert', [snap]);
    return { ok, calls };
  };
  let lo = 30_000, hi = 2_000_000;
  assert.ok((await tryWith(hi)).ok);
  while (hi - lo > 500) {
    const mid = (lo + hi) >> 1;
    if ((await tryWith(mid)).ok) hi = mid; else lo = mid;
  }
  assert.equal((await tryWith(hi)).calls, 1n, `finalize succeeded with ${hi} gas but the callback never ran`);
});

test('a claim cannot carry unchecked garbage in the padding bits of its result', async () => {
  const jobId = await post(INPUTS);
  const t = traceBeat(pop, [], INPUTS);
  // popcount has 4 outputs: the top 4 bits of the byte are not part of the result and no
  // dispute can reach them, so a consumer reading the bytes would trust whatever is there
  const out = pack(t.outputs);
  out[0] |= 0xf0;
  await assert.rejects(send(oc.connect(attacker).claim(jobId, buildTree(t.leaves).root, bytesToHex(out), '0x', { value: await bondOf(jobId) })));
});

test('a circuit whose trace does not fit in 64 bits is refused', async () => {
  // level 0: one NAND; level k: two REFs to level k - 1. flatSize doubles with each level.
  const addr = (await cpu.getAddress()).slice(2).toLowerCase();
  let id = Number(await cpu.nextId());
  await send(cpu.store('0x00000000000001', 0, 1, 0, 1));
  for (let k = 1; k <= 64; k++) {
    const ref = '02' + addr + BigInt(id).toString(16).padStart(16, '0') + '0001';
    id = Number(await cpu.nextId());
    await send(cpu.store('0x' + ref + ref, 0, 1, 0, 1));
    await send(oc.flatSize(await cpu.getAddress(), id)).catch(() => {}); // memoize level by level
  }
  await assert.rejects(send(oc.postJob(await cpu.getAddress(), id, '0x', '0x', 1, false)));
});

test('a cheat\'s accomplice who challenges first cannot keep an honest watcher out', async () => {
  const inputs = [0, 1, 1, 0, 1, 0, 0, 1];
  const fee = parseEther('1');
  const jobId = await post(inputs, fee);
  const honest = traceBeat(pop, [], inputs);
  const lied = honest.leaves.slice();
  lied[40] ^= 1;
  const H = buildTree(honest.leaves), C = buildTree(lied);
  const held = await free();
  await claim(jobId, attacker, C.root, honest.outputs);
  // the accomplice opens a game it means to lose slowly
  const stall = await challenge(jobId, accomplice);
  // the honest watcher still gets in, and wins on its own game
  const gameId = await challenge(jobId, watcher);
  const b = new Bisector(H);
  const q = await bisect(gameId, { claimant: attacker, challenger: watcher }, C, (l, i, nodes) => b.choose(l, i, nodes));
  const before = await bal(watcher.address);
  const bd = await bondOf(jobId); // the claim's bond: the next claim puts up twice this (review R-3)
  await send(oc.connect(attacker).resolveLeaf(gameId, depsOf(pop, q).map((pos) => ({ pos, bit: honest.leaves[pos], siblings: b.siblings(pos, q) }))));
  assert.equal(await bondOf(jobId), 2n * bd);
  assert.ok(bd > BOND, 'the job\'s bond scales with its fee');
  assert.equal(await bal(watcher.address), before + 2n * bd - cutOf(bd), 'the watcher is paid its bond and half the cheat\'s');
  assert.equal((await oc.jobs(jobId)).claimant, ZERO, 'the wrong claim is gone');
  // the accomplice's game is now stale: no more moves, and it only refunds
  await assert.rejects(send(oc.connect(attacker).reveal16(stall, revealNodes(C, C.depth, 0))));
  await send(oc.timeout(stall));
  assert.equal(Number((await oc.games(stall)).level), 255);
  await assert.rejects(send(oc.timeout(stall)));
  // an honest operator claims and is paid; the contract keeps nothing it doesn't owe
  await claim(jobId, operator, H.root, honest.outputs);
  await warp(WINDOW + 1);
  await send(oc.finalize(jobId));
  assert.equal(await free(), held - fee);
});

test('a claim cannot finalize while any game against it is open', async () => {
  const inputs = [1, 0, 0, 1, 1, 0, 1, 0];
  const jobId = await post(inputs);
  const t = traceBeat(pop, [], inputs);
  const H = buildTree(t.leaves);
  await claim(jobId, operator, H.root, t.outputs);
  const g1 = await challenge(jobId, accomplice);
  const g2 = await challenge(jobId, watcher);
  const bd = await bondOf(jobId); // what g2 put up; the strike from g1 doubles bondFor
  await warp(WINDOW + 1);
  await assert.rejects(send(oc.finalize(jobId)));
  await send(oc.timeout(g1)); // the claimant was due to move: it loses g1, and the claim with it
  assert.equal((await oc.jobs(jobId)).claimant, ZERO);
  const before = await bal(watcher.address);
  await send(oc.connect(operator).timeout(g2)); // stale now: the watcher's bond comes back, and no more
  assert.equal((await oc.games(g2)).turn, 3n);
  assert.equal(await bal(watcher.address), before + bd);
});

test('a move after its deadline is refused, and the side that was due loses on timeout', async () => {
  const inputs = [1, 1, 0, 0, 1, 1, 0, 0];
  const jobId = await post(inputs);
  const t = traceBeat(pop, [], inputs);
  const H = buildTree(t.leaves);
  await claim(jobId, operator, H.root, t.outputs);
  const gameId = await challenge(jobId, watcher);
  await warp(WINDOW + 1);
  await assert.rejects(send(oc.connect(operator).reveal16(gameId, revealNodes(H, H.depth, 0))));
  await send(oc.timeout(gameId));
  assert.equal((await oc.jobs(jobId)).claimant, ZERO, 'the late claimant lost');
});

// ------------------------------------------------------------------ slashing split (16 Nov 2026)

test('a caught cheat cannot rescue its bond by settling the claim through an accomplice', async () => {
  const inputs = [1, 0, 1, 1, 0, 1, 1, 1];
  const jobId = await post(inputs, parseEther('0.1'));
  const t = traceBeat(pop, [], inputs);
  const H = buildTree(t.leaves);
  const lie = t.outputs.slice();
  lie[0] ^= 1;
  const slashed0 = await kept();
  const B = await bondOf(jobId), CUT = cutOf(B);
  const cost = (rc) => rc.gasUsed * rc.gasPrice;
  const start = { c: await bal(attacker.address), a: await bal(accomplice.address), w: await bal(watcher.address) };
  let gas = 0n, wgas = 0n;
  gas += cost(await send(oc.connect(attacker).claim(jobId, H.root, bytesToHex(pack(lie)), '0x', { value: B })));
  // the honest watcher sees the wrong result and opens a bisection game
  const rc = await send(oc.connect(watcher).challenge(jobId, { value: B }));
  wgas += cost(rc);
  const gameId = events(rc, 'Challenged')[0].gameId;
  // the cheat's second account settles it first, in one transaction
  const pos = sigPosOf(pop, 0, pop.nSignals - pop.nOut);
  gas += cost(await send(oc.connect(accomplice).disputeOutput(jobId, 0, [{ pos, bit: t.leaves[pos], siblings: H.proof(pos) }], { value: B, gasLimit: 2_000_000 })));
  wgas += cost(await send(oc.connect(watcher).timeout(gameId)));
  const cheatNet = (await bal(attacker.address)) + (await bal(accomplice.address)) - start.c - start.a + gas;
  const watcherNet = (await bal(watcher.address)) - start.w + wgas;
  assert.equal(cheatNet, -CUT, 'the cheat and its accomplice together lose half a bond');
  assert.equal(watcherNet, 0n, 'the honest watcher gets its bond back');
  assert.equal((await kept()) - slashed0, CUT, 'the slashed half is held for the treasury');
});

test('stalling a claim with self-challenges costs half a bond each time', async () => {
  const inputs = [0, 1, 0, 1, 0, 1, 0, 1];
  const jobId = await post(inputs, parseEther('0.1'));
  const t = traceBeat(pop, [], inputs);
  const H = buildTree(t.leaves);
  await claim(jobId, attacker, H.root, t.outputs);
  const pos = sigPosOf(pop, 0, pop.nSignals - pop.nOut);
  const dep = [{ pos, bit: t.leaves[pos], siblings: H.proof(pos) }];
  const B = await bondOf(jobId), CUT = cutOf(B);
  const cost = (rc) => rc.gasUsed * rc.gasPrice;
  const start = (await bal(attacker.address)) + (await bal(accomplice.address));
  let gas = 0n;
  // gasLimit: ganache under-estimates calls that forward value
  for (let i = 0; i < 3; i++) gas += cost(await send(oc.connect(accomplice).disputeOutput(jobId, 0, dep, { value: B, gasLimit: 1_000_000 })));
  const net = (await bal(attacker.address)) + (await bal(accomplice.address)) - start + gas;
  assert.equal(net, -3n * CUT);
  await warp(WINDOW + 1);
  await send(oc.finalize(jobId));
});

test('sweep sends the slashed pool to the treasury and empties it', async () => {
  const treasury = signers[7].address;
  const pool = await oc.slashed();
  assert.ok(pool > 0n, 'earlier tests slashed something');
  const before = await bal(treasury);
  await send(oc.connect(poster).sweep());
  assert.equal(await bal(treasury), before + pool);
  assert.equal(await oc.slashed(), 0n);
});

// ------------------------------------------------------------------ 16-way dissection (A3)

test('round counts: 16-way dissection halves the depth four times over', () => {
  assert.equal(rounds(18), 5); // 181,840 steps: 2^18 leaves
  assert.equal(rounds(34), 9); // a 10-billion-step trace
  assert.deepEqual([1, 2, 3, 4, 5, 8, 9].map(rounds), [1, 1, 1, 1, 2, 2, 3]);
  assert.deepEqual([4, 3, 1, 0].map(span), [4, 3, 1, 0]);
});

test('a reveal must be exactly the nodes that hash to the disputed one, and a pick must be one of them', async () => {
  const jobId = await post(INPUTS);
  const t = traceBeat(pop, [], INPUTS);
  const H = buildTree(t.leaves);
  await claim(jobId, operator, H.root, t.outputs);
  const gameId = await challenge(jobId, watcher);
  const nodes = revealNodes(H, H.depth, 0);
  const c = oc.connect(operator);
  await assert.rejects(send(c.reveal16(gameId, nodes.slice(0, 8)))); // too few
  await assert.rejects(send(c.reveal16(gameId, [...nodes, nodes[0]]))); // too many
  const bad = nodes.slice();
  bad[5] = bad[6];
  await assert.rejects(send(c.reveal16(gameId, bad))); // does not hash up to the root
  await assert.rejects(send(oc.connect(watcher).pick16(gameId, 0))); // nothing revealed yet
  await assert.rejects(send(oc.connect(watcher).reveal16(gameId, nodes))); // not the claimant
  await send(c.reveal16(gameId, nodes));
  assert.deepEqual([...(await oc.pending(gameId))], nodes);
  await assert.rejects(send(c.reveal16(gameId, nodes))); // not its turn again
  await assert.rejects(send(oc.connect(operator).pick16(gameId, 0))); // not the challenger
  await assert.rejects(send(oc.connect(watcher).pick16(gameId, 16)));
  await send(oc.connect(watcher).pick16(gameId, 15));
  const g = await oc.games(gameId);
  assert.equal(Number(g.level), H.depth - 4);
  assert.equal(g.index, 15n);
  await warp(WINDOW + 1);
  await send(oc.timeout(gameId)); // the claimant never answered: close the game
});

test('a dispute whose depth is not a multiple of four ends with a partial step, at every leaf', async () => {
  // popcount's trace has 2^7 slots: steps of 4 then 3
  const t = traceBeat(pop, [], INPUTS);
  const H = buildTree(t.leaves);
  assert.equal(H.depth % 4, 3);
  for (const lieAt of [2 + 8, 30, t.leaves.length - 1]) {
    const jobId = await post(INPUTS);
    const lied = t.leaves.slice();
    lied[lieAt] ^= 1;
    const C = buildTree(lied);
    await claim(jobId, operator, C.root, t.outputs);
    const gameId = await challenge(jobId, watcher);
    const b = new Bisector(H);
    const q = await bisect(gameId, { claimant: operator, challenger: watcher }, C, (l, i, nodes) => b.choose(l, i, nodes));
    assert.equal(q, lieAt);
    await send(oc.connect(watcher).resolveLeaf(gameId, depsOf(pop, q).map((pos) => ({ pos, bit: t.leaves[pos], siblings: b.siblings(pos, q) }))));
    assert.equal((await oc.jobs(jobId)).claimant, ZERO);
  }
});

// ------------------------------------------------------------------ bonds that scale with the fee (A2)

test('bondFor(job) is the minimum bond plus a share of the fee, and every bonded call asks for it', async () => {
  const fee = parseEther('4');
  const jobId = await post(INPUTS, fee);
  const small = await post(INPUTS); // fee 0
  const want = BOND + fee * BOND_BPS / 10_000n;
  assert.equal(await oc.bondFor(jobId), want);
  assert.equal(await oc.bondFor(small), BOND, 'a free job stays at the minimum');
  assert.equal(await oc.bond(), BOND);
  assert.equal(await oc.bondBps(), BOND_BPS);
  const t = traceBeat(pop, [], INPUTS);
  const H = buildTree(t.leaves), out = bytesToHex(pack(t.outputs));
  // the minimum bond is not enough for a 4 OKB job, in any bonded call
  await assert.rejects(send(oc.connect(operator).claim(jobId, H.root, out, '0x', { value: BOND })));
  await assert.rejects(send(oc.connect(operator).claim(jobId, H.root, out, '0x', { value: want + 1n })));
  const before = await bal(operator.address);
  const rc = await send(oc.connect(operator).claim(jobId, H.root, out, '0x', { value: want }));
  await assert.rejects(send(oc.connect(watcher).challenge(jobId, { value: BOND })));
  const pos = sigPosOf(pop, 0, pop.nSignals - pop.nOut);
  await assert.rejects(send(oc.connect(watcher).disputeOutput(jobId, 0, [{ pos, bit: t.leaves[pos], siblings: H.proof(pos) }], { value: BOND })));
  // an honest claim gets the scaled bond back with the fee
  await warp(WINDOW + 1);
  const fin = await send(oc.connect(operator).finalize(jobId));
  assert.equal(await bal(operator.address), before - rc.gasUsed * rc.gasPrice - fin.gasUsed * fin.gasPrice + fee);
});

test('a lie on a big job costs more than a lie on a small one, and the split follows the job\'s bond', async () => {
  const lose = async (fee) => {
    const jobId = await post(INPUTS, fee);
    const honest = traceBeat(pop, [], INPUTS);
    const lied = honest.leaves.slice();
    lied[30] ^= 1;
    const H = buildTree(honest.leaves), C = buildTree(lied);
    const b = await bondOf(jobId);
    const slashed0 = await kept();
    const w0 = await bal(watcher.address);
    await claim(jobId, attacker, C.root, honest.outputs);
    const gameId = await challenge(jobId, watcher);
    const bs = new Bisector(H);
    const q = await bisect(gameId, { claimant: attacker, challenger: watcher }, C, (l, i, nodes) => bs.choose(l, i, nodes));
    const deps = depsOf(pop, q).map((pos) => ({ pos, bit: honest.leaves[pos], siblings: bs.siblings(pos, q) }));
    const rc = await send(oc.connect(watcher).resolveLeaf(gameId, deps));
    return { b, slashedBy: (await kept()) - slashed0, watcherNet: (await bal(watcher.address)) - w0 };
  };
  const small = await lose(0n), big = await lose(parseEther('10'));
  assert.equal(small.slashedBy, cutOf(small.b));
  assert.equal(big.slashedBy, cutOf(big.b));
  assert.equal(big.b, BOND + parseEther('5'));
  assert.ok(big.slashedBy > 5n * small.slashedBy, 'the cheat on the big job loses far more');
  assert.ok(big.watcherNet > small.watcherNet);
});

test('a bond share above 10x the fee is refused at deploy', async () => {
  await assert.rejects(deploy(art('Overclock'), poster, BOND, WINDOW, WINDOW, ZERO, signers[7].address, 0, 100_001, 0, ZERO));
});

// ------------------------------------------------------------------ gas bound for the one-step check (A5, audit I-1)

// level 0: one NAND of two constants; level k: one REF to level k - 1. A check at the bottom
// NAND re-reads the netlist of every level on the way down.
async function chain(depth) {
  const addr = (await cpu.getAddress()).toLowerCase();
  const byId = new Map();
  const resolve = (a, i) => byId.get(Number(i)) ?? null;
  let id = Number(await cpu.nextId());
  let nl = '0x00000000000000';
  let c = load(hexToBytes(nl), 0, 1, resolve);
  await send(cpu.store(nl, 0, 1, 0, 1));
  byId.set(id, c);
  for (let k = 1; k <= depth; k++) {
    nl = '0x02' + addr.slice(2) + BigInt(id).toString(16).padStart(16, '0') + '0001';
    id = Number(await cpu.nextId());
    c = load(hexToBytes(nl), 0, 1, resolve);
    await send(cpu.store(nl, 0, 1, 0, 1));
    byId.set(id, c);
  }
  return { id, c };
}

test('postJob refuses a circuit whose worst-case check would cost too much gas, and the bound covers the real check', async () => {
  const cpuAddr = await cpu.getAddress();
  const { id, c } = await chain(40);
  const bound = await oc.leafGasBound.staticCall(cpuAddr, id);
  assert.ok(bound > 1_500_000n && bound < 5_000_000n, `bound ${bound}`);
  // a contract that tolerates at most 1.5M gas for a check refuses it; the default one accepts
  const strict = await deploy(art('Overclock'), poster, BOND, WINDOW, WINDOW, ZERO, signers[7].address, 0, BOND_BPS, 1_500_000, ZERO);
  await assert.rejects(send(strict.postJob(cpuAddr, id, '0x', '0x', 1, false)));
  const shallow = await chain(20);
  assert.ok((await oc.leafGasBound.staticCall(cpuAddr, shallow.id)) < 1_500_000n);
  await send(strict.postJob(cpuAddr, shallow.id, '0x', '0x', 1, false));
  // the real check at the deepest leaf of the deep circuit is under its bound
  const jobId = events(await send(oc.postJob(cpuAddr, id, '0x', '0x', 1, false)), 'JobPosted')[0].jobId;
  const honest = traceJob(c, { beats: 1 });
  const lieAt = 2 * 40 + 2; // the bottom NAND
  const lied = traceJob(c, { beats: 1, fault: lieAt });
  const H = new Tree(honest.leaves), C = new Tree(lied.leaves);
  await claim(jobId, operator, C.root, honest.outputs);
  const gameId = await challenge(jobId, watcher);
  const b = new Bisector(H);
  const q = await bisect(gameId, { claimant: operator, challenger: watcher }, C, (l, i, nodes) => b.choose(l, i, nodes));
  assert.equal(q, lieAt);
  const rc = await send(oc.connect(watcher).resolveLeaf(gameId, depsOf(c, q).map((pos) => ({ pos, bit: honest.leaves[pos], siblings: b.siblings(pos, q) }))));
  console.log(`    depth-40 chain: resolveLeaf used ${rc.gasUsed} gas, bound ${bound}`);
  assert.ok(rc.gasUsed < bound, `the check used ${rc.gasUsed} gas, over its bound ${bound}`);
  assert.equal((await oc.jobs(jobId)).claimant, ZERO, 'the lie was provable');
});

test('the gas bound covers the real check on every leaf of the stateful REF circuit', async () => {
  // popcount and a REF-with-state circuit: every measured check stays under the bound
  const t = traceBeat(pop, [], INPUTS);
  const bound = await oc.leafGasBound.staticCall(await cpu.getAddress(), popId);
  for (const lieAt of [10, 40, t.leaves.length - 1]) {
    const jobId = await post(INPUTS);
    const lied = t.leaves.slice();
    lied[lieAt] ^= 1;
    const H = buildTree(t.leaves), C = buildTree(lied);
    await claim(jobId, operator, C.root, t.outputs);
    const gameId = await challenge(jobId, watcher);
    const b = new Bisector(H);
    const q = await bisect(gameId, { claimant: operator, challenger: watcher }, C, (l, i, nodes) => b.choose(l, i, nodes));
    const rc = await send(oc.connect(watcher).resolveLeaf(gameId, depsOf(pop, q).map((pos) => ({ pos, bit: t.leaves[pos], siblings: b.siblings(pos, q) }))));
    assert.ok(rc.gasUsed < bound, `leaf ${lieAt}: ${rc.gasUsed} gas, bound ${bound}`);
  }
});

test('the gas bound covers the real check on a wide-REF circuit (review R-1)', async () => {
  // A sub-circuit with 2 inputs and 255 outputs, REFed 600 times by a top circuit whose last NAND
  // reads the first REF's first output and the last REF's last output (153,000 signals in all).
  // The check used to allocate one word per signal and cost about 90M gas here; it now walks the
  // netlist and keeps no per-signal memory, and every measured leaf stays under the bound.
  const addr = (await cpu.getAddress()).toLowerCase();
  const byId = new Map();
  const resolve = (a, i) => byId.get(Number(i)) ?? null;
  const u24 = (n) => n.toString(16).padStart(6, '0');
  const subNl = '0x' + ('00' + u24(2) + u24(3)).repeat(255);
  const subId = Number(await cpu.nextId());
  byId.set(subId, load(hexToBytes(subNl), 2, 255, resolve));
  await send(cpu.store(subNl, 2, 255, 0, 255));
  const R = 600;
  const ref = '02' + addr.slice(2) + BigInt(subId).toString(16).padStart(16, '0') + '02' + 'ff' + u24(2) + u24(3);
  const topNl = '0x' + ref.repeat(R) + '00' + u24(4) + u24(4 + R * 255 - 1);
  const top = load(hexToBytes(topNl), 2, 1, resolve);
  const topId = Number(await cpu.nextId());
  await send(cpu.store(topNl, 2, 1, 0, top.nGates));
  const bound = await oc.leafGasBound.staticCall(addr, topId);
  assert.ok(bound < 30_000_000n, `bound ${bound}`);
  const inputs = [1, 0];
  const t = traceBeat(top, [], inputs);
  const n = t.leaves.length;
  const lastRef = n - 1 - 255 - 259; // first leaf of the last REF's block
  const leaves = { 'top NAND': n - 1, 'last REF output': n - 2, 'NAND inside the last REF': n - 257, 'input copy inside the last REF': lastRef + 2 };
  let worst = 0n;
  for (const [what, lieAt] of Object.entries(leaves)) {
    const jobId = events(await send(oc.postJob(addr, topId, bytesToHex(pack(inputs)), '0x', 1, false)), 'JobPosted')[0].jobId;
    const lied = t.leaves.slice();
    lied[lieAt] ^= 1;
    const H = buildTree(t.leaves), C = buildTree(lied);
    await claim(jobId, operator, C.root, t.outputs);
    const gameId = await challenge(jobId, watcher);
    const b = new Bisector(H);
    const q = await bisect(gameId, { claimant: operator, challenger: watcher }, C, (l, i, nodes) => b.choose(l, i, nodes));
    assert.equal(q, lieAt);
    const rc = await send(oc.connect(watcher).resolveLeaf(gameId, depsOf(top, q).map((pos) => ({ pos, bit: t.leaves[pos], siblings: b.siblings(pos, q) }))));
    assert.equal((await oc.jobs(jobId)).claimant, ZERO, `${what}: the lie was provable`);
    assert.ok(rc.gasUsed < bound, `${what}: ${rc.gasUsed} gas, bound ${bound}`);
    if (rc.gasUsed > worst) worst = rc.gasUsed;
  }
  console.log(`    wide REFs (600 x 255 outputs): worst resolveLeaf ${worst} gas, bound ${bound}`);
});

// ------------------------------------------------------------------ forced errors (A4)

const runnerS = () => signers[5];
const commitOf = (jobId, salt) => ethersKeccak(abiCoder.encode(['uint256', 'bytes32'], [jobId, salt]));
const SALT = '0x' + '5a'.repeat(32);

// Play a full dispute on job `jobId` from `from` against the claimant's tree C; returns the Resolved event.
async function catchClaim(jobId, from, C, H, t) {
  const gameId = await challenge(jobId, from);
  const b = new Bisector(H);
  const q = await bisect(gameId, { claimant: await (async () => (await oc.jobs(jobId)).claimant)().then((a) => signers.find((x) => x.address === a)), challenger: from }, C, (l, i, nodes) => b.choose(l, i, nodes));
  const rc = await send(oc.connect(from).resolveLeaf(gameId, depsOf(pop, q).map((pos) => ({ pos, bit: t.leaves[pos], siblings: b.siblings(pos, q) }))));
  return { rc, gameId };
}

async function lie(inputs, at = 30) {
  const honest = traceBeat(pop, [], inputs);
  const lied = honest.leaves.slice();
  lied[at] ^= 1;
  return { honest, H: buildTree(honest.leaves), C: buildTree(lied) };
}

test('only the runner can commit to a forced error, and only before it claims', async () => {
  const jobId = await post(INPUTS, parseEther('1'));
  const c = commitOf(jobId, SALT);
  await assert.rejects(send(oc.connect(attacker).commitForced(jobId, c)));
  await send(oc.connect(runnerS()).commitForced(jobId, c));
  assert.equal(await oc.forcedCommit(jobId), c);
  await assert.rejects(send(oc.connect(runnerS()).commitForced(jobId, c))); // once
  const job2 = await post(INPUTS);
  const t = traceBeat(pop, [], INPUTS);
  await claim(job2, operator, buildTree(t.leaves).root, t.outputs);
  await assert.rejects(send(oc.connect(runnerS()).commitForced(job2, commitOf(job2, SALT)))); // already claimed
  assert.equal(await oc.forcedRunner(), runnerS().address);
  // an honest operator claiming a committed job is not a forced claim
  await claim(jobId, operator, buildTree(t.leaves).root, t.outputs);
  assert.equal(await oc.forcedAt(jobId), 0n);
  await warp(WINDOW + 1);
  await send(oc.finalize(jobId));
  await send(oc.finalize(job2));
});

test('a forced error is caught and paid: the catcher gets a jackpot from the pool, the runner loses nothing', async () => {
  // fill the pool with a normal cheat first
  const jobA = await post(INPUTS, parseEther('1'));
  const a = await lie(INPUTS, 35);
  await claim(jobA, attacker, a.C.root, a.honest.outputs);
  await catchClaim(jobA, accomplice, a.C, a.H, a.honest);
  const pool = await oc.jackpotPool();
  assert.ok(pool > 0n);
  // the runner forces an error
  const inputs = [1, 1, 0, 1, 0, 0, 1, 1];
  const jobId = await post(inputs, parseEther('2'));
  const f = await lie(inputs, 33);
  const B = await bondOf(jobId);
  const r0 = await bal(runnerS().address), w0 = await bal(watcher.address);
  await send(oc.connect(runnerS()).commitForced(jobId, commitOf(jobId, SALT)));
  await send(oc.connect(runnerS()).claim(jobId, f.C.root, bytesToHex(pack(f.honest.outputs)), '0x', { value: B }));
  assert.equal(await oc.forcedAt(jobId), await oc.claimCount(jobId));
  const { rc } = await catchClaim(jobId, watcher, f.C, f.H, f.honest);
  const ev = events(rc, 'ForcedCaught')[0];
  assert.equal(ev.catcher, watcher.address);
  assert.equal(ev.jackpot, BOND < pool ? BOND : pool); // at most the minimum bond, whatever the job's (review R-4)
  assert.equal(await oc.jackpotPool(), pool - ev.jackpot, 'the jackpot comes out of the watchers\' pool');
  const gasCap = parseEther('0.05'); // the dispute's transactions cost gas, nothing like a bond
  const rLoss = r0 - (await bal(runnerS().address)), wGain = (await bal(watcher.address)) - w0;
  assert.ok(rLoss >= 0n && rLoss < gasCap, `the runner lost ${rLoss}: only gas, not a bond`);
  assert.ok(wGain > ev.jackpot - gasCap && wGain < ev.jackpot, `the watcher earned the jackpot (${wGain} vs ${ev.jackpot})`);
  assert.equal((await oc.jobs(jobId)).claimant, ZERO);
  assert.equal(await oc.forcedCommit(jobId), ethersZero);
});

test('an uncaught forced error is revealed after the window and its bond refunded, with no penalty', async () => {
  const inputs = [0, 0, 1, 1, 0, 1, 0, 1];
  const jobId = await post(inputs, parseEther('1'));
  const f = await lie(inputs, 31);
  const B = await bondOf(jobId);
  const cost = (rc) => rc.gasUsed * rc.gasPrice;
  const R = runnerS();
  const r0 = await bal(R.address);
  const slashed0 = await kept();
  let gas = 0n;
  gas += cost(await send(oc.connect(R).commitForced(jobId, commitOf(jobId, SALT))));
  gas += cost(await send(oc.connect(R).claim(jobId, f.C.root, bytesToHex(pack(f.honest.outputs)), '0x', { value: B })));
  await assert.rejects(send(oc.connect(R).revealForced(jobId, SALT)), undefined, 'not before the window ends');
  await warp(WINDOW + 1);
  // after the window a stranger still cannot finalize the wrong claim: it waits for the runner
  await assert.rejects(send(oc.connect(attacker).finalize(jobId)));
  await assert.rejects(send(oc.connect(R).revealForced(jobId, '0x' + '11'.repeat(32)))); // wrong salt
  await assert.rejects(send(oc.connect(attacker).revealForced(jobId, SALT))); // not the runner
  gas += cost(await send(oc.connect(R).revealForced(jobId, SALT)));
  assert.equal(await bal(R.address), r0 - gas, 'bond refunded in full: the runner paid only gas');
  assert.equal(await kept(), slashed0, 'nothing was slashed');
  assert.equal((await oc.jobs(jobId)).claimant, ZERO, 'the wrong claim is void');
  await assert.rejects(send(oc.connect(R).revealForced(jobId, SALT)), undefined, 'once');
  // an honest operator now claims the job and is paid
  await claim(jobId, operator, f.H.root, f.honest.outputs);
  await warp(WINDOW + 1);
  await send(oc.finalize(jobId));
  assert.equal((await oc.jobs(jobId)).finalized, true);
});

test('a forced claim that is in no game and whose runner never reveals finalizes only after a second window', async () => {
  const jobId = await post(INPUTS);
  const t = traceBeat(pop, [], INPUTS);
  const R = runnerS();
  await send(oc.connect(R).commitForced(jobId, commitOf(jobId, SALT)));
  await send(oc.connect(R).claim(jobId, buildTree(t.leaves).root, bytesToHex(pack(t.outputs)), '0x', { value: await bondOf(jobId) }));
  await warp(WINDOW + 1);
  await assert.rejects(send(oc.connect(attacker).finalize(jobId)));
  await send(oc.connect(R).finalize(jobId)); // a decoy: the runner lets its honest claim through
  assert.equal((await oc.jobs(jobId)).finalized, true);
});

test('a runner with no commitment is slashed like anyone else', async () => {
  const inputs = [1, 0, 0, 0, 1, 1, 0, 1];
  const jobId = await post(inputs, parseEther('1'));
  const f = await lie(inputs, 36);
  const B = await bondOf(jobId);
  const slashed0 = await kept();
  await send(oc.connect(runnerS()).claim(jobId, f.C.root, bytesToHex(pack(f.honest.outputs)), '0x', { value: B }));
  await catchClaim(jobId, watcher, f.C, f.H, f.honest);
  assert.equal((await kept()) - slashed0, cutOf(B));
});

test('a runner contract that refuses its refund cannot keep its caught claim from settling', async () => {
  const src = { language: 'Solidity', sources: { 'R.sol': { content: `
pragma solidity ^0.8.28;
interface IOC { function commitForced(uint256, bytes32) external; function claim(uint256, bytes32, bytes calldata, bytes calldata) external payable; }
contract StubbornRunner {
    function go(IOC oc, uint256 jobId, bytes32 c, bytes32 root, bytes calldata out) external payable {
        oc.commitForced(jobId, c);
        oc.claim{value: msg.value}(jobId, root, out, "");
    }
    receive() external payable { revert("no refunds"); }
}` } }, settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'shanghai', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } };
  const r = JSON.parse(solc.compile(JSON.stringify(src))).contracts['R.sol'].StubbornRunner;
  const stub = await deploy({ abi: r.abi, bytecode: '0x' + r.evm.bytecode.object }, poster);
  const oc2 = await deploy(art('Overclock'), poster, BOND, WINDOW, WINDOW, ZERO, signers[7].address, 0, BOND_BPS, 0, await stub.getAddress());
  const inputs = [1, 0, 1, 0, 1, 1, 0, 0];
  const honest = traceBeat(pop, [], inputs), H = buildTree(honest.leaves);
  await send(oc2.postJob(await cpu.getAddress(), popId, bytesToHex(pack(inputs)), '0x', 1, false, { value: parseEther('1') }));
  const id2 = (await oc2.jobCount()) - 1n;
  const wrong = honest.outputs.slice();
  wrong[0] ^= 1; // a wrong result against a correct trace: disputeOutput proves it in one transaction
  await send(stub.go(oc2.target, id2, commitOf(id2, SALT), H.root, bytesToHex(pack(wrong)), { value: await oc2.bondFor(id2) }));
  const pos = sigPosOf(pop, 0, pop.nSignals - pop.nOut);
  const dep = [{ pos, bit: honest.leaves[pos], siblings: H.proof(pos) }];
  const b = await oc2.bondFor(id2);
  await send(oc2.connect(watcher).disputeOutput(id2, 0, dep, { value: b, gasLimit: 2_000_000 }));
  assert.equal((await oc2.jobs(id2)).claimant, ZERO, 'the caught claim settled although the runner reverts on payment');
  // the refused refund is credited to the runner (review R-2), not taken
  assert.equal(await oc2.owed(stub.target), b, 'the refused refund is owed to the runner');
});

test('the runner and watcher bots play forced errors: one is caught and paid, one is revealed and refunded', async () => {
  const mk = async (Cls, signer, name, extra = {}) => {
    const a = new Cls({ oc, signer, name, log: (e) => logs.push(e), circuits: new Map(), ...extra });
    return a;
  };
  const logs = [];
  const tick = async (...agents) => { for (const a of agents) await a.tick(); };
  const cpuAddr = await cpu.getAddress();
  // the pool must hold something to pay a jackpot from
  const seed = await post(INPUTS, parseEther('1'));
  const sl = await lie(INPUTS, 34);
  await claim(seed, attacker, sl.C.root, sl.honest.outputs);
  await catchClaim(seed, accomplice, sl.C, sl.H, sl.honest);
  assert.ok((await oc.jackpotPool()) > 0n);
  // caught
  const jobA = await post([1, 1, 1, 0, 0, 1, 0, 1], parseEther('1'));
  const runnerBot = await mk(Operator, runnerS(), 'runner', { forced: () => 36 });
  const watcherBot = await mk(Challenger, watcher, 'watcher');
  runnerBot.only = watcherBot.only = new Set([Number(jobA)]);
  const slashed0 = await oc.jackpotPool();
  await tick(runnerBot);
  assert.notEqual(await oc.forcedCommit(jobA), ethersZero, 'the runner committed first');
  assert.notEqual((await oc.jobs(jobA)).claimant, ZERO);
  // the runner re-claims the job honestly in the tick right after it is caught
  for (let i = 0; i < 12 && !logs.some((e) => e.jackpot); i++) await tick(watcherBot, runnerBot);
  const caught = logs.find((e) => e.jackpot);
  assert.ok(caught && BigInt(caught.jackpot) > 0n, 'and was paid a jackpot');
  assert.ok((await oc.jackpotPool()) < slashed0);
  assert.equal((await oc.jobs(jobA)).claimant, runnerS().address, 'the runner then claims the job honestly');
  assert.equal(await oc.forcedCommit(jobA), ethersZero);
  await warp(WINDOW + 1);
  await tick(runnerBot);
  assert.equal((await oc.jobs(jobA)).finalized, true);
  // uncaught: nobody watches, the runner reveals after the window, claims again and is paid
  const jobB = await post([0, 1, 1, 1, 0, 0, 1, 1], parseEther('1'));
  const r2 = await mk(Operator, runnerS(), 'runner', { forced: () => 36 });
  r2.only = new Set([Number(jobB)]);
  const r0 = await bal(runnerS().address);
  await tick(r2);
  await warp(WINDOW + 1);
  await tick(r2);
  assert.equal((await oc.jobs(jobB)).claimant, ZERO, 'revealed and voided');
  assert.ok(logs.some((e) => e.what === 'reveals its forced error'));
  await tick(r2);
  await warp(WINDOW + 1);
  await tick(r2);
  assert.equal((await oc.jobs(jobB)).finalized, true);
  const net = (await bal(runnerS().address)) - r0;
  assert.ok(net > parseEther('1') - parseEther('0.05') && net <= parseEther('1'), `the runner earned the fee and paid only gas (net ${net})`);
});

// ------------------------------------------------------------------ randomized solvency invariant

// Whatever sequence of posts, claims, challenges, games, timeouts, replays and finalizations
// happens, the contract holds exactly the money it owes: every open job's fee, every live
// claim's bond and every open game's challenge bond.
async function owed() {
  let sum = 0n;
  const nJobs = Number(await oc.jobCount());
  for (let i = 0; i < nJobs; i++) {
    const j = await oc.jobs(i);
    if (j.finalized || (await oc.cancelled(i))) continue; // a cancelled job's fee went back to its poster
    sum += j.fee;
    if (j.claimant !== ZERO) sum += await bondOf(i);
  }
  sum += await kept();
  for (const s of signers) sum += await oc.owed(s.address); // payouts that could not be pushed
  const nGames = Number(await oc.gameCount());
  for (let g = 0; g < nGames; g++) { const gm = await oc.games(g); if (Number(gm.level) !== 255) sum += await oc.gameBond(g); }
  return sum;
}

function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

for (const seed of [1, 2, 3]) {
  test(`solvency invariant holds over a random run (seed ${seed})`, async () => {
    const rand = rng(seed);
    const pick = (a) => a[Math.floor(rand() * a.length)];
    const players = signers.slice(0, 5);
    const jobs = []; // { jobId, inputs, honest, claim: { who, leaves, tree, outputs } | null }
    const closed = []; // [gameId, deps] of settled games, for replays
    const parked = []; // games left open mid-bisection
    // owed() counts every job and game ever made on this contract, so it starts from what earlier tests left
    const base = (await bal(oc.target)) - (await owed());
    const check = async (what) => assert.equal((await bal(oc.target)) - (await owed()), base, `after ${what}`);
    for (let step = 0; step < 30; step++) {
      const open = jobs.filter((j) => j.claim);
      const r = rand();
      if (r < 0.2 || jobs.length === 0) {
        const inputs = [...Array(8)].map(() => (rand() < 0.5 ? 1 : 0));
        const jobId = await post(inputs, BigInt(Math.floor(rand() * 5)) * parseEther('0.1'), pick(players));
        jobs.push({ jobId, inputs, honest: traceBeat(pop, [], inputs), claim: null });
        await check('post');
      } else if (r < 0.4) {
        const j = jobs.find((x) => !x.claim && !x.done);
        if (!j) continue;
        const leaves = j.honest.leaves.slice(), outputs = j.honest.outputs.slice();
        const kind = rand();
        if (kind < 0.35) leaves[2 + 8 + Math.floor(rand() * 50)] ^= 1; // lie in the trace
        else if (kind < 0.55) outputs[Math.floor(rand() * 4)] ^= 1; // lie in the result
        // a quarter of the claims come from the runner under a forced-error commitment (a lie or a decoy)
        const forced = rand() < 0.25 && (await oc.forcedCommit(j.jobId)) === ethersZero;
        const who = forced ? runnerS() : pick(players);
        const salt = '0x' + BigInt(j.jobId).toString(16).padStart(64, '0');
        if (forced) await send(oc.connect(who).commitForced(j.jobId, commitOf(j.jobId, salt)));
        await claim(j.jobId, who, buildTree(leaves).root, outputs);
        j.claim = { who, leaves, tree: buildTree(leaves), outputs, forced, salt };
        await check('claim');
      } else if (r < 0.65 && open.length) {
        const j = pick(open);
        const s = await oc.jobs(j.jobId);
        if (s.finalized) continue; // games run in parallel, so an open one doesn't stop another
        const challenger = pick(players);
        // the challenger plays from the honest trace; if the claim is honest it plays a made-up one
        let mine = j.honest.leaves;
        if (buildTree(mine).root === j.claim.tree.root) {
          mine = mine.slice();
          mine[2 + 8 + Math.floor(rand() * 50)] ^= 1;
        }
        let gameId;
        try { gameId = await challenge(j.jobId, challenger); } catch { continue; } // window over
        await check('challenge');
        if (rand() < 0.4) { // a second watcher opens its own game on the same claim and waits
          parked.push(await challenge(j.jobId, pick(players)));
          await check('parallel challenge');
        }
        if (rand() < 0.2) { // someone walks away mid-game
          await warp(WINDOW + 1);
          await send(oc.timeout(gameId));
        } else if (rand() < 0.25) { // left open: a later game may overturn the claim and make it stale
          parked.push(gameId);
        } else {
          const b = new Bisector(new Tree(mine));
          const q = await bisect(gameId, { claimant: j.claim.who, challenger }, j.claim.tree, (l, i, nodes) => b.choose(l, i, nodes));
          const deps = depsOf(pop, q).map((pos) => ({ pos, bit: mine[pos], siblings: b.siblings(pos, q) }));
          await send(oc.resolveLeaf(gameId, deps));
          closed.push([gameId, deps]);
        }
        const after = await oc.jobs(j.jobId);
        if (after.claimant === ZERO) j.claim = null;
        await check('game');
      } else if (r < 0.75 && open.length) {
        const j = pick(open);
        const s = await oc.jobs(j.jobId);
        if (s.openGames > 0n || s.finalized) continue;
        const k = Math.floor(rand() * 4);
        const pos = sigPosOf(pop, 0, pop.nSignals - pop.nOut + k);
        try {
          await send(oc.connect(pick(players)).disputeOutput(j.jobId, k, [{ pos, bit: j.claim.leaves[pos], siblings: j.claim.tree.proof(pos) }], { value: await bondOf(j.jobId), gasLimit: 2_000_000 }));
        } catch { continue; } // window over
        if ((await oc.jobs(j.jobId)).claimant === ZERO) j.claim = null;
        await check('disputeOutput');
      } else if (r < 0.8 && parked.length) {
        // close a parked game: a stale one refunds at once, a live one waits out its deadline
        const gameId = parked.splice(Math.floor(rand() * parked.length), 1)[0];
        const g = await oc.games(gameId);
        if (Number(g.level) === 255) continue;
        if ((await oc.gameClaim(gameId)) === (await oc.claimCount(g.jobId))) await warp(WINDOW + 1);
        await send(oc.timeout(gameId));
        for (const j of jobs) if (j.claim && (await oc.jobs(j.jobId)).claimant === ZERO) j.claim = null;
        await check('timeout of a parked game');
      } else if (r < 0.85 && closed.length) {
        const [gameId, deps] = pick(closed);
        try { await send(oc.connect(pick(players)).resolveLeaf(gameId, rand() < 0.5 ? deps : [])); } catch {}
        for (const j of jobs) if (j.claim && (await oc.jobs(j.jobId)).claimant === ZERO) j.claim = null;
        await check('replayed resolveLeaf');
      } else if (open.length) {
        await warp(WINDOW + 1);
        for (const j of open) {
          const s = await oc.jobs(j.jobId);
          if (s.openGames > 0n || s.finalized) continue;
          if (j.claim.forced && rand() < 0.5) {
            // the runner owns up to the claim, true or not: it is voided and the bond comes back
            await send(oc.connect(runnerS()).revealForced(j.jobId, j.claim.salt));
            j.claim = null;
            await check('revealForced');
            continue;
          }
          await send(oc.connect(j.claim.forced ? runnerS() : signers[0]).finalize(j.jobId));
          j.claim = null;
          j.done = true;
          await check('finalize');
        }
      }
    }
  });
}
