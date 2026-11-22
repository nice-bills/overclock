// Pre-mainnet adversarial review (22 Nov 2026), proof-of-concept tests.
// Each test states what should hold and FAILS on the current contract: a failing test here is a
// confirmed finding, not a regression. See the review report for severity and suggested fixes.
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
}
contract Hostage {
    bool public open;
    function setOpen(bool o) external { open = o; }
    function claim(IOC oc, uint256 jobId, bytes32 root, bytes calldata out) external payable { oc.claim{value: msg.value}(jobId, root, out, ""); }
    function reveal16(IOC oc, uint256 g, bytes32[] calldata nodes) external { oc.reveal16(g, nodes); }
    receive() external payable { require(open, "not yet"); }
}`;

test('R-2: a claimant that refuses payment cannot hold a job hostage (finalize must not depend on the claimant accepting ETH)', async () => {
  const h = await deploy(compile('Hostage', HOSTAGE), attacker);
  const jobId = await post(INPUTS, parseEther('1'));
  const t = traceBeat(pop, [], INPUTS), H = buildTree(t.leaves);
  // an honest claim, so no watcher can ever win a game against it
  await send(h.claim(oc.target, jobId, H.root, bytesToHex(pack(t.outputs)), { value: await oc.bondFor(jobId) }));
  await warp(WINDOW + 1);
  // nobody else can claim, the window for challenges is over, and the poster has no refund path
  await assert.rejects(send(oc.connect(operator).claim(jobId, H.root, bytesToHex(pack(t.outputs)), '0x', { value: await oc.bondFor(jobId) })));
  await assert.rejects(send(oc.connect(watcher).challenge(jobId, { value: await oc.bondFor(jobId) })));
  let finalized = false;
  try { finalized = (await send(oc.connect(poster).finalize(jobId, { gasLimit: 1_000_000 }))).status === 1; } catch {}
  // (the hostage can release it whenever it likes: send(h.setOpen(true)) and finalize succeeds,
  // so the stall costs it nothing but locked capital)
  assert.ok(finalized, 'finalize reverts while the claimant refuses payment: the job and its fee are stuck for as long as it likes');
});

// ------------------------------------------------------------------ R-3 (Medium, known)

test('R-3 (known): a liar who was proven wrong cannot claim the same job again and stall it round after round', async () => {
  const jobId = await post(INPUTS, parseEther('2'));
  const { t, H, wrong, deps } = wrongOutput(INPUTS);
  const B = await oc.bondFor(jobId);
  const start = await bal(attacker.address);
  let gas = 0n, rounds = 0;
  for (let i = 0; i < 4; i++) {
    try {
      gas += cost(await send(oc.connect(attacker).claim(jobId, H.root, bytesToHex(pack(wrong)), '0x', { value: B, gasLimit: 500_000 })));
    } catch (e) { if (i === 0) throw e; break; }
    rounds++;
    await send(oc.connect(watcher).disputeOutput(jobId, 0, deps, { value: B, gasLimit: 2_000_000 }));
  }
  const lost = start - (await bal(attacker.address)) - gas;
  console.log(`    R-3: the same liar claimed ${rounds} times; each round cost it ${lost / BigInt(rounds || 1)} wei (bond ${B})`);
  assert.equal((await oc.jobs(jobId)).finalized, false);
  assert.ok(rounds <= 1, `the liar re-claimed the job ${rounds} times after being proven wrong`);
});

// ------------------------------------------------------------------ R-4 (Medium, privileged)

test('R-4: the forced-error runner cannot empty the slashed pool by catching its own forced error', async () => {
  // fill the pool: an ordinary liar is caught
  const j0 = await post([0, 1, 1, 0, 1, 0, 0, 1], parseEther('3'));
  const a = wrongOutput([0, 1, 1, 0, 1, 0, 0, 1]);
  const B0 = await oc.bondFor(j0);
  await send(oc.connect(attacker).claim(j0, a.H.root, bytesToHex(pack(a.wrong)), '0x', { value: B0 }));
  await send(oc.connect(watcher).disputeOutput(j0, 0, a.deps, { value: B0 }));
  const pool = await oc.slashed();
  assert.ok(pool > 0n);
  // the runner posts its own job with a fee big enough that one bond covers the whole pool
  const inputs = [1, 1, 1, 0, 0, 0, 1, 0];
  const r0 = await bal(runner.address), x0 = await bal(accomplice.address);
  let rgas = 0n, xgas = 0n;
  const rcPost = await send(oc.connect(runner).postJob(await cpu.getAddress(), popId, bytesToHex(pack(inputs)), '0x', 1, false, { value: pool }));
  rgas += cost(rcPost);
  const jobId = events(rcPost, 'JobPosted')[0].jobId;
  const f = wrongOutput(inputs);
  const B = await oc.bondFor(jobId);
  rgas += cost(await send(oc.connect(runner).commitForced(jobId, commitOf(jobId, SALT))));
  rgas += cost(await send(oc.connect(runner).claim(jobId, f.H.root, bytesToHex(pack(f.wrong)), '0x', { value: B })));
  // its accomplice "catches" it in one transaction
  xgas += cost(await send(oc.connect(accomplice).disputeOutput(jobId, 0, f.deps, { value: B })));
  // then the runner claims honestly and takes its own fee back (feeBps is 0 on this instance)
  rgas += cost(await send(oc.connect(runner).claim(jobId, f.H.root, bytesToHex(pack(f.t.outputs)), '0x', { value: B })));
  await warp(WINDOW + 1);
  rgas += cost(await send(oc.connect(runner).finalize(jobId)));
  const gain = (await bal(runner.address)) - r0 + rgas + (await bal(accomplice.address)) - x0 + xgas;
  console.log(`    R-4: pool ${pool} -> ${await oc.slashed()}; runner + accomplice net +${gain} wei`);
  assert.equal(await oc.slashed(), pool, `the runner and an accomplice took ${pool - (await oc.slashed())} wei of the treasury's pool`);
});

test('R-5: the forced-error runner cannot hold a job forever at no cost with commit, claim, reveal loops', async () => {
  const jobId = await post(INPUTS, parseEther('1'));
  const t = traceBeat(pop, [], INPUTS), H = buildTree(t.leaves);
  const B = await oc.bondFor(jobId);
  const r0 = await bal(runner.address);
  let gas = 0n, loops = 0;
  for (let i = 0; i < 3; i++) {
    try {
      const salt = '0x' + (i + 1).toString(16).padStart(64, '0');
      gas += cost(await send(oc.connect(runner).commitForced(jobId, commitOf(jobId, salt))));
      // a decoy: the claim is honest, so no watcher will challenge it
      gas += cost(await send(oc.connect(runner).claim(jobId, H.root, bytesToHex(pack(t.outputs)), '0x', { value: B })));
      await warp(WINDOW + 1);
      await assert.rejects(send(oc.connect(operator).finalize(jobId))); // a stranger must wait a second window
      gas += cost(await send(oc.connect(runner).revealForced(jobId, salt))); // ...which never comes
      loops++;
    } catch { break; }
  }
  const lost = r0 - (await bal(runner.address)) - gas;
  console.log(`    R-5: ${loops} loops of ${WINDOW} s each; the runner lost ${lost} wei beyond gas`);
  assert.equal((await oc.jobs(jobId)).finalized, false);
  assert.ok(loops <= 1, `the runner voided an honest claim and re-held the job ${loops} times for free`);
});
