// Pre-mainnet security re-review (27 Nov 2026). Each finding's proof of concept states what should
// hold, so it FAILS while the finding is open (the style of test/review-opus.test.js before its fixes).
// Tests marked "verify:" are checks of earlier fixes that pass. See docs/review-2.md.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ganache from 'ganache';
import { BrowserProvider, ContractFactory, parseEther, keccak256 as ethersKeccak, AbiCoder } from 'ethers';
import { load, pack, hexToBytes, bytesToHex } from '../src/tap02.js';
import { traceBeat, traceJob, Tree } from '../src/trace.js';
import { depsOf, Bisector, revealNodes, span } from '../src/game.js';
import { Operator } from '../src/agents.js';

const abiCoder = AbiCoder.defaultAbiCoder();
const vectors = JSON.parse(readFileSync(new URL('../vendor-tap02/vectors.json', import.meta.url)));
const art = (n) => JSON.parse(readFileSync(new URL(`../build/${n}.json`, import.meta.url)));
const BOND = parseEther('1');
const BOND_BPS = 10000n;
const WINDOW = 3600;
const ZERO = '0x0000000000000000000000000000000000000000';
const SALT = '0x' + '5a'.repeat(32);
const commitOf = (jobId, salt) => ethersKeccak(abiCoder.encode(['uint256', 'bytes32'], [jobId, salt]));
const u24 = (n) => n.toString(16).padStart(6, '0');

let provider, signers, cpu, oc, popId, pop;
let poster, operator, watcher, runner, copier;

async function deploy(a, signer, ...args) {
  const ct = await new ContractFactory(a.abi, a.bytecode, signer).deploy(...args);
  await ct.waitForDeployment();
  return ct;
}
const events = (rc, name) => rc.logs.map((l) => { try { return oc.interface.parseLog(l); } catch { return null; } }).filter((e) => e?.name === name).map((e) => e.args);
const send = async (p) => (await p).wait();
const bal = (a) => provider.getBalance(a);
const warp = async (s) => { await provider.send('evm_increaseTime', [s]); await provider.send('evm_mine', []); };
const cost = (rc) => rc.gasUsed * rc.gasPrice;

before(async () => {
  provider = new BrowserProvider(ganache.provider({
    logging: { quiet: true }, chain: { hardfork: 'shanghai' },
    miner: { blockGasLimit: 400_000_000, callGasLimit: 400_000_000 },
    wallet: { totalAccounts: 8, defaultBalance: 100000 },
  }), undefined, { cacheTimeout: -1 });
  signers = await Promise.all([...Array(8).keys()].map((i) => provider.getSigner(i)));
  [, copier, poster, operator, watcher, runner] = signers;
  cpu = await deploy(art('MockProcessor'), poster);
  oc = await deploy(art('Overclock'), poster, BOND, WINDOW, ZERO, signers[7].address, 0, BOND_BPS, 0, runner.address);
  const v = vectors.valid.find((x) => x.name === 'popcount8_3151');
  pop = load(hexToBytes(v.netlist), v.nIn, v.nOut);
  popId = Number(await cpu.nextId());
  await send(cpu.store(v.netlist, v.nIn, v.nOut, pop.nState, pop.nGates));
});

const INPUTS = [1, 0, 1, 1, 0, 1, 1, 1];
async function post(inputs, fee = 0n, from = poster) {
  const rc = await send(oc.connect(from).postJob(await cpu.getAddress(), popId, bytesToHex(pack(inputs)), '0x', 1, false, { value: fee }));
  return events(rc, 'JobPosted')[0].jobId;
}

async function bisect(gameId, claimant, challenger, C, chooser) {
  let level = C.depth, index = 0;
  while (level > 0) {
    const nodes = revealNodes(C, level, index);
    await send(oc.connect(claimant).reveal16(gameId, nodes));
    const which = chooser.choose(level, index, nodes);
    await send(oc.connect(challenger).pick16(gameId, which));
    index = index * 2 ** span(level) + which;
    level -= span(level);
  }
  return index;
}

// ------------------------------------------------------------------ N-1 (Low, privileged)

test('N-1: the forced-error runner cannot copy a committed operator\'s claim and keep it (R-10 takeover is refused for forced claims)', async () => {
  const fee = parseEther('5');
  const jobId = await post(INPUTS, fee);
  const t = traceBeat(pop, [], INPUTS), root = new Tree(t.leaves).root, out = bytesToHex(pack(t.outputs));
  const B = await oc.bondFor(jobId);
  // the honest operator commits to its claim a block ahead, exactly as R-10 asks
  await send(oc.connect(operator).commitClaim(await oc.claimCommitment(jobId, operator.address, root, out, '0x')));
  // the runner sees the operator's claim transaction and gets two transactions in first: a forced
  // commitment (any salt; it never has to reveal) and a copy of the claim
  await send(oc.connect(runner).commitForced(jobId, commitOf(jobId, SALT)));
  await send(oc.connect(runner).claim(jobId, root, out, '0x', { value: B }));
  // the operator's claim lands: it should take over the copy, as it does for any other copier
  let tookOver = false;
  try { tookOver = (await send(oc.connect(operator).claim(jobId, root, out, '0x', { value: B, gasLimit: 1_000_000 }))).status === 1; } catch {}
  // the copy is a correct claim, so no watcher can win against it; the runner finalizes it after ONE window
  // (finalize waits a second window only for others) and is paid the fee
  await warp(WINDOW + 1);
  const b0 = await bal(runner.address);
  const rc = await send(oc.connect(runner).finalize(jobId));
  const gained = (await bal(runner.address)) + cost(rc) - b0 - B;
  console.log(`    N-1: operator takeover ${tookOver ? 'worked' : 'was refused'}; runner finalized after one window and kept ${gained} wei of fee`);
  assert.ok(tookOver, 'the committed operator could not take over the runner\'s copy of its claim');
  assert.equal(gained, 0n, 'the runner was paid the fee for a claim it copied');
});

// ------------------------------------------------------------------ N-2 (Low)

test('N-2: the shipped operator commits to its claim a block ahead, so a copied claim can be taken over (R-10)', async () => {
  const jobId = await post(INPUTS, parseEther('1'));
  const op = new Operator({ oc, signer: operator, name: 'operator' });
  op.only = new Set([Number(jobId)]);
  await op.tick();
  const j = await oc.jobs(jobId);
  assert.equal(j.claimant, operator.address, 'the operator claimed');
  const commitment = await oc.claimCommitment(jobId, operator.address, j.traceRoot, j.outputs, j.newState);
  const at = await oc.claimCommits(commitment);
  console.log(`    N-2: claim in block ${j.claimBlock}, commitment block ${at} (0 = none)`);
  assert.ok(at !== 0n && at < j.claimBlock, 'the operator claimed without a commitment, so anyone who copies its claim transaction keeps the fee');
});

// ------------------------------------------------------------------ N-3 (Low)

test('N-3: the fee of a Machine.advance job nobody claims can be recovered after CANCEL_WINDOWS (R-7)', async () => {
  // a finalized job to start the machine from
  const start = await post(INPUTS);
  const t = traceBeat(pop, [], INPUTS);
  await send(oc.connect(operator).claim(start, new Tree(t.leaves).root, bytesToHex(pack(t.outputs)), '0x', { value: await oc.bondFor(start) }));
  await warp(WINDOW + 1);
  await send(oc.finalize(start));
  const machine = await deploy(art('Machine'), poster, oc.target, start, 1);
  // a user pays 2 OKB to advance the machine; the job's poster is the Machine contract
  const user = signers[6];
  const fee = parseEther('2');
  const rc = await send(machine.connect(user).advance(1, { value: fee }));
  const jobId = rc.logs.map((l) => { try { return oc.interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === 'JobPosted').args.jobId;
  assert.equal((await oc.jobs(jobId)).poster, machine.target);
  await warp(Number(await oc.CANCEL_WINDOWS()) * WINDOW + 1);
  // cancel is poster-only, and Machine has no cancel, no withdraw and no receive: nobody can get the fee out
  let recovered = false;
  for (const s of [user, poster, operator]) {
    try { if ((await send(oc.connect(s).cancel(jobId, { gasLimit: 500_000 }))).status === 1) recovered = true; } catch {}
  }
  const hasCancel = machine.interface.fragments.some((f) => f.type === 'function' && f.name === 'cancel');
  console.log(`    N-3: Machine has cancel(): ${hasCancel}; fee recovered by anyone: ${recovered}; the contract still holds the ${fee} wei fee`);
  assert.ok(recovered, 'the fee of an unclaimed Machine.advance job is locked in Overclock forever');
});

// ------------------------------------------------------------------ verify R-1 on a shape the calibration tests do not cover

test('verify R-1: the bound covers the state-leaf check (_latchD) behind thousands of REFs to one sub-circuit', async () => {
  // _latchD re-reads a REF target's memoized sizes on every REF record (no last-target cache, unlike
  // _bitAt and _sigPosNl), so one REF target, repeated, is its cheapest-to-bound, costliest-to-run shape.
  const addr = (await cpu.getAddress()).toLowerCase();
  const byId = new Map();
  const resolve = (a, i) => byId.get(Number(i)) ?? null;
  const subNl = '0x00' + u24(0) + u24(1); // one NAND of the two constants
  const subId = Number(await cpu.nextId());
  byId.set(subId, load(hexToBytes(subNl), 0, 1, resolve));
  await send(cpu.store(subNl, 0, 1, 0, 1));
  const R = 3000;
  const ref = '02' + addr.slice(2) + BigInt(subId).toString(16).padStart(16, '0') + '00' + '01';
  const topNl = '0x' + ref.repeat(R) + '01' + u24(2 + R - 1); // a LATCH of the last REF's output
  const top = load(hexToBytes(topNl), 0, 1, resolve);
  const topId = Number(await cpu.nextId());
  await send(cpu.store(topNl, 0, 1, 1, R + 1, { gasLimit: 390_000_000 }));
  const bound = await oc.leafGasBound.staticCall(addr, topId);
  const jobId = events(await send(oc.connect(poster).postJob(addr, topId, '0x', '0x00', 1, false, { gasLimit: 100_000_000 })), 'JobPosted')[0].jobId;
  const honest = traceJob(top, { state: [0], beats: 1 });
  const q = honest.leaves.length - 1; // the state leaf
  const lied = traceJob(top, { state: [0], beats: 1, fault: q });
  const H = new Tree(honest.leaves), C = new Tree(lied.leaves);
  const B = await oc.bondFor(jobId);
  await send(oc.connect(copier).claim(jobId, C.root, bytesToHex(pack(lied.outputs)), bytesToHex(pack(lied.newState)), { value: B }));
  const gameId = events(await send(oc.connect(watcher).challenge(jobId, { value: B })), 'Challenged')[0].gameId;
  const b = new Bisector(H);
  assert.equal(await bisect(gameId, copier, watcher, C, b), q);
  const deps = depsOf(top, q).map((pos) => ({ pos, bit: honest.leaves[pos], siblings: b.siblings(pos, q) }));
  const rc = await send(oc.connect(watcher).resolveLeaf(gameId, deps, { gasLimit: 30_000_000 }));
  console.log(`    verify R-1: ${R} REFs then a LATCH, state leaf: resolveLeaf ${rc.gasUsed} gas, bound ${bound} (${Number(rc.gasUsed * 100n / bound)}%)`);
  assert.equal((await oc.jobs(jobId)).claimant, ZERO, 'the lie was proven');
  assert.ok(rc.gasUsed < bound, `${rc.gasUsed} over the bound ${bound}`);
});
