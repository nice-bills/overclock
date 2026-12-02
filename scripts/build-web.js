// Inline web/demo-run.json, the mainnet run web/live-run.json (which the replay prefers), the job board script and its event snapshot,
// the circuit census (docs/census.json), the certificates (docs/certificates/*.json), the runner's index (web/runs.json), the evaluator (src/tap02.js), web/try.js,
// web/wallet.js, web/run.js (with the bundled demo code, web/cheat-core.js) and web/floor.js with their network configs, and the language switch (web/i18n.js with the Chinese dictionary web/i18n-zh.js) into web/index.html, producing one
// self-contained page (web/overclock.html) that can be uploaded as a DeWEB site or opened from disk.
//
//   node scripts/build-web.js [run.json] [out.html]
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';

function swapRe(s, re, to) {
  if (!re.test(s)) throw new Error(`web/board.js is missing ${re}`);
  return s.replace(re, to);
}
const json = (path) => readFileSync(path, 'utf8').trim().replace(/</g, '\\u003c');
const page = readFileSync('web/index.html', 'utf8');
const run = json(process.argv[2] ?? 'web/demo-run.json');
const live = existsSync('web/live-run.json') ? json('web/live-run.json') : 'null';
const snapshot = existsSync('web/board-snapshot.json') ? json('web/board-snapshot.json') : 'null';
// The board's default contract and first block come from deployments/196.json, so a mainnet deploy changes one file (review-4 P0-6).
const dep196 = JSON.parse(readFileSync('deployments/196.json', 'utf8'));
const board = swapRe(readFileSync('web/board.js', 'utf8'), /const DEFAULT = '0x[0-9a-fA-F]{40}';/, `const DEFAULT = '${dep196.overclock}';`)
  .replace(/const DEFAULT_BLOCK = \d+;/, `const DEFAULT_BLOCK = ${Number(dep196.block)};`).replace(/<\/script/gi, '<\\/script');
const tryJs = readFileSync('web/try.js', 'utf8').replace(/<\/script/gi, '<\\/script');
// src/tap02.js as a classic script exposing TAP02, for web/try.js.
const tap02 = 'const TAP02 = (function () {\n' + readFileSync('src/tap02.js', 'utf8').replace(/^export /gm, '') +
  '\nreturn { NAND, LATCH, REF, hexToBytes, bytesToHex, decode, load, beat, pack, unpack };\n})();';
// The census for the page: the summary, the circuits "Your circuit" lists, and every stuck circuit (the 7 too big for a
// block and the machines a block can't run 1,000 beats of) as compact rows for the Floor: [processor, id, owner, nIn,
// nOut, nState, gates], with processors and owners as indexes into short tables.
const compactCensus = ({ summary, featured, tooBig, heldBack }) => {
  const procs = [], owners = [], pi = new Map(), oi = new Map(), seen = new Set();
  const at = (list, map, key, make) => { if (!map.has(key)) { map.set(key, list.length); list.push(make()); } return map.get(key); };
  const rows = [];
  for (const c of [...tooBig, ...heldBack]) {
    const k = `${c.processor.toLowerCase()}:${c.id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    rows.push([at(procs, pi, c.processor.toLowerCase(), () => ({ a: c.processor, n: c.processorName || '' })), c.id, at(owners, oi, c.owner, () => c.owner), c.nIn, c.nOut, c.nState, c.gates]);
  }
  return { summary, featured, machines: { procs, owners, rows } };
};
const census = existsSync('docs/census.json')
  ? JSON.stringify(compactCensus(JSON.parse(readFileSync('docs/census.json', 'utf8')))).replace(/</g, '\\u003c')
  : 'null';
// FabX miners proved wrong on X Layer testnet (scripts/fabx-on-chain.js writes docs/fabx-on-chain.json when it is run there). A
// certificate gets a proof link only when that file is a testnet record with a real transaction for each step it links.
// FABX_ON_CHAIN_FILE points the build at another file (the page tests).
const onChain = (() => {
  const file = process.env.FABX_ON_CHAIN_FILE ?? 'docs/fabx-on-chain.json';
  const proofs = new Map();
  if (!existsSync(file)) return proofs;
  const doc = JSON.parse(readFileSync(file, 'utf8'));
  if (doc.chainId !== 1952 || doc.explorer !== 'https://www.oklink.com/x-layer-testnet') return proofs;
  const real = (h) => typeof h === 'string' && /^0x[0-9a-f]{64}$/.test(h);
  for (const m of doc.miners || []) {
    const tx = (fn) => (m.txs || []).find((t) => t.fn === fn)?.tx;
    const lie = (m.txs || []).find((t) => t.role === 'liar' && t.fn === 'claim')?.tx;
    const [leaf, finalize] = [tx('resolveLeaf'), tx('finalize')];
    if (![leaf, finalize, lie].every(real)) continue;
    proofs.set(`${m.fabx.processor.toLowerCase()}:${m.fabx.id}`, { job: m.jobId, lie, leaf, finalize, explorer: doc.explorer, claimed: m.lie.claimedOutput, finalized: m.finalized.outputs, wrongLeaf: m.lie.firstWrongLeaf });
  }
  return proofs;
})();
// The certificates filed on X Layer (scripts/attest-certificates.js writes docs/certificates-on-chain.json when it is run on the
// testnet, or on mainnet): the registry, who attested, and the transaction of the batch that filed each record. A certificate
// gets a link to its record only when that file is an X Layer record (chain 1952 with the testnet explorer, or 196 with the
// mainnet one) and the batch transaction is a real hash. CERTS_ON_CHAIN_FILE points the build at another file (the page tests).
const certsOnChain = (() => {
  const file = process.env.CERTS_ON_CHAIN_FILE ?? 'docs/certificates-on-chain.json';
  if (!existsSync(file)) return null;
  const doc = JSON.parse(readFileSync(file, 'utf8'));
  const explorers = { 1952: 'https://www.oklink.com/x-layer-testnet', 196: 'https://www.oklink.com/x-layer' };
  if (explorers[doc.chainId] !== doc.explorer || !/^0x[0-9a-fA-F]{40}$/.test(doc.registry || '')) return null;
  const real = (h) => typeof h === 'string' && /^0x[0-9a-f]{64}$/.test(h);
  const txs = (doc.batches || []).map((b) => (real(b.tx) ? b.tx : null));
  const rec = new Map(); // processor:id → index into txs
  for (const [proc, ids] of Object.entries(doc.records || {})) for (const [id, i] of Object.entries(ids)) if (txs[i]) rec.set(`${proc.toLowerCase()}:${id}`, i);
  return { chainId: doc.chainId, explorer: doc.explorer, registry: doc.registry, attester: /^0x[0-9a-fA-F]{40}$/.test(doc.attester || '') ? doc.attester : '', checkNetlist: !!doc.checkNetlist, txs, rec };
})();
// The certificates (docs/certificates/*.json, made by scripts/certify.js), compact: one row each with the verdict, what was
// checked, the first failing input, the owner wallet (docs/certificate-meta.json) and the ids of the circuits with the same
// netlist, which the certificate covers. The page lists them (#certs) and shows the verdict on each circuit's page.
const certBundle = (() => {
  if (!existsSync('docs/certificates')) return 'null';
  const meta = existsSync('docs/certificate-meta.json') ? JSON.parse(readFileSync('docs/certificate-meta.json', 'utf8')).circuits : {};
  // owner wallets of every miner (docs/owners-196.json, read from the chain): the certificate-meta file names the first eight by hand
  const ownerOf = new Map();
  if (existsSync('docs/owners-196.json')) {
    const doc = JSON.parse(readFileSync('docs/owners-196.json', 'utf8'));
    for (const [proc, p] of Object.entries(doc.processors || {})) for (const [o, ids] of Object.entries(p.owners)) for (const id of ids) ownerOf.set(`${proc.toLowerCase()}:${id}`, o);
  }
  const rows = readdirSync('docs/certificates').filter((f) => f.endsWith('.json')).sort().map((file) => {
    const c = JSON.parse(readFileSync(`docs/certificates/${file}`, 'utf8'));
    const d = c.design, ch = c.challenge, ov = c.officialVectors || {};
    const m = meta[`${d.processor.toLowerCase()}:${d.id}`] || {};
    const cover = String(c.coverage || c.inputsCovered || '');
    const all = cover.match(/^all (\d+) inputs/), sweep = cover.match(/(?:\+ |^)(\d+) (?:LFSR inputs|pseudo-random input sequences)/) || cover.match(/\+ all (\d+) input sequences/);
    const f = ov.firstFailure || null;
    const div = (c.findings || []).find((x) => x.code === 'divergence');
    return {
      file, proc: d.processor, id: d.id, task: (ch.name.match(/^GC-\d+/) || [''])[0], title: m.title || '', zh: ch.name.replace(/^GC-\d+\s*/, ''),
      owner: m.owner || ownerOf.get(`${d.processor.toLowerCase()}:${d.id}`) || '', verdict: c.verdict, fabx: d.status === 1, gates: d.gates, nIn: d.nIn, nOut: d.nOut, nState: d.nState, kind: ch.kind,
      allInputs: all ? Number(all[1]) : 0, sweep: sweep ? Number(sweep[1]) : 0, mismatches: c.mismatches, first: c.firstFailingInput || '',
      official: { passed: ov.passed ?? 0, failed: ov.failed ?? 0, total: ov.total ?? 0, constant: !!ov.referenceConstant },
      fail: f && { index: f.index, cycle: f.cycle, input: f.input, expected: f.expected, got: f.got },
      sweepFail: !f && c.verdict === 'failed' ? { n: c.mismatches, total: c.inputs, input: c.firstFailingInput } : null,
      diverge: div ? { n: div.mismatches, input: div.firstInput } : null,
      proof: onChain.get(`${d.processor.toLowerCase()}:${d.id}`) || null,
      rec: certsOnChain?.rec.get(`${d.processor.toLowerCase()}:${d.id}`),
      issuedAt: c.issuedAt, settled: !!c.job, chain: c.chain.settlement, covers: (c.shape.covers || []).map((x) => x.id), sameNetlist: c.shape.count,
    };
  });
  const onchain = certsOnChain && { chainId: certsOnChain.chainId, explorer: certsOnChain.explorer, registry: certsOnChain.registry, attester: certsOnChain.attester, checkNetlist: certsOnChain.checkNetlist, txs: certsOnChain.txs, count: rows.filter((r) => r.rec !== undefined).length };
  return JSON.stringify({ certs: rows, ...(onchain ? { onchain } : {}) }).replace(/</g, '\\u003c');
})();
const runJs = readFileSync('web/run.js', 'utf8').replace(/<\/script/gi, '<\\/script');
// The "Catch a cheat" demo's chain side (web/cheat-core.js with the evaluator, trace and dispute code the agents run, and
// secp256k1 for its throwaway key), bundled by esbuild into one classic script exposing window.OCCheat.
const cheatJs = await (async () => {
  const { build } = await import('esbuild');
  const r = await build({ entryPoints: ['web/cheat-core.js'], bundle: true, write: false, format: 'iife', globalName: 'OCCheat', platform: 'browser', target: 'es2020', minify: true, legalComments: 'none', inject: ['web/cheat-buffer.js'], logLevel: 'warning' });
  return r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
})();
const walletJs = readFileSync('web/wallet.js', 'utf8').replace(/<\/script/gi, '<\\/script');
const floorJs = readFileSync('web/floor.js', 'utf8').replace(/<\/script/gi, '<\\/script');
const i18nZh = readFileSync('web/i18n-zh.js', 'utf8').replace(/<\/script/gi, '<\\/script');
const i18nJs = readFileSync('web/i18n.js', 'utf8').replace(/<\/script/gi, '<\\/script');
// The debug log (off unless the address has ?debug=1): web/debug.js.
const debugJs = readFileSync('web/debug.js', 'utf8').replace(/<\/script/gi, '<\\/script');
// The runner's index (docs/runs-schema.md). The page also fetches a fresh copy when it is served over HTTP.
const runs = existsSync('web/runs.json') ? json('web/runs.json') : 'null';
// Where "Run a job" posts, always a v2 contract: the testnet playground (scripts/deploy-stack.js, whose address is set in
// ONE place: deployments/1952.json), or mainnet (196) once deployments/196.json records a v2 deployment AND an
// `operatorUrl` (a hosted operator that claims the jobs; without one a visitor's job would only wait). The mainnet
// machines come from deployments/196.json or src/tapeout.js XLAYER.machines, never from the testnet file (review-3 F-1).
// The page reads bond, bondBps, feeBps and window from the contract itself. The CPU's starting state (the Fibonacci program in ROM) is computed here from src/cpu4.js.
const { toState, fibonacciMachine } = await import('../src/cpu4.js');
const { pack, bytesToHex } = await import('../src/tap02.js');
const { XLAYER } = await import('../src/tapeout.js');
const t = JSON.parse(readFileSync('deployments/1952.json', 'utf8'));
const m = JSON.parse(readFileSync('deployments/196.json', 'utf8'));
// A deployment file is v2 when it records bondBps (scripts/deploy-stack.js and scripts/deploy.js write it); `v2Overclock` overrides.
const v2Of = (d) => d.v2Overclock || (d.bondBps !== undefined ? d.overclock : null);
const mm = m.machines || XLAYER.machines;
if (mm.life.processor.toLowerCase() !== mm.cpu.processor.toLowerCase()) throw new Error('deployments/196.json: "Run a job" needs both machines on one processor');
if ([t.machines.life.processor, t.machines.cpu.processor].some((p) => p.toLowerCase() === mm.life.processor.toLowerCase())) throw new Error('deployments/196.json names a testnet processor for mainnet');
const OKB = { name: 'OKB', symbol: 'OKB', decimals: 18 };
const runConfig = JSON.stringify({
  default: v2Of(m) && m.operatorUrl ? 'mainnet' : 'testnet',
  cpuState: bytesToHex(pack(toState(fibonacciMachine()))),
  networks: {
    testnet: {
      name: 'X Layer testnet', chainId: 1952, rpc: ['https://testrpc.xlayer.tech'],
      chain: { chainId: '0x7a0', chainName: 'X Layer Testnet', nativeCurrency: OKB, rpcUrls: ['https://testrpc.xlayer.tech'], blockExplorerUrls: ['https://www.oklink.com/x-layer-testnet'] },
      explorer: 'https://www.oklink.com/x-layer-testnet', faucet: 'https://web3.okx.com/xlayer/faucet',
      operatorUrl: 'https://overclock-mcp-testnet.onrender.com/',
      overclock: v2Of(t), processor: t.machines.life.processor,
      machines: { life: t.machines.life.circuitId, cpu: t.machines.cpu.circuitId },
    },
    mainnet: {
      name: 'X Layer', chainId: 196, rpc: ['https://rpc.xlayer.tech'],
      chain: { chainId: '0xc4', chainName: 'X Layer', nativeCurrency: OKB, rpcUrls: ['https://rpc.xlayer.tech'], blockExplorerUrls: ['https://www.oklink.com/x-layer'] },
      explorer: 'https://www.oklink.com/x-layer', faucet: '', operatorUrl: m.operatorUrl || '',
      // Single deployment slot: scripts/deploy.js rewrites deployments/196.json (or set v2Overclock there).
      overclock: v2Of(m), processor: mm.life.processor.toLowerCase(),
      machines: { life: mm.life.circuitId, cpu: mm.cpu.circuitId },
    },
  },
});
const out = process.argv[3] ?? 'web/overclock.html';

const swap = (s, from, to) => {
  if (!s.includes(from)) throw new Error(`web/index.html is missing ${from}`);
  return s.replace(from, () => to);
};
const shortAddr = `${dep196.overclock.slice(0, 6)}…${dep196.overclock.slice(-4)}`;
let html = swapRe(page, /(id="contractLink" href="https:\/\/www\.oklink\.com\/x-layer\/address\/)0x[0-9a-fA-F]{40}/, `$1${dep196.overclock}`);
html = html.replace(/(<text class="pkg-t"[^>]*>)0x[0-9a-fA-F]{4}…[0-9a-fA-F]{4}</, `$1${shortAddr}<`); // the landing's chip label, when it has one
html = swap(html, '<script id="run-data" type="application/json">null</script>', `<script id="run-data" type="application/json">${run}</script>`);
html = swap(html, '<script id="live-run-data" type="application/json">null</script>', `<script id="live-run-data" type="application/json">${live}</script>`);
html = swap(html, '<script id="board-data" type="application/json">null</script>', `<script id="board-data" type="application/json">${snapshot}</script>`);
html = swap(html, '<script src="debug.js"></script>', `<script>\n${debugJs}</script>`);
html = swap(html, '<script src="i18n-zh.js"></script>', `<script>\n${i18nZh}</script>`);
html = swap(html, '<script src="i18n.js"></script>', `<script>\n${i18nJs}</script>`);
html = swap(html, '<script src="board.js"></script>', `<script>\n${board}</script>`);
html = swap(html, '<script id="census-data" type="application/json">null</script>', `<script id="census-data" type="application/json">${census}</script>`);
html = swap(html, '<script src="tap02.js"></script>', `<script>\n${tap02}</script>`);
html = swap(html, '<script src="try.js"></script>', `<script>\n${tryJs}</script>`);
html = swap(html, '<script id="run-config" type="application/json">null</script>', `<script id="run-config" type="application/json">${runConfig}</script>`);
html = swap(html, '<script src="wallet.js"></script>', `<script>\n${walletJs}</script>`);
html = swap(html, '<script src="cheat.js"></script>', `<script>\n${cheatJs}</script>`);
html = swap(html, '<script src="run.js"></script>', `<script>\n${runJs}</script>`);
html = swap(html, '<script id="certs-data" type="application/json">null</script>', `<script id="certs-data" type="application/json">${certBundle}</script>`);
html = swap(html, '<script id="runs-data" type="application/json">null</script>', `<script id="runs-data" type="application/json">${runs}</script>`);
html = swap(html, '<script src="floor.js"></script>', `<script>\n${floorJs}</script>`);
writeFileSync(out, html);
console.log(`wrote ${out} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
