// Pre-mainnet adversarial review (22 Nov 2026): each finding's proof of concept, turned into a
// regression test once the finding was fixed. Each test states what should hold. See
// docs/review-opus.md for severity and the fix.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import solc from 'solc';
import ganache from 'ganache';
import { BrowserProvider, ContractFactory, parseEther, keccak256 as ethersKeccak, AbiCoder } from 'ethers';
import { load, pack, hexToBytes, bytesToHex } from '../src/tap02.js';
import { traceBeat, traceJob, buildTree, Tree } from '../src/trace.js';
import { depsOf, sigPosOf, Bisector, revealNodes, span } from '../src/game.js';

const abiCoder = AbiCoder.defaultAbiCoder();
const vectors = JSON.parse(readFileSync(new URL('../vendor-tap02/vectors.json', import.meta.url)));
const art = (n) => JSON.parse(readFileSync(new URL(`../build/${n}.json`, import.meta.url)));
const BOND = parseEther('1');
const BOND_BPS = 10000n; // bond = minimum + 100% of the fee, as on the testnet deployment
const WINDOW = 3600;
const ZERO = '0x0000000000000000000000000000000000000000';
const BLOCK = 30_000_000; // DEFAULT_MAX_LEAF_GAS, "under any block limit we know of"
const SALT = '0x' + '5a'.repeat(32);
const commitOf = (jobId, salt) => ethersKeccak(abiCoder.encode(['uint256', 'bytes32'], [jobId, salt]));

let provider, signers, cpu, oc, popId, pop;
let attacker, accomplice, poster, operator, watcher, runner;

async function deploy(a, signer, ...args) {
  const ct = await new ContractFactory(a.abi, a.bytecode, signer).deploy(...args);
  await ct.waitForDeployment();
  return ct;
}
const compile = (name, content) => {
  const src = { language: 'Solidity', sources: { 'R.sol': { content } }, settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'shanghai', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } };
  const r = JSON.parse(solc.compile(JSON.stringify(src))).contracts['R.sol'][name];
  return { abi: r.abi, bytecode: '0x' + r.evm.bytecode.object };
};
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
  [attacker, accomplice, poster, operator, watcher, runner] = signers;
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
// a wrong output bit over a correct trace: disputeOutput proves it in one transaction
function wrongOutput(inputs) {
  const t = traceBeat(pop, [], inputs), H = buildTree(t.leaves);
  const wrong = t.outputs.slice();
  wrong[0] ^= 1;
  const pos = sigPosOf(pop, 0, pop.nSignals - pop.nOut);
  return { t, H, wrong, deps: [{ pos, bit: t.leaves[pos], siblings: H.proof(pos) }] };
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

// ------------------------------------------------------------------ R-1 (High)

test('R-1: every circuit postJob accepts can be proven wrong within its leafGasBound and within one 30M-gas block', async () => {
  // A sub-circuit with 0 inputs and 255 outputs (255 NANDs, 255 transistors), and a top circuit of
  // R REFs to it (REFs are free in TapeOut) plus one NAND. Each 31-byte REF record adds 255 signals,
  // so the sigPos array resolveLeaf allocates grows 8 KB per record and memory cost goes quadratic.
  // leafGasBound prices a record at 1,500 gas + 30 per byte and does not see this.
  const addr = (await cpu.getAddress()).toLowerCase();
  const byId = new Map();
  const resolve = (a, i) => byId.get(Number(i)) ?? null;
  const subNl = '0x' + '00000000000001'.repeat(255);
  const subId = Number(await cpu.nextId());
  const sub = load(hexToBytes(subNl), 0, 255, resolve);
  await send(cpu.store(subNl, 0, 255, 0, 255));
  byId.set(subId, sub);
  const R = 600;
  const ref = '02' + addr.slice(2) + BigInt(subId).toString(16).padStart(16, '0') + '00' + 'ff';
  const topNl = '0x' + ref.repeat(R) + '00000000000001';
  const top = load(hexToBytes(topNl), 0, 1, resolve);
  const topId = Number(await cpu.nextId());
  await send(cpu.store(topNl, 0, 1, 0, top.nGates));

  const bound = await oc.leafGasBound.staticCall(addr, topId);
  const rcPost = await send(oc.connect(poster).postJob(addr, topId, '0x', '0x', 1, false, { value: parseEther('1'), gasLimit: 30_000_000 }));
  const jobId = events(rcPost, 'JobPosted')[0].jobId;
  console.log(`    R-1: postJob accepted, leafGasBound ${bound} (maxLeafGas ${await oc.maxLeafGas()})`);

  // a liar flips the last NAND (the output) and keeps the rest of its trace consistent
  const honest = traceJob(top, { beats: 1 });
  const lieAt = honest.leaves.length - 1;
  const lied = traceJob(top, { beats: 1, fault: lieAt });
  const H = new Tree(honest.leaves), C = new Tree(lied.leaves);
  const B = await oc.bondFor(jobId);
  await send(oc.connect(attacker).claim(jobId, C.root, bytesToHex(pack(lied.outputs)), '0x', { value: B }));
  const gameId = events(await send(oc.connect(watcher).challenge(jobId, { value: B })), 'Challenged')[0].gameId;
  const b = new Bisector(H);
  const q = await bisect(gameId, attacker, watcher, C, b);
  assert.equal(q, lieAt);
  const deps = depsOf(top, q).map((pos) => ({ pos, bit: honest.leaves[pos], siblings: b.siblings(pos, q) }));

  // what the check really costs, measured with a huge gas limit on a snapshot
  const snap = await provider.send('evm_snapshot', []);
  const real = (await send(oc.connect(watcher).resolveLeaf(gameId, deps, { gasLimit: 390_000_000 }))).gasUsed;
  await provider.send('evm_revert', [snap]);
  console.log(`    R-1: resolveLeaf really costs ${real} gas (${Number(real * 100n / bound)}% of its bound)`);

  // inside a 30M block the watcher cannot prove the lie, so it loses on timeout and the lie finalizes
  let proven = false;
  try { proven = (await send(oc.connect(watcher).resolveLeaf(gameId, deps, { gasLimit: BLOCK }))).status === 1; } catch {}
  assert.ok(real <= bound, `the check costs ${real} gas, over its bound ${bound}`);
  assert.ok(proven, 'a wrong claim on an accepted circuit could not be proven inside a 30M-gas block');
});

// ------------------------------------------------------------------ R-2 (Medium)

const HOSTAGE = `
pragma solidity ^0.8.28;
interface IOC {
  function claim(uint256, bytes32, bytes calldata, bytes calldata) external payable;
  function reveal16(uint256, bytes32[] calldata) external;
  function withdraw(address) external;
  function disputeOutput(uint256, uint256, Leaf[] calldata) external payable;
}
struct Leaf { uint256 pos; uint8 bit; bytes32[] siblings; }
contract Hostage {
    bool public open;
    function setOpen(bool o) external { open = o; }
    function claim(IOC oc, uint256 jobId, bytes32 root, bytes calldata out) external payable { oc.claim{value: msg.value}(jobId, root, out, ""); }
    function reveal16(IOC oc, uint256 g, bytes32[] calldata nodes) external { oc.reveal16(g, nodes); }
    function withdraw(IOC oc, address to) external { oc.withdraw(to); }
    function dispute(IOC oc, uint256 jobId, uint256 k, Leaf[] calldata deps) external payable { oc.disputeOutput{value: msg.value}(jobId, k, deps); }
    receive() external payable { require(open, "not yet"); }
}
// burns all the gas it is given, or answers with a huge return-data bomb
contract Bomb {
    bool public bomb;
    function setBomb(bool b) external { bomb = b; }
    function claim(IOC oc, uint256 jobId, bytes32 root, bytes calldata out) external payable { oc.claim{value: msg.value}(jobId, root, out, ""); }
    receive() external payable {
        if (bomb) assembly { return(0, 100000) } // 100 KB, about what PAY_GAS can pay for
        while (true) {}
    }
}`;

test('R-2: a claimant that refuses payment cannot hold a job hostage: finalize credits it to owed', async () => {
  const h = await deploy(compile('Hostage', HOSTAGE), attacker);
  const fee = parseEther('1');
  const jobId = await post(INPUTS, fee);
  const t = traceBeat(pop, [], INPUTS), H = buildTree(t.leaves);
  // an honest claim, so no watcher can ever win a game against it
  const B = await oc.bondFor(jobId);
  await send(h.claim(oc.target, jobId, H.root, bytesToHex(pack(t.outputs)), { value: B }));
  await warp(WINDOW + 1);
  const rc = await send(oc.connect(poster).finalize(jobId, { gasLimit: 1_000_000 }));
  assert.equal(rc.status, 1, 'finalize goes through although the claimant refuses payment');
  assert.equal((await oc.jobs(jobId)).finalized, true);
  assert.equal(await oc.owed(h.target), B + fee, 'the payout is held for the claimant');
  assert.equal(events(rc, 'Owed')[0].amount, B + fee);
  // the claimant collects it later, to any address it likes, and only once
  const to = signers[6].address, b0 = await bal(to);
  await send(h.withdraw(oc.target, to));
  assert.equal((await bal(to)) - b0, B + fee);
  assert.equal(await oc.owed(h.target), 0n);
  await assert.rejects(send(h.withdraw(oc.target, to)));
});

test('R-2: a challenger that refuses payment cannot keep its won game from settling', async () => {
  const h = await deploy(compile('Hostage', HOSTAGE), attacker);
  const jobId = await post(INPUTS, parseEther('1'));
  const { wrong, H, deps } = wrongOutput(INPUTS);
  const B = await oc.bondFor(jobId);
  await send(oc.connect(attacker).claim(jobId, H.root, bytesToHex(pack(wrong)), '0x', { value: B }));
  const rc = await send(h.dispute(oc.target, jobId, 0, deps, { value: B, gasLimit: 2_000_000 }));
  assert.equal(rc.status, 1, 'the game settles although its winner refuses payment');
  assert.equal((await oc.jobs(jobId)).claimant, ZERO);
  assert.equal(await oc.owed(h.target), 2n * B - (B - B / 2n), 'the prize is held for the winner');
});

test('R-6: a treasury that rejects payment blocks neither finalize nor sweep', async () => {
  const h = await deploy(compile('Hostage', HOSTAGE), attacker);
  const oc2 = await deploy(art('Overclock'), poster, BOND, WINDOW, WINDOW, ZERO, h.target, 500, BOND_BPS, 0, ZERO);
  const fee = parseEther('1');
  const jobId = events(await send(oc2.connect(poster).postJob(await cpu.getAddress(), popId, bytesToHex(pack(INPUTS)), '0x', 1, false, { value: fee })), 'JobPosted')[0].jobId;
  const t = traceBeat(pop, [], INPUTS), H = buildTree(t.leaves);
  await send(oc2.connect(operator).claim(jobId, H.root, bytesToHex(pack(t.outputs)), '0x', { value: await oc2.bondFor(jobId) }));
  await warp(WINDOW + 1);
  assert.equal((await send(oc2.connect(operator).finalize(jobId))).status, 1);
  const cut = fee * 500n / 10_000n;
  assert.equal(await oc2.owed(h.target), cut, "the treasury's cut is held for it");
  await send(oc2.sweep()); // an empty pool: no payout, no revert
  await send(h.setOpen(true));
  const to = signers[6].address, b0 = await bal(to);
  await send(h.withdraw(oc2.target, to));
  assert.equal((await bal(to)) - b0, cut);
});

test('R-9: a payout burns at most PAY_GAS and copies no return data', async () => {
  const bomb = await deploy(compile('Bomb', HOSTAGE), attacker);
  const t = traceBeat(pop, [], INPUTS), H = buildTree(t.leaves);
  const used = {};
  for (const mode of [false, true]) {
    await send(bomb.setBomb(mode));
    const fee = parseEther('1');
    const jobId = await post(INPUTS, fee);
    const B = await oc.bondFor(jobId);
    await send(bomb.claim(oc.target, jobId, H.root, bytesToHex(pack(t.outputs)), { value: B }));
    await warp(WINDOW + 1);
    const before = await oc.owed(bomb.target);
    const rc = await send(oc.connect(operator).finalize(jobId, { gasLimit: 5_000_000 }));
    assert.equal(rc.status, 1);
    used[mode ? 'bomb' : 'burn'] = rc.gasUsed;
    // the burner runs out of PAY_GAS and is credited; the bomb accepts, and its return data is never copied
    assert.equal((await oc.owed(bomb.target)) - before, mode ? 0n : B + fee);
    assert.ok(rc.gasUsed < 200_000n, `finalize used ${rc.gasUsed} gas`);
  }
  console.log(`    R-9: finalize to a gas burner ${used.burn} gas, to a return bomb ${used.bomb} gas`);
});

// ------------------------------------------------------------------ R-3 (Medium, known)

test('R-3: each claim proven wrong doubles the job\'s bond, so stalling a job round after round costs a liar geometrically more', async () => {
  const jobId = await post(INPUTS, parseEther('2'));
  const { t, H, wrong, deps } = wrongOutput(INPUTS);
  const B0 = await oc.bondFor(jobId);
  const start = await bal(attacker.address);
  let gas = 0n, paid = 0n;
  for (let i = 0; i < 4; i++) {
    const B = await oc.bondFor(jobId);
    assert.equal(B, B0 << BigInt(i), `round ${i}: the bond is 2^${i} times the first`);
    assert.equal(await oc.strikes(jobId), BigInt(i));
    if (i > 0) await assert.rejects(oc.connect(attacker).claim.staticCall(jobId, H.root, bytesToHex(pack(wrong)), '0x', { value: B / 2n }), 'the old bond is refused');
    gas += cost(await send(oc.connect(attacker).claim(jobId, H.root, bytesToHex(pack(wrong)), '0x', { value: B, gasLimit: 500_000 })));
    paid += B;
    await send(oc.connect(watcher).disputeOutput(jobId, 0, deps, { value: B, gasLimit: 2_000_000 }));
  }
  const lost = start - (await bal(attacker.address)) - gas;
  console.log(`    R-3: four lies cost the liar ${lost} wei (${lost / B0}x the first bond)`);
  assert.equal(lost, paid, 'the liar lost every bond it put up');
  assert.equal(lost, B0 * 15n, 'bonds of 1, 2, 4 and 8 times the first');
  // an honest operator then claims at the doubled bond, finalizes and gets it back in full
  const B = await oc.bondFor(jobId);
  assert.equal(B, B0 * 16n);
  await send(oc.connect(operator).claim(jobId, H.root, bytesToHex(pack(t.outputs)), '0x', { value: B }));
  await warp(WINDOW + 1);
  const o0 = await bal(operator.address);
  const g = cost(await send(oc.connect(operator).finalize(jobId)));
  assert.equal((await bal(operator.address)) - o0 + g, B + parseEther('2'));
});

test('R-3: a game opened before a strike settles and refunds at its own bond', async () => {
  const jobId = await post(INPUTS, parseEther('1'));
  const { H, wrong, deps } = wrongOutput(INPUTS);
  const B = await oc.bondFor(jobId);
  await send(oc.connect(attacker).claim(jobId, H.root, bytesToHex(pack(wrong)), '0x', { value: B }));
  const stale = events(await send(oc.connect(operator).challenge(jobId, { value: B })), 'Challenged')[0].gameId;
  await send(oc.connect(watcher).disputeOutput(jobId, 0, deps, { value: B, gasLimit: 2_000_000 }));
  assert.equal(await oc.bondFor(jobId), 2n * B);
  const o0 = await bal(operator.address);
  await send(oc.connect(watcher).timeout(stale));
  assert.equal((await bal(operator.address)) - o0, B, 'the stale game gets back what it put up, not the doubled bond');
});

// ------------------------------------------------------------------ R-4 (Medium, privileged)

test('R-4: the forced-error runner cannot size a jackpot: one forced error takes at most the minimum bond, from the watchers\' pool only', async () => {
  // fill the pools: an ordinary liar is caught on a big job
  const j0 = await post([0, 1, 1, 0, 1, 0, 0, 1], parseEther('5'));
  const a = wrongOutput([0, 1, 1, 0, 1, 0, 0, 1]);
  const B0 = await oc.bondFor(j0);
  await send(oc.connect(attacker).claim(j0, a.H.root, bytesToHex(pack(a.wrong)), '0x', { value: B0 }));
  await send(oc.connect(watcher).disputeOutput(j0, 0, a.deps, { value: B0, gasLimit: 2_000_000 }));
  const treasuryPool = await oc.slashed(), pool = await oc.jackpotPool();
  assert.ok(pool > BOND, 'the watchers\' pool holds more than one minimum bond');
  // the runner posts its own job with a fee big enough that its bond covers the whole pool
  const inputs = [1, 1, 1, 0, 0, 0, 1, 0];
  const r0 = await bal(runner.address), x0 = await bal(accomplice.address);
  let rgas = 0n, xgas = 0n;
  const rcPost = await send(oc.connect(runner).postJob(await cpu.getAddress(), popId, bytesToHex(pack(inputs)), '0x', 1, false, { value: pool + treasuryPool }));
  rgas += cost(rcPost);
  const jobId = events(rcPost, 'JobPosted')[0].jobId;
  const f = wrongOutput(inputs);
  const B = await oc.bondFor(jobId);
  assert.ok(B > pool);
  rgas += cost(await send(oc.connect(runner).commitForced(jobId, commitOf(jobId, SALT))));
  rgas += cost(await send(oc.connect(runner).claim(jobId, f.H.root, bytesToHex(pack(f.wrong)), '0x', { value: B })));
  // its accomplice "catches" it in one transaction
  const rc = await send(oc.connect(accomplice).disputeOutput(jobId, 0, f.deps, { value: B, gasLimit: 2_000_000 }));
  xgas += cost(rc);
  const ev = rc.logs.map((l) => { try { return oc.interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === 'ForcedCaught');
  assert.equal(ev.args.jackpot, BOND, 'the jackpot is the minimum bond, not the job\'s bond');
  // then the runner claims honestly and takes its own fee back (feeBps is 0 on this instance)
  rgas += cost(await send(oc.connect(runner).claim(jobId, f.H.root, bytesToHex(pack(f.t.outputs)), '0x', { value: B })));
  await warp(WINDOW + 1);
  rgas += cost(await send(oc.connect(runner).finalize(jobId)));
  const gain = (await bal(runner.address)) - r0 + rgas + (await bal(accomplice.address)) - x0 + xgas;
  console.log(`    R-4: watchers' pool ${pool} -> ${await oc.jackpotPool()}; runner + accomplice net +${gain} wei (minimum bond ${BOND})`);
  assert.equal(gain, BOND, 'the pair took one minimum bond, no more');
  assert.equal(await oc.jackpotPool(), pool - BOND);
  assert.equal(await oc.slashed(), treasuryPool, 'the treasury\'s part is untouched');
});

test('R-8: sweep sends only the treasury\'s part; the watchers\' jackpot pool survives it', async () => {
  const jobId = await post(INPUTS, parseEther('1'));
  const { H, wrong, deps } = wrongOutput(INPUTS);
  const B = await oc.bondFor(jobId);
  const t0 = await oc.slashed(), p0 = await oc.jackpotPool();
  await send(oc.connect(attacker).claim(jobId, H.root, bytesToHex(pack(wrong)), '0x', { value: B }));
  await send(oc.connect(watcher).disputeOutput(jobId, 0, deps, { value: B, gasLimit: 2_000_000 }));
  const cut = B - B / 2n;
  assert.equal((await oc.jackpotPool()) - p0, cut / 2n, 'half the slashed amount goes to the watchers\' pool');
  assert.equal((await oc.slashed()) - t0, cut - cut / 2n);
  const treasury = signers[7].address, b0 = await bal(treasury);
  const swept = await oc.slashed(), pool = await oc.jackpotPool();
  await send(oc.connect(attacker).sweep()); // anyone may call it
  assert.equal((await bal(treasury)) - b0, swept);
  assert.equal(await oc.slashed(), 0n);
  assert.equal(await oc.jackpotPool(), pool, 'sweep leaves the jackpot pool alone');
  // anyone can top the pool up
  await send(oc.connect(poster).fundJackpot({ value: parseEther('1') }));
  assert.equal(await oc.jackpotPool(), pool + parseEther('1'));
});

test('R-5: the forced-error runner can hold a job for one commit, claim, reveal round at most', async () => {
  const jobId = await post(INPUTS, parseEther('1'));
  const t = traceBeat(pop, [], INPUTS), H = buildTree(t.leaves);
  const B = await oc.bondFor(jobId);
  const salt = '0x' + '01'.padStart(64, '0');
  await send(oc.connect(runner).commitForced(jobId, commitOf(jobId, salt)));
  // a decoy: the claim is honest, so no watcher will challenge it
  await send(oc.connect(runner).claim(jobId, H.root, bytesToHex(pack(t.outputs)), '0x', { value: B }));
  await warp(WINDOW + 1);
  await assert.rejects(send(oc.connect(operator).finalize(jobId))); // a stranger must wait a second window
  await send(oc.connect(runner).revealForced(jobId, salt));
  assert.equal(await oc.forcedUsed(jobId), true);
  // a second commitment on the same job is refused
  await assert.rejects(send(oc.connect(runner).commitForced(jobId, commitOf(jobId, '0x' + '02'.padStart(64, '0')))));
  // so the runner's next claim is an ordinary one: anyone finalizes it after one window
  await send(oc.connect(runner).claim(jobId, H.root, bytesToHex(pack(t.outputs)), '0x', { value: B }));
  assert.equal(await oc.forcedAt(jobId), 0n);
  await warp(WINDOW + 1);
  await send(oc.connect(operator).finalize(jobId));
  assert.equal((await oc.jobs(jobId)).finalized, true);
});

// ------------------------------------------------------------------ R-7 (Low)

test('R-7: the poster can take back the fee of a job nobody claimed for CANCEL_WINDOWS windows', async () => {
  const fee = parseEther('1');
  const jobId = await post(INPUTS, fee);
  const t = traceBeat(pop, [], INPUTS), H = buildTree(t.leaves);
  const windows = Number(await oc.CANCEL_WINDOWS());
  await assert.rejects(send(oc.connect(poster).cancel(jobId)), 'too soon');
  await warp(windows * WINDOW + 1);
  await assert.rejects(send(oc.connect(attacker).cancel(jobId)), 'only the poster');
  const p0 = await bal(poster.address);
  const g = cost(await send(oc.connect(poster).cancel(jobId)));
  assert.equal((await bal(poster.address)) - p0 + g, fee);
  assert.equal(await oc.cancelled(jobId), true);
  await assert.rejects(send(oc.connect(operator).claim(jobId, H.root, bytesToHex(pack(t.outputs)), '0x', { value: await oc.bondFor(jobId) })), 'no claims on a cancelled job');
  await assert.rejects(send(oc.connect(poster).cancel(jobId)), 'only once');
});

test('R-7: a claimed job cannot be cancelled, and an overturned claim restarts the wait', async () => {
  const jobId = await post(INPUTS, parseEther('1'));
  const { t, H, wrong, deps } = wrongOutput(INPUTS);
  const windows = Number(await oc.CANCEL_WINDOWS());
  await warp(windows * WINDOW + 1);
  const B = await oc.bondFor(jobId);
  await send(oc.connect(attacker).claim(jobId, H.root, bytesToHex(pack(wrong)), '0x', { value: B }));
  await assert.rejects(send(oc.connect(poster).cancel(jobId)), 'a live claim');
  await send(oc.connect(watcher).disputeOutput(jobId, 0, deps, { value: B, gasLimit: 2_000_000 }));
  await assert.rejects(send(oc.connect(poster).cancel(jobId)), 'the wait starts again when the claim is overturned');
  await send(oc.connect(operator).claim(jobId, H.root, bytesToHex(pack(t.outputs)), '0x', { value: await oc.bondFor(jobId) }));
  await warp(WINDOW + 1);
  await send(oc.finalize(jobId));
  await assert.rejects(send(oc.connect(poster).cancel(jobId)), 'a finalized job');
});

// ------------------------------------------------------------------ R-10 (Low)

const claimArgs = (jobId, t, H) => [jobId, H.root, bytesToHex(pack(t.outputs)), '0x'];

test('R-10: an operator that committed to its claim takes the job back from a copy that got in first', async () => {
  const fee = parseEther('1');
  const jobId = await post(INPUTS, fee);
  const t = traceBeat(pop, [], INPUTS), H = buildTree(t.leaves);
  const B = await oc.bondFor(jobId);
  await send(oc.connect(operator).commitClaim(await oc.claimCommitment(jobId, operator.address, ...claimArgs(jobId, t, H).slice(1))));
  // the operator's claim is seen and copied, and the copy lands first
  await send(oc.connect(attacker).claim(...claimArgs(jobId, t, H), { value: B }));
  const c0 = await bal(attacker.address);
  const rc = await send(oc.connect(operator).claim(...claimArgs(jobId, t, H), { value: B }));
  assert.equal(events(rc, 'TakenOver')[0].copier, attacker.address);
  assert.equal((await oc.jobs(jobId)).claimant, operator.address, 'the committed operator holds the claim');
  assert.equal((await bal(attacker.address)) - c0, B, 'the copier gets its bond back, and no fee');
  await warp(WINDOW + 1);
  const o0 = await bal(operator.address);
  const g = cost(await send(oc.connect(operator).finalize(jobId)));
  assert.equal((await bal(operator.address)) - o0 + g, B + fee, 'the operator is paid the fee');
});

test('R-10: a takeover needs a commitment from an earlier block than the claim, by the same address, for the same claim', async () => {
  const jobId = await post(INPUTS, parseEther('1'));
  const t = traceBeat(pop, [], INPUTS), H = buildTree(t.leaves);
  const B = await oc.bondFor(jobId);
  const [, root, outs] = claimArgs(jobId, t, H);
  // no commitment: an ordinary second claim is refused
  await send(oc.connect(operator).claim(...claimArgs(jobId, t, H), { value: B }));
  await assert.rejects(send(oc.connect(watcher).claim(...claimArgs(jobId, t, H), { value: B, gasLimit: 500_000 })), 'claimed');
  // a commitment made after the current claim does not take it over
  await send(oc.connect(watcher).commitClaim(await oc.claimCommitment(jobId, watcher.address, root, outs, '0x')));
  await assert.rejects(send(oc.connect(watcher).claim(...claimArgs(jobId, t, H), { value: B, gasLimit: 500_000 })), 'too late');
  // a commitment by another address, or to a different claim, does not either
  const job2 = await post(INPUTS, parseEther('1'));
  await send(oc.connect(watcher).commitClaim(await oc.claimCommitment(job2, watcher.address, root, outs, '0x')));
  const other = H.root.replace(/.$/, (c) => (c === '0' ? '1' : '0'));
  await send(oc.connect(accomplice).commitClaim(await oc.claimCommitment(job2, accomplice.address, other, outs, '0x')));
  await send(oc.connect(attacker).claim(job2, root, outs, '0x', { value: B }));
  await assert.rejects(send(oc.connect(operator).claim(job2, root, outs, '0x', { value: B, gasLimit: 500_000 })), 'not its commitment');
  await assert.rejects(send(oc.connect(accomplice).claim(job2, other, outs, '0x', { value: B, gasLimit: 500_000 })), 'a different claim');
  await assert.rejects(send(oc.connect(watcher).claim(job2, root, outs, '0x', { value: B / 2n, gasLimit: 500_000 })), 'the bond');
  await send(oc.connect(watcher).claim(job2, root, outs, '0x', { value: B }));
  assert.equal((await oc.jobs(job2)).claimant, watcher.address);
  await assert.rejects(send(oc.connect(watcher).commitClaim(await oc.claimCommitment(job2, watcher.address, root, outs, '0x'))), 'a commitment is used once');
});
