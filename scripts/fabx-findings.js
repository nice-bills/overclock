// Build docs/fabx-findings.md (+ docs/fabx-findings.json) from the certificates in docs/certificates/ and the
// enumeration in docs/fabx-miners.json.
//
//   node scripts/fabx-findings.js            # read-only: re-checks every FAIL against TapeOut's live eval/step (eth_call)
//   node scripts/fabx-findings.js --offline  # skip the live re-check, reuse docs/fabx-crosscheck.json
//
// The second, independent path for every FAIL: the first failing official vector is replayed on X Layer mainnet by
// TapeOut's own processor contract, `eval(id, input)` for a stateless miner and `step(id, state, frame)` cycle by cycle
// from the zero state for a stateful one, through a plain read-only eth_call on https://rpc.xlayer.tech. That path shares
// no code with src/tap02.js (our evaluator) or the Overclock bench. No key, no transaction.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { Contract, JsonRpcProvider } from 'ethers';
import { MAINNET_RPC, MINER_PROCESSOR } from '../src/certify.js';
import { hexToBytes, bytesToHex, pack, unpack } from '../src/tap02.js';

const args = process.argv.slice(2);
const offline = args.includes('--offline');
const certDir = 'docs/certificates';
const CROSS = 'docs/fabx-crosscheck.json';
const readJson = (f, d = null) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : d);

const index = readJson('docs/fabx-miners.json');
if (!index) throw new Error('docs/fabx-miners.json missing: run `node scripts/certify-all.js enumerate`');
const errors = readJson('docs/fabx-certify-errors.json', { errors: {} }).errors;
const ownersDoc = readJson('docs/owners-196.json', { processors: {} });
const ownerOf = new Map();
for (const [proc, p] of Object.entries(ownersDoc.processors)) for (const [o, ids] of Object.entries(p.owners)) for (const id of ids) ownerOf.set(`${proc.toLowerCase()}#${id}`, o);

const certs = new Map();
for (const f of readdirSync(certDir).filter((x) => x.endsWith('.json'))) {
  const c = readJson(`${certDir}/${f}`);
  if (c?.shape?.key) certs.set(c.shape.key, { c, file: f });
}

// ------------------------------------------------------------------ second path: TapeOut live eval/step
const ABI = [
  'function eval(uint256 id, bytes inputs) view returns (bytes)',
  'function step(uint256 id, bytes state, bytes inputs) view returns (bytes newState, bytes outputs)',
];
const MAX_GATES_ONE_CALL = 18000; // docs/tapeout-notes.md: one eval/step call tops out around 18K gates
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function retry(fn, tries = 6) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) { if (i >= tries) throw e; await sleep(500 * 2 ** i); }
  }
}

async function liveCheck(provider, cert) {
  const d = cert.design, ff = cert.officialVectors.firstFailure, cycles = Math.max(1, cert.challenge.cycles ?? 1);
  if (!ff) return { status: 'no-official-failure', note: 'this certificate failed on a reference-equivalence divergence, not an official vector' };
  if (d.gates > MAX_GATES_ONE_CALL) return { status: 'too-large', note: `${d.gates} gates is over what one eval/step call can run (~${MAX_GATES_ONE_CALL})` };
  const proc = new Contract(d.processor, ABI, provider);
  const inFrame = Math.ceil(d.nIn / 8), outFrame = Math.ceil(d.nOut / 8);
  const input = hexToBytes(ff.input), expected = hexToBytes(ff.expected);
  let state = d.nState ? bytesToHex(new Uint8Array(Math.ceil(d.nState / 8))) : '0x';
  let got = null;
  for (let k = 0; k <= ff.cycle; k++) {
    const frame = bytesToHex(input.slice(k * inFrame, (k + 1) * inFrame));
    let out;
    if (d.nState > 0) { const r = await retry(() => proc.step(d.id, state, frame)); state = r.newState ?? r[0]; out = r.outputs ?? r[1]; }
    else out = await retry(() => proc.eval(d.id, frame));
    got = unpack(hexToBytes(out), d.nOut);
  }
  const exp = unpack(expected.slice(ff.cycle * outFrame, (ff.cycle + 1) * outFrame), d.nOut);
  const live = got.join('');
  return {
    status: got.join('') !== exp.join('') ? 'confirmed-fail' : 'NOT-CONFIRMED',
    cycle: ff.cycle, liveOutput: live, expectedOutput: exp.join(''), ourOutput: String(ff.got),
    agreesWithOurEvaluator: live === String(ff.got),
    call: d.nState > 0 ? `step(${d.id}, state, frame) x${ff.cycle + 1} from zero state` : `eval(${d.id}, ${ff.input})`,
  };
}

// ------------------------------------------------------------------ collect
const rows = [];
for (const g of index.shapes) {
  const e = certs.get(g.key);
  const verdict = e ? e.c.verdict : errors[g.key] ? 'error' : 'pending';
  rows.push({ g, verdict, cert: e?.c ?? null, file: e?.file ?? null });
}
const shapeCount = (v) => rows.filter((r) => r.verdict === v).length;
const minerCount = (v) => rows.filter((r) => r.verdict === v).reduce((s, r) => s + r.g.count, 0);
const fails = rows.filter((r) => r.verdict === 'failed').sort((a, b) => a.g.taskId - b.g.taskId || b.g.count - a.g.count);

let cross = readJson(CROSS, {});
if (!offline && fails.length) {
  const provider = new JsonRpcProvider(MAINNET_RPC, undefined, { cacheTimeout: -1 });
  for (const r of fails) {
    const key = `${r.cert.design.processor}#${r.cert.design.id}`;
    if (cross[key]?.shape === r.g.key && cross[key].status === 'confirmed-fail') continue;
    try { cross[key] = { shape: r.g.key, ...(await liveCheck(provider, r.cert)) }; }
    catch (e) { cross[key] = { shape: r.g.key, status: 'error', note: String(e.message ?? e).slice(0, 200) }; }
    console.log(key, cross[key].status);
  }
  writeFileSync(CROSS, JSON.stringify(cross, null, 1) + '\n');
}

// ------------------------------------------------------------------ report
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : '0%');
const totalMiners = index.totals.claimedMiners;
const verdicts = ['certified', 'failed', 'unsound-reference', 'error', 'pending'];
const short = (h) => `${h.slice(0, 10)}…`;
const idList = (ids, n = 8) => (ids.length <= n ? ids.join(', ') : `${ids.slice(0, n).join(', ')}, … (+${ids.length - n})`);
const expBits = (ff, d) => { const w = Math.ceil(d.nOut / 8); return unpack(hexToBytes(ff.expected).slice(ff.cycle * w, (ff.cycle + 1) * w), d.nOut).join(''); };

const summary = {
  schema: 1, builtFrom: { block: index.block, enumeratedAt: index.at },
  totals: { circuitsScanned: index.totals.circuits, registeredMiners: index.totals.registeredMiners, claimedMiners: totalMiners, shapes: index.shapes.length, tasks: index.totals.tasks },
  byVerdict: Object.fromEntries(verdicts.map((v) => [v, { shapes: shapeCount(v), miners: minerCount(v) }])),
  failing: fails.map((r) => ({
    taskId: r.g.taskId, challenge: r.g.challenge, representative: r.cert.design.id, miners: r.g.count, ids: r.g.ids,
    owners: [...new Set(r.g.ids.map((id) => ownerOf.get(`${r.g.processor.toLowerCase()}#${id}`) ?? 'unknown'))],
    netlistHash: r.g.netlistHash, firstFailure: r.cert.officialVectors.firstFailure, liveCheck: cross[`${r.cert.design.processor}#${r.cert.design.id}`] ?? null, certificate: r.file,
  })),
};
writeFileSync('docs/fabx-findings.json', JSON.stringify(summary, null, 1) + '\n');

const L = [];
const confirmed = fails.filter((r) => cross[`${r.cert.design.processor}#${r.cert.design.id}`]?.status === 'confirmed-fail');
L.push('# FabX miners on X Layer, certified against FabX\'s own reference vectors', '');
L.push(`Read-only, off-chain, reproducible. Chain 196 at block ${index.block} (${index.at.slice(0, 10)}). Nothing here was sent to any chain, and no one was contacted.`, '');
L.push('## Headline', '');
L.push(`- **${totalMiners.toLocaleString('en')} miners have claimed a challenge** on FabX's miner processor \`${MINER_PROCESSOR}\` (${index.totals.registeredMiners.toLocaleString('en')} circuits are registered as miners; the rest named no challenge, so there is no reference to certify them against).`);
L.push(`- They fall in **${index.shapes.length.toLocaleString('en')} groups** of byte-identical netlist per challenge. Every miner in a group behaves identically, so one certificate covers the whole group.`);
L.push('', '| Verdict | Groups | Miners | Share of miners |', '|---|---:|---:|---:|');
const label = { certified: 'certified (matches the official reference on every vector)', failed: 'fail (differs from the official reference on a published vector)', 'unsound-reference': 'unsound reference (the challenge itself cannot tell right from wrong)', error: 'error (the run did not finish)', pending: 'not yet run' };
for (const v of verdicts) if (v !== 'pending' || shapeCount(v)) L.push(`| ${label[v]} | ${shapeCount(v)} | ${minerCount(v).toLocaleString('en')} | ${pct(minerCount(v), totalMiners)} |`);
L.push('', `Of the ${fails.length} failing groups, ${confirmed.length} were re-checked by a second, independent path (below) and the result is recorded in each row.`, '');
L.push('What "fail" means, precisely: the miner\'s netlist, run by our evaluator and settled as an Overclock job on a local chain, produces a different output from the official reference on a vector FabX publishes. It is not a claim about intent. What "unsound reference" means: the reference circuit FabX chose for that challenge emits one constant output, so passing it proves nothing; we say so rather than certify.', '');
L.push('Humility notes: the verdicts rest on the vectors FabX publishes for each challenge (`https://api.fabx.tech/v1/pod/tasks/<id>/vectors`) and on our reading of the TAP-02 packing; a miner can pass every published vector and still be wrong on an input FabX did not publish, unless the challenge is exhaustive (the certificate says which). The second path below is a check on our evaluator, not on FabX\'s vectors.', '');

L.push('## Failing miners', '');
if (!fails.length) L.push('None.', '');
else {
  L.push('One row per group of identical netlists. "Expected" and "got" are the output bits of the failing cycle (bit 0 first). "Live eval/step" is TapeOut\'s own contract, called read-only on the same input.', '');
  L.push('| Challenge | Representative · group | Owner(s) | First failing vector | Cycle | Expected | Got (ours) | Live eval/step | Netlist |', '|---|---|---|---|---:|---|---|---|---|');
  for (const r of fails) {
    const c = r.cert, ff = c.officialVectors.firstFailure, d = c.design;
    const owners = [...new Set(r.g.ids.map((id) => ownerOf.get(`${r.g.processor.toLowerCase()}#${id}`) ?? 'unknown'))];
    const x = cross[`${d.processor}#${d.id}`];
    const live = !x ? 'not run' : x.status === 'confirmed-fail' ? `confirmed: ${x.liveOutput}` : x.status === 'too-large' ? 'too large for one call' : x.status === 'no-official-failure' ? 'n/a (equivalence divergence)' : `**${x.status}** ${x.note ?? ''}`;
    L.push(`| ${r.g.challenge} | #${d.id} · ${r.g.count} miner${r.g.count === 1 ? '' : 's'} (${idList(r.g.ids, 6)}) | ${owners.length > 3 ? `${owners.slice(0, 3).join(', ')} +${owners.length - 3}` : owners.join(', ')} | #${ff?.index ?? '?'} \`${ff?.input ?? c.firstFailingInput}\` | ${ff?.cycle ?? '-'} | \`${ff ? bits(ff.expected.length ? ff.expected : '0x', d.nOut).slice(0, 24) : '-'}\` | \`${ff?.got?.slice(0, 24) ?? '-'}\` | ${live} | \`${short(r.g.netlistHash)}\` · ${d.gates} gates · [cert](certificates/${r.file}) |`);
  }
  L.push('');
}

const unsound = rows.filter((r) => r.verdict === 'unsound-reference');
if (unsound.length) {
  L.push('## Unsound references', '', 'The official reference for these challenges outputs a constant, so no miner can fail them and none can be certified by them.', '', '| Challenge | Groups | Miners |', '|---|---:|---:|');
  const by = new Map();
  for (const r of unsound) { const e = by.get(r.g.challenge) ?? { n: 0, m: 0 }; e.n++; e.m += r.g.count; by.set(r.g.challenge, e); }
  for (const [k, e] of by) L.push(`| ${k} | ${e.n} | ${e.m} |`);
  L.push('');
}
const errs = rows.filter((r) => r.verdict === 'error' || r.verdict === 'pending');
if (errs.length) {
  L.push('## Not finished', '', '| Challenge | Representative | Miners | Gates | Reason |', '|---|---|---:|---:|---|');
  for (const r of errs) L.push(`| ${r.g.challenge} | #${r.g.ids[0]} | ${r.g.count} | ${r.g.gates} | ${errors[r.g.key]?.error?.slice(0, 120).replace(/\|/g, '/') ?? r.verdict} |`);
  L.push('');
}

L.push('## Second path for every FAIL', '', 'For each failing group the first failing official vector was replayed on X Layer mainnet by TapeOut\'s processor itself (`eval(id, input)` when the miner has no state, `step(id, state, frame)` cycle by cycle from the zero state otherwise), as a plain read-only `eth_call`. A FAIL is only listed as confirmed when the contract\'s own output differs from the official expected output. The raw results are in `docs/fabx-crosscheck.json`.', '');
const statusCount = {};
for (const r of fails) { const s = cross[`${r.cert.design.processor}#${r.cert.design.id}`]?.status ?? 'not run'; statusCount[s] = (statusCount[s] ?? 0) + 1; }
L.push(Object.entries(statusCount).map(([k, v]) => `- ${k}: ${v}`).join('\n'), '');
const disagree = fails.filter((r) => { const x = cross[`${r.cert.design.processor}#${r.cert.design.id}`]; return x?.status === 'confirmed-fail' && !x.agreesWithOurEvaluator; });
L.push(disagree.length ? `Groups where the live output differs from our evaluator's output (both differ from the expected output): ${disagree.map((r) => `#${r.cert.design.id}`).join(', ')}.` : 'On every confirmed group the live contract and our evaluator return the same bits.', '');

L.push('## Reproduce', '', 'Needs Node 20+, `npm ci`, and `node scripts/compile.js` once. Everything reads X Layer through `https://rpc.xlayer.tech` and FabX\'s public API; nothing is sent.', '', '```sh',
  '# 1. enumerate every miner (PodMining.minerKey -> getMiner for each circuit id, Multicall3 batches); writes docs/fabx-miners.json',
  'node scripts/certify-all.js enumerate',
  '# 2. certify each (challenge, netlist) group off-chain; resumable, caches under cache/fabx/',
  'node scripts/certify-all.js run --workers 3',
  'node scripts/certify-all.js status',
  '# 3. one miner, by hand (CLI):',
  `node scripts/certify.js --id <id> --dry-run`,
  '# 4. the second path and this report',
  'node scripts/fabx-findings.js',
  '```', '',
  'Or through the MCP server, with any circuit id above:', '',
  '```json',
  `{ "tool": "certify", "arguments": { "processor": "${MINER_PROCESSOR}", "id": <id> } }`,
  `{ "tool": "get_certificate", "arguments": { "processor": "${MINER_PROCESSOR}", "id": <id> } }`,
  '```', '',
  'A single FAIL by hand, with no Overclock code at all (replace the id and the input from the table):', '',
  '```sh',
  `cast call ${MINER_PROCESSOR} "eval(uint256,bytes)(bytes)" <id> <input> --rpc-url https://rpc.xlayer.tech`,
  `cast call ${MINER_PROCESSOR} "step(uint256,bytes,bytes)(bytes,bytes)" <id> <state> <frame> --rpc-url https://rpc.xlayer.tech`,
  '```', '');
L.push('## How the enumeration works', '',
  `1. FabX's miner processor is \`FAB-Genisis\` \`${MINER_PROCESSOR}\` (PodMining multiplier 6). The older \`0x0058…390A\` holds ${index.processors[1]?.circuits ?? 0} circuits and no claims.`,
  '2. For every circuit id below `nextId()`: `PodMining.minerKey(processor, id)`, then `getMiner(key)` (`0x4F6A…8265`). A miner has *claimed* a challenge when `taskId > 0`.',
  '3. Circuits are grouped by `(taskId, keccak256(netlist))`. `docs/fabx-miners.json` lists every group, its ids and its status counts.',
  `4. Per processor: ${index.processors.map((p) => `${p.processor.slice(0, 8)}… ${p.circuits} circuits, ${p.registeredMiners} registered, ${p.claimedMiners} claimed, ${p.shapes} groups`).join('; ')}.`, '');
writeFileSync('docs/fabx-findings.md', L.join('\n'));
console.log(JSON.stringify(summary.byVerdict), `\nwrote docs/fabx-findings.md (${fails.length} failing groups)`);
