// Review 4 (30 Nov 2026, docs/review-4.md). Gap-finding tests. A test marked `todo` reproduces a bug that
// is still open: node:test runs it and reports it, but a failing `todo` does not fail the suite. When the
// bug is fixed the test passes; then drop the `todo`.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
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
  oc = await deploy('Overclock', parseEther('1'), WINDOW, WINDOW, ZERO, signers[3].address, 200, 10000, 0, signers[1].address);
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
const postPop = async () => {
  const rc = await (await oc.connect(signers[2]).postJob(await cpu.getAddress(), popId, bytesToHex(pack(INPUTS)), '0x', 1, false, { value: parseEther('0.5') })).wait();
  return oc.interface.parseLog(rc.logs.find((l) => { try { return oc.interface.parseLog(l).name === 'JobPosted'; } catch { return false; } })).args.jobId;
};
const mkOp = (jobId, saltDir) => Object.assign(new Operator({ oc, signer: signers[1], name: 'runner', log: () => {}, circuits: new Map(), forced: () => 36, saltDir }), { only: new Set([Number(jobId)]) });

test('a restarted forced-error runner does not finalize its own deliberately wrong claim (salt lost)', async () => {
  const jobId = await postPop();
  const honest = buildTree(traceBeat(pop, [], INPUTS).leaves).root;
  const before = mkOp(jobId, null); // memory only
  await before.tick(); // commits to a forced error, then claims a wrong result
  assert.notEqual((await oc.jobs(jobId)).traceRoot, honest, 'setup: the runner claimed a deliberately wrong trace');

  const after = mkOp(jobId, null); // the same bot after a restart (a Render redeploy, a crash), salt gone
  await warp(WINDOW + 1);
  await after.tick();
  const j = await oc.jobs(jobId);
  assert.ok(!j.finalized, 'a deliberately wrong claim was finalized as the job\'s result');
});

test('the forced-error salt is written to disk (0600) before the commit, so a restarted runner reveals it and claims honestly', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'salts-'));
  const jobId = await postPop();
  const honest = buildTree(traceBeat(pop, [], INPUTS).leaves).root;
  await mkOp(jobId, dir).tick();
  assert.notEqual((await oc.jobs(jobId)).traceRoot, honest);
  const f = join(dir, `${(await oc.getAddress()).toLowerCase()}-${jobId}.salt`);
  assert.equal(statSync(f).mode & 0o777, 0o600);
  await warp(WINDOW + 1);
  const after = mkOp(jobId, dir); // restarted: no salt in memory
  await after.tick(); // reveals from the file
  assert.equal(await oc.forcedAt(jobId), 0n, 'the forced claim was revealed');
  assert.ok(!existsSync(f), 'the salt file is gone after the reveal');
  await after.tick(); // claims honestly
  assert.equal((await oc.jobs(jobId)).traceRoot, honest);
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

// P0-6. After a mainnet deploy only deployments/196.json changes: tapeout.js, the board and the skill follow it.
test('the default Overclock address comes from deployments/196.json (tapeout.js, the built board, SKILL.md)', async () => {
  const { execFileSync } = await import('node:child_process');
  const dep = JSON.parse(readFileSync(new URL('../deployments/196.json', import.meta.url)));
  const { XLAYER } = await import('../src/tapeout.js');
  assert.equal(XLAYER.overclock, dep.overclock);
  assert.equal(XLAYER.deployBlock, dep.block);
  assert.ok(!/0x[0-9a-fA-F]{40}/.test(readFileSync(new URL('../skills/overclock/SKILL.md', import.meta.url), 'utf8').split('\n').filter((l) => /defaults to/.test(l)).join()), 'SKILL.md hard-codes no default address');
  // a build from a changed deployments file puts the new address in the board and the page
  const dir = mkdtempSync(join(tmpdir(), 'p06-'));
  const root = new URL('..', import.meta.url).pathname;
  for (const d of ['web', 'docs', 'deployments', 'src']) execFileSync('cp', ['-r', join(root, d), dir]);
  execFileSync('ln', ['-s', join(root, 'node_modules'), join(dir, 'node_modules')]);
  const NEW = '0x1234567890123456789012345678901234567890';
  writeFileSync(join(dir, 'deployments/196.json'), JSON.stringify({ ...dep, overclock: NEW, block: 99999999, bondBps: 10000, operatorUrl: undefined }));
  execFileSync('node', [join(root, 'scripts/build-web.js')], { cwd: dir });
  const html = readFileSync(join(dir, 'web/overclock.html'), 'utf8');
  assert.ok(html.includes(`const DEFAULT = '${NEW}';`) && html.includes('const DEFAULT_BLOCK = 99999999;'));
  assert.ok(html.includes(`x-layer/address/${NEW}`), 'the explorer link follows the deployment');
  const old = `${dep.overclock.slice(0, 6)}…${dep.overclock.slice(-4)}`;
  assert.ok(!html.includes(old), 'no short label of the old address is left (the landing chip, when it has one, shows the new one)');
});

// P2-2. The runner writes runs.json after its transactions: on a real chain it waits for 2 confirmations.
test('the runner waits for the confirmations it was given before it counts a transaction', async () => {
  const { Runner } = await import('../src/runner.js');
  const seen = [];
  const oc = { postJob: async () => ({ wait: async (n) => { seen.push(n); return { gasUsed: 1n, hash: '0x01' }; } }) };
  const mk = (confirmations) => new Runner({ oc, signer: null, provider: null, queue: [], statePath: '/dev/null', runsPath: '/dev/null', confirmations });
  await mk(2).send({ key: 'k' }, 'posts', 'postJob');
  await mk(undefined).send({ key: 'k' }, 'posts', 'postJob');
  assert.deepEqual(seen, [2, 1], 'two on a real chain, one by default (a local chain with automine would never see a second block)');
});

// P1-7. The deploy rehearsal talks to a local fork only: it refuses a real RPC before it does anything.
test('npm run rehearse refuses an RPC that is not on this machine', async () => {
  const { spawnSync } = await import('node:child_process');
  for (const url of ['https://rpc.xlayer.tech', 'http://rpc.xlayer.tech:8545', 'http://127.0.0.1.evil.example/']) {
    const r = spawnSync(process.execPath, ['scripts/rehearse-deploy.js', '--rpc', url], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8', timeout: 20000 });
    assert.equal(r.status, 1, url);
    assert.match(r.stderr, /not on this machine/);
  }
});
