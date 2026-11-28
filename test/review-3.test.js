// Final pre-mainnet review (28 Nov 2026). Each finding's proof of concept states what should hold, so it
// FAILS while the finding is open (the style of test/review-2.test.js before its fixes). See docs/review-3.md.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ganache from 'ganache';
import { BrowserProvider, ContractFactory, parseEther } from 'ethers';
import { load, pack, hexToBytes, bytesToHex } from '../src/tap02.js';
import { traceBeat, Tree } from '../src/trace.js';
import { Operator } from '../src/agents.js';
import { deployProblems } from '../src/deploy-checks.js';

const vectors = JSON.parse(readFileSync(new URL('../vendor-tap02/vectors.json', import.meta.url)));
const art = (n) => JSON.parse(readFileSync(new URL(`../build/${n}.json`, import.meta.url)));
const BOND = parseEther('1');
const WINDOW = 3600;
const ZERO = '0x0000000000000000000000000000000000000000';

let provider, signers, cpu, oc, popId, pop;
let poster, opA, opB, treasury;

async function deploy(a, signer, ...args) {
  const ct = await new ContractFactory(a.abi, a.bytecode, signer).deploy(...args);
  await ct.waitForDeployment();
  return ct;
}
const events = (rc, name) => rc.logs.map((l) => { try { return oc.interface.parseLog(l); } catch { return null; } }).filter((e) => e?.name === name).map((e) => e.args);
const send = async (p) => (await p).wait();
const warp = async (s) => { await provider.send('evm_increaseTime', [s]); await provider.send('evm_mine', []); };

before(async () => {
  provider = new BrowserProvider(ganache.provider({
    logging: { quiet: true }, chain: { hardfork: 'shanghai' },
    miner: { blockGasLimit: 100_000_000, callGasLimit: 100_000_000 },
    wallet: { totalAccounts: 6, defaultBalance: 1000 },
  }), undefined, { cacheTimeout: -1 });
  signers = await Promise.all([...Array(6).keys()].map((i) => provider.getSigner(i)));
  [poster, opA, opB, treasury] = signers;
  cpu = await deploy(art('MockProcessor'), poster);
  oc = await deploy(art('Overclock'), poster, BOND, WINDOW, ZERO, treasury.address, 0, 10000n, 0, ZERO);
  const v = vectors.valid.find((x) => x.name === 'popcount8_3151');
  pop = load(hexToBytes(v.netlist), v.nIn, v.nOut);
  popId = Number(await cpu.nextId());
  await send(cpu.store(v.netlist, v.nIn, v.nOut, pop.nState, pop.nGates));
});

const INPUTS = [1, 0, 1, 1, 0, 1, 1, 1];
async function post(fee = 0n) {
  const rc = await send(oc.connect(poster).postJob(await cpu.getAddress(), popId, bytesToHex(pack(INPUTS)), '0x', 1, false, { value: fee }));
  return events(rc, 'JobPosted')[0].jobId;
}
const honestClaim = () => {
  const t = traceBeat(pop, [], INPUTS);
  return { root: new Tree(t.leaves).root, outputs: bytesToHex(pack(t.outputs)), newState: bytesToHex(pack(t.newState)) };
};

// ------------------------------------------------------------------ F-2 (Low): R-10 ping-pong

test('F-2: two honest operators that both committed to the same claim do not trade it back and forth until the window ends', async () => {
  const jobId = await post(parseEther('1'));
  const log = [];
  const a = new Operator({ oc, signer: opA, name: 'A', log: (e) => log.push(e) });
  const b = new Operator({ oc, signer: opB, name: 'B', log: (e) => log.push(e) });
  a.only = b.only = new Set([Number(jobId)]);
  // both see the job and race for it: each commits a block ahead, then claims (src/agents.js Operator.job)
  await Promise.all([a.tick(), b.tick()]);
  // then the two bots keep polling, as `overclock operator` does every 4 s, for a short while
  for (let i = 0; i < 4; i++) { await a.tick(); await b.tick(); }
  const tk = log.filter((e) => e.events?.some((x) => x.name === 'TakenOver')), takeovers = tk.length;
  const avg = takeovers ? Math.round(tk.reduce((s, e) => s + e.gas, 0) / takeovers) : 0;
  console.log(`    F-2: ${takeovers} takeovers between two honest operators in 5 polls each (${avg} gas each); claimant now ${(await oc.jobs(jobId)).claimant === opA.address ? 'A' : 'B'}`);
  assert.ok(takeovers <= 1, `the claim changed hands ${takeovers} times: two honest operators trade it back and forth on every poll, each paying gas, until the window ends`);
});

test('F-2: the operator that committed first keeps its claim (R-10 says earlier commitment has priority)', async () => {
  const jobId = await post(parseEther('1'));
  const c = honestClaim();
  const commitOf = (who) => oc.claimCommitment(jobId, who.address, c.root, c.outputs, c.newState);
  await send(oc.connect(opA).commitClaim(await commitOf(opA))); // A commits first
  await send(oc.connect(opB).commitClaim(await commitOf(opB))); // B commits a block later
  await send(oc.connect(opA).claim(jobId, c.root, c.outputs, c.newState, { value: await oc.bondFor(jobId) }));
  // B, which committed after A, claims the same result: the contract compares B's commitment with A's
  // claim block, not with A's commitment, so B takes the claim (and the fee) from A
  await oc.connect(opB).claim(jobId, c.root, c.outputs, c.newState, { value: await oc.bondFor(jobId), gasLimit: 500_000 }).then((t) => t.wait()).catch(() => {});
  assert.equal((await oc.jobs(jobId)).claimant, opA.address, 'an operator that committed later took the claim from the one that committed first');
});

// ------------------------------------------------------------------ deploy path (chain 196, simulated)
// A local ganache that reports chain id 196, with a throwaway key made here. Nothing touches a real network.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, symlinkSync, copyFileSync, writeFileSync as writeFile, readFileSync as readFile, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Wallet, JsonRpcProvider, Contract } from 'ethers';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
let fake196 = null;
async function chain196() {
  if (fake196) return fake196;
  const key = Wallet.createRandom().privateKey;
  const server = ganache.server({ logging: { quiet: true }, chain: { chainId: 196, networkId: 196, hardfork: 'shanghai' }, wallet: { accounts: [{ secretKey: key, balance: '0x' + (10n ** 21n).toString(16) }] } });
  await new Promise((ok, no) => server.listen(0, (e) => (e ? no(e) : ok())));
  const url = `http://127.0.0.1:${server.address().port}`;
  fake196 = { key, url, server };
  return fake196;
}
// A scratch checkout: the scripts write deployments/<chainId>.json relative to the working directory.
function scratch() {
  const dir = mkdtempSync(join(tmpdir(), 'oc-review3-'));
  for (const d of ['web', 'docs', 'src']) symlinkSync(join(ROOT, d), join(dir, d));
  mkdirSync(join(dir, 'deployments'));
  for (const f of ['1952.json', '196.json']) copyFileSync(join(ROOT, 'deployments', f), join(dir, 'deployments', f));
  return dir;
}
function run(script, args, { cwd, env }) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [join(ROOT, script), ...args], { cwd, env: { ...process.env, ...env } });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => ok({ code, out }));
  });
}

test('F-1: after the mainnet deploy, the rebuilt site\'s "Run a job" posts to a real mainnet TapeOut processor, not the testnet stand-in', { timeout: 120000 }, async () => {
  const { key, url } = await chain196();
  const dir = scratch();
  const d = await run('scripts/deploy.js', ['--bond', '0.01', '--no-runner'], { cwd: dir, env: { RPC_URL: url, PRIVATE_KEY: key } });
  assert.equal(d.code, 0, d.out);
  const b = await run('scripts/build-web.js', ['web/demo-run.json', join(dir, 'site.html')], { cwd: dir, env: {} });
  assert.equal(b.code, 0, b.out);
  const html = readFile(join(dir, 'site.html'), 'utf8');
  const cfg = JSON.parse(/<script id="run-config" type="application\/json">(.*?)<\/script>/s.exec(html)[1]);
  const net = cfg.networks[cfg.default];
  console.log(`    F-1: default network ${cfg.default}, processor ${net.processor}, machines ${JSON.stringify(net.machines)}`);
  assert.equal(cfg.default, 'mainnet', 'a v2 deployments/196.json switches "Run a job" to mainnet');
  // the mainnet machines are on our processor (src/mcp.js MACHINES): #5 the 8x8 Life board, #6 the 4-bit CPU.
  // 0x08348aec... is the testnet TapeOutLocal processor: on chain 196 isCPU() is false for it, so every postJob reverts.
  assert.equal(net.processor.toLowerCase(), '0xb00f10bb4b2f32c561bf90e205e543d0a2395971', `"Run a job" on mainnet would post to ${net.processor}, the testnet stand-in processor (not a TapeOut processor on chain 196)`);
});

test('F-3: the mainnet deploy refuses a zero factory (any contract accepted as a processor) and a zero treasury', { timeout: 120000 }, async () => {
  const base = { chainId: 196, window: 3600, noRunner: true, bond: '0.01' };
  const ZERO = '0x0000000000000000000000000000000000000000';
  const { key, url } = await chain196();
  const dir = scratch();
  const r = await run('scripts/deploy.js', ['--bond', '0.01', '--no-runner', '--factory', ZERO, '--treasury', ZERO], { cwd: dir, env: { RPC_URL: url, PRIVATE_KEY: key } });
  const deployed = existsSync(join(dir, 'deployments', '196.json')) && JSON.parse(readFile(join(dir, 'deployments', '196.json'), 'utf8')).factory === ZERO;
  console.log(`    F-3: deploy.js on chain 196 with --factory 0x0 --treasury 0x0 exited ${r.code}${deployed ? ' and deployed' : ''}`);
  assert.notEqual(r.code, 0, 'deploy.js deployed an immutable mainnet Overclock with factory 0 (no processor check) and treasury 0 (fees and slashes burned)');
  assert.ok(deployProblems({ ...base }).length === 0, 'sanity: the base arguments pass');
});

test('F-3: the playground deploy (TapeOut stand-in factory) refuses to run on X Layer mainnet', { timeout: 300000 }, async () => {
  const { key, url } = await chain196();
  const dir = scratch();
  const r = await run('scripts/deploy-stack.js', ['--bond', '0.01', '--window', '3600', '--no-runner'], { cwd: dir, env: { RPC_URL: url, PRIVATE_KEY: key } });
  const factory = existsSync(join(dir, 'deployments', '196.json')) ? JSON.parse(readFile(join(dir, 'deployments', '196.json'), 'utf8')).factory : null;
  console.log(`    F-3: deploy-stack.js on chain 196 exited ${r.code}; deployments/196.json factory now ${factory}`);
  assert.notEqual(r.code, 0, 'deploy-stack.js deployed TapeOutFactoryLocal and an Overclock bound to it on chain 196, and overwrote deployments/196.json');
});

test('teardown: the fake chain 196', async () => { if (fake196) await fake196.server.close(); });
