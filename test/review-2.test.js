// Pre-mainnet security re-review (27 Nov 2026). Each finding's proof of concept states what should
// hold, so it FAILS while the finding is open (the style of test/review-opus.test.js before its fixes).
// See docs/review-2.md.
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
  oc = await deploy(art('Overclock'), poster, BOND, WINDOW, WINDOW, ZERO, signers[7].address, 0, BOND_BPS, 0, runner.address);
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

// ------------------------------------------------------------------ N-1 (Medium)

// Fixed: _latchD keeps the same last-target cache as _bitAt, and a REF record counts twice in the bound
// (measured: a REF record costs about 3,000 gas over the three walks of a NAND check, not 2,430). The
// PoC circuit is now refused; the largest circuit of the same shape the contract accepts is proven
// within its bound and within 30M gas, on its state leaf and on a NAND that reads the last REF.

const refTo = (addr, id) => '02' + addr.slice(2) + BigInt(id).toString(16).padStart(16, '0') + '00' + '01'; // no inputs, one output
const nandOf = (a, b) => '00' + u24(a) + u24(b);
const latchOf = (d) => '01' + u24(d);
const byId = new Map();
const resolveId = (a, i) => byId.get(Number(i)) ?? null;
async function putCircuit(body, nIn = 0, nOut = 1) {
  const c = load(hexToBytes('0x' + body), nIn, nOut, resolveId);
  const id = Number(await cpu.nextId());
  byId.set(id, c);
  await send(cpu.store('0x' + body, nIn, nOut, c.nState, c.nGates, { gasLimit: 390_000_000 }));
  return id;
}

// Post circuit `id` on `on`, claim it with leaf pick(n, c) flipped, play the game down to that leaf and
// prove it; returns the check's gas, its bound and whether it fits in `cap` gas.
async function proveLie(on, id, pick, cap = 30_000_000) {
  const addr = (await cpu.getAddress()).toLowerCase(), c = byId.get(id);
  const bound = await on.leafGasBound.staticCall(addr, id);
  const state = new Array(c.nState).fill(0);
  const jobId = events(await send(on.connect(poster).postJob(addr, id, '0x', bytesToHex(pack(state)), 1, false, { gasLimit: 390_000_000 })), 'JobPosted')[0].jobId;
  const honest = traceJob(c, { state, beats: 1 });
  const q = pick(honest.leaves.length, c);
  const lied = traceJob(c, { state, beats: 1, fault: q });
  const H = new Tree(honest.leaves), C = new Tree(lied.leaves);
  const B = await on.bondFor(jobId);
  await send(on.connect(copier).claim(jobId, C.root, bytesToHex(pack(lied.outputs)), bytesToHex(pack(lied.newState)), { value: B }));
  const gameId = events(await send(on.connect(watcher).challenge(jobId, { value: B })), 'Challenged')[0].gameId;
  const b = new Bisector(H);
  let level = C.depth, index = 0;
  while (level > 0) {
    const nodes = revealNodes(C, level, index);
    await send(on.connect(copier).reveal16(gameId, nodes));
    const which = b.choose(level, index, nodes);
    await send(on.connect(watcher).pick16(gameId, which));
    index = index * 2 ** span(level) + which;
    level -= span(level);
  }
  assert.equal(index, q);
  const deps = depsOf(c, q).map((pos) => ({ pos, bit: honest.leaves[pos], siblings: b.siblings(pos, q) }));
  // one try with `cap` gas: if it fits, its gasUsed is the check's real cost
  const rc = await send(on.connect(watcher).resolveLeaf(gameId, deps, { gasLimit: cap }));
  assert.equal(rc.status, 1, `the check did not fit in ${cap} gas`);
  assert.equal((await on.jobs(jobId)).claimant, ZERO, 'the lie was proven');
  return { used: rc.gasUsed, bound, fits: true };
}
const lastLeaf = (n) => n - 1;

test('N-1: every circuit postJob accepts can be proven wrong within its leafGasBound and within 30M gas (R-1, state leaves)', async () => {
  const addr = (await cpu.getAddress()).toLowerCase();
  const sub = await putCircuit(nandOf(0, 1)); // one NAND of the two constants
  // the PoC circuit: 11,000 REFs to the one-NAND sub-circuit, then a LATCH of the last one. Its check
  // costs 32.9M gas; postJob now refuses it
  const R = 11000;
  const poc = await putCircuit(refTo(addr, sub).repeat(R) + latchOf(2 + R - 1));
  await send(oc.leafGasBound(addr, poc, { gasLimit: 390_000_000 })); // memoizes the sizes, so the calls below are quick
  const pocBound = await oc.leafGasBound.staticCall(addr, poc);
  console.log(`    N-1: the PoC circuit's leafGasBound is now ${pocBound} (maxLeafGas ${await oc.maxLeafGas()})`);
  assert.ok(pocBound > await oc.maxLeafGas());
  await assert.rejects(oc.connect(poster).postJob.staticCall(addr, poc, '0x', '0x00', 1, false, { gasLimit: 390_000_000 }), /check too costly/);
  // the largest circuit of the same shape that is accepted, with both a state leaf and a NAND of the
  // last REF's output (three full walks): each check is under its bound and fits in 30M gas
  const A = 7000;
  const big = await putCircuit(refTo(addr, sub).repeat(A) + latchOf(2 + A - 1) + nandOf(2 + A - 1, 2 + A - 1));
  for (const [what, pick] of [['state leaf', lastLeaf], ['last NAND', (n) => n - 2]]) {
    const { used, bound, fits } = await proveLie(oc, big, pick);
    console.log(`    N-1: ${A} REFs, ${what}: resolveLeaf costs ${used} gas (${Number(used * 100n / bound)}% of its bound ${bound}); proven within 30M: ${fits}`);
    assert.ok(bound <= 30_000_000n, `bound ${bound}`);
    assert.ok(used <= bound, `the check costs ${used} gas, over its bound ${bound}`);
    assert.ok(fits, 'a wrong claim on an accepted circuit could not be proven within 30M gas');
  }
});

test('N-1: adversarial shapes stay well under the gas bound (REF runs, target misses, LATCH runs, nesting)', async () => {
  // Each shape is a long run of one kind of record, then the leaf whose check walks all of it: a state
  // leaf (_latchD and _sigPosNl) or a NAND of the last signal (_bitAt and two _sigPosNl). The bound must
  // hold with a margin: every shape measured at most 90% of it (about 76% for the worst today).
  const wide = await deploy(art('Overclock'), poster, BOND, WINDOW, WINDOW, ZERO, signers[7].address, 0, BOND_BPS, 200_000_000, ZERO);
  const addr = (await cpu.getAddress()).toLowerCase(), ref = (id) => refTo(addr, id);
  const s1 = await putCircuit(nandOf(0, 1)), s2 = await putCircuit(nandOf(1, 1));
  const sl = await putCircuit(latchOf(2)); // one LATCH of itself: one state bit
  const R = 800, N = 3 * R, D = 100;
  const one = ref(s1).repeat(R), alt = (ref(s1) + ref(s2)).repeat(R / 2);
  const subs = [];
  for (let i = 0; i < D; i++) subs.push(await putCircuit(nandOf(0, 1) + nandOf(2, 2).repeat(i % 3)));
  const many = subs.map(ref).join('');
  const R1 = 100, mid = await putCircuit(ref(s1).repeat(R1) + latchOf(2 + R1 - 1));
  const tail = (n) => latchOf(2 + n - 1) + nandOf(2 + n - 1, 2 + n - 1); // a state leaf, then a NAND, of the last signal
  const shapes = [
    [`${R} REFs to one target`, await putCircuit(one + tail(R))],
    [`${R} REFs, every one a target miss`, await putCircuit(alt + tail(R))],
    [`${D} REFs to distinct targets`, await putCircuit(many + tail(D))],
    [`${R} REFs to a one-LATCH circuit`, await putCircuit(ref(sl).repeat(R) + tail(R))],
    [`${N} NANDs`, await putCircuit(nandOf(0, 1).repeat(N) + tail(N))],
    [`${N} LATCHes`, await putCircuit(latchOf(0).repeat(N) + tail(N))],
    [`10 REFs to (${R1} REFs, a LATCH)`, await putCircuit(ref(mid).repeat(10) + tail(10))],
  ];
  let worst = 0;
  for (const [what, id] of shapes) {
    const c = byId.get(id);
    // the tail's NAND, the tail's LATCH (its state leaf), and for a state-holding body its first state bit
    const picks = [['NAND', (n) => n - 1 - c.nState], ['state leaf', lastLeaf]];
    if (c.nState > 1) picks.push(['last state bit of the body', (n) => n - 2]);
    for (const [leaf, pick] of picks) {
      const { used, bound } = await proveLie(wide, id, pick, 100_000_000);
      const pct = Number(used * 1000n / bound) / 10;
      console.log(`    N-1: ${what}, ${leaf}: ${used} / ${bound} gas (${pct}%)`);
      assert.ok(used * 10n <= bound * 9n, `${what}, ${leaf}: ${used} gas is over 90% of the bound ${bound}`);
      if (pct > worst) worst = pct;
    }
  }
  console.log(`    N-1: worst shape ${worst}% of its bound`);
});

// ------------------------------------------------------------------ N-2 (Low, privileged)

test('N-2: the forced-error runner cannot copy a committed operator\'s claim and keep it: R-10 takes over forced claims too', async () => {
  const fee = parseEther('5');
  const jobId = await post(INPUTS, fee);
  const t = traceBeat(pop, [], INPUTS), root = new Tree(t.leaves).root, out = bytesToHex(pack(t.outputs));
  const B = await oc.bondFor(jobId);
  // the honest operator commits to its claim a block ahead, exactly as R-10 asks
  await send(oc.connect(operator).commitClaim(await oc.claimCommitment(jobId, operator.address, root, out, '0x')));
  // the runner sees the operator's claim transaction and gets two transactions in first: a forced
  // commitment (any salt; it never has to reveal) and a copy of the claim
  const r0 = await bal(runner.address);
  let gas = cost(await send(oc.connect(runner).commitForced(jobId, commitOf(jobId, SALT))));
  gas += cost(await send(oc.connect(runner).claim(jobId, root, out, '0x', { value: B })));
  // the operator's claim lands: it takes over the copy, as it does for any other copier, and the claim
  // stops being a forced one
  let tookOver = false;
  try { tookOver = (await send(oc.connect(operator).claim(jobId, root, out, '0x', { value: B, gasLimit: 1_000_000 }))).status === 1; } catch {}
  assert.equal(await oc.forcedAt(jobId), 0n);
  // the runner can't reveal, and the claim finalizes after one window, for the operator
  await assert.rejects(oc.connect(runner).revealForced.staticCall(jobId, SALT));
  await warp(WINDOW + 1);
  const o0 = await bal(operator.address);
  gas += cost(await send(oc.connect(runner).finalize(jobId)));
  const gained = (await bal(runner.address)) + gas - r0;
  console.log(`    N-2: operator takeover ${tookOver ? 'worked' : 'was refused'}; the runner gained ${gained} wei; the operator was paid ${(await bal(operator.address)) - o0} wei`);
  assert.ok(tookOver, 'the committed operator could not take over the runner\'s copy of its claim');
  assert.equal(gained, 0n, 'the runner was paid for a claim it copied');
  assert.equal((await bal(operator.address)) - o0, B + fee, 'the operator was paid its bond and the fee');
});

// ------------------------------------------------------------------ N-3 (Low)

test('N-3: the shipped operator commits to its claim a block ahead, so a copied claim can be taken over (R-10)', async () => {
  const jobId = await post(INPUTS, parseEther('1'));
  const op = new Operator({ oc, signer: operator, name: 'operator' });
  op.only = new Set([Number(jobId)]);
  await op.tick();
  const j = await oc.jobs(jobId);
  assert.equal(j.claimant, operator.address, 'the operator claimed');
  const commitment = await oc.claimCommitment(jobId, operator.address, j.traceRoot, j.outputs, j.newState);
  const at = await oc.claimCommits(commitment);
  console.log(`    N-3: claim in block ${j.claimBlock}, commitment block ${at} (0 = none)`);
  assert.ok(at !== 0n && at < j.claimBlock, 'the operator claimed without a commitment, so anyone who copies its claim transaction keeps the fee');
});

// An operator whose transactions a copier sees first: before the operator's `fn` transaction, the copier
// sends the same call itself (from: the copier, same arguments and bond).
function frontRun(op, fn) {
  const orig = op.send.bind(op);
  let done = false;
  op.send = async (what, f, ...args) => {
    if (f === fn && !done) {
      done = true;
      const value = args.at(-1)?.value !== undefined ? args.at(-1) : {};
      const plain = args.at(-1)?.value !== undefined ? args.slice(0, -1) : args;
      await send(oc.connect(copier)[fn](...plain, value));
    }
    return orig(what, f, ...args);
  };
}

test('N-3: the shipped operator takes over a copy of its claim that got in first, and the copier gets no fee', async () => {
  const fee = parseEther('1');
  const jobId = await post(INPUTS, fee);
  const op = new Operator({ oc, signer: operator, name: 'operator' });
  op.only = new Set([Number(jobId)]);
  frontRun(op, 'claim');
  const c0 = await bal(copier.address);
  await op.tick();
  const j = await oc.jobs(jobId);
  assert.equal(j.claimant, operator.address, 'the operator took its claim over');
  assert.equal(await bal(copier.address) > c0 - parseEther('0.01'), true, 'the copier got its bond back');
  await warp(WINDOW + 1);
  const o0 = await bal(operator.address);
  await op.tick(); // finalizes
  assert.ok((await oc.jobs(jobId)).finalized);
  assert.ok((await bal(operator.address)) > o0 + fee - parseEther('0.1'), 'the operator was paid the fee');
  assert.ok((await bal(copier.address)) < c0, 'the copier was paid nothing');
});

test('N-3 / I-2: a copied commitClaim does not stop the shipped operator: an existing commitment counts', async () => {
  const jobId = await post(INPUTS, parseEther('1'));
  const op = new Operator({ oc, signer: operator, name: 'operator' });
  op.only = new Set([Number(jobId)]);
  frontRun(op, 'commitClaim');
  await op.tick();
  const j = await oc.jobs(jobId);
  assert.equal(j.claimant, operator.address, 'the operator claimed');
  const at = await oc.claimCommits(await oc.claimCommitment(jobId, operator.address, j.traceRoot, j.outputs, j.newState));
  assert.ok(at !== 0n && at < j.claimBlock);
});

// ------------------------------------------------------------------ N-4 (Low)

test('N-4: the fee of a Machine.advance job nobody claims goes back to the user who paid it, after CANCEL_WINDOWS (R-7)', async () => {
  // a finalized job to start the machine from
  // Machine.advance posts no inputs, so the machine is a 0-input circuit: one LATCH that holds its value
  const nl = '0x01' + u24(2), c = load(hexToBytes(nl), 0, 1);
  const cid = Number(await cpu.nextId());
  await send(cpu.store(nl, 0, 1, 1, 1));
  const start = events(await send(oc.connect(poster).postJob(cpu.target, cid, '0x', '0x01', 1, false)), 'JobPosted')[0].jobId;
  const t = traceBeat(c, [1], []);
  await send(oc.connect(operator).claim(start, new Tree(t.leaves).root, bytesToHex(pack(t.outputs)), bytesToHex(pack(t.newState)), { value: await oc.bondFor(start) }));
  await warp(WINDOW + 1);
  await send(oc.finalize(start));
  const machine = await deploy(art('Machine'), poster, oc.target, start, 1);
  // a user pays 2 OKB to advance the machine; the job's poster is the Machine contract
  const user = signers[6];
  const fee = parseEther('2');
  const rc = await send(machine.connect(user).advance(1, { value: fee }));
  const jobId = rc.logs.map((l) => { try { return oc.interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === 'JobPosted').args.jobId;
  assert.equal((await oc.jobs(jobId)).poster, machine.target);
  // too soon: Overclock's own CANCEL_WINDOWS rule still holds
  await assert.rejects(machine.connect(user).cancel(jobId, { gasLimit: 500_000 }).then((t) => t.wait()));
  await warp(Number(await oc.CANCEL_WINDOWS()) * WINDOW + 1);
  // Overclock's cancel is poster-only (the Machine), and only the user who paid can cancel through the Machine
  for (const s of [poster, operator]) {
    await assert.rejects(oc.connect(s).cancel(jobId, { gasLimit: 500_000 }).then((t) => t.wait()));
    await assert.rejects(machine.connect(s).cancel(jobId, { gasLimit: 500_000 }).then((t) => t.wait()));
  }
  const b0 = await bal(user.address);
  const crc = await send(machine.connect(user).cancel(jobId));
  const back = (await bal(user.address)) + cost(crc) - b0;
  console.log(`    N-4: the user cancelled through the Machine and got ${back} wei back; Machine holds ${await bal(machine.target)} wei`);
  assert.equal(back, fee, 'the user got the fee back');
  assert.equal(await bal(machine.target), 0n);
  assert.ok(await oc.cancelled(jobId));
  await assert.rejects(machine.connect(user).cancel(jobId, { gasLimit: 500_000 }).then((t) => t.wait()), 'a second cancel is refused');
  // nobody else can pay the Machine
  await assert.rejects(user.sendTransaction({ to: machine.target, value: 1n, gasLimit: 100_000 }).then((t) => t.wait()));
});
