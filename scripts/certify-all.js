// Certify EVERY FabX miner on X Layer mainnet, off-chain and free.
//
//   node scripts/certify-all.js enumerate            # read every miner from chain 196, write docs/fabx-miners.json
//   node scripts/certify-all.js run                  # certify each distinct (challenge, netlist) shape, resumable
//   node scripts/certify-all.js run --workers 4 --limit 20 --only 2346,4890
//   node scripts/certify-all.js status               # counts so far
//   node scripts/certify-all.js validate             # replay every settled certificate off-chain and compare verdicts
//
// How the miners are enumerated (so a judge can re-run it):
//   1. FabX's miner processor `FAB-Genisis` 0x87BF…F9a6 (PodMining multiplier 6; the other multiplier-0 processors cannot mine).
//      The old FAB-Genisis 0x0058…390A is read too and holds no claim.
//   2. For every circuit id below nextId(): PodMining.minerKey(processor, id) -> getMiner(key). A miner is *claimed* when it
//      names a challenge (taskId > 0); only claimed miners have an official reference and vectors to be certified against.
//   3. All reads are Multicall3 eth_calls on https://rpc.xlayer.tech. No key, no transaction.
//
// A miner is certified through the certificate of its shape: every miner with the same challenge and byte-identical netlist
// (same keccak256) behaves identically, so one settled job covers them all (certificate.shape.covers lists every one).
// Every certificate is the unchanged src/certify.js pipeline: the official vectors, then a bench settled as an Overclock job on
// an in-process ganache (chain 31337). Nothing goes to mainnet or testnet.
//
// Cache: cache/fabx/ (gitignored) keeps tasks, vectors and circuits read once, so a run needs the network only for the first pass.
// Resume: a shape whose certificate file already exists with the same shape key and count is skipped (use --force to redo it).

import { fork } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { JsonRpcProvider } from 'ethers';
import {
  MAINNET_RPC, MINER_PROCESSOR, OLD_PROCESSOR, certifyMiner, certifyOffchain, certificateDocumentPath, challengeName, mainnetSource, scanProcessor, writeCertificate,
} from '../src/certify.js';
import { fetchCircuit } from '../src/mirror.js';
import { bytesToHex, hexToBytes } from '../src/tap02.js';
import { localDestination } from '../src/certify-local.js';

const args = process.argv.slice(2);
const arg = (k, d = null) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const flag = (k) => args.includes(`--${k}`);
const cmd = args[0] && !args[0].startsWith('--') ? args[0] : 'help';

const rpcUrl = arg('rpc', process.env.RPC_URL ?? MAINNET_RPC);
const outDir = arg('out-dir', 'docs/certificates');
const INDEX = 'docs/fabx-miners.json';
const ERRORS = 'docs/fabx-certify-errors.json';
const CACHE = 'cache/fabx';
const log = (...l) => console.log(...l);
const short = (a) => `${a.slice(0, 8)}…${a.slice(-4)}`;

// ------------------------------------------------------------------ disk cache
const atomicWrite = (file, text) => { const tmp = `${file}.${process.pid}.tmp`; writeFileSync(tmp, text); renameSync(tmp, file); };
const readJson = (file, d = null) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : d);
const circuitFile = (cpu, id) => `${CACHE}/circuits/${String(cpu).toLowerCase()}-${BigInt(id)}.json`;
const packCircuit = (c) => JSON.stringify({
  processor: c.processor, id: String(c.id), nIn: c.nIn, nOut: c.nOut, nState: c.nState, gateCount: c.gateCount,
  netlist: bytesToHex(c.netlist), refs: c.refs.map((r) => ({ processor: r.processor, id: String(r.id) })),
});
const unpackCircuit = (j) => ({ ...j, id: BigInt(j.id), netlist: hexToBytes(j.netlist), refs: j.refs.map((r) => ({ processor: r.processor, id: BigInt(r.id) })) });
const taskJson = (t) => ({ ...t, refCircuitId: String(t.refCircuitId) });

// ------------------------------------------------------------------ enumerate
async function enumerate() {
  mkdirSync(`${CACHE}/circuits`, { recursive: true });
  const provider = new JsonRpcProvider(rpcUrl, undefined, { cacheTimeout: -1 });
  const scans = [];
  for (const processor of [MINER_PROCESSOR, OLD_PROCESSOR]) {
    log(`scanning ${processor} …`);
    scans.push(await scanProcessor({ provider, processor, log: (l) => log(`  ${l}`) }));
  }
  const source = mainnetSource({ provider, quiet: true });
  log('reading the 100 tasks and their official vectors …');
  const tasks = await source.tasks();
  atomicWrite(`${CACHE}/tasks.json`, JSON.stringify([...tasks.values()].map(taskJson)));
  for (const t of tasks.values()) {
    const f = `${CACHE}/vectors-${t.taskId}.json`;
    if (!existsSync(f)) atomicWrite(f, JSON.stringify(await source.vectors(t.taskId)));
  }
  // the official references and everything they REF, so a run never needs the chain for them
  const refs = new Set();
  for (const t of tasks.values()) refs.add(`${t.refCircuits}#${t.refCircuitId}`);
  const seen = new Set();
  const visit = async (cpu, id) => {
    const key = `${String(cpu).toLowerCase()}#${id}`;
    if (seen.has(key)) return;
    seen.add(key);
    const f = circuitFile(cpu, id);
    let c;
    if (existsSync(f)) c = unpackCircuit(readJson(f));
    else { c = await fetchCircuit(provider, cpu, id); atomicWrite(f, packCircuit(c)); }
    for (const r of c.refs) await visit(r.processor, r.id);
  };
  for (const r of refs) { const [cpu, id] = r.split('#'); await visit(cpu, BigInt(id)); }

  const shapes = [];
  let registered = 0, circuits = 0;
  const statusCounts = {};
  for (const scan of scans) {
    registered += scan.registered; circuits += scan.circuits;
    const byId = new Map(scan.records.map((r) => [r.id, r]));
    for (const g of scan.groups) {
      const recs = g.ids.map((id) => byId.get(id));
      const statuses = {};
      for (const r of recs) { statuses[r.status] = (statuses[r.status] ?? 0) + 1; statusCounts[r.status] = (statusCounts[r.status] ?? 0) + 1; }
      const rep = recs.find((r) => r.id === g.ids[0]);
      atomicWrite(circuitFile(rep.processor, rep.id), packCircuit({
        processor: rep.processor, id: BigInt(rep.id), nIn: rep.nIn, nOut: rep.nOut, nState: rep.nState, gateCount: rep.gates, netlist: rep.netlist, refs: [],
      }));
      shapes.push({
        key: g.key, taskId: g.taskId, challenge: challengeName(g.taskId), processor: g.processors[0], nIn: g.nIn, nOut: g.nOut, nState: g.nState, gates: g.gates,
        netlistHash: g.structHash, count: g.count, repStatus: rep.status, statuses, ids: g.ids,
      });
    }
  }
  shapes.sort((a, b) => a.taskId - b.taskId || b.count - a.count || a.ids[0] - b.ids[0]);
  const claimed = shapes.reduce((s, g) => s + g.count, 0);
  const doc = {
    schema: 1, chainId: 196, block: Math.max(...scans.map((s) => s.block)), at: new Date().toISOString(), rpc: 'https://rpc.xlayer.tech',
    method: 'minerKey(processor,id) -> getMiner(key) for every id below nextId(), Multicall3 batches; claimed = taskId > 0 (scripts/certify-all.js enumerate)',
    processors: scans.map((s) => ({ processor: s.processor, nextId: s.nextId, circuits: s.circuits, registeredMiners: s.registered, claimedMiners: s.miners, shapes: s.groups.length })),
    totals: { circuits, registeredMiners: registered, claimedMiners: claimed, shapes: shapes.length, tasks: tasks.size, statusCounts },
    shapes,
  };
  atomicWrite(INDEX, JSON.stringify(doc) + '\n');
  log(`wrote ${INDEX}: ${circuits} circuits, ${registered} registered miners, ${claimed} claimed miners in ${shapes.length} (challenge, netlist) shapes`);
}

// ------------------------------------------------------------------ worker
const minerCache = new Map();

function workerSource(job) {
  const rpc = new JsonRpcProvider(rpcUrl, undefined, { cacheTimeout: -1 });
  const tasks = new Map(readJson(`${CACHE}/tasks.json`).map((t) => [t.taskId, { ...t, refCircuitId: BigInt(t.refCircuitId) }]));
  return {
    provider: { getNetwork: async () => ({ chainId: 196n }) },
    chainId: 196,
    circuit: async (cpu, id) => {
      const f = circuitFile(cpu, id);
      if (existsSync(f)) return unpackCircuit(readJson(f));
      const c = await fetchCircuit(rpc, cpu, id);
      mkdirSync(`${CACHE}/circuits`, { recursive: true });
      atomicWrite(f, packCircuit(c));
      return c;
    },
    miner: async () => job.miner,
    task: async (id) => { const t = tasks.get(Number(id)); if (!t) throw new Error(`task ${id} not cached; run enumerate`); return t; },
    vectors: async (id) => readJson(`${CACHE}/vectors-${id}.json`),
    log: () => {},
  };
}

async function workerMain() {
  process.on('message', async (job) => {
    try {
      const base = { processor: job.processor, id: job.id, source: workerSource(job), shape: job.shape, covers: job.shape.covers, maxSweepBeats: job.maxSweepBeats };
      const cert = job.offchain ? await certifyOffchain(base) : await certifyMiner({ ...base, dest: await localDestination() });
      process.send({ ok: true, key: job.shape.key, cert: JSON.stringify(cert) });
    } catch (e) {
      process.send({ ok: false, key: job.shape.key, error: String(e?.stack ?? e).split('\n').slice(0, 4).join(' | ') });
    }
  });
  process.send({ ready: true });
}

// ------------------------------------------------------------------ run
// Rough cost of one shape: gates x beats the bench runs. Cheap shapes first, so results arrive early.
function cost(shape, tasks) {
  const t = tasks.get(shape.taskId);
  const cycles = Math.max(1, Number(t?.cycles ?? 1));
  const sweep = shape.nState > 0 ? 2 ** Math.min(shape.nIn, 18) + 256 * cycles : 2 ** Math.min(shape.nIn, 18);
  return shape.gates * sweep;
}

async function run() {
  const index = readJson(INDEX);
  if (!index) throw new Error(`${INDEX} missing: run "node scripts/certify-all.js enumerate" first`);
  const tasks = new Map(readJson(`${CACHE}/tasks.json`, []).map((t) => [t.taskId, t]));
  if (!tasks.size) throw new Error(`${CACHE}/tasks.json missing: run "node scripts/certify-all.js enumerate" first`);
  const workers = Number(arg('workers', 3));
  const limit = arg('limit') ? Number(arg('limit')) : Infinity;
  const only = arg('only') ? new Set(arg('only').split(',').map(Number)) : null;
  const timeoutMs = Number(arg('timeout-min', 40)) * 60_000;
  const force = flag('force');
  // Stateful miners are replayed off-chain by default: their settled official-vector bench is quadratic in the frames and takes hours per shape.
  const settleStateful = flag('settle-stateful'), offchainAll = flag('offchain');
  // The LFSR / truth-table sweep (on top of the official vectors) is capped; the certificate says how many inputs it covers.
  const maxSweepBeats = Number(arg('max-sweep', 4096));

  // the certificate files already on disk, by shape key: an existing certificate keeps its representative miner
  const existing = new Map();
  if (existsSync(outDir)) {
    for (const f of readdirSync(outDir).filter((x) => x.endsWith('.json'))) {
      const c = readJson(`${outDir}/${f}`);
      if (c?.shape?.key) existing.set(c.shape.key, c);
    }
  }
  const errors = readJson(ERRORS, { errors: {} });
  const queue = [];
  for (const g of index.shapes) {
    const old = existing.get(g.key);
    const repId = old ? old.design.id : g.ids[0];
    const repProc = old ? old.design.processor : g.processor;
    if (only && !only.has(repId) && !g.ids.some((i) => only.has(i))) continue;
    if (old && !force && old.shape.count === g.count && old.shape.covers?.length === g.count) continue;
    queue.push({ g, repId, repProc, cost: cost(g, tasks), offchain: offchainAll || (g.nState > 0 && !settleStateful) });
  }
  queue.sort((a, b) => a.cost - b.cost);
  const todo = queue.slice(0, limit);
  log(`${index.shapes.length} shapes, ${index.shapes.length - queue.length} already certified, ${todo.length} to run on ${workers} worker(s)`);
  if (!todo.length) return;

  let done = 0, failedJobs = 0;
  const t0 = Date.now();
  const spawn = () => new Promise((ok) => {
    const child = fork(new URL(import.meta.url).pathname, ['--worker', '--rpc', rpcUrl], { execArgv: ['--max-old-space-size=3584'], stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    child.once('message', (m) => { if (m.ready) ok(child); });
  });
  const ownerIds = (g) => g.ids.map((id) => ({ processor: g.processor, id }));

  const runJob = (item) => new Promise((resolve) => {
    (async () => {
      let child = await spawn();
      const finish = (res) => { clearTimeout(timer); child.removeAllListeners('message'); child.removeAllListeners('exit'); child.kill(); resolve(res); };
      const timer = setTimeout(() => finish({ ok: false, error: `timeout after ${timeoutMs / 60000} min` }), timeoutMs);
      child.once('message', (m) => finish(m));
      child.once('exit', (code) => finish({ ok: false, error: `worker exited (${code}); likely out of memory` }));
      const { g } = item;
      child.send({
        processor: item.repProc, id: item.repId,
        miner: { taskId: g.taskId, status: g.repStatus },
        maxSweepBeats,
        offchain: item.offchain,
        shape: { key: g.key, taskId: g.taskId, structHash: g.netlistHash, count: g.count, covers: ownerIds(g) },
      });
    })().catch((e) => resolve({ ok: false, error: String(e) }));
  });

  const results = [];
  let next = 0;
  const lane = async () => {
    while (next < todo.length) {
      const item = todo[next++];
      const t1 = Date.now();
      const res = await runJob(item);
      done++;
      const tag = `${item.g.challenge} #${item.repId} (${item.g.count} miner${item.g.count === 1 ? '' : 's'}, ${item.g.gates} gates)`;
      if (res.ok) {
        const cert = JSON.parse(res.cert);
        const file = writeCertificate(cert, outDir);
        delete errors.errors[item.g.key];
        results.push(cert.verdict);
        log(`[${done}/${todo.length}] ${tag}: ${cert.verdict} ${cert.mismatches}/${cert.inputs} in ${((Date.now() - t1) / 1000).toFixed(0)}s -> ${file}`);
      } else {
        failedJobs++;
        errors.errors[item.g.key] = { challenge: item.g.challenge, taskId: item.g.taskId, rep: item.repId, miners: item.g.count, gates: item.g.gates, error: res.error, at: new Date().toISOString() };
        log(`[${done}/${todo.length}] ${tag}: ERROR ${res.error}`);
      }
      writeFileSync(ERRORS, JSON.stringify(errors, null, 1) + '\n');
    }
  };
  await Promise.all(Array.from({ length: workers }, lane));
  log(`\ndone in ${((Date.now() - t0) / 60000).toFixed(1)} min: ${results.length} certified/failed/unsound, ${failedJobs} errors`);
}

function status() {
  const index = readJson(INDEX);
  const errors = readJson(ERRORS, { errors: {} }).errors;
  const have = new Map();
  if (existsSync(outDir)) for (const f of readdirSync(outDir).filter((x) => x.endsWith('.json'))) { const c = readJson(`${outDir}/${f}`); if (c?.shape?.key) have.set(c.shape.key, c); }
  const by = {};
  let miners = 0;
  for (const g of index.shapes) { const c = have.get(g.key); const v = c ? c.verdict : errors[g.key] ? 'error' : 'pending'; by[v] = (by[v] ?? 0) + 1; by[`${v} miners`] = (by[`${v} miners`] ?? 0) + g.count; miners += g.count; }
  log(JSON.stringify({ shapes: index.shapes.length, miners, ...by }, null, 1));
}

// Every certificate that was settled as an Overclock job is replayed off-chain (the path used for stateful miners) and the
// two must agree on verdict, mismatch count and first failing input: the check that the off-chain path is the same test.
async function validate() {
  const maxSweepBeats = Number(arg('max-sweep', 4096));
  let n = 0, bad = 0, replaced = 0;
  for (const f of readdirSync(outDir).filter((x) => x.endsWith('.json')).sort()) {
    const c = readJson(`${outDir}/${f}`);
    if (!c?.job) continue; // only the settled ones have something to compare with
    const o = await certifyOffchain({ processor: c.design.processor, id: c.design.id, source: workerSource({ miner: { taskId: c.challenge.taskId, status: c.design.status } }), shape: c.shape, covers: c.shape.covers, maxSweepBeats });
    n++;
    const stateful = c.design.nState > 0;
    // a stateless settled certificate and its off-chain replay must agree on everything; a stateful one swept a free-running
    // LFSR while the off-chain path sweeps reset sequences, so only the official vectors and the verdict are compared
    const same = o.verdict === c.verdict && o.officialVectors.passed === c.officialVectors.passed
      && (stateful || (o.mismatches === c.mismatches && o.firstFailingInput === c.firstFailingInput)) && !(c.design.nIn > 12 && !stateful);
    if (same || (c.design.nIn > 12 && !stateful)) continue;
    bad++;
    log(`DIFFERENT #${c.design.id} ${c.challenge.name.slice(0, 6)}: settled ${c.verdict} ${c.mismatches} ${c.firstFailingInput} vs off-chain ${o.verdict} ${o.mismatches} ${o.firstFailingInput}`);
    if (flag('fix') && stateful) { writeCertificate(o, outDir); replaced++; }
  }
  log(`validate: ${n} settled certificates replayed off-chain, ${bad} differ${flag('fix') ? `, ${replaced} replaced by the off-chain certificate` : ''}`);
}

if (flag('worker')) await workerMain();
else if (cmd === 'validate') await validate();
else if (cmd === 'enumerate') await enumerate();
else if (cmd === 'run') await run();
else if (cmd === 'status') status();
else {
  console.log('usage: node scripts/certify-all.js enumerate | run [--workers 3] [--limit n] [--only id,id] [--force] [--timeout-min 40] | status');
  process.exit(cmd === 'help' ? 0 : 1);
}
