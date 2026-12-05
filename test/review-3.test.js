// Final pre-mainnet review (28 Nov 2026). Each finding's proof of concept states what should hold. They
// failed while the findings were open; now they are regression tests for the fixes. See docs/review-3.md.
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
  oc = await deploy(art('Overclock'), poster, BOND, WINDOW, WINDOW, ZERO, treasury.address, 0, 10000n, 0, ZERO);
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

// ------------------------------------------------------------------ F-2 (Medium): R-10 ping-pong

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

const bal = (a) => provider.getBalance(a);
const cost = (rc) => rc.gasUsed * rc.gasPrice;

test('F-2: an earlier commitment takes over a later committer\'s claim once, and the later one cannot take it back', async () => {
  const jobId = await post(parseEther('1'));
  const c = honestClaim();
  const commitOf = (who) => oc.claimCommitment(jobId, who.address, c.root, c.outputs, c.newState);
  const args = [jobId, c.root, c.outputs, c.newState];
  await send(oc.connect(opA).commitClaim(await commitOf(opA))); // A commits first
  await send(oc.connect(opB).commitClaim(await commitOf(opB))); // B a block later
  await send(oc.connect(opB).claim(...args, { value: await oc.bondFor(jobId) })); // but B claims first
  const rc = await send(oc.connect(opA).claim(...args, { value: await oc.bondFor(jobId) }));
  assert.equal(events(rc, 'TakenOver')[0].copier, opB.address, 'the earlier committer takes over');
  await assert.rejects(send(oc.connect(opB).claim(...args, { value: await oc.bondFor(jobId), gasLimit: 500_000 })), 'the later committer cannot take it back');
  // a third party that committed after the first claim cannot take it either
  const opC = signers[4];
  await send(oc.connect(opC).commitClaim(await oc.claimCommitment(jobId, opC.address, c.root, c.outputs, c.newState)));
  await assert.rejects(send(oc.connect(opC).claim(...args, { value: await oc.bondFor(jobId), gasLimit: 500_000 })));
  assert.equal((await oc.jobs(jobId)).claimant, opA.address);
});

test('F-2: a takeover during a game keeps the accounting: the taker answers for the claim and every bond balances', async () => {
  const fee = parseEther('1');
  const jobId = await post(fee);
  const c = honestClaim();
  const args = [jobId, c.root, c.outputs, c.newState];
  const [copier, challenger] = [opB, signers[5]];
  const B = await oc.bondFor(jobId);
  const ocBal0 = await bal(await oc.getAddress()), slashed0 = await oc.slashed();
  await send(oc.connect(opA).commitClaim(await oc.claimCommitment(jobId, opA.address, ...args.slice(1))));
  const k0 = await bal(copier.address), a0 = await bal(opA.address), h0 = await bal(challenger.address);
  let kGas = cost(await send(oc.connect(copier).claim(...args, { value: B }))); // a copy gets in first, no commitment
  const gameId = (await oc.gameCount());
  const hGas = cost(await send(oc.connect(challenger).challenge(jobId, { value: B })));
  // mid-game, the committed operator takes the claim over: the copier gets its bond back
  let aGas = cost(await send(oc.connect(opA).claim(...args, { value: B })));
  assert.equal((await bal(copier.address)) + kGas - k0, 0n, 'the copier is refunded exactly');
  // the claimant (now A) does not answer, so it loses: A's bond pays, not the copier's
  await warp(WINDOW + 1);
  const tGas = cost(await send(oc.connect(challenger).timeout(gameId)));
  const cut = B - B / 2n;
  assert.equal((await bal(opA.address)) + aGas - a0, -B, 'the taker\'s bond pays for the lost game');
  assert.equal((await bal(challenger.address)) + hGas + tGas - h0, B - cut, 'the challenger gets its bond back and half the claimant\'s');
  assert.equal((await oc.slashed()) - slashed0, cut);
  assert.equal((await oc.jobs(jobId)).claimant, ZERO, 'the job reopens');
  // solvency: since the post, the contract gained only the slashed share (the open fee was already in)
  assert.equal((await bal(await oc.getAddress())) - ocBal0, cut);
});

test('F-2: a restarted operator rebuilds its commitment and takes over a copy once, then stops', async () => {
  const jobId = await post(parseEther('1'));
  const c = honestClaim();
  const args = [jobId, c.root, c.outputs, c.newState];
  await send(oc.connect(opA).commitClaim(await oc.claimCommitment(jobId, opA.address, ...args.slice(1))));
  await send(oc.connect(opB).claim(...args, { value: await oc.bondFor(jobId) })); // a copy, no commitment
  const log = [];
  const a = new Operator({ oc, signer: opA, name: 'A', log: (e) => log.push(e) }); // fresh: nothing in memory
  a.only = new Set([Number(jobId)]);
  for (let i = 0; i < 3; i++) await a.tick();
  const tk = log.filter((e) => e.events?.some((x) => x.name === 'TakenOver')).length;
  assert.equal(tk, 1, `${tk} takeovers`);
  assert.equal((await oc.jobs(jobId)).claimant, opA.address);
});

test('F-2: an operator does not take over with a commitment someone else stored for it on a claim its trace disagrees with', async () => {
  const jobId = await post(parseEther('1'));
  const c = honestClaim();
  const wrongOut = c.outputs.slice(0, -1) + (c.outputs.at(-1) === '0' ? '1' : '0');
  const args = [jobId, c.root, wrongOut, c.newState];
  // anyone can store any commitment hash: a liar stores one under A's address for its own wrong claim
  await send(oc.connect(opB).commitClaim(await oc.claimCommitment(jobId, opA.address, ...args.slice(1))));
  await send(oc.connect(opB).claim(...args, { value: await oc.bondFor(jobId) }));
  const log = [];
  const a = new Operator({ oc, signer: opA, name: 'A', log: (e) => log.push(e) });
  a.only = new Set([Number(jobId)]);
  await a.tick();
  assert.equal(log.filter((e) => e.events?.some((x) => x.name === 'TakenOver')).length, 0, 'the operator took over a wrong claim');
  assert.equal((await oc.jobs(jobId)).claimant, opB.address);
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
// A contract on the fake chain that answers isCPU, standing in for TapeOut's factory.
let fakeFactory = null;
async function standInFactory() {
  if (fakeFactory) return fakeFactory;
  const { key, url } = await chain196();
  const w = new Wallet(key, new JsonRpcProvider(url));
  const f = await new ContractFactory(art('TapeOutFactoryLocal').abi, art('TapeOutFactoryLocal').bytecode, w).deploy();
  await f.waitForDeployment();
  return (fakeFactory = await f.getAddress());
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
  const before = JSON.parse(readFile(join(dir, 'deployments', '196.json'), 'utf8'));
  const v1 = before.retired?.overclock ?? before.overclock; // once v2 is live, a redeploy keeps the same v1 as retired
  // the fake chain has no TapeOut factory: point --factory at a stand-in that answers isCPU (--other-factory)
  const f = await run('scripts/deploy-stack.js', ['--help'], { cwd: dir, env: { RPC_URL: url, PRIVATE_KEY: key } });
  assert.notEqual(f.code, 0, 'deploy-stack.js refuses chain 196');
  const factory = await standInFactory();
  const d = await run('scripts/deploy.js', ['--bond', '0.01', '--move-time', '300', '--no-runner', '--factory', factory, '--other-factory', '--treasury', '0x2222222222222222222222222222222222222222', '--yes'], { cwd: dir, env: { RPC_URL: url, PRIVATE_KEY: key } });
  assert.equal(d.code, 0, d.out);
  const dep = JSON.parse(readFile(join(dir, 'deployments', '196.json'), 'utf8'));
  assert.equal(dep.retired.overclock, v1, 'the v1 contract is kept as retired');
  assert.equal(dep.machines.life.processor, '0xb00f10bb4b2f32c561bf90e205e543d0a2395971');
  assert.deepEqual([dep.machines.life.circuitId, dep.machines.cpu.circuitId], [5, 6]);
  const build = async () => {
    const b = await run('scripts/build-web.js', ['web/demo-run.json', join(dir, 'site.html')], { cwd: dir, env: {} });
    assert.equal(b.code, 0, b.out);
    return JSON.parse(/<script id="run-config" type="application\/json">(.*?)<\/script>/s.exec(readFile(join(dir, 'site.html'), 'utf8'))[1]);
  };
  let cfg = await build();
  const net = cfg.networks.mainnet;
  console.log(`    F-1: default network ${cfg.default}, mainnet processor ${net.processor}, machines ${JSON.stringify(net.machines)}`);
  // the mainnet machines are on our processor (src/mcp.js MACHINES): #5 the 8x8 Life board, #6 the 4-bit CPU.
  // 0x08348aec... is the testnet TapeOutLocal processor: on chain 196 isCPU() is false for it, so every postJob reverts.
  assert.equal(net.processor.toLowerCase(), '0xb00f10bb4b2f32c561bf90e205e543d0a2395971', `"Run a job" on mainnet would post to ${net.processor}`);
  assert.deepEqual(net.machines, { life: 5, cpu: 6 });
  assert.equal(net.overclock, dep.overclock);
  assert.equal(cfg.default, 'testnet', 'with no mainnet operator, "Run a job" stays on testnet (a mainnet job would wait unclaimed)');
  // once a hosted mainnet operator is configured, "Run a job" switches to mainnet
  writeFile(join(dir, 'deployments', '196.json'), JSON.stringify({ ...dep, operatorUrl: 'https://example.invalid/' }));
  cfg = await build();
  assert.equal(cfg.default, 'mainnet');
  assert.equal(cfg.networks.mainnet.operatorUrl, 'https://example.invalid/');
  // a testnet processor in the mainnet file is refused at build time
  writeFile(join(dir, 'deployments', '196.json'), JSON.stringify({ ...dep, machines: JSON.parse(readFile(join(dir, 'deployments', '1952.json'), 'utf8')).machines }));
  const bad = await run('scripts/build-web.js', ['web/demo-run.json', join(dir, 'site.html')], { cwd: dir, env: {} });
  assert.notEqual(bad.code, 0, 'build-web.js mixed a testnet processor into the mainnet config');
});

test('F-3: the mainnet deploy waits for a confirmation: without --yes and without a terminal it refuses', { timeout: 120000 }, async () => {
  const { key, url } = await chain196();
  const dir = scratch();
  const before = readFile(join(dir, 'deployments', '196.json'), 'utf8');
  const r = await run('scripts/deploy.js', ['--bond', '0.01', '--move-time', '300', '--no-runner', '--factory', await standInFactory(), '--other-factory', '--treasury', '0x2222222222222222222222222222222222222222'], { cwd: dir, env: { RPC_URL: url, PRIVATE_KEY: key } });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /bond .*0\.01/s, 'the parameters are printed first');
  assert.match(r.out, /--yes/);
  assert.equal(readFile(join(dir, 'deployments', '196.json'), 'utf8'), before, 'nothing was written');
});

test('F-3: deployProblems on mainnet refuses a zero or unknown factory and a zero treasury', () => {
  const base = { chainId: 196, window: 3600, moveTime: 300, noRunner: true, bond: '0.01', treasury: '0x2222222222222222222222222222222222222222' };
  assert.deepEqual(deployProblems(base), []);
  assert.match(deployProblems({ ...base, factory: ZERO }).join(), /factory 0/);
  assert.match(deployProblems({ ...base, factory: '0x1111111111111111111111111111111111111111' }).join(), /other-factory/);
  assert.deepEqual(deployProblems({ ...base, factory: '0x1111111111111111111111111111111111111111', otherFactory: true }), []);
  assert.match(deployProblems({ ...base, treasury: ZERO }).join(), /treasury 0/);
  assert.deepEqual(deployProblems({ chainId: 1952, window: 120, factory: ZERO, treasury: ZERO }), [], 'testnets and local chains may');
});

test('F-3: the mainnet deploy refuses a zero factory (any contract accepted as a processor) and a zero treasury', { timeout: 120000 }, async () => {
  const base = { chainId: 196, window: 3600, moveTime: 300, noRunner: true, bond: '0.01', treasury: '0x2222222222222222222222222222222222222222' };
  const ZERO = '0x0000000000000000000000000000000000000000';
  const { key, url } = await chain196();
  const dir = scratch();
  const r = await run('scripts/deploy.js', ['--bond', '0.01', '--move-time', '300', '--no-runner', '--factory', ZERO, '--treasury', ZERO, '--yes'], { cwd: dir, env: { RPC_URL: url, PRIVATE_KEY: key } });
  const deployed = existsSync(join(dir, 'deployments', '196.json')) && JSON.parse(readFile(join(dir, 'deployments', '196.json'), 'utf8')).factory === ZERO;
  console.log(`    F-3: deploy.js on chain 196 with --factory 0x0 --treasury 0x0 exited ${r.code}${deployed ? ' and deployed' : ''}`);
  assert.notEqual(r.code, 0, 'deploy.js deployed an immutable mainnet Overclock with factory 0 (no processor check) and treasury 0 (fees and slashes burned)');
  assert.match(r.out, /factory 0/);
  assert.match(r.out, /treasury 0/);
  assert.ok(deployProblems({ ...base }).length === 0, 'sanity: the base arguments pass');
});

test('F-3: the playground deploy (TapeOut stand-in factory) refuses to run on X Layer mainnet', { timeout: 300000 }, async () => {
  const { key, url } = await chain196();
  const dir = scratch();
  const r = await run('scripts/deploy-stack.js', ['--bond', '0.01', '--window', '3600', '--no-runner', '--yes'], { cwd: dir, env: { RPC_URL: url, PRIVATE_KEY: key } });
  const factory = existsSync(join(dir, 'deployments', '196.json')) ? JSON.parse(readFile(join(dir, 'deployments', '196.json'), 'utf8')).factory : null;
  console.log(`    F-3: deploy-stack.js on chain 196 exited ${r.code}; deployments/196.json factory now ${factory}`);
  assert.notEqual(r.code, 0, 'deploy-stack.js deployed TapeOutFactoryLocal and an Overclock bound to it on chain 196, and overwrote deployments/196.json');
});

test('teardown: the fake chain 196', async () => { if (fake196) await fake196.server.close(); });
