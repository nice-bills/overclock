// Review 4 (30 Nov 2026, docs/review-4.md). Gap-finding tests. A test marked `todo` reproduces a bug that
// is still open: node:test runs it and reports it, but a failing `todo` does not fail the suite. When the
// bug is fixed the test passes; then drop the `todo`.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ganache from 'ganache';
import { BrowserProvider, ContractFactory, parseEther } from 'ethers';
import { load, pack, hexToBytes, bytesToHex } from '../src/tap02.js';
import { traceBeat, buildTree } from '../src/trace.js';
import { Operator } from '../src/agents.js';
import { MIN_MAINNET_BOND } from '../src/deploy-checks.js';

const vectors = JSON.parse(readFileSync(new URL('../vendor-tap02/vectors.json', import.meta.url)));
const art = (n) => JSON.parse(readFileSync(new URL(`../build/${n}.json`, import.meta.url)));
const WINDOW = 3600;
const ZERO = '0x0000000000000000000000000000000000000000';
const INPUTS = [1, 0, 1, 1, 0, 1, 1, 1];

let provider, signers, cpu, oc, popId, pop;
const warp = async (s) => { await provider.send('evm_increaseTime', [s]); await provider.send('evm_mine', []); };

before(async () => {
  provider = new BrowserProvider(ganache.provider({ logging: { quiet: true }, chain: { hardfork: 'shanghai' }, wallet: { totalAccounts: 4, defaultBalance: 1000 } }), undefined, { cacheTimeout: -1 });
  signers = await Promise.all([0, 1, 2, 3].map((i) => provider.getSigner(i)));
  const deploy = async (name, ...args) => { const c = await new ContractFactory(art(name).abi, art(name).bytecode, signers[0]).deploy(...args); await c.waitForDeployment(); return c; };
  cpu = await deploy('MockProcessor');
  // the forced-error runner is signers[1]
  oc = await deploy('Overclock', parseEther('1'), WINDOW, ZERO, signers[3].address, 200, 10000, 0, signers[1].address);
  const v = vectors.valid.find((x) => x.name === 'popcount8_3151');
  pop = load(hexToBytes(v.netlist), v.nIn, v.nOut);
  popId = Number(await cpu.nextId());
  await (await cpu.store(v.netlist, v.nIn, v.nOut, pop.nState, pop.nGates)).wait();
});

// P0-1. Operator keeps forced-error salts only in memory (src/agents.js `this.salts = new Map()`). A runner that
// restarts between its forced (deliberately wrong) claim and the reveal has lost the salt, so it cannot reveal;
// worse, its restarted bot then sees "my claim, window over" and calls finalize itself, which the contract lets
// the forcedRunner do after ONE window (Overclock.sol finalize: the 2-window wait is skipped for the runner).
// A deliberately wrong result becomes the job's final, readable result, and the runner collects the fee.
test('a restarted forced-error runner does not finalize its own deliberately wrong claim', { todo: 'P0-1: salts are not persisted; see docs/review-4.md' }, async () => {
  const rc = await (await oc.connect(signers[2]).postJob(await cpu.getAddress(), popId, bytesToHex(pack(INPUTS)), '0x', 1, false, { value: parseEther('0.5') })).wait();
  const jobId = oc.interface.parseLog(rc.logs.find((l) => { try { return oc.interface.parseLog(l).name === 'JobPosted'; } catch { return false; } })).args.jobId;
  const honest = buildTree(traceBeat(pop, [], INPUTS).leaves).root;
  const mk = (forced) => Object.assign(new Operator({ oc, signer: signers[1], name: 'runner', log: () => {}, circuits: new Map(), forced }), { only: new Set([Number(jobId)]) });

  const before = mk(() => 36);
  await before.tick(); // commits to a forced error, then claims a wrong result
  assert.notEqual((await oc.jobs(jobId)).traceRoot, honest, 'setup: the runner claimed a deliberately wrong trace');

  const after = mk(() => 36); // the same bot after a restart (a Render redeploy, a crash)
  await warp(WINDOW + 1);
  await after.tick();
  const j = await oc.jobs(jobId);
  assert.ok(!(j.finalized && j.traceRoot !== honest), 'a deliberately wrong claim was finalized as the job\'s result');
});

// P0-2. The mainnet deploy checks force a minimum bond of 0.01 OKB (src/deploy-checks.js MIN_MAINNET_BOND), and a
// claim must lock bondFor(job) >= that. The deployer / treasury wallet held 0.002413 OKB on 30 Nov 2026 (read-only
// eth_getBalance on rpc.xlayer.tech). The runner's own budget guard (src/runner.js budgetBlock) wants
// bond + fee + reserve + floor before it starts anything. So on the current budget a mainnet v2 can be deployed
// (about 5.15M gas, ~0.0001 OKB) but nobody on our side can claim a single job on it.
test('the mainnet budget covers at least one runner claim at the mainnet minimum bond', { todo: 'P0-2: budget is 0.0024 OKB, one claim needs >= 0.0108; see docs/review-4.md' }, () => {
  const wallet = parseEther('0.002413'); // measured 30 Nov 2026
  const fee = parseEther('0.00001'), floor = parseEther('0.0005'), reserve = parseEther('0.0003'); // runner defaults
  const need = parseEther(MIN_MAINNET_BOND) + fee + fee + reserve + floor; // bondFor = minBond + 100% of fee, plus the fee itself
  assert.ok(wallet >= need, `wallet ${wallet} < one claim's need ${need}`);
});

// Guard (passes today): the v2 runtime is 23,586 bytes, 990 under EIP-170's 24,576. Any contract fix before the
// mainnet deploy must keep it under, or the deploy reverts and burns the gas.
test('Overclock runtime bytecode stays under the EIP-170 limit with a margin', async () => {
  const code = await provider.getCode(await oc.getAddress());
  const size = (code.length - 2) / 2;
  assert.ok(size <= 24_576 - 512, `runtime is ${size} bytes; EIP-170 allows 24,576`);
});
