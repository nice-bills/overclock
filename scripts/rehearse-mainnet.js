// Rehearse Overclock v2 end to end against the REAL TapeOut contracts, on a LOCAL fork of X Layer mainnet
// (chain 196). TapeOut has no testnet, so this is the last free check before any mainnet spend.
//
//   npm run rehearse:mainnet                 # starts `hardhat node` (a fork of chain 196: reads only), tears it down
//   node scripts/rehearse-mainnet.js --rpc http://127.0.0.1:8545     # use the fork `npm run fork` already runs
//   node scripts/rehearse-mainnet.js --short [--no-doc]              # a few minutes: 4 generations, one miner (the test)
//
// Everything is signed by throwaway keys made in this process and funded on the fork (hardhat_setBalance, which
// a real RPC refuses); the script refuses any --rpc that is not on this machine and any chain that is not 196.
// The only calls that leave this machine are reads: the fork's own reads of rpc.xlayer.tech, eth_gasPrice and one
// eth_getBalance, to price the gas the fork measured. No transaction is ever sent to a real network.
//
//   1. deploy   scripts/deploy.js with the planned mainnet command (--no-runner --bond 0.01 --window 3600 --move-time 300
//               --bond-bps 10000 --fee-bps 200, a separate --treasury, TapeOut's real factory); refusals first
//   2. life     the real 8x8 Life board (circuit #5 of the real processor) as a job: honest claim, a watcher
//               re-runs it, the window passes, finalize; the result equals the off-chain evaluator, a plain Life
//               simulation AND TapeOut's own on-chain step() (eth_call), beat by beat
//   3. fabx     the real failing FabX miners (#4890, #4897, #2346 on the real miner processor, not mirrored):
//               a liar claims what FabX expects, a watcher challenges, dissects (and is restarted mid-dispute, behind
//               an RPC that caps eth_getLogs at 100 blocks like X Layer's), proves the wrong gate with resolveLeaf
//               reading the real TapeOut netlist; the liar is slashed, the honest claim finalizes
//   4. edges    withdraw (the owed ledger), cancel of an unclaimed job after CANCEL_WINDOWS, the sweep, the bytecode guard
//   5. certificates  the Certificates registry (contracts/Certificates.sol) deployed with the netlist guard ON, and every FabX
//               miner certificate (docs/certificates/*.json, 1,317 of them) filed by scripts/attest-certificates.js against the
//               real TapeOut: each record is checked on-chain against the real processor's netlist; tampered, unknown and
//               fake-processor records are refused; the gas of all of them prices the real filing
//   6. cost     gas per step, priced at the current mainnet gas price, into docs/mainnet-rehearsal.md
//
// Options: --rpc <local url>  --short  --beats <n> (Life generations, default 40)  --miners <ids>  --fee <okb>
//          --certs <n|all> (certificates filed: 60 by default, 12 with --short, all 1,317 with `all`, which takes hours on a fork)  --gwei <price> (instead of reading eth_gasPrice)  --doc <file> | --no-doc  --out <file> (the run as JSON)
import { spawn, execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, JsonRpcProvider, Wallet, formatEther, parseEther } from 'ethers';
import http from 'node:http';
import https from 'node:https';
// The fork is a local node that goes quiet for a minute at a time (70 s of serial step() calls); a kept-alive socket it
// has dropped meanwhile surfaces as an uncaught ECONNRESET. No connection reuse, so each request opens its own.
http.globalAgent = new http.Agent({ keepAlive: false });
https.globalAgent = new https.Agent({ keepAlive: false });
import { artifact, loadCircuit, readJob, queryLogs } from '../src/chain.js';
import { Operator, Challenger } from '../src/agents.js';
import { Tree, traceJob, layout } from '../src/trace.js';
import { bytesToHex, hexToBytes, pack, unpack } from '../src/tap02.js';
import { board, PATTERNS, lifeStep } from '../src/life.js';
import { CIRCUITS_FULL_ABI, FACTORY_ABI, XLAYER } from '../src/tapeout.js';
import { officialCheck, vectorFrames, MINER_PROCESSOR, KNOWN_FAILING, MAINNET_RPC } from '../src/certify.js';
import { deployProblems, factoryProblems, MIN_MAINNET_BOND, MIN_MAINNET_WINDOW } from '../src/deploy-checks.js';
const PLANNED_MOVE_TIME = 300; // seconds per move inside a dispute (Overclock.moveTime)
import { CERTIFICATES_ABI, attestationOf, describeRecord, NONE, FLAG_EVERY_INPUT, FLAG_NETLIST_CHECKED } from '../src/certificates-onchain.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const exec = promisify(execFile);
const ZERO = '0x0000000000000000000000000000000000000000';

// ---------------------------------------------------------------------------------------- arguments

const FLAGS = new Set(['short', 'no-doc']);
const opts = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) throw new Error(`unexpected argument ${a}`);
  const k = a.slice(2);
  opts[k] = FLAGS.has(k) ? true : process.argv[++i];
}
const rpc = opts.rpc;
if (rpc && !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/.test(rpc)) {
  console.error(`refusing: ${rpc} is not on this machine. The rehearsal only ever talks to a local fork.`);
  process.exit(1);
}
const short = !!opts.short;
const BEATS = Number(opts.beats ?? (short ? 4 : 40));
const MINERS = String(opts.miners ?? (short ? '4890' : '4890,4897,2346')).split(',').map((s) => Number(s.trim()));
for (const id of MINERS) if (!KNOWN_FAILING.some((k) => k.id === id)) { console.error(`#${id} is not one of the failing miners (${KNOWN_FAILING.map((k) => k.id).join(', ')})`); process.exit(1); }
const FEE = parseEther(opts.fee ?? '0.0001');
const docFile = opts['no-doc'] ? null : resolve(opts.doc ?? join(ROOT, 'docs/mainnet-rehearsal.md'));
const t0 = Date.now();
const log = (line) => console.log(`${String((Date.now() - t0) / 1000 | 0).padStart(4)}s ${line}`);
const okb = (wei, d = 6) => Number(formatEther(wei)).toFixed(d);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// ---------------------------------------------------------------------------------------- the fork

let node = null;
const cleanups = [];
const stop = () => { for (const f of cleanups.splice(0)) { try { f(); } catch { /* going down anyway */ } } if (node) node.kill('SIGTERM'); };
process.on('exit', stop);
process.on('SIGINT', () => process.exit(130));
let url = rpc;
if (!url) {
  const port = 18000 + Math.floor(Math.random() * 2000);
  node = spawn(join(ROOT, 'node_modules/.bin/hardhat'), ['node', '--port', String(port)], { cwd: ROOT, env: { ...process.env, FORK_URL: process.env.FORK_URL || MAINNET_RPC } });
  let out = '';
  node.stderr.on('data', (d) => { out += d; });
  await new Promise((ok, no) => {
    node.stdout.on('data', (d) => { out += d; if (/Started HTTP/.test(out)) ok(); });
    node.on('exit', () => no(new Error(`hardhat node exited before it started:\n${out.slice(-800)}`)));
    setTimeout(() => no(new Error(`hardhat node did not start in 120 s:\n${out.slice(-800)}`)), 120_000);
  });
  url = `http://127.0.0.1:${port}`;
}
const provider = new JsonRpcProvider(url, undefined, { staticNetwork: false, cacheTimeout: -1 });
const chainId = Number((await provider.getNetwork()).chainId);
if (chainId !== 196) { console.error(`refusing: the fork reports chain ${chainId}, not 196`); process.exit(1); }
const forkBlock = await provider.getBlockNumber();
log(`fork of X Layer (chain 196) at ${url}, block ${forkBlock}`);

// ---------------------------------------------------------------------------------------- bookkeeping

const steps = []; // every transaction: { phase, who, what, fn, gas, tx }
const checks = []; // every claim this run makes, with what it was compared with
let phase = 'setup';
let peakLocked = 0n; // the most OKB the contract held at once for one job (bonds, fees and that dispute's slashed half), `base` aside
let base = 0n; // slashed shares of earlier disputes, waiting for the sweep: not in play
let oc = null; // the Overclock contract, once deployed
const check = (name, ok, detail = '') => {
  checks.push({ phase, name, ok: !!ok, detail });
  log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!ok) throw new Error(`check failed: ${name}${detail ? ` (${detail})` : ''}`);
};
const step = (who, what, rc, fn = null) => steps.push({ phase, who, what, fn, gas: Number(rc.gasUsed ?? rc.gas), tx: rc.hash ?? rc.tx });
const sample = async () => { if (oc && phase !== 'edges') { const b = (await provider.getBalance(await oc.getAddress())) - base; if (b > peakLocked) peakLocked = b; } };
const wait = async (who, what, txp, fn) => { const rc = await (await txp).wait(); step(who, what, rc, fn); await sample(); return rc; };
const agentLog = (e) => { if (e.tx) step(e.who, e.what, e, e.fn); else if (e.level === 'error') log(`${e.who}: ${e.what}`); };
const warp = async (s) => { await provider.send('evm_increaseTime', [s]); await provider.send('evm_mine', []); };
const chainNow = async () => Number((await provider.send('eth_getBlockByNumber', ['latest', false])).timestamp);
const revert = async (p) => { try { await p; return null; } catch (e) { return e.shortMessage ?? e.reason ?? e.message; } };

// throwaway keys, funded on the fork; the treasury is a different address from the deployer's (mainnet checklist 4)
const names = ['deployer', 'treasury', 'poster', 'operator', 'liar', 'watcher', 'canceller', 'sink', 'attester'];
const who = {};
for (const n of names) {
  who[n] = Wallet.createRandom().connect(provider);
  await provider.send('hardhat_setBalance', [who[n].address, '0x' + (10n * 10n ** 18n).toString(16)]);
}
const addrName = new Map(Object.entries(who).map(([k, w]) => [w.address.toLowerCase(), k]));

// ---------------------------------------------------------------------------------------- 1. deploy

phase = 'deploy';
const dir = mkdtempSync(join(tmpdir(), 'oc-rehearse-mainnet-'));
cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
mkdirSync(join(dir, 'deployments'));
const V1_BEFORE = JSON.parse(readFileSync(join(ROOT, 'deployments/196.json'), 'utf8')); // once v2 is live, the retired v1 stays the same
copyFileSync(join(ROOT, 'deployments/196.json'), join(dir, 'deployments/196.json')); // deploy.js writes its file here, never into the repo
const deployArgs = (extra) => [join(ROOT, 'scripts/deploy.js'), ...extra];
const planned = ['--bond', MIN_MAINNET_BOND, '--window', String(MIN_MAINNET_WINDOW), '--move-time', String(PLANNED_MOVE_TIME), '--bond-bps', '10000', '--fee-bps', '200', '--no-runner', '--treasury', who.treasury.address, '--yes'];
const runDeploy = (args, key = who.deployer.privateKey) => exec(process.execPath, deployArgs(args), { cwd: dir, env: { ...process.env, RPC_URL: url, PRIVATE_KEY: key } }).then((r) => ({ code: 0, out: r.stdout + r.stderr }), (e) => ({ code: e.code, out: (e.stdout ?? '') + (e.stderr ?? '') }));

// the parameters of the planned command pass src/deploy-checks.js, and each classic mistake is refused by it
check('deployProblems accepts the planned mainnet parameters', deployProblems({ chainId: 196, window: 3600, moveTime: PLANNED_MOVE_TIME, noRunner: true, bond: '0.01', treasury: who.treasury.address }).length === 0);
check('factoryProblems accepts the real TapeOut factory on the fork', (await factoryProblems(provider, XLAYER.factory)).length === 0, XLAYER.factory);
for (const [label, args, want] of [
  ['a 600 s window', ['--bond', '0.01', '--window', '600', '--move-time', '300', '--no-runner', '--treasury', who.treasury.address, '--yes'], /too short for mainnet/],
  ['no --treasury', ['--bond', '0.01', '--window', '3600', '--move-time', '300', '--no-runner', '--yes'], /no --treasury/],
  ['the demo bond', ['--bond', '0.001', '--window', '3600', '--move-time', '300', '--no-runner', '--treasury', who.treasury.address, '--yes'], /too small for mainnet/],
  ['a factory with no code', ['--bond', '0.01', '--window', '3600', '--move-time', '300', '--no-runner', '--treasury', who.treasury.address, '--factory', who.sink.address, '--other-factory', '--yes'], /has no code on this chain/],
]) {
  const r = await runDeploy(args);
  check(`deploy.js refuses ${label} on chain 196`, r.code === 1 && want.test(r.out), r.out.trim().split('\n').pop());
}
check('no refused deploy sent a transaction', (await provider.getTransactionCount(who.deployer.address)) === 0);

log(`deploying: node scripts/deploy.js ${planned.join(' ')}`);
const dep = await runDeploy(planned);
check('the planned mainnet deploy command succeeds on the fork', dep.code === 0, dep.out.trim().split('\n').pop());
const deployment = JSON.parse(readFileSync(join(dir, 'deployments/196.json'), 'utf8'));
step('deployer', 'deploys Overclock v2', { gasUsed: deployment.gas, hash: deployment.tx }, 'deploy');
const abi = artifact('Overclock').abi;
oc = new Contract(deployment.overclock, abi, provider);
const ocAddr = deployment.overclock;
const p = { bond: await oc.bond(), window: Number(await oc.window()), moveTime: Number(await oc.moveTime()), bondBps: await oc.bondBps(), feeBps: await oc.feeBps(), maxLeafGas: await oc.maxLeafGas(), factory: await oc.factory(), treasury: await oc.treasury(), runner: await oc.forcedRunner() };
check('the contract has exactly the planned parameters',
  p.bond === parseEther('0.01') && p.window === 3600 && p.moveTime === PLANNED_MOVE_TIME && p.bondBps === 10000n && p.feeBps === 200n && p.maxLeafGas === 16_000_000n && p.factory.toLowerCase() === XLAYER.factory.toLowerCase() && p.treasury === who.treasury.address && p.runner === ZERO,
  `bond ${formatEther(p.bond)}, window ${p.window}, moveTime ${p.moveTime}, bondBps ${p.bondBps}, feeBps ${p.feeBps}, maxLeafGas ${p.maxLeafGas}, runner none`);
check('deployments/196.json (scratch copy) names the ready-made machines on the real processor', deployment.machines?.life?.processor === XLAYER.machines.life.processor && deployment.retired?.overclock === (V1_BEFORE.retired?.overclock ?? V1_BEFORE.overclock), `v1 kept as retired: ${deployment.retired?.overclock}`);
const runtime = (await provider.getCode(ocAddr)).length / 2 - 1;
const initcode = (artifact('Overclock').bytecode.length - 2) / 2 + 8 * 32;
check('bytecode guard: the runtime is under EIP-170 (24,576) with a margin, the initcode under EIP-3860 (49,152)', runtime <= 24_576 - 512 && initcode <= 49_152, `runtime ${runtime} bytes (${24_576 - runtime} spare), initcode about ${initcode}`);

// ---------------------------------------------------------------------------------------- helpers shared by the jobs

const lock = p.bond + (FEE * p.bondBps) / 10_000n; // what one claim or challenge locks at fee FEE
const mkAgent = (Klass, name, wallet, extra = {}) => new Klass({ oc, signer: wallet, name, log: agentLog, circuits: new Map(), gamePollMs: 60_000, saltDir: null, ...extra });
const postJob = async (wallet, who_, what, cpu, id, inputs, state, beats, perBeat, fee = FEE) => {
  const rc = await wait(who_, what, oc.connect(wallet).postJob(cpu, id, inputs, state, beats, perBeat, { value: fee }), 'postJob');
  return Number(rc.logs.map((l) => { try { return oc.interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === 'JobPosted').args.jobId);
};
const stateOf = (n) => `0x${'00'.repeat(Math.ceil(n / 8))}`;
const realCircuits = (addr) => new Contract(addr, CIRCUITS_FULL_ABI, provider);
const hexEq = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// ---------------------------------------------------------------------------------------- 2. the real 8x8 Life board

phase = 'life';
const lifeId = XLAYER.machines.life.circuitId;
const lifeCpu = realCircuits(XLAYER.machines.life.processor);
const lifeInfo = await lifeCpu.circuitInfo(lifeId);
check('the Life board is the real mainnet circuit #5 (64 cells, 3,712 gates per generation)', Number(lifeInfo.nState) === 64 && Number(lifeInfo.nOut) === 64 && Number(lifeInfo.gateCount) === 3712 && (await new Contract(XLAYER.factory, FACTORY_ABI, provider).isCPU(XLAYER.machines.life.processor)), `${XLAYER.machines.life.processor} #${lifeId}`);
{
  const start = board(8, 8, [[PATTERNS.glider, 1, 1]]);
  const startHex = bytesToHex(pack(start));
  const treasury0 = await provider.getBalance(who.treasury.address);
  const jobId = await postJob(who.poster, 'poster', `posts the Life job: ${BEATS} generations`, XLAYER.machines.life.processor, lifeId, '0x', startHex, BEATS, false);
  const operator = mkAgent(Operator, 'operator', who.operator);
  const watcher = mkAgent(Challenger, 'watcher', who.watcher);
  operator.only = new Set([jobId]);
  watcher.only = new Set([jobId]);
  await operator.tick(); // traces the job with the TAP-02 evaluator on the real netlists, commits, claims
  await sample();
  let j = await readJob(oc, jobId);
  check('the operator claimed the Life job', j.claimant.toLowerCase() === who.operator.address.toLowerCase(), `bond ${formatEther(await oc.bondFor(jobId))} OKB locked`);
  await watcher.tick(); // re-runs it and finds it correct: no transaction
  check('a watcher re-ran the claim and found it correct (it did not challenge)', j.openGames === 0 && (await oc.gameCount()) === 0n && watcher.checked.size === 1);
  check('finalize is refused inside the window', (await revert(oc.connect(who.watcher).finalize.staticCall(jobId))) !== null);
  await warp(p.window + 1);
  await operator.tick(); // finalize
  j = await readJob(oc, jobId);
  check('the Life job finalized after the window', j.finalized);
  const [outputs, newState] = await oc.result(jobId);

  // the same input three ways: the off-chain evaluator, a plain Life simulation, and TapeOut's own contract
  const c = await loadCircuit(provider, XLAYER.machines.life.processor, lifeId);
  const t = traceJob(c, { state: start, inputs: [], beats: BEATS });
  check('result == the off-chain TAP-02 evaluator', hexEq(outputs, bytesToHex(pack(t.outputs))) && hexEq(newState, bytesToHex(pack(t.newState))));
  let sim = start;
  for (let b = 0; b < BEATS; b++) sim = lifeStep(sim, 8, 8);
  check(`result == a plain JS Game of Life, ${BEATS} generations`, hexEq(outputs, bytesToHex(pack(sim))));
  let st = startHex, last;
  const tStep = Date.now();
  for (let b = 0; b < BEATS; b++) { last = await lifeCpu.step(lifeId, st, '0x'); st = last[0]; }
  check(`result == TapeOut's own on-chain step(), ${BEATS} eth_calls on the real circuit`, hexEq(outputs, last[1]) && hexEq(newState, last[0]), `${((Date.now() - tStep) / 1000).toFixed(1)} s`);
  const cut = (FEE * p.feeBps) / 10_000n;
  check('the treasury got exactly its 2% cut of the fee', (await provider.getBalance(who.treasury.address)) - treasury0 === cut, `${formatEther(cut)} OKB`);
}

// ---------------------------------------------------------------------------------------- 3. the real failing FabX miners

phase = 'fabx';
// X Layer's public RPC answers eth_getLogs over at most 100 blocks. The watcher reaches the chain through this
// proxy, which refuses a longer range with the same words, so a restarted watcher has to walk its logs in chunks
// (src/chain.js queryLogs; the 1 Dec testnet bug). A range that ends before the fork block cannot hold an event of
// the contract deployed after it, so that is answered here with [] instead of asking mainnet 1,200 times.
const capped = { calls: 0, refused: 0, chunks: 0, skipped: 0 };
const proxy = createServer(async (req, res) => {
  let body = '';
  for await (const d of req) body += d;
  const one = async (m) => {
    if (m.method === 'eth_getLogs') {
      capped.calls++;
      const f = m.params[0];
      const num = async (x) => (x === undefined || x === 'latest' ? provider.getBlockNumber() : Number(x));
      const [from, to] = [await num(f.fromBlock), await num(f.toBlock)];
      if (to - from + 1 > 100) { capped.refused++; return { jsonrpc: '2.0', id: m.id, error: { code: -32000, message: 'block range greater than 100 max' } }; }
      capped.chunks++;
      if (to < forkBlock) { capped.skipped++; return { jsonrpc: '2.0', id: m.id, result: [] }; }
    }
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(m) });
    return r.json();
  };
  const msg = JSON.parse(body);
  const out = Array.isArray(msg) ? await Promise.all(msg.map(one)) : await one(msg);
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(out));
});
await new Promise((ok) => proxy.listen(0, '127.0.0.1', ok));
cleanups.push(() => proxy.close());
const cappedProvider = new JsonRpcProvider(`http://127.0.0.1:${proxy.address().port}`, undefined, { staticNetwork: false, cacheTimeout: -1, batchMaxCount: 1 });
const watcherWallet = () => new Wallet(who.watcher.privateKey, cappedProvider);
const makeWatcher = (onLog) => new Challenger({ oc: new Contract(ocAddr, abi, cappedProvider), signer: watcherWallet(), name: 'watcher', log: onLog, circuits: new Map(), gamePollMs: 60_000, saltDir: null });

// What FabX expects, what the miner does, and the lie that claims what FabX expects (scripts/fabx-on-chain.js `forge`):
// one wrong gate when that is enough, two or more when it takes several. The dispute ends on the first of them.
function forge(c, m) {
  const trace = (fault = -1) => traceJob(c, { inputs: m.inputBits, beats: m.beats, perBeat: true, fault });
  const honest = trace();
  const L = layout(c, m.beats);
  const lastBeatStart = (m.beats - 1) * L.B;
  const same = (t) => t.outputs.length === m.expected.length && t.outputs.every((v, i) => v === m.expected[i]);
  const lastBeat = [], everything = [];
  for (let q = 0; q < L.n; q++) {
    if (q % L.B < 2 + c.nIn) continue; // constants and inputs are not gates
    everything.push(q);
    if (q >= lastBeatStart) lastBeat.push(q);
  }
  for (const pool of [lastBeat, everything]) {
    for (const a of pool) if (same(trace(a))) return { honest, faults: [a], forged: trace(a) };
    for (const a of pool) for (const b of pool) if (b > a && same(trace([a, b]))) return { honest, faults: [a, b], forged: trace([a, b]) };
  }
  throw new Error(`no one or two wrong gates make #${m.id} give FabX's answer ${m.expected.join('')}`);
}

const fixture = JSON.parse(readFileSync(join(ROOT, 'test/fixtures/fabx-failing.json'), 'utf8'));
const minerCpu = realCircuits(MINER_PROCESSOR);
const minerCache = new Map();
const plans = [];
for (const id of MINERS) {
  // the miner's netlist comes from the real contract on the fork and must be the bytes FabX's vectors were checked against
  const fx = fixture.miners.find((x) => x.id === id);
  const info = await minerCpu.circuitInfo(id);
  const netlist = hexToBytes(await minerCpu.netlist(id));
  check(`#${id}: the real miner processor's netlist is the netlist the failing FabX vector was checked against`, bytesToHex(netlist) === fx.netlist.toLowerCase() && Number(info.nIn) === fx.nIn && Number(info.nOut) === fx.nOut, `${MINER_PROCESSOR} #${id}, ${netlist.length} bytes, ${info.gateCount} gates`);
  const task = { taskId: fx.taskId, ...fixture.tasks[fx.taskId] };
  const check1 = officialCheck({ nIn: fx.nIn, nOut: fx.nOut, netlist }, task, fixture.vectors[fx.taskId]);
  const ff = check1.firstFailure;
  const cycle = ff.cycle, beats = cycle + 1;
  const outFrame = Math.ceil(fx.nOut / 8);
  const c = await loadCircuit(provider, MINER_PROCESSOR, id, minerCache);
  const m = { id, task: task.name.match(/^GC-\d+/)?.[0] ?? `task ${task.taskId}`, nIn: fx.nIn, nOut: fx.nOut, nState: Number(info.nState), gates: Number(info.gateCount), vector: { index: ff.index, input: ff.input, cycle }, beats, inputBits: vectorFrames(ff.input, task, fx.nIn).slice(0, beats).flat(), expected: unpack(hexToBytes(ff.expected).slice(cycle * outFrame, (cycle + 1) * outFrame), fx.nOut), circuit: c };
  const f = forge(c, m);
  Object.assign(m, { honestOutputs: f.honest.outputs, faults: f.faults, forged: f.forged, tree: new Tree(f.forged.leaves) });
  plans.push(m);
}

const results = [];
let restarts = 0;
for (const [n, m] of plans.entries()) {
  const mark = steps.length;
  const jobId = await postJob(who.poster, 'poster', `posts job on #${m.id} (${m.task}), ${m.beats} beat${m.beats > 1 ? 's' : ''}, FabX vector #${m.vector.index}`, MINER_PROCESSOR, m.id, bytesToHex(pack(m.inputBits)), stateOf(m.nState), m.beats, true);
  const treasuryBefore = await oc.slashed();
  base = treasuryBefore;
  // the liar claims what FabX expects, as if the miner passed
  const liar = mkAgent(Operator, 'liar', who.liar, { commit: false });
  liar.mine.set(jobId, 'lie');
  liar.traces.set(`${jobId}:lie`, { t: m.forged, tree: m.tree, c: m.circuit });
  const claim = { root: m.tree.root, outputs: bytesToHex(pack(m.forged.outputs)), newState: bytesToHex(pack(m.forged.newState)) };
  const bond0 = await oc.bondFor(jobId);
  await liar.send(`claims ${m.expected.join('')}, what FabX expects, for #${m.id}`, 'claim', jobId, claim.root, claim.outputs, claim.newState, { value: bond0 });
  await sample();

  // the watcher challenges and plays the dissection; it is restarted once mid-dispute (a fresh process with no memory)
  let watcher = makeWatcher(agentLog);
  let restarts_ = 0;
  watcher.only = new Set([jobId]);
  let restartedAt = 0, adopted = false;
  const [calls0, walked0, skipped0, refused0] = [capped.calls, capped.chunks, capped.skipped, capped.refused];
  const moves = () => steps.slice(mark).filter((s) => s.who === 'watcher' && ['challenge', 'pick16'].includes(s.fn)).length;
  for (let i = 0; i < 80 && Number(await oc.strikes(jobId)) === 0; i++) {
    await watcher.tick();
    await sample();
    // killed and replaced once, after its challenge (the first miner) or after its first pick (the others): a process
    // with no memory of the game that has to find it again in the logs
    if (restarts_ < 1 && moves() >= (n === 0 ? 1 : 2)) {
      watcher = makeWatcher((e) => { if (/before a restart/.test(e.what ?? '')) adopted = true; agentLog(e); });
      watcher.only = new Set([jobId]);
      restarts_++; restarts++;
      log(`#${m.id}: the watcher process was restarted after its move ${moves()}; the new one starts with no memory`);
      continue;
    }
    await liar.playGames();
    await sample();
  }
  const strikes = Number(await oc.strikes(jobId));
  const resolved = (await queryLogs(oc, oc.filters.Resolved(jobId), forkBlock)).map((e) => ({ winner: e.args.winner, reason: e.args.reason }));
  check(`#${m.id}: the liar was slashed (one strike) by the watcher`, strikes === 1 && resolved.some((r) => r.winner.toLowerCase() === who.watcher.address.toLowerCase()), `${resolved.map((r) => r.reason).join(', ')}; the lie changed ${m.faults.length > 1 ? 'leaves' : 'leaf'} ${m.faults.join(', ')}; ${steps.slice(mark).filter((s) => s.fn === 'reveal16').length} dissection round(s)`);
  check(`#${m.id}: the liar's bond was split: half to the watcher, half held for the treasury`, (await oc.slashed()) - treasuryBefore === bond0 - bond0 / 2n, `${formatEther(bond0 - bond0 / 2n)} OKB`);
  check(`#${m.id}: the restarted watcher took the game over from the chain's logs and finished it`, restarts_ > 0 && adopted, `eth_getLogs calls ${capped.calls - calls0} (${capped.refused - refused0} refused as over 100 blocks, ${capped.chunks - walked0} walked in chunks, ${capped.skipped - skipped0} of them before the contract existed)`);

  // an honest claim (now at twice the bond), the window passes, finalize; the watcher's wallet plays the honest operator as in fabx-on-chain
  const honest = mkAgent(Operator, 'watcher', who.watcher);
  honest.only = new Set([jobId]);
  await honest.tick();
  await sample();
  check(`#${m.id}: after the slash the honest claim puts up twice the bond`, (await readJob(oc, jobId)).claimant.toLowerCase() === who.watcher.address.toLowerCase() && (await oc.bondFor(jobId)) === 2n * bond0, `${formatEther(2n * bond0)} OKB`);
  await warp(p.window + 1);
  await honest.tick();
  const j = await readJob(oc, jobId);
  const [outputs] = await oc.result(jobId);
  const finalBits = unpack(hexToBytes(outputs), m.nOut).join('');
  check(`#${m.id}: the honest result finalized: the miner's own output, not what FabX expects`, j.finalized && finalBits === m.honestOutputs.join('') && finalBits !== m.expected.join(''), `miner gives ${finalBits}, FabX expects ${m.expected.join('')}`);
  // TapeOut's own contract on the same input, beat by beat
  let st = stateOf(m.nState), last;
  for (let b = 0; b < m.beats; b++) last = await minerCpu.step(m.id, st, bytesToHex(pack(m.inputBits.slice(b * m.nIn, (b + 1) * m.nIn)))), st = last[0];
  check(`#${m.id}: the finalized output == TapeOut's own on-chain step()`, hexEq(outputs, last[1]));
  results.push({ id: m.id, task: m.task, jobId, getLogs: { calls: capped.calls - calls0, refused: capped.refused - refused0, chunks: capped.chunks - walked0, skipped: capped.skipped - skipped0 }, beats: m.beats, gates: m.gates, faults: m.faults, vector: m.vector, expected: m.expected.join(''), minerOutput: finalBits, gas: steps.slice(mark).reduce((a, s) => a + s.gas, 0) });
  await sample();
}

// ---------------------------------------------------------------------------------------- 4. withdraw, cancel, sweep

phase = 'edges';
const posterOc = (w) => oc.connect(w);
{
  // cancel: an unclaimed job's fee comes back to the poster, but only after CANCEL_WINDOWS windows, and only to the poster
  const windows = Number(await oc.CANCEL_WINDOWS());
  const jobId = await postJob(who.canceller, 'canceller', 'posts a job nobody claims', XLAYER.machines.life.processor, lifeId, '0x', stateOf(64), 1, false);
  const opened = Number(await oc.openedAt(jobId));
  check('cancel is refused at once', (await revert(posterOc(who.canceller).cancel.staticCall(jobId)))?.includes('too soon'));
  await warp(windows * p.window - (await chainNow() - opened) - 30);
  check(`cancel is still refused ${windows} windows less 30 s after the job opened`, (await revert(posterOc(who.canceller).cancel.staticCall(jobId)))?.includes('too soon'));
  await warp(60);
  check('only the poster can cancel', (await revert(posterOc(who.liar).cancel.staticCall(jobId))) !== null);
  const before = await provider.getBalance(who.canceller.address);
  const rc = await wait('canceller', `cancels the unclaimed job after ${windows} windows`, posterOc(who.canceller).cancel(jobId), 'cancel');
  const after = await provider.getBalance(who.canceller.address);
  check(`cancel after ${windows} windows refunds the whole fee`, after - before + rc.gasUsed * rc.gasPrice === FEE && (await oc.cancelled(jobId)), `${formatEther(FEE)} OKB`);
  check('a cancelled job takes no claim', (await revert(posterOc(who.operator).claim.staticCall(jobId, '0x' + '11'.repeat(32), '0x' + '00'.repeat(8), '0x' + '00'.repeat(8), { value: lock })))?.includes('claimed'));
}
{
  // withdraw: a payout the recipient refuses is credited to `owed`, and its owner collects it with withdraw(to)
  const jobId = await postJob(who.poster, 'poster', 'posts a job that will be cancelled by a contract that refuses money', XLAYER.machines.life.processor, lifeId, '0x', stateOf(64), 1, false);
  await warp(Number(await oc.CANCEL_WINDOWS()) * p.window + 1);
  await provider.send('hardhat_setCode', [who.poster.address, '0x60006000fd']); // PUSH 0 PUSH 0 REVERT: refuses any payment
  await wait('poster', 'cancels; its own address refuses the refund', posterOc(who.poster).cancel(jobId), 'cancel');
  await provider.send('hardhat_setCode', [who.poster.address, '0x']);
  check('a refund that is refused is credited to the owed ledger, not lost', (await oc.owed(who.poster.address)) === FEE && (await oc.owed(who.sink.address)) === 0n, `${formatEther(FEE)} OKB owed`);
  const owedBalance = await provider.getBalance(ocAddr);
  check('the contract holds exactly what it owes (and the slashed share)', owedBalance === FEE + (await oc.slashed()), `${formatEther(owedBalance)} OKB`);
  check('nobody else can withdraw it', (await revert(posterOc(who.liar).withdraw.staticCall(who.liar.address)))?.includes('nothing owed'));
  const sink0 = await provider.getBalance(who.sink.address);
  await wait('poster', 'withdraws what the contract owes, to another address', posterOc(who.poster).withdraw(who.sink.address), 'withdraw');
  check('withdraw(to) pays the owed amount to `to` and clears the ledger', (await provider.getBalance(who.sink.address)) - sink0 === FEE && (await oc.owed(who.poster.address)) === 0n);
  check('a second withdraw is refused', (await revert(posterOc(who.poster).withdraw.staticCall(who.sink.address)))?.includes('nothing owed'));
}
{
  // sweep: the treasury's half of every slashed bond is pulled to the treasury address
  const slashed = await oc.slashed();
  const t0b = await provider.getBalance(who.treasury.address);
  await wait('anyone', 'sweeps the slashed share to the treasury', oc.connect(who.sink).sweep(), 'sweep');
  check('sweep sends the treasury its half of every slashed bond', (await provider.getBalance(who.treasury.address)) - t0b === slashed && slashed > 0n, `${formatEther(slashed)} OKB`);
  const left = await provider.getBalance(ocAddr);
  check('after every job settled, the contract holds nothing', left === 0n, `${formatEther(left)} OKB left`);
}

// ---------------------------------------------------------------------------------------- 5. the Certificates registry

phase = 'certificates';
const SHORT_CERTS = [4890, 4897, 2346, 1648, 54, 325, 310, 4832, 1, 979, 1613, 1262]; // the three failures of class A, class B failures, an unsound pair, certified ones
const certsDir = join(ROOT, 'docs/certificates');
const certFiles = readdirSync(certsDir).filter((f) => f.endsWith('.json')).sort();
// The fork fetches every netlist from mainnet one storage read at a time (3 to 12 s each the first time), so the default
// files a spread of 60 certificates (the 12 above, the five largest netlists, then an even spread of the rest); --certs all
// files all 1,317 and takes hours; --short files the 12.
const certMeta = certFiles.map((f) => { const c = JSON.parse(readFileSync(join(certsDir, f), 'utf8')); return { f, id: Number(f.match(/-(\d+)\.json$/)[1]), bytes: c.design.netlistBytes, covers: c.shape.covers.length }; });
const certN = opts.certs === 'all' ? certMeta.length : Number(opts.certs ?? (short ? SHORT_CERTS.length : 60));
const onlyIds = opts.certs === 'all' ? null : (() => {
  const pick = new Set(SHORT_CERTS);
  if (!short || opts.certs !== undefined) {
    for (const m of [...certMeta].sort((x, y) => y.bytes - x.bytes).slice(0, 5)) pick.add(m.id);
    for (let i = 0; pick.size < certN && i < certMeta.length * 4; i += Math.max(1, Math.floor(certMeta.length / certN))) pick.add(certMeta[i % certMeta.length].id);
  }
  return [...pick].slice(0, Math.max(certN, SHORT_CERTS.length));
})();
const runScript = (script, args, key, cwd = dir) => exec(process.execPath, [join(ROOT, 'scripts', script), ...args], { cwd, env: { ...process.env, RPC_URL: url, PRIVATE_KEY: key }, maxBuffer: 64 * 1024 * 1024 }).then((r) => ({ code: 0, out: r.stdout + r.stderr }), (e) => ({ code: e.code, out: (e.stdout ?? '') + (e.stderr ?? '') }));
const certKey = who.attester.privateKey;
const nonce0 = await provider.getTransactionCount(who.attester.address);

// the deploy: refused without --mainnet, refused without the netlist guard, refused without a confirmation; no transaction for any of them
for (const [label, args, want] of [
  ['no --mainnet', [], /pass --mainnet/],
  ['the netlist guard turned off', ['--mainnet', '--no-netlist-check', '--yes'], /netlist guard must be on/],
  ['no confirmation (no terminal, no --yes)', ['--mainnet'], /needs a confirmation/],
]) {
  const r = await runScript('deploy-certificates.js', args, certKey);
  check(`deploy-certificates.js refuses ${label} on chain 196`, r.code === 1 && want.test(r.out), r.out.trim().split('\n').pop());
}
check('no refused Certificates deploy sent a transaction', (await provider.getTransactionCount(who.attester.address)) === nonce0);
const certDeploy = await runScript('deploy-certificates.js', ['--mainnet', '--yes'], certKey);
check('the Certificates deploy succeeds on the fork, with the netlist guard ON', certDeploy.code === 0 && /netlist guard ON/.test(certDeploy.out), certDeploy.out.trim().split('\n').slice(-3, -2)[0]);
const certDep = JSON.parse(readFileSync(join(dir, 'deployments/196.json'), 'utf8')).certificates;
const registry = certDep.address;
const reg = new Contract(registry, CERTIFICATES_ABI, provider);
const certRuntime = (await provider.getCode(registry)).length / 2 - 1;
check('the registry is immutable and takes no money: guard on, no owner, no payable function, no receive', (await reg.checkNetlist()) === true && !artifact('Certificates').abi.some((x) => /owner|upgrade|admin|withdraw|set[A-Z]/.test(x.name ?? '') || x.stateMutability === 'payable' || x.type === 'receive' || x.type === 'fallback'), `${certRuntime} bytes of runtime, deploy ${certDep.gas.toLocaleString('en-US')} gas`);
step('deployer', 'deploys the Certificates registry', { gasUsed: certDep.gas, hash: certDep.tx }, 'deploy');

// the guard, against the real TapeOut: a tampered netlist hash, a circuit id that is not there, an address with no processor are refused by the contract
{
  const sample = JSON.parse(readFileSync(join(certsDir, `${MINER_PROCESSOR.toLowerCase()}-2346.json`), 'utf8'));
  const bad = join(dir, 'bad-certs');
  mkdirSync(bad, { recursive: true });
  const variants = {
    'a tampered netlistHash': { name: 'tamper', edit: (c) => { c.design.netlistHash = `0x${'ab'.repeat(32)}`; }, want: /NetlistMismatch/ },
    'a circuit id TapeOut does not have': { name: 'noid', edit: (c) => { c.design.id = 99_999_999; }, want: /NoNetlist|NetlistMismatch/ },
    'an address that is no processor': { name: 'noproc', edit: (c) => { c.design.processor = who.sink.address; }, want: /NoNetlist/ },
  };
  for (const [label, v] of Object.entries(variants)) {
    const c = JSON.parse(JSON.stringify(sample));
    v.edit(c);
    const d = join(bad, v.name);
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'x.json'), JSON.stringify(c));
    const r = await runScript('attest-certificates.js', ['--registry', registry, '--mainnet', '--yes', '--dir', d, '--state', join(dir, `${v.name}.state.json`), '--snapshot', join(dir, `${v.name}.snap.json`)], certKey);
    check(`the registry refuses ${label}: nothing filed`, r.code === 1 && v.want.test(r.out), r.out.trim().split('\n').pop().slice(0, 160));
  }
  const noMainnet = await runScript('attest-certificates.js', ['--registry', registry, '--dir', certsDir, '--only', '4890'], certKey);
  check('attest-certificates.js refuses chain 196 without --mainnet, and without a confirmation', noMainnet.code === 1 && /Pass --mainnet/.test(noMainnet.out)
    && (await runScript('attest-certificates.js', ['--registry', registry, '--mainnet', '--dir', certsDir, '--only', '4890'], certKey)).out.includes('needs a confirmation'));
  check('no refused filing sent a transaction', (await provider.getTransactionCount(who.attester.address)) === nonce0 + 1, 'only the deploy');
}

// the filing itself
log(`filing ${onlyIds ? onlyIds.length : certFiles.length} certificates against the real TapeOut on the fork (the first run reads every netlist from mainnet: minutes)`);
const stateFile = join(dir, 'attest.state.json'), snapFile = join(dir, 'attest.snap.json');
const attestArgs = ['--registry', registry, '--mainnet', '--yes', '--dir', certsDir, '--batch', '20', '--state', stateFile, '--snapshot', snapFile, ...(onlyIds ? ['--only', onlyIds.join(',')] : [])];
const tAttest = Date.now();
const filed = await runScript('attest-certificates.js', attestArgs, certKey);
if (filed.code !== 0) console.error(filed.out.split('\n').filter((l) => /error|Error|reason|data|message|code/.test(l)).slice(0, 30).join('\n'));
check('attest-certificates.js files the certificates', filed.code === 0 && /filed \d+ records/.test(filed.out), filed.out.trim().split('\n').slice(-4).join(' | ').slice(-600));
const attState = JSON.parse(readFileSync(stateFile, 'utf8'));
const attIds = attState.batches.flatMap((b) => b.ids);
const attGas = attState.batches.reduce((a, b) => a + b.gas, 0);
for (const b of attState.batches) step('attester', `files ${b.ids.length} certificates`, { gasUsed: b.gas, hash: b.tx }, 'attestMany');
check(`${attIds.length} records filed in ${attState.batches.length} transactions`, attIds.length === (onlyIds ? onlyIds.length : certFiles.length) && new Set(attIds).size === attIds.length, `${attGas.toLocaleString('en-US')} gas, ${Math.round(attGas / attIds.length).toLocaleString('en-US')} per record, ${((Date.now() - tAttest) / 60000).toFixed(1)} min`);

// every record read back from the chain equals its certificate; every one carries the guard's flag
const wantFiles = certFiles.filter((f) => !onlyIds || onlyIds.includes(Number(f.match(/-(\d+)\.json$/)[1])));
let flagged = 0, every = 0, failuresChecked = 0;
const counts = { certified: 0, failed: 0, 'unsound-reference': 0 };
const mismatches = [];
for (let i = 0; i < wantFiles.length; i += 25) {
  await Promise.all(wantFiles.slice(i, i + 25).map(async (f) => {
    const raw = readFileSync(join(certsDir, f));
    const a = attestationOf(raw);
    const r = await reg.latest(who.attester.address, a.processor, a.circuitId);
    const d = describeRecord(who.attester.address, a.processor, a.circuitId, r);
    counts[d?.verdict] = (counts[d?.verdict] ?? 0) + 1;
    const flags = Number(r.flags);
    if (flags & FLAG_NETLIST_CHECKED) flagged++;
    if (flags & FLAG_EVERY_INPUT) every++;
    const ok = r.netlistHash === a.netlistHash && r.vectorsRoot === a.vectorsRoot && r.certHash === a.certHash && Number(r.verdict) === a.verdict && Number(r.passed) === a.passed && Number(r.total) === a.total
      && Number(r.failVector) === a.failVector && Number(r.failCycle) === a.failCycle && Number(r.challenge) === a.challenge && !!(flags & FLAG_EVERY_INPUT) === a.everyInput && r.overclock.toLowerCase() === a.overclock.toLowerCase() && BigInt(r.jobId) === a.jobId && BigInt(r.jobChainId) === a.jobChainId;
    if (!ok) mismatches.push(f);
    if (a.verdict === 2) failuresChecked++;
  }));
}
check(`every record read back from the registry equals its certificate (${wantFiles.length}, all fields)`, mismatches.length === 0, mismatches.slice(0, 3).join(', '));
check('every record carries the netlist-checked flag: the contract compared it with the real TapeOut', flagged === wantFiles.length, `${flagged} of ${wantFiles.length}`);
if (!onlyIds) check('the verdict counts are 1,204 certified, 71 failed, 42 unsound reference (docs/fabx-findings.md)', counts.certified === 1204 && counts.failed === 71 && counts['unsound-reference'] === 42, `${counts.certified}/${counts.failed}/${counts['unsound-reference']}; ${every} on every input`);
// the three failing miners, by the MCP-visible reader and with their first failing vector and cycle
for (const [id, vec, cyc] of [[4890, 0, 0], [4897, 0, 0], [2346, 17, 4]]) {
  if (onlyIds && !onlyIds.includes(id)) continue;
  const d = describeRecord(who.attester.address, MINER_PROCESSOR, id, await reg.latest(who.attester.address, MINER_PROCESSOR, id));
  check(`#${id}: the on-chain record says failed at vector ${vec}, cycle ${cyc}`, d.verdict === 'failed' && d.firstFailure.vector === vec && d.firstFailure.cycle === cyc && d.netlistCheckedOnChain, `${d.official.passed}/${d.official.total} official vectors pass`);
}
// records are per attester: another attester's slot is empty, and a second attester can file the same circuit without touching the first
{
  const other = who.sink;
  const rec0 = await reg.latest(other.address, MINER_PROCESSOR, 2346);
  const a = attestationOf(readFileSync(join(certsDir, `${MINER_PROCESSOR.toLowerCase()}-2346.json`)), { uri: 'rehearsal' });
  const rc = await wait('sink', 'files one record as a second attester', new Contract(registry, CERTIFICATES_ABI, other).attest(a), 'attest');
  const first = await reg.latest(who.attester.address, MINER_PROCESSOR, 2346);
  check('records are keyed by attester: a second attester files its own and the first one\'s is unchanged', Number(rec0.verdict) === 0 && Number((await reg.latest(other.address, MINER_PROCESSOR, 2346)).verdict) === 2 && Number(first.verdict) === 2 && first.certHash === a.certHash, `${rc.gasUsed} gas for a single filing`);
}
// A record's gas is a fixed part (five storage writes, the event) plus a part that grows with the netlist the guard reads and
// hashes. Fit gas = F x records + P x netlist bytes over the batches just filed, to price all 1,317 without filing them all.
const bytesOf = new Map(certMeta.map((m) => [m.id, m.bytes]));
const fitRows = attState.batches.map((b) => ({ n: b.ids.length, bytes: b.ids.reduce((t, id) => t + bytesOf.get(Number(id.split('#')[1])), 0), gas: b.gas }));
let fit = null;
{
  const [sNN, sNB, sBB, sNG, sBG] = fitRows.reduce((a, r) => [a[0] + r.n * r.n, a[1] + r.n * r.bytes, a[2] + r.bytes * r.bytes, a[3] + r.n * r.gas, a[4] + r.bytes * r.gas], [0, 0, 0, 0, 0]);
  const det = sNN * sBB - sNB * sNB;
  if (fitRows.length >= 3 && Math.abs(det) > 1e-6) {
    const F = (sNG * sBB - sBG * sNB) / det, P = (sBG * sNN - sNG * sNB) / det;
    const err = Math.max(...fitRows.map((r) => Math.abs(F * r.n + P * r.bytes - r.gas) / r.gas));
    fit = { perRecord: Math.round(F), perByte: Number(P.toFixed(1)), maxError: Number(err.toFixed(4)), totalBytes: certMeta.reduce((t, m) => t + m.bytes, 0), allGas: Math.round(F * certMeta.length + P * certMeta.reduce((t, m) => t + m.bytes, 0)), coveredGas: Math.round(certMeta.reduce((t, m) => t + m.covers * (F + P * m.bytes), 0)), coveredRecords: certMeta.reduce((t, m) => t + m.covers, 0) };
  }
}
if (fit) check('the cost of a filing is a fixed part plus the netlist bytes read (a two-term fit of the batches)', fit.maxError < 0.1 && fit.perRecord > 0 && fit.perByte >= 0, `${fit.perRecord.toLocaleString('en-US')} gas a record + ${fit.perByte} gas a netlist byte; worst batch off by ${(fit.maxError * 100).toFixed(1)}%`);
const attestMeasured = { fit, records: attIds.length, batches: attState.batches.length, gas: attGas, perRecord: Math.round(attGas / attIds.length), maxBatchGas: Math.max(...attState.batches.map((b) => b.gas)), minutes: Number(((Date.now() - tAttest) / 60000).toFixed(1)), full: !onlyIds, counts, every, registry, deployGas: certDep.gas, runtimeBytes: certRuntime };
phase = 'done';

// ---------------------------------------------------------------------------------------- 6. cost

const readOnly = new JsonRpcProvider(MAINNET_RPC, undefined, { staticNetwork: false });
let gasPrice = null, gasSource = '', budget = null, budgetSource = '', mainnetBlock = null;
try {
  if (opts.gwei) throw new Error('given');
  gasPrice = BigInt(await readOnly.send('eth_gasPrice', []));
  mainnetBlock = await readOnly.getBlockNumber();
  gasSource = `eth_gasPrice on ${MAINNET_RPC}, mainnet block ${mainnetBlock.toLocaleString('en-US')}`;
} catch {
  gasPrice = BigInt(Math.round(Number(opts.gwei ?? '0.02') * 1e9));
  gasSource = opts.gwei ? '--gwei' : 'the mainnet RPC was unreachable: 0.02 gwei, the price read on 30 Nov 2026';
}
try {
  const owner = JSON.parse(readFileSync(join(ROOT, 'deployments/196.json'), 'utf8')).treasury;
  budget = await readOnly.getBalance(owner);
  budgetSource = `eth_getBalance of the owner's deployer/treasury wallet ${owner}`;
} catch { budget = parseEther('0.002413'); budgetSource = 'the mainnet RPC was unreachable: 0.002413 OKB, read on 30 Nov 2026'; }

const by = (pred) => steps.filter(pred);
const gasOf = (list) => list.reduce((a, s) => a + s.gas, 0);
const cost = (gas) => BigInt(gas) * gasPrice;
const lifeSteps = by((s) => s.phase === 'life');
const lifeOps = lifeSteps.filter((s) => s.who === 'operator');
const lifePost = lifeSteps.find((s) => s.fn === 'postJob');
const summary = {
  schema: 1,
  generatedAt: new Date().toISOString(),
  fork: { chainId, block: forkBlock },
  gasPriceWei: gasPrice.toString(),
  gasPriceSource: gasSource,
  budgetWei: budget.toString(),
  budgetSource,
  params: { bond: p.bond.toString(), window: p.window, moveTime: p.moveTime, bondBps: Number(p.bondBps), feeBps: Number(p.feeBps), fee: FEE.toString(), lock: lock.toString() },
  deploy: { gas: deployment.gas, runtimeBytes: runtime, initcodeBytes: initcode, address: ocAddr },
  life: { beats: BEATS, postGas: lifePost.gas, operatorGas: gasOf(lifeOps), steps: lifeSteps.map(({ who: w, what, gas }) => ({ who: w, what, gas })) },
  miners: results,
  certificates: attestMeasured,
  restarts,
  getLogs: capped,
  peakLockedWei: peakLocked.toString(),
  checks: checks.map(({ phase: ph, name, ok, detail }) => ({ phase: ph, name, ok, detail })),
  steps: steps.map((s) => ({ phase: s.phase, who: s.who, what: s.what, fn: s.fn, gas: s.gas })),
};
if (opts.out) { mkdirSync(dirname(resolve(opts.out)), { recursive: true }); writeFileSync(resolve(opts.out), JSON.stringify(summary, null, 1) + '\n'); }
if (docFile) { writeFileSync(docFile, renderDoc(summary)); log(`wrote ${docFile}`); }

console.log(`\nrehearsal ok: ${checks.length} checks passed on a fork of X Layer (chain 196, block ${forkBlock}); nothing was sent to a real network`);
console.log(`  deploy ${deployment.gas.toLocaleString('en-US')} gas = ${okb(cost(deployment.gas), 7)} OKB at ${(Number(gasPrice) / 1e9).toFixed(4)} gwei; runtime ${runtime} bytes`);
console.log(`  Life ${BEATS} generations: post ${lifePost.gas.toLocaleString('en-US')} + operator ${gasOf(lifeOps).toLocaleString('en-US')} gas`);
for (const r of results) console.log(`  #${r.id} ${r.task}: liar claimed ${r.expected}, slashed, finalized ${r.minerOutput}; ${r.gas.toLocaleString('en-US')} gas`);
process.exit(0);

// ---------------------------------------------------------------------------------------- the document

function renderDoc(s) {
  const gp = BigInt(s.gasPriceWei);
  const gwei = Number(gp) / 1e9;
  const n = (x) => Number(x).toLocaleString('en-US');
  const cost = (g) => BigInt(g) * gp;
  const o = (gas, d = 7) => `${Number(formatEther(BigInt(gas) * gp)).toFixed(d)}`;
  const w = (wei, d = 4) => Number(formatEther(BigInt(wei))).toFixed(d).replace(/\.?0+$/, (m) => (m.includes('.') ? '' : m));
  const phaseSteps = (ph) => s.steps.filter((x) => x.phase === ph);
  const fee = BigInt(s.params.fee), lockWei = BigInt(s.params.lock), bond = BigInt(s.params.bond);
  const sum = (list, f = () => true) => list.filter(f).reduce((a, x) => a + x.gas, 0);
  // an honest job's gas, split by who pays it
  const lifePost = sum(phaseSteps('life'), (x) => x.fn === 'postJob');
  const lifeOp = sum(phaseSteps('life'), (x) => x.who === 'operator');
  const fabx = s.miners;
  const disputeSteps = phaseSteps('fabx');
  const fn = (name, list = disputeSteps) => list.filter((x) => x.fn === name);
  const postGas = sum(fn('postJob'));
  const liarGas = sum(disputeSteps, (x) => x.who === 'liar');
  const watcherDispute = sum(disputeSteps, (x) => x.who === 'watcher' && ['challenge', 'pick16', 'resolveLeaf'].includes(x.fn));
  const honestTail = sum(disputeSteps, (x) => x.who === 'watcher' && ['commitClaim', 'claim', 'finalize'].includes(x.fn));
  const avg = (total) => Math.round(total / Math.max(1, fabx.length));
  const edgeGas = sum(phaseSteps('edges'));
  const peak = BigInt(s.peakLockedWei);
  const budgetWei = BigInt(s.budgetWei);
  const deployCost = BigInt(s.deploy.gas) * gp;
  const afterDeploy = budgetWei > deployCost ? budgetWei - deployCost : 0n;
  const perPost = BigInt(Math.round(sum(phaseSteps('fabx'), (x) => x.fn === 'postJob') / Math.max(1, fabx.length))) * gp + fee;
  const oneHonestJob = BigInt(lifePost + lifeOp) * gp;
  const needHonest = lockWei + fee + oneHonestJob;
  const L = [];
  L.push(`# Mainnet rehearsal: Overclock v2 against the real TapeOut (${s.generatedAt.slice(0, 10)})`, '');
  L.push(`\`npm run rehearse:mainnet\` ([scripts/rehearse-mainnet.js](../scripts/rehearse-mainnet.js)) ran the whole of Overclock v2 on a **local fork of X Layer mainnet** (chain 196, fork block ${n(s.fork.block)}), against TapeOut's **real contracts**: the real factory, the real processor that holds the 8x8 Life board, and the real FabX miner processor. TapeOut has no testnet, so this is the only place v2 meets the real TapeOut before any mainnet spend. Every key is thrown away with the process; every write stays on this machine. **${s.checks.length} checks passed, 0 failed.**`, '');
  L.push(`Gas is what the fork measured (the same EVM rules, Cancun). The OKB figures price that gas at **${gwei.toFixed(4)} gwei**, the mainnet price read for this run (${s.gasPriceSource}). X Layer charged no L1 data fee on the v1 deploy receipt (\`l1Fee\` 0, effective gas price 0.02 gwei), so gas x price is the whole cost there.`, '');
  L.push('## What ran', '');
  const rows = { deploy: 'Deploy', life: 'Life board', fabx: 'FabX miners', edges: 'Edges' };
  L.push('| Phase | Checks | Result |', '|---|---:|---|');
  for (const [ph, label] of Object.entries(rows)) { const c = s.checks.filter((x) => x.phase === ph); L.push(`| ${label} | ${c.length} | ${c.every((x) => x.ok) ? 'all passed' : 'FAILED'} |`); }
  L.push('', '<details><summary>Every check, with what it was compared with</summary>', '');
  for (const c of s.checks) L.push(`- ${c.ok ? 'pass' : '**FAIL**'} (${c.phase}) ${c.name}${c.detail ? ` — ${c.detail.replace(/\|/g, '/')}` : ''}`);
  L.push('', '</details>', '');
  L.push('### 1. Deploy, exactly as the planned mainnet command', '');
  L.push('```sh', `node scripts/deploy.js --bond 0.01 --window 3600 --move-time 300 --bond-bps 10000 --fee-bps 200 --no-runner --treasury <separate address> --yes`, '```', '');
  L.push(`It goes through \`src/deploy-checks.js\`: four classic mistakes (a 600 s window, no \`--treasury\`, the 0.001 demo bond, a factory with no code) are refused with no transaction sent, and the real command succeeds and ends with exactly the planned parameters. The runtime is **${n(s.deploy.runtimeBytes)} bytes** (${n(24576 - s.deploy.runtimeBytes)} under EIP-170's 24,576); the initcode is about ${n(s.deploy.initcodeBytes)} (limit 49,152).`, '');
  L.push(`### 2. The real 8x8 Life board, ${s.life.beats} generations`, '');
  L.push(`Circuit #5 on TapeOut's real processor (64 REFs to the 57-gate cell rule, 3,712 gates a generation). An operator claimed it with a commitment first, a watcher re-ran it and found it correct, the window passed (the fork's clock was moved), and it finalized. The finalized output equals the off-chain TAP-02 evaluator, a plain JavaScript Game of Life, **and TapeOut's own on-chain \`step()\` called ${s.life.beats} times with \`eth_call\`** on the real circuit.`, '');
  L.push(`### 3. The three real failing FabX miners`, '');
  L.push(`#4890, #4897 and #2346 on the real FabX miner processor, **not mirrored**: their netlists are read from the real contract and are byte-identical to the ones FabX's published vectors fail on. For each: a liar claims the output FabX expects, a watcher challenges, the 16-way dissection narrows it to one gate, and \`resolveLeaf\` reads the real netlist from TapeOut and proves that gate wrong. The liar's bond is split (half to the watcher, half held for the treasury), the next claim puts up twice the bond, and the miner's own output finalizes.`, '');
  L.push('| Miner | FabX challenge | Beats | Wrong leaves | FabX expects | Miner gives (finalized) | Gas (all roles, post to finalize) |', '|---|---|---:|---|---|---|---:|');
  for (const m of fabx) L.push(`| #${m.id} | ${m.task} | ${m.beats} | ${m.faults.join(', ')} | \`${m.expected}\` | \`${m.minerOutput}\` | ${n(m.gas)} |`);
  const chunksPer = fabx.map((m) => n(m.getLogs.chunks)).join(', ');
  L.push('', `**Watcher restart mid-dispute (the 1 Dec testnet bug).** For each miner the watcher process was replaced by a new one with no memory of the game (after its challenge for the first miner, after its first pick for the others), behind a proxy that, like X Layer's public RPC, refuses \`eth_getLogs\` over 100 blocks. The new watcher found its game from the chain, replayed the claimant's reveals from the logs in chunks (\`queryLogs\` in \`src/chain.js\`) and won it. ${n(s.restarts)} restart${s.restarts === 1 ? '' : 's'}; ${n(s.getLogs.refused)} \`eth_getLogs\` ranges refused as over 100 blocks, then ${chunksPer} chunked calls (one count per restart; ${n(s.getLogs.skipped)} of the ${n(s.getLogs.chunks)} ended before the contract existed and were answered by the proxy). A restarted watcher looks back 34 windows, 34 hours at 3,600 s, which on X Layer's 1 s blocks is about 122,400 blocks, **about 1,200 chunked calls per restart**. At a few tenths of a second a call that is minutes, inside a 3,600 s move deadline, paid once per restart. It is a real cost on mainnet and the one thing here a fork cannot time.`, '');
  L.push('### 4. Withdraw, cancel, sweep, bytecode', '');
  L.push(`- **cancel**: refused at once, refused 30 s short of 4 windows (\`CANCEL_WINDOWS\`), refused for anyone but the poster, then refunds the whole fee; a cancelled job takes no claim.`);
  L.push(`- **withdraw**: a refund sent to an address that refuses money is credited to the \`owed\` ledger instead of being lost; only that address can withdraw it, to any address, once.`);
  L.push(`- **sweep**: the treasury's half of every slashed bond reaches the treasury; with every job settled the contract holds 0 OKB.`);
  L.push(`- **bytecode guard**: ${n(s.deploy.runtimeBytes)} bytes of runtime, ${n(24576 - s.deploy.runtimeBytes)} spare.`, '');
  if (s.certificates) {
    const k = s.certificates, cg = BigInt(k.gas);
    L.push('### 5. The Certificates registry', '');
    L.push(`[contracts/Certificates.sol](../contracts/Certificates.sol) (an open, immutable record of circuit verdicts, no owner, no money) deployed with the netlist guard **on**, by [scripts/deploy-certificates.js](../scripts/deploy-certificates.js), which refuses chain 196 without \`--mainnet\`, without the guard and without a confirmation. The runtime is ${n(k.runtimeBytes)} bytes. [scripts/attest-certificates.js](../scripts/attest-certificates.js) then filed ${k.full ? 'all' : 'a sample of'} **${n(k.records)} FabX miner certificates** in ${n(k.batches)} transactions of up to 20 against the real TapeOut: for each record the contract reads the circuit's netlist from the real processor, hashes it and requires it to equal the record's \`netlistHash\`. A tampered hash, a circuit id TapeOut does not have and an address that is no processor were each refused with nothing filed. Every record read back from the chain equals its certificate in every field, and each carries the netlist-checked flag${k.full ? `; the verdicts are ${n(k.counts.certified)} certified, ${n(k.counts.failed)} failed, ${n(k.counts['unsound-reference'])} unsound reference, ${n(k.every)} checked on every input` : ''}. Records are keyed by attester: a second attester filed the same circuit without touching the first one's record.`, '');
    L.push(`| | Gas | OKB at ${gwei.toFixed(4)} gwei |`, '|---|---:|---:|');
    L.push(`| Deploy the registry (once) | ${n(k.deployGas)} | ${o(k.deployGas)} |`);
    L.push(`| **${n(k.records)} records, ${n(k.batches)} transactions (measured)** | ${n(k.gas)} | **${o(k.gas, 6)}** |`);
    L.push(`| One record, on average | ${n(k.perRecord)} | ${o(k.perRecord, 8)} |`);
    L.push(`| The largest batch (20 records) | ${n(k.maxBatchGas)} | ${o(k.maxBatchGas, 6)} |`);
    const all1317 = k.full ? k.gas : k.fit ? k.fit.allGas : k.perRecord * 1317;
    const covered = k.fit ? k.fit.coveredGas : k.perRecord * 7027;
    L.push(`| For all 1,317 certificates (${k.full ? 'measured above' : k.fit ? `projected: ${n(k.fit.perRecord)} gas a record + ${k.fit.perByte} gas a netlist byte over their ${n(k.fit.totalBytes)} netlist bytes` : `projected: ${n(k.perRecord)} x 1,317`}) | ${n(all1317)} | ${o(all1317, 6)} |`);
    L.push(`| For one record per covered miner, \`--covered\` (7,027 records, one per miner, projected from the same fit) | ${n(covered)} | ${o(covered, 6)} |`);
    L.push('', `The gas is the fork's measurement (same EVM rules, the real TapeOut netlist reads included), so it is exact for the contract; the price is today's. X Layer's receipts showed no L1 data fee on the v1 deploy, but a calldata-heavy filing is the thing to measure first on the testnet (about ${n(Math.round(k.perRecord * 1317 / 1e6))}M gas for the 1,317). The filing took ${k.minutes} minutes on the fork, almost all of it the fork fetching each netlist from mainnet one read at a time.`, '');
  }
  L.push('## Gas per step', '');
  L.push(`| Step | Who | Gas | OKB at ${gwei.toFixed(4)} gwei |`, '|---|---|---:|---:|');
  const row = (ph) => { for (const x of phaseSteps(ph)) L.push(`| ${x.what} | ${x.who} | ${n(x.gas)} | ${o(x.gas)} |`); };
  L.push(`| **Deploy Overclock v2** | deployer | ${n(s.deploy.gas)} | ${o(s.deploy.gas)} |`);
  L.push(`| *Life board* | | | |`); row('life');
  const byFn = new Map();
  for (const x of disputeSteps) { const k = `${x.who} ${x.fn}`; const e = byFn.get(k) ?? { who: x.who, fn: x.fn, n: 0, gas: 0, max: 0 }; e.n++; e.gas += x.gas; e.max = Math.max(e.max, x.gas); byFn.set(k, e); }
  L.push(`| *FabX miners (${fabx.length}; average per transaction, count)* | | | |`);
  for (const e of byFn.values()) L.push(`| ${e.fn} x${e.n} | ${e.who} | ${n(Math.round(e.gas / e.n))} (max ${n(e.max)}) | ${o(Math.round(e.gas / e.n))} |`);
  L.push(`| *Edges* | | | |`); row('edges');
  L.push('', '## What it costs on mainnet', '');
  L.push(`Fee per job ${w(fee)} OKB, minimum bond ${w(bond)} OKB, bond rate 100% of the fee, so **one claim or challenge locks ${w(lockWei, 6)} OKB** (and ${w(2n * lockWei, 6)} OKB once a claim has been proven wrong). Locked money comes back to whoever is right; the gas does not.`, '');
  L.push('| What | Gas | OKB |', '|---|---:|---:|');
  L.push(`| Deploy v2 (once) | ${n(s.deploy.gas)} | ${o(s.deploy.gas)} |`);
  L.push(`| One honest ${s.life.beats}-generation Life job, poster side (post) | ${n(lifePost)} | ${o(lifePost)} |`);
  L.push(`| One honest ${s.life.beats}-generation Life job, operator side (commit, claim, finalize) | ${n(lifeOp)} | ${o(lifeOp)} |`);
  L.push(`| **One honest job, both sides** | ${n(lifePost + lifeOp)} | **${o(lifePost + lifeOp)}** (plus the ${w(fee)} fee, which goes to the operator less the 2% cut) |`);
  L.push(`| A dispute (average of ${fabx.length} FabX miners): the liar's claim and reveals | ${n(avg(liarGas))} | ${o(avg(liarGas))} |`);
  L.push(`| A dispute: the watcher's challenge, picks and one-step proof | ${n(avg(watcherDispute))} | ${o(avg(watcherDispute))} |`);
  L.push(`| **A dispute, both sides** | ${n(avg(liarGas + watcherDispute))} | **${o(avg(liarGas + watcherDispute))}** |`);
  L.push(`| The honest claim and finalize after a dispute | ${n(avg(honestTail))} | ${o(avg(honestTail))} |`);
  L.push(`| Posting one of those jobs | ${n(avg(postGas))} | ${o(avg(postGas))} |`, '');
  L.push(`**What a watcher earns.** It locks ${w(lockWei, 6)} OKB to challenge and gets it back with half of the liar's bond: **${w(lockWei / 2n, 6)} OKB per catch**, against about ${o(avg(watcherDispute))} OKB of gas. The other ${w(lockWei - lockWei / 2n, 6)} OKB goes to the treasury (\`sweep\`). With \`--no-runner\` there is no jackpot pool.`, '');
  L.push('**Bonds locked.** For one dispute the contract held at most **' + `${w(peak, 6)} OKB** at once: the job fee (${w(fee)}), the doubled honest claim (${w(2n * lockWei, 6)}) and the slashed half of the liar's bond (${w(lockWei / 2n, 6)}), which stays until someone calls \`sweep\`; during the dispute itself it is the fee plus two bonds (${w(fee + 2n * lockWei, 6)}). Several disputes at once hold that much each. A single wallet playing every role needs about this much at hand.`, '');
  L.push('## What the owner\'s budget allows', '');
  const gasDemo = s.deploy.gas + lifePost + lifeOp + avg(postGas + liarGas + watcherDispute + honestTail);
  L.push(`The deployer/treasury wallet holds **${w(budgetWei, 6)} OKB** (${s.budgetSource}).`, '');
  L.push(`- Deploying v2 costs **${o(s.deploy.gas, 6)} OKB**; ${w(afterDeploy, 6)} OKB is left.`);
  L.push(budgetWei < lockWei
    ? `- One claim locks ${w(lockWei, 6)} OKB, more than the whole wallet, so it **cannot claim or challenge even one job** after (or without) the deploy. An honest job needs about ${w(needHonest, 6)} OKB at hand and a caught lie about ${w(peak + cost(gasDemo - s.deploy.gas), 6)} OKB (the peak locked plus gas); both come back except the gas and the cuts.`
    : `- One claim locks ${w(lockWei, 6)} OKB; the wallet can cover ${n(afterDeploy / lockWei)} at once.`);
  L.push(`- It can **post** about ${n(afterDeploy / (perPost > 0n ? perPost : 1n))} jobs (${w(perPost, 6)} OKB each: ${w(fee)} fee plus gas), each sitting unclaimed until someone with a bond takes it, or until its poster cancels it after 4 windows.`);
  L.push(`- Running the whole demo from one wallet (deploy, one honest Life job, one caught lie on a FabX miner) needs the peak locked ${w(peak, 6)} OKB plus gas ${w(cost(gasDemo), 6)} OKB, so **about ${w(peak + cost(gasDemo), 4)} OKB at hand**. Almost all of it comes back; what is spent is the gas (${w(cost(gasDemo), 6)} OKB) and the 2% cuts.`, '');
  L.push('## What a fork cannot prove', '');
  L.push('- **Real RPC limits.** The fork has no 100-block log cap, no rate limits, no load balancer lagging a block behind. This run puts a cap in front of the watcher only, and it is my model of X Layer\'s refusal, not X Layer\'s. Only a live run shows how the real RPCs behave under a restart\'s 1,200 chunked calls.');
  L.push('- **Real latency and block production.** The fork mines a block per transaction instantly; X Layer makes 1 s blocks with confirmations. The 3,600 s window is crossed by moving the fork\'s clock, so nothing here tests that a bot finalizes at the right time against a real clock.');
  L.push('- **The mempool.** There is no one else on the fork: no front-running of a claim (the commit-before-claim defence is exercised only by its own bot), no competing watcher, no gas auction, no dropped or reordered transactions. The `commitClaim` step is executed and priced, not attacked.');
  L.push('- **The real gas price tomorrow.** The OKB figures use today\'s 0.02 gwei; gas used is exact, the price is not. X Layer\'s data-availability footprint counts against the block gas limit but not against the receipt\'s `gasUsed`, so a very large block is a risk the fork cannot show.');
  L.push('- **FabX\'s side.** The failing miners are checked against FabX\'s published vectors from a saved copy (`test/fixtures/fabx-failing.json`); their netlists are read live from the real contract, but FabX\'s verifier and its API were not touched.');
  L.push('- **Anything that needs a person**: OKX Wallet approval, the MCP service on Render, the site. Those are covered by other tests, not by this one.', '');
  L.push('## Reproduce', '');
  L.push('```sh', 'npm run rehearse:mainnet                       # about 10 to 20 minutes; starts and stops its own fork (reads only)', 'node scripts/rehearse-mainnet.js --short --no-doc   # a few minutes: 4 generations, one miner', '```', '');
  return L.join('\n');
}
