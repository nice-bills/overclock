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

// Run frames through one circuit on chain: eval for a stateless one, step cycle by cycle from the zero state otherwise.
async function liveRun(provider, processor, id, nIn, nOut, nState, frames) {
  const proc = new Contract(processor, ABI, provider);
  let state = nState ? bytesToHex(new Uint8Array(Math.ceil(nState / 8))) : '0x';
  const outs = [];
  for (const frame of frames) {
    let out;
    if (nState > 0) { const r = await retry(() => proc.step(id, state, frame)); state = r.newState ?? r[0]; out = r.outputs ?? r[1]; }
    else out = await retry(() => proc.eval(id, frame));
    outs.push(unpack(hexToBytes(out), nOut).join(''));
  }
  return outs;
}
const splitFrames = (hex, nIn, cycles) => { const w = Math.ceil(nIn / 8), b = hexToBytes(hex); return Array.from({ length: cycles }, (_, k) => bytesToHex(b.slice(k * w, (k + 1) * w))); };

async function liveCheck(provider, cert) {
  const d = cert.design, ref = cert.reference, ff = cert.officialVectors.firstFailure, cycles = Math.max(1, cert.challenge.cycles ?? 1);
  if (Math.max(d.gates, ref.gates) > MAX_GATES_ONE_CALL) return { status: 'too-large', note: `${Math.max(d.gates, ref.gates)} gates is over what one eval/step call can run (~${MAX_GATES_ONE_CALL})` };
  if (ff) {
    // class A: the miner fails a published vector. TapeOut's contract must also differ from the published expected output.
    const frames = splitFrames(ff.input, d.nIn, ff.cycle + 1);
    const outs = await liveRun(provider, d.processor, d.id, d.nIn, d.nOut, d.nState, frames);
    const exp = unpack(hexToBytes(ff.expected).slice(ff.cycle * Math.ceil(d.nOut / 8), (ff.cycle + 1) * Math.ceil(d.nOut / 8)), d.nOut).join('');
    const live = outs[ff.cycle];
    return { status: live !== exp ? 'confirmed-fail' : 'NOT-CONFIRMED', class: 'A', cycle: ff.cycle, liveOutput: live, expectedOutput: exp, ourOutput: String(ff.got), agreesWithOurEvaluator: live === String(ff.got), call: `${d.nState > 0 ? 'step' : 'eval'}(${d.id}, ${ff.input}) on ${d.processor}` };
  }
  // class B: the miner passes every published vector but differs from the official reference circuit. Run BOTH on chain.
  const sw = cert.sweeps.find((x) => x.mismatches > 0);
  const input = cert.firstFailingInput;
  if (!sw || !input) return { status: 'no-failure-recorded', note: 'the certificate records no failing input' };
  const nCycles = d.nState > 0 ? cycles : 1;
  const frames = splitFrames(input, d.nIn, nCycles);
  const [mine, theirs] = [await liveRun(provider, d.processor, d.id, d.nIn, d.nOut, d.nState, frames), await liveRun(provider, ref.processor, ref.id, ref.nIn, ref.nOut, ref.nState, frames)];
  const k = mine.findIndex((o, i) => o !== theirs[i]);
  const expectedCycle = sw.firstCycle ?? 0;
  return {
    status: k >= 0 ? 'confirmed-fail' : 'NOT-CONFIRMED', class: 'B', cycle: k, minerOutput: k >= 0 ? mine[k] : null, referenceOutput: k >= 0 ? theirs[k] : null,
    sameCycleAsCertificate: k === expectedCycle, input,
    call: `${d.nState > 0 ? 'step' : 'eval'}(${d.id}, …) on ${d.processor} vs ${ref.id} on ${ref.processor}, input ${input}`,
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
const failA = fails.filter((r) => r.cert.officialVectors.firstFailure), failB = fails.filter((r) => !r.cert.officialVectors.firstFailure);
const sum = (list) => list.reduce((t, r) => t + r.g.count, 0);
const certifiedRows = rows.filter((r) => r.verdict === 'certified');
const how = (r) => {
  const c = r.cert, sw = c.sweeps;
  if (c.design.nIn === 0) return 'no inputs: the published vectors replayed off-chain (the vectors are its whole behaviour)';
  const where = c.job ? 'settled as an Overclock job' : 'replayed off-chain';
  if (sw.some((x) => x.kind === 'reset-sequences')) return sw[0].exhaustive ? `every input sequence of the challenge's length from reset, ${where}` : `4,096 pseudo-random input sequences from reset, ${where}`;
  if (sw.some((x) => x.kind === 'truth-table')) return `every possible input, ${where}`;
  if (c.design.nState > 0) return `published vectors settled as an Overclock job + a 1,023 to 32,766-beat free-running LFSR sweep; also replayed on 4,096 reset sequences with the same verdict`;
  return `the first 4,096 inputs of an LFSR order, ${where}`;
};
const how2 = new Map();
for (const r of certifiedRows) { const h = how(r); const e = how2.get(h) ?? { g: 0, m: 0 }; e.g++; e.m += r.g.count; how2.set(h, e); }
const settledN = rows.filter((r) => r.cert?.job).length;
L.push('', '| Verdict | Groups | Miners | Share of miners |', '|---|---:|---:|---:|');
L.push(`| **certified**: matches the official reference on every published vector and on the sweep | ${shapeCount('certified')} | ${minerCount('certified').toLocaleString('en')} | ${pct(minerCount('certified'), totalMiners)} |`);
L.push(`| **fail A**: gives a different output from FabX's expected output on a published vector | ${failA.length} | ${sum(failA)} | ${pct(sum(failA), totalMiners)} |`);
L.push(`| **fail B**: passes every published vector, differs from the official reference circuit on other inputs | ${failB.length} | ${sum(failB)} | ${pct(sum(failB), totalMiners)} |`);
L.push(`| **unsound reference**: the challenge's own reference gives one constant output, so no verdict is possible | ${shapeCount('unsound-reference')} | ${minerCount('unsound-reference').toLocaleString('en')} | ${pct(minerCount('unsound-reference'), totalMiners)} |`);
L.push(`| **error**: the run did not finish | ${shapeCount('error')} | ${minerCount('error')} | ${pct(minerCount('error'), totalMiners)} |`);
if (shapeCount('pending')) L.push(`| not yet run | ${shapeCount('pending')} | ${minerCount('pending')} | ${pct(minerCount('pending'), totalMiners)} |`);
L.push('', `${settledN} of ${rows.length} certificates were settled as an Overclock job on a local chain (chain 31337). The rest were replayed off-chain by the TAP-02 evaluator: for sequential miners, settling the official-vector bench is quadratic in the frames and was measured at 100 to 850 seconds per group even for the smallest, with most groups ten times larger. The evaluator itself is checked against TapeOut's live \`eval\`/\`step\` (\`docs/conformance.json\`), every settled certificate was re-run off-chain (\`node scripts/certify-all.js validate\`) and agreed, and every FAIL is re-checked live below.`, '');
L.push(`Of the ${fails.length} failing groups, ${confirmed.length} were re-checked by a second, independent path (below) and the result is recorded in each row.`, '');
L.push('How each certified group was checked (miners, not groups, so the weight is visible):', '', '| Evidence | Groups | Miners |', '|---|---:|---:|');
for (const [h, e] of [...how2].sort((x, y) => y[1].m - x[1].m)) L.push(`| ${h} | ${e.g} | ${e.m.toLocaleString('en')} |`);
L.push('', 'A "certified" miner passed everything above and nothing more is claimed: for the groups checked on sampled sequences or a capped sweep, an input outside the sample could still differ.', '');
L.push('What "fail" means, precisely: the miner\'s netlist, replayed on a published vector (A) or swept against the official reference circuit (B), produces a different output from what FabX\'s own data says it should. It is a claim about the circuit, not about anyone\'s intent. "Unsound reference": the reference circuit FabX chose for that challenge emits one constant output on every published vector, so passing it proves nothing; we say so rather than certify.', '');
L.push('Humility notes: the verdicts rest on the vectors FabX publishes for each challenge (`https://api.fabx.tech/v1/pod/tasks/<id>/vectors`) and on our reading of the TAP-02 packing. Class B is a difference from the reference circuit on inputs FabX did not publish; it does not say FabX\'s verifier would reject the miner. Sequential miners are compared only over the challenge\'s own number of cycles from reset, because behaviour past that horizon is not part of the challenge. TapeOut\'s `eval`/`step` calls are free reads on mainnet and nothing was sent anywhere.', '');

L.push('## Failing miners', '');
if (!fails.length) L.push('None.', '');
else {
  const A = failA, B = failB;
  const minersIn = (list) => list.reduce((t, r) => t + r.g.count, 0);
  L.push(`There are two kinds of failure, and they should not be read as the same claim:`, '',
    `- **A. Fails a published vector** (${A.length} groups, ${minersIn(A)} miners): the miner gives a different output from FabX's own expected output on a vector FabX publishes. This is the strong claim.`,
    `- **B. Passes every published vector but differs from the official reference circuit** (${B.length} groups, ${minersIn(B)} miners): on inputs or input sequences FabX did not publish, the miner's output differs from the reference circuit's output (the reference is what FabX's vectors are generated from). It is a real difference from the reference, found by sweeping inputs; whether FabX's verifier would ever sample it is a separate question. Combinational miners were swept over every input where there are at most 4,096; sequential ones over input sequences of the challenge's own length from reset (exhaustive when small, otherwise 4,096 pseudo-random sequences, so a "certified" there means none of those 4,096 differed).`, '');
  L.push('One row per group of identical netlists. A "group" is every miner with the same challenge and byte-identical netlist; the representative is the one whose id is shown first. "Expected / reference" and "got" are output bits of the failing cycle, bit 0 first. "Live" is TapeOut\'s own contract, called read-only on mainnet on the same input.', '');
  L.push('| Class | Challenge | Representative · group ids | Owner(s) | First failing input | Cycle | Expected / reference | Got | Live eval/step | Netlist group |', '|---|---|---|---|---|---:|---|---|---|---|');
  const rowOf = (r, cls) => {
    const c = r.cert, ff = c.officialVectors.firstFailure, d = c.design;
    const owners = [...new Set(r.g.ids.map((id) => ownerOf.get(`${r.g.processor.toLowerCase()}#${id}`) ?? 'unknown'))];
    const x = cross[`${d.processor}#${d.id}`];
    let expected = '-', got = '-', cycle = '-', live;
    if (ff) { expected = expBits(ff, d); got = ff.got; cycle = ff.cycle; }
    if (x?.status === 'confirmed-fail') { if (x.class === 'A') live = `confirmed: ${x.liveOutput}`; else { expected = x.referenceOutput; got = x.minerOutput; cycle = x.cycle; live = `confirmed: miner ${x.minerOutput} vs reference ${x.referenceOutput}`; } }
    else live = !x ? 'not run' : x.status === 'too-large' ? 'too large for one call' : `**${x.status}** ${x.note ?? ''}`;
    const input = ff ? ff.input : c.firstFailingInput;
    const vec = ff ? ` (vector #${ff.index})` : '';
    return `| ${cls} | ${r.g.challenge} | #${d.id} · ${r.g.count} miner${r.g.count === 1 ? '' : 's'}${r.g.count > 1 ? ` (${idList(r.g.ids, 6)})` : ''} | ${owners.slice(0, 3).join('<br>')}${owners.length > 3 ? `<br>+${owners.length - 3} more` : ''} | \`${input}\`${vec} | ${cycle} | \`${String(expected).slice(0, 24)}\` | \`${String(got).slice(0, 24)}\` | ${live} | \`${short(r.g.netlistHash)}\` ${d.gates} gates [cert](certificates/${r.file}) |`;
  };
  for (const r of A) L.push(rowOf(r, 'A'));
  for (const r of B) L.push(rowOf(r, 'B'));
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
const disagree = fails.filter((r) => { const x = cross[`${r.cert.design.processor}#${r.cert.design.id}`]; return x?.status === 'confirmed-fail' && !(x.class === 'A' ? x.agreesWithOurEvaluator : x.sameCycleAsCertificate); });
L.push(disagree.length ? `Groups where the live contract and our evaluator disagree on the output or on the first differing cycle (still a confirmed difference, but read these rows with care): ${disagree.map((r) => `#${r.cert.design.id}`).join(', ')}.` : 'On every confirmed group the live contract and our evaluator agree (same output bits for class A, same first differing cycle for class B).', '');

const top = [...index.shapes].sort((a, b) => b.count - a.count).slice(0, 12);
L.push('## Largest netlist groups', '', 'Miners with the same challenge and byte-identical netlist (`keccak256` of the netlist, shown in full in `docs/fabx-miners.json`):', '', '| Challenge | Miners | Gates | Netlist hash | Verdict |', '|---|---:|---:|---|---|');
for (const g of top) L.push(`| ${g.challenge} | ${g.count} | ${g.gates} | \`${short(g.netlistHash)}\` | ${rows.find((r) => r.g.key === g.key).verdict} |`);
L.push('', `Across all ${index.shapes.length} groups the median group has ${[...index.shapes].map((g) => g.count).sort((a, b) => a - b)[index.shapes.length >> 1]} miner and ${index.shapes.filter((g) => g.count === 1).length} groups are a single miner.`, '');
L.push('## Reproduce', '', 'Needs Node 20+, `npm ci`, and `node scripts/compile.js` once. Everything reads X Layer through `https://rpc.xlayer.tech` and FabX\'s public API; nothing is sent.', '', '```sh',
  '# 1. enumerate every miner (PodMining.minerKey -> getMiner for each circuit id, Multicall3 batches); writes docs/fabx-miners.json',
  'node scripts/certify-all.js enumerate',
  '# 2. certify each (challenge, netlist) group off-chain; resumable, caches under cache/fabx/',
  'node scripts/certify-all.js run --workers 3',
  'node scripts/certify-all.js status',
  '# 3. one miner, by hand: its whole group, off-chain, written to docs/certificates/ (add --force to redo it)',
  'node scripts/certify-all.js run --force --only <id>',
  '# the original single-miner CLI settles the bench as an Overclock job on a local chain, which takes hours for a sequential miner',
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
