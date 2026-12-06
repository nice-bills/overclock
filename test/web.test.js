import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, existsSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import vm from 'node:vm';
import ganache from 'ganache';
import { BrowserProvider, ContractFactory, parseEther, AbiCoder } from 'ethers';
import { load, hexToBytes, bytesToHex, pack, unpack } from '../src/tap02.js';
import { Operator, Challenger } from '../src/agents.js';
import { readJob } from '../src/chain.js';
import { createCPU, mint, burnCost, tapeout } from '../src/tapeout.js';
import { cellCircuit, boardCircuit, lifeStep, board } from '../src/life.js';
import { cpuCircuit, cpuRun, fibonacciMachine, toState } from '../src/cpu4.js';

const vectors = JSON.parse(readFileSync(new URL('../vendor-tap02/vectors.json', import.meta.url)));
const out = join(mkdtempSync(join(tmpdir(), 'overclock-web-')), 'page.html');
execFileSync('node', ['scripts/build-web.js', 'web/demo-run.json', out], { cwd: new URL('..', import.meta.url) });
const html = readFileSync(out, 'utf8');
const scripts = [...html.matchAll(/<script>\n([\s\S]*?)<\/script>/g)].map((m) => m[1]);

test('web: every inline script parses', () => {
  for (const s of scripts) assert.doesNotThrow(() => new vm.Script(s));
});

test('web: the evaluator inlined for "Your circuit" passes every TAP-02 vector', () => {
  const src = scripts.find((s) => s.startsWith('const TAP02'));
  assert.ok(src, 'TAP02 is inlined');
  const TAP02 = vm.runInNewContext(`${src}\nTAP02`);
  const hex = (bits) => TAP02.bytesToHex(TAP02.pack(bits)).slice(2);
  for (const v of vectors.valid) {
    const subs = new Map(v.refs.map((r) => [`${r.cpu.toLowerCase()}:${r.id}`, TAP02.load(TAP02.hexToBytes(r.netlist), r.nIn, r.nOut, null)]));
    const c = TAP02.load(TAP02.hexToBytes(v.netlist), v.nIn, v.nOut, (cpu, id) => subs.get(`${cpu.toLowerCase()}:${id}`) ?? null);
    for (const row of v.truthTable ?? []) assert.equal(hex(TAP02.beat(c, [], TAP02.unpack(TAP02.hexToBytes(row.inputs), c.nIn))[1]), row.outputs, v.name);
    for (const b of v.beats ?? []) {
      const [ns, outs] = TAP02.beat(c, TAP02.unpack(TAP02.hexToBytes(b.state), c.nState), TAP02.unpack(TAP02.hexToBytes(b.inputs), c.nIn));
      assert.equal(hex(outs), b.outputs, v.name);
      assert.equal(hex(ns), b.newState, v.name);
    }
  }
});

test('web: the census is inlined with the circuits the page lists', () => {
  const m = html.match(/<script id="census-data" type="application\/json">([\s\S]*?)<\/script>/);
  const census = JSON.parse(m[1]);
  assert.ok(census.summary.circuits > 0);
  assert.ok(census.featured.length > 0);
  for (const c of census.featured) assert.match(c.processor, /^0x[0-9a-fA-F]{40}$/);
});

test('web: run network config is deployment-driven and leaves a v2 address slot', () => {
  const m = html.match(/<script id="run-config" type="application\/json">([\s\S]*?)<\/script>/);
  const cfg = JSON.parse(m[1]);
  const net = cfg.networks[cfg.default];
  assert.equal(net.chainId, 1952);
  // The testnet address comes from deployments/1952.json once it records a v2 deployment (bondBps), else null.
  const t = JSON.parse(readFileSync(new URL('../deployments/1952.json', import.meta.url), 'utf8'));
  assert.equal(net.overclock, t.v2Overclock || (t.bondBps !== undefined ? t.overclock : null));
  assert.equal(cfg.networks.mainnet.chainId, 196);
  const m196 = JSON.parse(readFileSync(new URL('../deployments/196.json', import.meta.url), 'utf8'));
  assert.equal(cfg.networks.mainnet.overclock, m196.v2Overclock || (m196.bondBps !== undefined ? m196.overclock : null));
  assert.match(readFileSync(new URL('../deployments/196.json', import.meta.url), 'utf8'), /"overclock"/);
  assert.ok(net.machines.life > 0 && net.machines.cpu > 0);
  assert.match(cfg.cpuState, /^0x[0-9a-f]+$/);
});

const read = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
const inlined = (id) => JSON.parse(html.match(new RegExp(`<script id="${id}" type="application/json">([\\s\\S]*?)</script>`))[1]);

test('web: the census carries every stuck circuit as a compact row', () => {
  const census = read('docs/census.json'), c = inlined('census-data');
  const keys = new Set([...census.tooBig, ...census.heldBack].map((x) => `${x.processor.toLowerCase()}:${x.id}`));
  assert.equal(c.machines.rows.length, keys.size);
  const seen = new Set();
  for (const [p, id, o, nIn, nOut, nState, gates] of c.machines.rows) {
    const k = `${c.machines.procs[p].a.toLowerCase()}:${id}`;
    assert.ok(keys.has(k), k);
    seen.add(k);
    const src = [...census.tooBig, ...census.heldBack].find((x) => `${x.processor.toLowerCase()}:${x.id}` === k);
    assert.deepEqual([c.machines.owners[o], nIn, nOut, nState, gates], [src.owner, src.nIn, src.nOut, src.nState, src.gates]);
  }
  assert.equal(seen.size, keys.size);
  for (const f of census.featured) assert.ok(keys.has(`${f.processor.toLowerCase()}:${f.id}`), 'every featured circuit is on the Floor');
});

test('web: runs.json follows docs/runs-schema.md and is inlined', () => {
  const doc = read('web/runs.json');
  assert.deepEqual(inlined('runs-data'), doc);
  assert.equal(doc.schema, 1);
  const ids = new Set();
  for (const r of doc.runs) {
    assert.ok(!ids.has(r.id), 'unique run ids');
    ids.add(r.id);
    assert.equal(r.id, `${r.chainId}:${r.jobId}`);
    assert.match(r.circuit.processor, /^0x[0-9a-fA-F]{40}$/);
    assert.ok(['posted', 'claimed', 'challenged', 'final'].includes(r.status));
    assert.equal(r.gas.honestPath, r.gas.post + r.gas.claim + r.gas.finalize);
    for (const t of r.txs) assert.match(t.tx, /^0x[0-9a-f]{64}$/);
    // every mainnet run is one of the three real jobs: its transactions are in the raw run files
    const raw = JSON.stringify(['web/live-run.json', 'web/digits-live-run.json', 'web/cpu-live-run.json'].map(read));
    for (const t of r.txs) assert.ok(raw.includes(t.tx), `${t.tx} is in a recorded run`);
  }
  assert.deepEqual(doc.certificates, [], 'the runner has issued no certificate yet; the bundled ones come from docs/certificates');
});

test('web: World is cut from the site', () => {
  assert.ok(!html.includes('id="world"') && !html.includes('id="tab-world"') && !html.includes('world-config'));
  assert.ok(!scripts.some((s) => s.includes('"World": Overclock World')));
  assert.match(readFileSync(new URL('../contracts/world-page.js', import.meta.url), 'utf8'), /^\/\/ NOT LAUNCHED/);
});

test('web: share tags, favicon and share image', () => {
  for (const m of ['og:title', 'og:description', 'og:image', 'og:url']) assert.ok(html.includes(`property="${m}"`), m);
  for (const m of ['twitter:card', 'twitter:image']) assert.ok(html.includes(`name="${m}"`), m);
  assert.match(html, /<meta property="og:image" content="https:\/\/[^"]+\/og\.png">/);
  assert.match(html, /<link rel="icon" href="data:image\/svg\+xml,/);
  const png = readFileSync(new URL('../web/og.png', import.meta.url));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
  assert.ok(existsSync(new URL('../web/og.svg', import.meta.url)) && existsSync(new URL('../web/favicon.svg', import.meta.url)));
});

test('web: one wallet connection, in web/wallet.js, shared by the top bar, Run a job and the owner lookup', () => {
  const wallet = readFileSync(new URL('../web/wallet.js', import.meta.url), 'utf8');
  assert.match(wallet, /window\.OCWallet = /);
  assert.match(wallet, /'oc:account'/);
  assert.match(wallet, /wallet_switchEthereumChain/);
  assert.match(wallet, /wallet_addEthereumChain/);
  assert.match(wallet, /metamask\.app\.link\/dapp\//);
  for (const f of ['run.js', 'floor.js']) {
    const src = readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8');
    assert.match(src, /window\.OCWallet/, f);
    assert.doesNotMatch(src, /eth_requestAccounts|eip6963:requestProvider/, `${f} makes no connection of its own`);
  }
});

// ---------------------------------------------------------------- end to end, in a headless browser
// Needs Playwright and a Chromium: PLAYWRIGHT_MODULE (path to playwright's index.mjs) and CHROMIUM (the binary), or a
// "playwright" package that can launch its own. Skipped when neither is there.
async function launch() {
  const mod = process.env.PLAYWRIGHT_MODULE || (existsSync(`${process.env.HOME}/.dev-browser/node_modules/playwright/index.mjs`) ? `${process.env.HOME}/.dev-browser/node_modules/playwright/index.mjs` : 'playwright');
  const { chromium } = await import(mod);
  const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find((f) => f && existsSync(f));
  return chromium.launch(exe ? { executablePath: exe } : {});
}
let browser = null;
try { browser = await launch(); } catch (e) { /* no browser here */ }
const e2e = { skip: browser ? false : 'no Playwright and Chromium here' };
const ADDR = '0x65E9483960015EBDDC9EE37b184211E2802d9bcd';
const FAB = '0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6';
const certFiles = readdirSync(new URL('../docs/certificates/', import.meta.url)).filter((f) => f.endsWith('.json'));
const CERTS = certFiles.map((f) => read(`docs/certificates/${f}`));
const META = read('docs/certificate-meta.json').circuits;
// census circuits a bundled certificate covers: the Floor draws them by verdict, not as queued
const FLOOR = (() => {
  const cen = read('docs/census.json'), keys = new Set([...cen.tooBig, ...cen.heldBack].map((x) => `${x.processor.toLowerCase()}:${x.id}`));
  const by = new Map();
  for (const c of CERTS) for (const x of c.shape.covers) { const k = `${x.processor.toLowerCase()}:${x.id}`; if (keys.has(k)) by.set(k, [...(by.get(k) || []), c.verdict]); }
  const n = { certified: 0, failed: 0, unsound: 0 };
  for (const v of by.values()) { if (v.includes('certified')) n.certified++; else if (v.includes('failed')) n.failed++; else n.unsound++; }
  // what the Floor draws: the census' stuck circuits plus any run circuit outside it; miners are FAB-Genisis circuits a block can run
  const cells = new Map([...cen.tooBig, ...cen.heldBack].map((x) => [`${x.processor.toLowerCase()}:${x.id}`, x]));
  for (const r of read('web/runs.json').runs) { const c = r.circuit; if (!cells.has(`${c.processor.toLowerCase()}:${c.id}`)) cells.set(`${c.processor.toLowerCase()}:${c.id}`, c); }
  const miners = [...cells.values()].filter((x) => x.name === 'FAB-Genisis' || x.processorName === 'FAB-Genisis').filter((x) => x.gates * 2400 <= 210_000_000).length;
  return { ...n, covered: by.size, total: cells.size, miners, machines: cells.size - miners };
})();
// a certificate covers every miner with its netlist: the page counts miners
const MINERS = CERTS.reduce((t, c) => t + Math.max(1, c.shape.covers.length), 0);
const FAIL_MINERS = CERTS.filter((c) => c.verdict === 'failed' && c.design.status === 1).reduce((t, c) => t + Math.max(1, c.shape.covers.length), 0);
const n = (v) => v.toLocaleString('en');
const OWNERS = (() => { const m = new Map(), d = read('docs/owners-196.json'); for (const [p, v] of Object.entries(d.processors)) for (const [o, ids] of Object.entries(v.owners)) for (const id of ids) m.set(`${p.toLowerCase()}:${id}`, o); return m; })();
const RUN_CIRCUIT = '#c/0xb00E17789f905234F1890C22E6C01015c10d2f54/11';

async function open(hash, { width = 1280, height = 900, wallet = false, url = null, rpc = null, before = null } = {}) {
  const page = await browser.newPage({ viewport: { width, height } });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.route((u) => !/^(file|data|about):/.test(u.protocol) && u.hostname !== '127.0.0.1', (r) => r.abort());
  if (rpc) await page.route('https://rpc.xlayer.tech/', rpc); // registered last, so it wins over the abort above
  if (wallet) await page.addInitScript((a) => { window.okxwallet = { request: async ({ method }) => (method === 'eth_requestAccounts' ? [a] : null) }; }, ADDR);
  if (before) await before(page);
  await page.goto((url || new URL(`file://${out}`).href) + hash);
  await page.waitForSelector('main:not([hidden])');
  return page;
}

test('e2e: landing says the new thing and shows live counters', e2e, async () => {
  const page = await open('');
  assert.match(await page.textContent('#home h1'), /Your AI agent can now run\s*any circuit on X Layer\./);
  assert.match(await page.textContent('#home .machine h2'), /Any machine on X Layer can be run in full\.\s*Any wrong gate is provable\./);
  assert.deepEqual(await page.locator('.proof b').allTextContents(), [n(FAIL_MINERS), '42,003×', '1 in 1.6M', '1 gate']);
  assert.equal(await page.textContent('#cCerts'), n(MINERS));
  assert.doesNotMatch(await page.textContent('.proof'), new RegExp(`0 certificates|of ${n(FLOOR.total)}`));
  assert.deepEqual(await page.locator('.tabs a').allTextContents(), ['Replay', 'Run a job', 'The Floor', 'Certificates', 'Job board', 'Owner lookup', 'Your circuit']);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('e2e: the Floor draws every circuit by status and links to its page', e2e, async () => {
  const page = await open('#floor');
  assert.equal(await page.locator('#floorGrid .cell').count(), FLOOR.total);
  assert.equal(await page.locator('.cell.s-final').count(), 3);
  assert.equal(await page.locator('.cell.s-queued').count(), FLOOR.total - 3 - FLOOR.covered);
  assert.equal(await page.locator('.cell.s-unsound').count(), FLOOR.unsound);
  assert.equal(await page.locator('.cell.s-failed').count(), FLOOR.failed);
  assert.equal(await page.locator('.cell.s-certified').count(), FLOOR.certified);
  await page.click('#floorFilters [data-f=miner]');
  assert.equal(await page.locator('#floorGrid .cell').count(), FLOOR.miners);
  await page.click('#floorFilters [data-f=machine]');
  assert.equal(await page.locator('#floorGrid .cell').count(), FLOOR.machines);
  await page.locator('.cell.s-final').first().click();
  assert.match(page.url(), /#c\/0x[0-9a-fA-F]{40}\/\d+$/);
  assert.ok(await page.isVisible('#circuit'));
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('e2e: a circuit page shows state, cost and transactions; a queued one says so', e2e, async () => {
  const page = await open(RUN_CIRCUIT);
  assert.match(await page.textContent('#circuitBody h1'), /AlephTape\s*#11/);
  assert.equal(await page.locator('#circuitBody .titlerow .tag').textContent(), 'Final');
  assert.equal(await page.locator('#circuitBody .txs a').count(), 6);
  assert.match(await page.getAttribute('#circuitBody .txs a', 'href'), /^https:\/\/www\.oklink\.com\/x-layer\/tx\/0x[0-9a-f]{64}$/);
  assert.match(await page.textContent('#circuitBody .costs'), /388,354,847 gas[\s\S]*2,244,073 gas[\s\S]*173× less/);
  assert.match(await page.textContent('#circuitBody'), /None yet/);
  assert.match(await page.getAttribute('#circuitBody a[href^="https://t.me/share"]', 'href'), /overclock|c%2F0xb00E/i);
  assert.match(await page.title(), /AlephTape #11/);
  await page.goto(new URL(`file://${out}`).href + '#c/0x00586A4C37039aCbFC6aC135cAdd49367ABf390A/1');
  assert.equal(await page.locator('#circuitBody .titlerow .tag').textContent(), 'Queued');
  assert.match(await page.textContent('#circuitBody'), /Nothing has run this circuit/);
  assert.match(await page.textContent('#circuitBody .costs'), /estimate/);
  await page.goto(new URL(`file://${out}`).href + '#c/0x0000000000000000000000000000000000000001/7');
  assert.match(await page.textContent('#circuitBody h1'), /not on the Floor/);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('e2e: owner lookup by address, by link and with a wallet', e2e, async () => {
  const page = await open('#owner', { wallet: true });
  await page.fill('#ownerInput', 'nope');
  await page.click('#ownerForm button[type=submit]');
  assert.match(await page.textContent('#ownerNote'), /not an address/);
  await page.fill('#ownerInput', ADDR.toLowerCase());
  await page.click('#ownerForm button[type=submit]');
  assert.deepEqual(await page.locator('#ownerOut .spec .v').allTextContents(), ['7', '1', '0', '6']);
  assert.equal(await page.locator('#ownerRows tr').count(), 7);
  assert.match(page.url(), /#owner\?addr=0x65e9/i);
  await page.fill('#ownerInput', '0x0000000000000000000000000000000000000002');
  await page.click('#ownerForm button[type=submit]');
  assert.match(await page.textContent('#ownerOut'), /No circuits on the Floor/);
  await page.fill('#ownerInput', '');
  await page.click('#ownerConnect');
  await page.click('#walletSheet button:has-text("OKX Wallet")');
  await page.waitForFunction(() => document.querySelectorAll('#ownerRows tr').length === 7);
  assert.equal(await page.inputValue('#ownerInput'), ADDR);
  assert.equal(await page.locator('#ownerRows tr').count(), 7);
  const deep = await open(`#owner?addr=${ADDR}`);
  assert.equal(await deep.locator('#ownerRows tr').count(), 7);
  assert.deepEqual([...page.errors, ...deep.errors], []);
  await page.close(); await deep.close();
});

test('e2e: at 390px the top bar shows Connect wallet and a menu with every page, and nothing scrolls sideways', e2e, async () => {
  for (const hash of ['', '#floor', '#certs', '#owner', '#board', '#replay', '#try', '#run', RUN_CIRCUIT]) {
    const page = await open(hash, { width: 390, height: 844 });
    const box = (sel) => page.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), w: Math.round(r.width) }; }, sel);
    const w = await box('#walletBtn'), m = await box('#menuBtn');
    assert.ok(w.w > 0 && w.l >= 0 && w.r <= 390 && m.r <= 390, `${hash || 'home'}: the top bar is clipped`);
    assert.equal((await page.textContent('#walletBtn')).trim(), 'Connect wallet');
    assert.equal(await page.isVisible('.tabs a'), false, 'the page list waits in the menu');
    await page.click('#menuBtn');
    const tabs = await page.evaluate(() => [...document.querySelectorAll('.tabs a')].map((a) => { const r = a.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), Math.round(r.bottom)]; }));
    assert.equal(tabs.length, 7, hash);
    assert.ok(tabs.every(([l, r, b]) => l >= 0 && r <= 390 && b <= 844), `${hash || 'home'}: a menu entry is off screen ${tabs}`);
    assert.ok(await page.isVisible('.lang [data-lang=zh]'));
    await page.keyboard.press('Escape');
    assert.equal(await page.isVisible('.tabs a'), false);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 390, `${hash}: page scrolls sideways`);
    await page.close();
  }
});

test('e2e: a fresh runs.json served next to the page updates the counters and the Floor', e2e, async () => {
  const doc = read('web/runs.json');
  const c = doc.runs[2].circuit;
  doc.certificates = [{ id: 'c1', circuit: { processor: '0x00586A4C37039aCbFC6aC135cAdd49367ABf390A', id: 1 }, reference: null, runId: '196:2', inputs: 262144, mismatches: 0, status: 'certified', covers: [{ processor: '0x00586A4C37039aCbFC6aC135cAdd49367ABf390A', id: 4 }] }];
  doc.runs.push({ id: '196:3', chainId: 196, overclock: doc.runs[0].overclock, jobId: 3, circuit: { processor: c.processor, id: 99, name: 'Test', gates: 10, nIn: 1, nOut: 1, nState: 0 }, what: 'test', beats: 1, steps: 1000, status: 'claimed', txs: [] });
  const server = createServer((req, res) => {
    if (req.url === '/runs.json') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(doc)); } else { res.setHeader('content-type', 'text/html'); res.end(html); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const page = await open('#floor', { url: `http://127.0.0.1:${server.address().port}/` });
    await page.waitForFunction(() => document.querySelectorAll('.cell.s-certified').length > 0);
    assert.equal(await page.locator('.cell.s-certified').count(), FLOOR.certified + 2, 'the certificate covers a second circuit');
    assert.equal(await page.locator('.cell.s-running').count(), 1);
    assert.equal(await page.locator('#floorGrid .cell').count(), FLOOR.total + 1, 'a run on a circuit outside the census adds a cell');
    assert.equal(await page.textContent('#cCerts'), n(MINERS), 'the miners the bundled certificates cover (the runner\'s own certificate is not counted here)');
    await page.goto(`http://127.0.0.1:${server.address().port}/#c/0x00586A4C37039aCbFC6aC135cAdd49367ABf390A/1`);
    await page.waitForFunction(() => document.querySelector('#circuitBody .titlerow .tag')?.textContent === 'Certified');
    assert.match(await page.textContent('#circuitBody'), /all 262,144 inputs/);
    assert.deepEqual(page.errors, []);
    await page.close();
  } finally { server.close(); }
});

test('web: the Chinese dictionary covers every T() call and every static string', () => {
  const zh = {};
  vm.runInNewContext(readFileSync(new URL('../web/i18n-zh.js', import.meta.url), 'utf8'), { window: zh });
  assert.ok(Object.keys(zh.OC_ZH).length > 400);
  const missing = [];
  for (const f of ['index.html', 'board.js', 'try.js', 'run.js', 'floor.js', 'wallet.js']) {
    const src = readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8');
    for (const m of src.matchAll(/\bT\(\s*'((?:[^'\\]|\\.)*)'/g)) {
      const key = m[1].replace(/\\'/g, "'");
      if (zh.OC_ZH[key] == null) missing.push(`${f}: ${key}`);
      // every {slot} survives translation
      else for (const slot of key.match(/\{\w+\}/g) || []) if (!/\{s\d?\}|\{es\}|\{have\}/.test(slot)) assert.ok(zh.OC_ZH[key].includes(slot), `${slot} is lost in: ${key}`);
    }
  }
  // strings chosen at run time: status labels, the nav titles, event labels
  for (const k of ['Queued', 'Running', 'Final', 'Certified', 'Fails its tests', 'Unsound reference', 'Overclock · Certificates', 'Overclock · The Floor', 'Overclock · Run a job', 'pick L{l}', 'reveal L{l}', 'job posted', 'forced error revealed', 'cancelled', 'taken over', 'payout owed', 'withdrawn', 'in dispute', 'open']) if (zh.OC_ZH[k] == null) missing.push(k);
  assert.deepEqual(missing, []);
});

// ---------------------------------------------------------------- Simplified Chinese
// Latin terms of art that stay as written in the Chinese UI.
const LATIN_OK = /\b(JSON|UART|LoteGate|NAND|LATCH|REF|REFs|OKB|OKX|Wallet|X Layer|TapeOut|Overclock|FabX|MetaMask|gas|Gas|gwei|Merkle|MCP|GitHub|Telegram|CPU|RAM|EN|EVM|ERC-6551|TAP-02|ID|OKLink|Claude|Code|Cursor|Codex|ChatGPT|Fibonacci|Life|AlephTape|step|eval|RPC_URL|PRIVATE_KEY|L\d+|OVC|resolveLeaf|continueJob|result|RAM)\b/g;
// English words left in the visible text under `sel`: text nodes and label attributes, minus the Latin terms above,
// addresses, numbers and the names of circuits and processors (data, not UI).
const englishLeft = (page, sel) => page.evaluate(([sel, ok]) => {
  const re = new RegExp(ok, 'g'), out = [];
  const strip = (t) => t.replace(/0x[0-9a-fA-F….]+/g, '').replace(re, '').replace(/https?:\S+|\S+@\S+|[\w.-]+\/[\w./-]+/g, '');
  const root = document.querySelector(sel), w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) {
    const p = n.parentElement;
    if (p.closest('script,style,pre,code,noscript') || p.closest('.cells,.dim,.tname,.rung .where,#tryList b,#ownerRows b,.trylist a.ev,.certtable a.ev,.titlerow h1,.txs span')) continue;
    const t = strip(n.nodeValue);
    if (/[A-Za-z]{3,}/.test(t)) out.push(n.nodeValue.trim());
  }
  for (const e of root.querySelectorAll('[aria-label],[placeholder]:not(#tryInputs)')) for (const a of ['aria-label', 'placeholder']) {
    const v = e.getAttribute(a);
    if (v && /[A-Za-z]{3,}/.test(strip(v)) && !e.closest('.cells')) out.push(`${a}: ${v}`);
  }
  return out;
}, [sel, LATIN_OK.source]);

test('e2e: 中文 switches the nav, hero, Floor, a circuit page and the owner lookup, and survives a reload', e2e, async () => {
  const page = await open('');
  assert.equal(await page.getAttribute('html', 'lang'), 'en');
  assert.deepEqual(await page.locator('.lang button').allTextContents(), ['EN', '中文']);
  await page.click('.lang [data-lang=zh]');
  assert.equal(await page.getAttribute('html', 'lang'), 'zh-Hans');
  assert.equal(await page.getAttribute('.lang [data-lang=zh]', 'aria-pressed'), 'true');
  // nav and hero
  assert.deepEqual(await page.locator('.tabs a').allTextContents(), ['回放', '运行任务', '车间', '证书', '任务看板', '持有者查询', '你的电路']);
  assert.match(await page.textContent('#home h1'), /你的 AI 智能体，现在可以运行\s*X Layer 上的任何电路。/);
  assert.match(await page.textContent('#home .machine h2'), /X Layer 上的任何机器，都可以完整运行。\s*任何出错的逻辑门，都可以被证明。/);
  assert.equal(await page.textContent('#connectHead'), '连接你的智能体');
  assert.deepEqual(await page.locator('.proof b').allTextContents(), [n(FAIL_MINERS), '42,003×', '160 万分之 1', '1 个逻辑门']);
  assert.match(await page.textContent('.proof'), new RegExp(`已核查的矿机共\\s*${n(MINERS)}`));
  assert.match(await page.title(), /^Overclock$/);
  assert.deepEqual(await englishLeft(page, 'nav'), []);
  assert.deepEqual(await englishLeft(page, '#home'), []);
  assert.match(await page.getAttribute('meta[name=description]', 'content'), /运行链上装不下的 TapeOut 电路/);
  // the choice survives a reload, and the other buttons keep it too
  await page.reload();
  await page.waitForSelector('main:not([hidden])');
  assert.equal(await page.getAttribute('html', 'lang'), 'zh-Hans');
  assert.deepEqual(await page.locator('.tabs a').allTextContents(), ['回放', '运行任务', '车间', '证书', '任务看板', '持有者查询', '你的电路']);
  assert.equal(await page.evaluate(() => localStorage.getItem('oc:lang')), 'zh');
  // the Floor: legend, counters, the grid's labels and the filters
  await page.click('.tabs a[href="#floor"]');
  await page.waitForSelector('#floor:not([hidden])');
  assert.equal(await page.locator('#floorGrid .cell').count(), FLOOR.total);
  assert.match(await page.title(), /车间/);
  assert.deepEqual(await page.locator('#floorFilters button').allTextContents(), ['全部', '机器', '矿机']);
  assert.match(await page.textContent('#floorLegend'), new RegExp(`排队中 ${n(FLOOR.total - 3 - FLOOR.covered)}[\\s\\S]*已最终确认 3`));
  assert.match(await page.textContent('#floorSpecs'), new RegExp(`台机器已运行，共 ${n(FLOOR.total)} 台[\\s\\S]*已签发的证书`));
  assert.match(await page.textContent('#floorMore'), /排队中：还没有运行过它们/, 'the secondary counts wait behind Details');
  assert.match(await page.getAttribute('.cell.s-final >> nth=0', 'title'), /个逻辑门 · 已最终确认$/);
  assert.match(await page.textContent('#floorGrid'), /矿机，按形状分组/);
  assert.deepEqual(await englishLeft(page, '#floor'), []);
  // a circuit page, a queued one, one that is not on the Floor
  await page.goto(new URL(`file://${out}`).href + RUN_CIRCUIT);
  await page.waitForSelector('#circuitBody h1');
  assert.equal(await page.locator('#circuitBody .titlerow .tag').textContent(), '已最终确认');
  assert.match(await page.textContent('#circuitBody .costs'), /388,354,847 gas[\s\S]*2,244,073 gas[\s\S]*少 173 倍/);
  assert.match(await page.textContent('#circuitBody'), /证书[\s\S]*暂无/);
  assert.match(await page.title(), /AlephTape #11/);
  assert.deepEqual(await englishLeft(page, '#circuit'), []);
  await page.goto(new URL(`file://${out}`).href + '#c/0x00586A4C37039aCbFC6aC135cAdd49367ABf390A/1');
  assert.equal(await page.locator('#circuitBody .titlerow .tag').textContent(), '排队中');
  assert.match(await page.textContent('#circuitBody'), /还没有运行过这个电路/);
  assert.match(await page.textContent('#circuitBody .costs'), /估算/);
  assert.deepEqual(await englishLeft(page, '#circuit'), []);
  await page.goto(new URL(`file://${out}`).href + '#c/0x0000000000000000000000000000000000000001/7');
  assert.match(await page.textContent('#circuitBody h1'), /车间里没有这个电路/);
  assert.deepEqual(await englishLeft(page, '#circuit'), []);
  // owner lookup: the error, the result, no result, with a wallet
  await page.goto(new URL(`file://${out}`).href + '#owner');
  await page.fill('#ownerInput', 'nope');
  await page.click('#ownerForm button[type=submit]');
  assert.match(await page.textContent('#ownerNote'), /这不是一个地址/);
  await page.fill('#ownerInput', ADDR.toLowerCase());
  await page.click('#ownerForm button[type=submit]');
  assert.equal(await page.locator('#ownerRows tr').count(), 7);
  assert.deepEqual(await page.locator('#ownerOut .spec .label').allTextContents(), ['找到的电路', '运行次数', '证书', '排队中']);
  assert.match(await page.textContent('#ownerOut'), /你的电路[\s\S]*电路[\s\S]*逻辑门[\s\S]*状态位[\s\S]*状态[\s\S]*运行记录/);
  assert.deepEqual(await englishLeft(page, '#owner'), []);
  await page.fill('#ownerInput', '0x0000000000000000000000000000000000000002');
  await page.click('#ownerForm button[type=submit]');
  assert.match(await page.textContent('#ownerOut'), /车间里没有属于 0x0000…0002 的电路/);
  assert.deepEqual(await englishLeft(page, '#owner'), []);
  // switching language while a result is on screen re-draws it, both ways
  await page.fill('#ownerInput', ADDR.toLowerCase());
  await page.click('#ownerForm button[type=submit]');
  await page.click('.lang [data-lang=en]');
  assert.equal(await page.locator('#ownerOut .spec .label').first().textContent(), 'circuits found');
  assert.equal(await page.locator('#ownerRows tr').count(), 7);
  assert.deepEqual(await page.locator('.tabs a').allTextContents(), ['Replay', 'Run a job', 'The Floor', 'Certificates', 'Job board', 'Owner lookup', 'Your circuit']);
  assert.equal(await page.evaluate(() => localStorage.getItem('oc:lang')), 'en');
  await page.click('.lang [data-lang=zh]');
  assert.equal(await page.locator('#ownerOut .spec .label').first().textContent(), '找到的电路');
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('e2e: the other views and the language default', e2e, async () => {
  for (const hash of ['#try', '#replay', '#run']) {
    const page = await open(hash);
    await page.click('.lang [data-lang=zh]');
    assert.deepEqual(await englishLeft(page, hash.replace('#', '#')), [], hash);
    await page.click('.lang [data-lang=en]');
    assert.deepEqual(page.errors, [], hash);
    await page.close();
  }
  // no saved choice: the browser's language decides; storage that throws changes nothing else
  const zh = await browser.newContext({ locale: 'zh-CN' });
  const p = await zh.newPage();
  await p.goto(new URL(`file://${out}`).href);
  assert.equal(await p.getAttribute('html', 'lang'), 'zh-Hans');
  assert.equal(await p.locator('.tabs a').first().textContent(), '回放');
  await p.click('.lang [data-lang=en]'); // a saved choice beats the browser's language
  await p.reload();
  assert.equal(await p.locator('.tabs a').first().textContent(), 'Replay');
  await zh.close();
  const blocked = await browser.newContext({ locale: 'en-US' });
  await blocked.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }); });
  const q = await blocked.newPage();
  const errs = []; q.on('pageerror', (e) => errs.push(e.message));
  await q.goto(new URL(`file://${out}`).href);
  await q.click('.lang [data-lang=zh]');
  assert.equal(await q.locator('.tabs a').first().textContent(), '回放');
  assert.deepEqual(errs, []);
  await blocked.close();
});

// ---------------------------------------------------------------- the job board, against a local v2 and a stand-in for the old contract

// Answer the board's JSON-RPC calls (single or batched) with `answer(method, params)`; a throw is a JSON-RPC error.
const rpcRoute = (answer) => async (route) => {
  const body = JSON.parse(route.request().postData());
  const reply = async (q) => {
    try { return { jsonrpc: '2.0', id: q.id, result: await answer(q.method, q.params) }; } catch (e) { return { jsonrpc: '2.0', id: q.id, error: { code: -32000, message: e.message } }; }
  };
  const out = Array.isArray(body) ? await Promise.all(body.map(reply)) : await reply(body);
  await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: JSON.stringify(out) });
};
const liveDone = (page) => page.waitForFunction(() => /^Live · block [\d,]+$/.test(document.getElementById('liveStatus').textContent), null, { timeout: 60000 });

test('e2e: the job board decodes a local v2 dispute: 16-way moves, forced error, slashed pool, per-job bond', e2e, async () => {
  const art = (n) => JSON.parse(readFileSync(new URL(`../build/${n}.json`, import.meta.url)));
  const gp = ganache.provider({ logging: { quiet: true }, chain: { hardfork: 'shanghai' }, wallet: { totalAccounts: 8, defaultBalance: 10000 } });
  const provider = new BrowserProvider(gp, undefined, { cacheTimeout: -1 });
  const [poster, cheatS, watcherS, runnerS] = await Promise.all([0, 1, 2, 5].map((i) => provider.getSigner(i)));
  const deploy = async (name, signer, ...args) => { const a = art(name); const ct = await new ContractFactory(a.abi, a.bytecode, signer).deploy(...args); await ct.waitForDeployment(); return ct; };
  const ZERO = '0x0000000000000000000000000000000000000000';
  const cpu = await deploy('MockProcessor', poster);
  const oc = await deploy('Overclock', poster, parseEther('1'), 3600, 3600, ZERO, await poster.getAddress(), 0, 5000, 0, await runnerS.getAddress());
  const v = vectors.valid.find((x) => x.name === 'popcount8_3151'), c = load(hexToBytes(v.netlist), v.nIn, v.nOut);
  const id = Number(await cpu.nextId());
  await (await cpu.store(v.netlist, v.nIn, v.nOut, c.nState, c.nGates)).wait();
  const post = async (inputs) => {
    const n = Number(await oc.jobCount());
    await (await oc.postJob(await cpu.getAddress(), id, bytesToHex(pack(inputs)), '0x', 1, false, { value: parseEther('1') })).wait();
    return n;
  };
  const log = [];
  const watch = new Challenger({ oc, signer: watcherS, name: 'watcher', log: (e) => log.push(e) });
  // job 0: a lie, caught through a 16-way dissection. It also fills the slashed pool.
  let lied = false;
  const cheat = new Operator({ oc, signer: cheatS, name: 'cheat', lie: () => (lied ? null : ((lied = true), 34)) });
  const j0 = await post([1, 0, 1, 1, 0, 1, 1, 1]);
  cheat.only = watch.only = new Set([j0]);
  await cheat.tick();
  for (let i = 0; i < 40 && !log.some((e) => e.fn === 'resolveLeaf'); i++) { await watch.tick(); await cheat.tick(); }
  assert.ok(log.some((e) => e.fn === 'resolveLeaf'), 'the lie was proven');
  assert.ok((await oc.slashed()) > 0n);
  // job 1: the runner commits to a forced error, claims a wrong result and is caught for a jackpot
  const runner = new Operator({ oc, signer: runnerS, name: 'runner', forced: () => 36 });
  const j1 = await post([1, 1, 1, 0, 0, 1, 0, 1]);
  runner.only = watch.only = new Set([j1]);
  await runner.tick();
  for (let i = 0; i < 12 && !log.some((e) => e.jackpot); i++) { await watch.tick(); await runner.tick(); }
  assert.ok(log.some((e) => e.jackpot), 'the forced error was caught');
  const slashed = await oc.slashed();

  const answer = (m, p) => gp.request({ method: m, params: p });
  const page = await open('#board', { url: `${new URL(`file://${out}`).href}?contract=${await oc.getAddress()}`, rpc: rpcRoute(answer) });
  try {
    await liveDone(page);
    const games = await page.locator('#games tr').allTextContents();
    assert.equal(games.length, 2, 'two games');
    assert.match(games[0], /forced error caught\s*jackpot [\d.]+ OKB/);
    assert.match(games[1], /cheat caught/);
    assert.match(games[1], /half the loser's bond slashed/);
    const moves = Number((await page.locator('#games details summary').last().textContent()).match(/(\d+) moves/)[1]); // the cheat's game is listed last
    assert.ok(moves >= 2 && moves % 2 === 0 && moves <= 12, `reveal16/pick16 moves decoded, got ${moves}`);
    const tickets = await page.locator('#jobs .ticket').allTextContents();
    assert.match(tickets[0], /Bond1\.5 OKB/, 'per-job bond: 1 + 50% of the 1 OKB fee');
    assert.match(tickets[0], /runner committed[\s\S]*forced claim[\s\S]*forced error caught · jackpot/);
    assert.match(tickets[1], /wrong claim[\s\S]*cheat caught/);
    assert.match(await page.textContent('#liveSpecs'), /1cheats caught · 1 forced error caught/);
    const note = await page.textContent('#feedNote');
    assert.ok(note.includes('Bond 1 OKB + 50% of the fee') && note.includes('1h 0m challenge window') && note.includes(`${(Number(slashed) / 1e18).toFixed(6).replace(/0+$/, '').replace(/\.$/, '')} OKB slashed`) && note.includes('forced errors by 0x'), note);
    const feed = await page.locator('#feed tr').allTextContents();
    assert.ok(feed.some((r) => /forced error caught/.test(r)) && feed.some((r) => /dissection/.test(r) || /revealed/.test(r)), feed.join('\n'));
    // the same board in Chinese: status line, tickets, disputes and the activity feed are drawn again
    await page.click('.lang [data-lang=zh]');
    assert.match(await page.textContent('#liveStatus'), /^实时 · 区块 [\d,]+$/);
    const zhGames = await page.locator('#games tr').allTextContents();
    assert.match(zhGames[0], /强制错误被抓住\s*奖池 [\d.]+ OKB/);
    assert.match(zhGames[1], /作弊被抓[\s\S]*败方一半的保证金被罚没/);
    assert.match((await page.locator('#jobs .ticket').allTextContents())[1], /任务 0[\s\S]*错误声明[\s\S]*作弊被抓/);
    assert.match(await page.textContent('#liveSpecs'), /1被抓住的作弊 · 1 个强制错误被抓住/);
    assert.match(await page.textContent('#feedNote'), /^保证金 1 OKB \+ 费用的 50% · 挑战窗口 1小时0分 · /);
    assert.deepEqual(await englishLeft(page, '#board'), []);
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

test('e2e: the job board shows Cancelled, TakenOver, Owed and Withdrawn (review-4 P1-2, P2-3)', e2e, async () => {
  const art = (n) => JSON.parse(readFileSync(new URL(`../build/${n}.json`, import.meta.url)));
  const gp = ganache.provider({ logging: { quiet: true }, chain: { hardfork: 'shanghai' }, wallet: { totalAccounts: 6, defaultBalance: 10000 } });
  const provider = new BrowserProvider(gp, undefined, { cacheTimeout: -1 });
  const [poster, aS, bS] = await Promise.all([0, 1, 2].map((i) => provider.getSigner(i)));
  const deploy = async (a, signer, ...args) => { const ct = await new ContractFactory(a.abi, a.bytecode, signer).deploy(...args); await ct.waitForDeployment(); return ct; };
  const ZERO = '0x0000000000000000000000000000000000000000';
  // a poster that refuses refunds: its cancelled fee is credited to `owed`, then withdrawn
  const src = { language: 'Solidity', sources: { 'P.sol': { content: `
pragma solidity ^0.8.28;
interface IOC { function postJob(address, uint256, bytes calldata, bytes calldata, uint32, bool) external payable returns (uint256); function cancel(uint256) external; function withdraw(address) external; }
contract Stubborn {
  function post(IOC oc, address cpu, uint256 id, bytes calldata inputs) external payable { oc.postJob{value: msg.value}(cpu, id, inputs, "", 1, false); }
  function cancel(IOC oc, uint256 j) external { oc.cancel(j); }
  function take(IOC oc, address to) external { oc.withdraw(to); }
  receive() external payable { revert("no refunds"); }
}` } }, settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'shanghai', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } };
  const r = JSON.parse((await import('solc')).default.compile(JSON.stringify(src))).contracts['P.sol'].Stubborn;
  const cpu = await deploy(art('MockProcessor'), poster);
  const oc = await deploy(art('Overclock'), poster, parseEther('1'), 3600, 3600, ZERO, await poster.getAddress(), 0, 5000, 0, ZERO);
  const stub = await deploy({ abi: r.abi, bytecode: '0x' + r.evm.bytecode.object }, poster);
  const v = vectors.valid.find((x) => x.name === 'popcount8_3151'), c = load(hexToBytes(v.netlist), v.nIn, v.nOut);
  const id = Number(await cpu.nextId());
  await (await cpu.store(v.netlist, v.nIn, v.nOut, c.nState, c.nGates)).wait();
  const warp = async (t) => { await gp.request({ method: 'evm_increaseTime', params: [t] }); await gp.request({ method: 'evm_mine', params: [] }); };
  const inputs = bytesToHex(pack([1, 0, 1, 1, 0, 1, 1, 1]));
  // job 0: posted by the stubborn contract, nobody claims, cancelled after four windows; the refund is refused, so it is owed, then withdrawn
  await (await stub.post(await oc.getAddress(), await cpu.getAddress(), id, inputs, { value: parseEther('1') })).wait();
  await warp(4 * 3600 + 1);
  await (await stub.cancel(await oc.getAddress(), 0)).wait();
  assert.equal(await oc.owed(await stub.getAddress()), parseEther('1'));
  await (await stub.take(await oc.getAddress(), await poster.getAddress())).wait();
  // job 1: A commits to its claim, B copies it first, A's claim takes the job over
  await (await oc.postJob(await cpu.getAddress(), id, inputs, '0x', 1, false, { value: parseEther('1') })).wait();
  const a = Object.assign(new Operator({ oc, signer: aS, name: 'a', circuits: new Map(), saltDir: null }), { only: new Set([1]) });
  const b = Object.assign(new Operator({ oc, signer: bS, name: 'b', circuits: new Map(), commit: false, saltDir: null }), { only: new Set([1]) });
  const job = await readJob(oc, 1), { t, tree } = await a.trace(job, -1);
  const claim = { root: tree.root, outputs: bytesToHex(pack(t.outputs)), newState: bytesToHex(pack(t.newState)) };
  assert.ok(await a.commitTo(1, (await aS.getAddress()).toLowerCase(), claim));
  a.committed.set(1, claim);
  await b.tick(); // the copy gets in first
  assert.equal((await oc.jobs(1)).claimant, await bS.getAddress());
  await a.tick(); // and loses the job to the older commitment
  assert.equal((await oc.jobs(1)).claimant, await aS.getAddress(), 'setup: taken over');

  const answer = (m, p) => gp.request({ method: m, params: p });
  const page = await open('#board', { url: `${new URL(`file://${out}`).href}?contract=${await oc.getAddress()}`, rpc: rpcRoute(answer) });
  try {
    await liveDone(page);
    const tickets = await page.locator('#jobs .ticket').allTextContents(); // newest first
    assert.match(tickets[1], /Job 0\s*cancelled/, 'a cancelled job reads cancelled, not open');
    assert.match(tickets[1], /cancelled, fee refunded/);
    assert.match(tickets[0], /taken over from 0x/);
    const feed = await page.locator('#feed tr').allTextContents();
    assert.ok(feed.some((x) => /taken over/.test(x)), feed.join('\n'));
    assert.ok(feed.some((x) => /withdrew 1 OKB to/.test(x)) && feed.some((x) => /is owed 1 OKB/.test(x)) && feed.some((x) => /cancelled/.test(x)), feed.join('\n'));
    await page.click('.lang [data-lang=zh]');
    const zh = await page.locator('#jobs .ticket').allTextContents();
    assert.match(zh[1], /任务 0\s*已取消/);
    assert.match(zh[0], /从 0x.* 接手/);
    assert.deepEqual(await englishLeft(page, '#board'), []);
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});

test('e2e: the job board still decodes the old contract: binary Revealed events, no v2 getters', e2e, async () => {
  const snap = read('web/board-snapshot.json');
  const abi = AbiCoder.defaultAbiCoder();
  const H = (n) => '0x' + n.toString(16).padStart(64, '0');
  const head = snap.toBlock + 40;
  const T = { revealed: '0xcceeb83fe4f7352f8b511ab8816c6f3f37a73798c028f0019b52b1b12a60b4d6', picked: '0x58bdb6a4f5f57c8cf3969bd320a3b34eca94998006fbc5feb273673b58d2ba04' };
  // game 7: reveal at level 5, pick, reveal at level 4, pick (the old, binary shape)
  const mk = (n, topic, level, extra) => ({ blockNumber: '0x' + (snap.toBlock + 10 + n).toString(16), transactionHash: H(0xa00 + n), logIndex: '0x0', topics: [topic, H(7)], data: abi.encode(extra ? ['uint8', 'uint256', 'bytes32', 'bytes32'] : ['uint8', 'uint256'], extra ? [level, 1, H(1), H(2)] : [level, 1]) });
  const logs = [mk(1, T.revealed, 5, true), mk(2, T.picked, 4), mk(3, T.revealed, 4, true), mk(4, T.picked, 3)];
  const answer = (m, p) => {
    if (m === 'eth_getBlockByNumber') return { number: '0x' + (/^0x/.test(p[0]) ? Number(p[0]) : head).toString(16), timestamp: '0x' + (1_790_000_000).toString(16) };
    if (m === 'eth_getLogs') { const [f, t] = [Number(p[0].fromBlock), Number(p[0].toBlock)]; return logs.filter((l) => Number(l.blockNumber) >= f && Number(l.blockNumber) <= t); }
    if (m === 'eth_call') {
      const sel = p[0].data.slice(0, 10);
      const v = { '0x4c5d8a0f': 0, '0x4d1975b4': 0, '0x64c9ec6f': 10n ** 15n, '0x461645bf': 600, '0x24a9d853': 200 }[sel];
      if (v === undefined) throw new Error('execution reverted'); // slashed, bondBps, forcedRunner: not on the old contract
      return H(v);
    }
    throw new Error(`unexpected ${m}`);
  };
  // the retired v1 contract: the board reads it with ?contract= (the inlined snapshot is v1's)
  const page = await open('#board', { rpc: rpcRoute(answer), url: new URL(`file://${out}`).href + `?contract=${snap.contract}` });
  try {
    await liveDone(page);
    assert.equal(await page.textContent('#feedNote'), 'Bond 0.001 OKB · 10m 00s challenge window · 2% protocol fee');
    const feed = await page.locator('#feed tr').first().textContent();
    assert.match(feed, /dissection[\s\S]*game 7 · 4 moves, down to level 3/);
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); }
});


// ---------------------------------------------------------------- "Run a job" on a local v2 stack, with an EIP-6963 wallet

// The whole v2 stack on a local ganache chain, as scripts/deploy-stack.js lays it out: the TapeOut stand-in, one processor
// with the Game of Life board and the 4-bit CPU, and Overclock v2 (a per-job bond: 0.001 OKB plus 100% of the fee).
async function localStack({ circuits = true } = {}) {
  const art = (n) => JSON.parse(readFileSync(new URL(`../build/${n}.json`, import.meta.url)));
  const gp = ganache.provider({ logging: { quiet: true }, chain: { hardfork: 'shanghai' }, miner: { blockGasLimit: 200_000_000 }, wallet: { totalAccounts: 6, defaultBalance: 10000 } });
  const provider = new BrowserProvider(gp, undefined, { cacheTimeout: -1 });
  const [user, operator, deployer, treasury] = await Promise.all([0, 1, 2, 3].map((i) => provider.getSigner(i)));
  const deploy = async (name, ...args) => { const a = art(name); const ct = await new ContractFactory(a.abi, a.bytecode, deployer).deploy(...args); await ct.waitForDeployment(); return ct; };
  const ZERO = '0x0000000000000000000000000000000000000000';
  const factory = circuits ? await deploy('TapeOutFactoryLocal') : null;
  let processor = ZERO, machines = { life: 1, cpu: 2 };
  if (circuits) {
    const { transistors, circuits: cc } = await createCPU(deployer, await factory.getAddress(), { name: 'Overclock Playground', symbol: 'OCP', story: 'test', supply: 1_000_000, mintPrice: 1n });
    processor = (await cc.getAddress()).toLowerCase();
    const put = async (c) => {
      const need = burnCost(c.netlist, c.nIn);
      for (const [id, kind] of [[0, 'nand'], [1, 'latch']]) {
        const have = Number(await transistors.balanceOf(await deployer.getAddress(), id));
        if (need[kind] > have) await mint(transistors, id, need[kind] - have);
      }
      return Number((await tapeout(cc, c)).id);
    };
    const cellId = await put(cellCircuit());
    machines = { life: await put(boardCircuit(8, 8, processor, cellId)), cpu: await put(cpuCircuit()) };
  }
  const oc = await deploy('Overclock', parseEther('0.001'), 120, 120, factory ? await factory.getAddress() : ZERO, await treasury.getAddress(), 200, 10000, 0, ZERO);
  return { gp, provider, user, operator, treasury, oc, processor, machines };
}

// web/ pointed at that chain: the built page with its run-config replaced, and a JSON-RPC endpoint on the same origin.
// flaky.down > 0: that many RPC requests are answered with a 502 HTML page, as a public RPC's gateway does.
async function servePage(stack, { v2 = true, flaky = { down: 0 } } = {}) {
  const cfg = JSON.parse(html.match(/<script id="run-config" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  const server = createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/rpc') {
      let body = '';
      for await (const c of req) body += c;
      if (flaky.down > 0) { flaky.down--; flaky.served = (flaky.served ?? 0) + 1; res.writeHead(502, { 'content-type': 'text/html' }).end('<html><body><h1>502 Bad Gateway</h1></body></html>'); return; }
      const q = JSON.parse(body);
      let reply;
      try { reply = { jsonrpc: '2.0', id: q.id, result: await stack.gp.request({ method: q.method, params: q.params }) }; } catch (e) { reply = { jsonrpc: '2.0', id: q.id, error: { code: -32000, message: e.message } }; }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(reply));
    } else { res.setHeader('content-type', 'text/html'); res.end(page); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  cfg.default = 'testnet';
  Object.assign(cfg.networks.testnet, {
    name: 'Local v2', chainId: 1337, rpc: [`${origin}/rpc`], explorer: `${origin}/explorer`, faucet: '', operatorUrl: '',
    chain: { chainId: '0x539', chainName: 'Local v2', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: [`${origin}/rpc`] },
    overclock: v2 ? await stack.oc.getAddress() : null, processor: stack.processor, machines: stack.machines,
  });
  const page = html.replace(/(<script id="run-config" type="application\/json">)[\s\S]*?(<\/script>)/, `$1${JSON.stringify(cfg).replace(/</g, '\\u003c')}$2`);
  return { server, origin };
}

// An EIP-6963 wallet in the page (it announces itself like MetaMask does); every request goes to ganache, signed by an unlocked account.
async function injectWallet(page, stack, sent) {
  const account = await stack.user.getAddress();
  await page.exposeFunction('__walletRequest', async (method, params) => {
    sent.push({ method, params });
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [account];
    if (method === 'eth_chainId') return '0x539';
    if (method === 'wallet_switchEthereumChain') return null;
    if (method === 'eth_sendTransaction') params = [{ gas: '0x' + (150_000_000).toString(16), ...params[0] }];
    return stack.gp.request({ method, params });
  });
  await page.addInitScript(() => {
    const info = { uuid: '350670db-19fa-4704-a166-e52e178b59d2', name: 'Test Wallet', icon: 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E', rdns: 'test.wallet' };
    const provider = { request: ({ method, params }) => window.__walletRequest(method, params) };
    const announce = () => dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) }));
    addEventListener('eip6963:requestProvider', announce);
    announce();
  });
}

const stepsDone = (page) => page.evaluate(() => ['posted', 'claimed', 'window', 'finalized', 'checked'].map((s) => document.getElementById('st-' + s).className));

test('e2e: Run a job posts to a local v2, an operator claims it with bondFor, and Finalize settles it: CPU, then Life', e2e, async () => {
  const stack = await localStack();
  const { server, origin } = await servePage(stack);
  const sent = [];
  const op = new Operator({ oc: stack.oc, signer: stack.operator, name: 'operator' });
  const page = await open('#run', {
    url: `${origin}/`,
    before: (p) => injectWallet(p, stack, sent),
  });
  try {
    // the network comes from the config, in plain OKB, with the contract's own terms
    assert.equal(await page.textContent('#runNet'), 'Local v2');
    assert.equal(await page.getAttribute('#runContract', 'href'), `${origin}/explorer/address/${await stack.oc.getAddress()}`);
    assert.match(await page.textContent('.runfee'), /^Fee to the operator, in OKB/);
    await page.waitForFunction(() => /bond of 0\.0011 OKB/.test(document.getElementById('runSummary').textContent));
    const summary = await page.textContent('#runSummary');
    assert.match(summary, /Fee 0\.0001 OKB plus a little gas\. The operator who claims it puts up a bond of 0\.0011 OKB and loses it if the result is wrong\. You put up no bond\. 2% of the fee goes to the protocol\. Anyone can challenge for 2m 00s/);
    await page.fill('#runFee', '0.0003');
    assert.match(await page.textContent('#runSummary'), /Fee 0\.0003 OKB[\s\S]*bond of 0\.0013 OKB/);
    await page.fill('#runFee', 'lots');
    assert.match(await page.textContent('#runSummary'), /Fee \? OKB[\s\S]*0\.001 OKB plus 100% of the fee/);

    // wallet: announced over EIP-6963, connect, no post before that
    assert.equal(await page.isDisabled('#runPost'), true);
    assert.equal(await page.locator('#runWallet button').count(), 1);
    await page.click('#runConnect');
    await page.click('#walletSheet button:has-text("Test Wallet")');
    await page.waitForSelector('#walletSheet', { state: 'hidden' });
    await page.waitForSelector('#runWallet .wline.ok');
    assert.match(await page.textContent('#runWallet'), /Test Wallet/);
    assert.match(await page.textContent('#runBal'), /OKB/);

    // ---- the 4-bit CPU: one pass of the Fibonacci program, 16 beats
    await page.click('#pick-cpu');
    await page.fill('#runPasses', '1');
    await page.fill('#runFee', '0.0003');
    await page.click('#runPost');
    await page.waitForFunction(() => /^job 0 · fee 0\.0003 OKB/.test(document.getElementById('sd-posted').textContent), null, { timeout: 60000 });
    const post = sent.filter((r) => r.method === 'eth_sendTransaction').at(-1).params[0];
    assert.equal(post.to.toLowerCase(), (await stack.oc.getAddress()).toLowerCase());
    assert.equal(post.data.slice(0, 10), stack.oc.interface.getFunction('postJob').selector);
    assert.equal(BigInt(post.value), parseEther('0.0003'));
    const j0 = await stack.oc.jobs(0);
    assert.equal(j0.fee, parseEther('0.0003'));
    assert.equal(Number(j0.beats), 16);
    await op.tick(); // the operator runs the circuit and claims with bondFor(0)
    assert.equal(await stack.oc.bondFor(0), parseEther('0.0013'));
    await page.waitForFunction(() => /with a bond of 0\.0013 OKB/.test(document.getElementById('sd-claimed').textContent), null, { timeout: 60000 });
    assert.deepEqual(await stepsDone(page), ['done', 'done', 'now', '', '']);
    await page.waitForFunction(() => /anyone can challenge for another \dm \d\ds/.test(document.getElementById('sd-window').textContent), null, { timeout: 30000 });
    assert.equal(await page.isHidden('#runFinalize'), true, 'no finalize while the window is open');
    // let the window run out (the page reads chain time, not the browser clock)
    await stack.provider.send('evm_increaseTime', [121]);
    await stack.provider.send('evm_mine', []);
    await page.waitForSelector('#runFinalize:not([hidden])', { timeout: 30000 });
    assert.match(await page.textContent('#sd-window'), /window closed/);
    await page.click('#runFinalize');
    await page.waitForFunction(() => /matches this page's own run, bit for bit/.test(document.getElementById('sd-checked').textContent), null, { timeout: 60000 });
    const fin = sent.filter((r) => r.method === 'eth_sendTransaction').at(-1).params[0];
    assert.equal(fin.data.slice(0, 10), stack.oc.interface.getFunction('finalize').selector);
    assert.equal(BigInt(fin.data.slice(10)), 0n, 'finalize(0)');
    assert.equal((await stack.oc.jobs(0)).finalized, true);
    const m = cpuRun(fibonacciMachine(), 16);
    const a = m.ram[0] | (m.ram[1] << 4), b = m.ram[2] | (m.ram[3] << 4);
    assert.equal((await page.textContent('#runResult .fib b')).trim(), `a = ${a}, b = ${b}`);
    assert.match(await page.textContent('#runResult'), /the last two Fibonacci numbers it computed/);
    assert.match(await page.textContent('#sd-finalized'), /result\(0\)[\s\S]*bond back and 0\.000294 OKB of the 0\.0003 OKB fee/);
    assert.deepEqual(await stepsDone(page), ['done', 'done', 'done', 'done', 'done']);
    assert.match(await page.textContent('#runStatus'), /^Done\. You ran a job on X Layer without trusting the operator\.$/);
    assert.match(page.url(), /#run\?job=0$/);
    const [, st] = await stack.oc.result(0);
    assert.deepEqual(unpack(hexToBytes(st), 205), toState(m));

    // ---- Game of Life: a glider for two generations, the board drawn from the on-chain result
    // while a job is followed the tracker stands in for the Post card; Post another brings it back
    assert.ok(await page.isHidden('#runPostCard'));
    await page.click('#runAgain');
    await page.click('#pick-life');
    await page.selectOption('#runPattern', 'glider');
    await page.fill('#runGens', '2');
    await page.fill('#runFee', '0.0001');
    await page.waitForFunction(() => !document.getElementById('runPost').disabled);
    await page.click('#runPost');
    await page.waitForFunction(() => /^job 1 · fee 0\.0001 OKB/.test(document.getElementById('sd-posted').textContent), null, { timeout: 60000 });
    await op.tick();
    await page.waitForFunction(() => /with a bond of 0\.0011 OKB/.test(document.getElementById('sd-claimed').textContent), null, { timeout: 60000 });
    await stack.provider.send('evm_increaseTime', [121]);
    await stack.provider.send('evm_mine', []);
    await page.waitForSelector('#runFinalize:not([hidden])', { timeout: 30000 });
    await page.click('#runFinalize');
    await page.waitForFunction(() => /matches this page's own run, bit for bit/.test(document.getElementById('sd-checked').textContent), null, { timeout: 60000 });
    const want = lifeStep(lifeStep(board(8, 8, [['.O./..O/OOO', 1, 1]]), 8, 8), 8, 8);
    const shown = await page.evaluate(() => [...document.querySelectorAll('#runMachine i')].map((i) => (i.classList.contains('on') ? 1 : 0)));
    assert.deepEqual(shown, want);
    assert.equal(shown.reduce((x, y) => x + y, 0), 5, 'a glider keeps its five cells');
    const [, st1] = await stack.oc.result(1);
    assert.deepEqual(unpack(hexToBytes(st1), 64), want);
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); server.close(); }
});

test('e2e: Run a job keeps tracking through 502 pages, and says so when a watcher overturns the claim (no finalize button for a claim that is gone)', { ...e2e, timeout: 240000 }, async () => {
  const stack = await localStack();
  const flaky = { down: 0 };
  const { server, origin } = await servePage(stack, { flaky });
  const sent = [];
  const watcherSigner = await stack.provider.getSigner(4);
  const say = process.env.CHAOS_LOG ? (e) => console.error(`[${e.who}] ${e.what}`) : () => {};
  let lied = false; // the liar lies once, then leaves the job alone
  const liar = new Operator({ oc: stack.oc, signer: stack.operator, name: 'liar', lie: () => (lied ? null : ((lied = true), 3)), log: say });
  const watcher = new Challenger({ oc: stack.oc, signer: watcherSigner, name: 'watcher', gamePollMs: 50, log: say });
  const honest = new Operator({ oc: stack.oc, signer: await stack.provider.getSigner(5), name: 'operator' });
  const page = await open('#run', { url: `${origin}/`, before: (p) => injectWallet(p, stack, sent) });
  try {
    await page.click('#walletBtn');
    await page.click('#walletSheet button:has-text("Test Wallet")');
    await page.waitForSelector('#walletSheet', { state: 'hidden' });
    await page.waitForSelector('#runWallet .wline.ok');
    await page.click('#pick-life');
    await page.fill('#runGens', '1');
    await page.click('#runPost');
    await page.waitForFunction(() => /^job 0 · fee/.test(document.getElementById('sd-posted').textContent), null, { timeout: 60000 });
    flaky.down = 4; // the RPC's gateway fails for a while: before, the first failed read ended the tracker with an error
    await page.waitForFunction(() => /still trying/.test(document.getElementById('runStatus').textContent), null, { timeout: 60000 });
    assert.ok(flaky.served >= 3);
    await liar.tick(); // claims a wrong result
    await page.waitForFunction(() => /with a bond of/.test(document.getElementById('sd-claimed').textContent), null, { timeout: 90000 });
    for (let i = 0; i < 20 && (await stack.oc.strikes(0)) === 0n; i++) { await watcher.tick(); await liar.tick(); }
    assert.equal(await stack.oc.strikes(0), 1n, 'the watcher overturned the lie');
    await page.waitForFunction(() => /proved the claim wrong/.test(document.getElementById('sd-window').textContent), null, { timeout: 30000 });
    assert.equal(await page.isHidden('#runFinalize'), true, 'no finalize for a claim that was overturned');
    assert.deepEqual(await stepsDone(page), ['done', 'now', '', '', '']);
    assert.match(await page.textContent('#runStatus'), /watcher proved it[\s\S]*Waiting for a new claim/);
    await honest.tick(); // an honest operator claims it, and the page follows the new claim to the end
    await page.waitForFunction(() => /anyone can challenge for another/.test(document.getElementById('sd-window').textContent), null, { timeout: 30000 });
    await stack.provider.send('evm_increaseTime', [121]);
    await stack.provider.send('evm_mine', []);
    await page.waitForSelector('#runFinalize:not([hidden])', { timeout: 30000 });
    await page.click('#runFinalize');
    await page.waitForFunction(() => /matches this page's own run, bit for bit/.test(document.getElementById('sd-checked').textContent), null, { timeout: 60000 });
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); server.close(); }
});

test('e2e: Run a job offers "Take your fee back" once nobody has claimed it for four windows (review-4 P1-3)', e2e, async () => {
  const stack = await localStack();
  const { server, origin } = await servePage(stack);
  const sent = [];
  const page = await open('#run', { url: `${origin}/`, before: (p) => injectWallet(p, stack, sent) });
  try {
    await page.click('#walletBtn');
    await page.click('#walletSheet button:has-text("Test Wallet")');
    await page.waitForSelector('#walletSheet', { state: 'hidden' });
    await page.waitForSelector('#runWallet .wline.ok');
    await page.click('#pick-life');
    await page.fill('#runGens', '1');
    await page.click('#runPost');
    await page.waitForFunction(() => /^job 0 · fee/.test(document.getElementById('sd-posted').textContent), null, { timeout: 60000 });
    await stack.provider.send('evm_increaseTime', [3 * 120]);
    await stack.provider.send('evm_mine', []);
    await page.waitForTimeout(5000);
    assert.equal(await page.isHidden('#runCancel'), true, 'not before four windows');
    await stack.provider.send('evm_increaseTime', [120 + 1]);
    await stack.provider.send('evm_mine', []);
    await page.waitForSelector('#runCancel:not([hidden])', { timeout: 30000 });
    assert.match(await page.textContent('#runStatus'), /No operator claimed this job in 4 windows/);
    await page.click('#runCancel');
    await page.waitForFunction(() => /^Cancelled\./.test(document.getElementById('runStatus').textContent), null, { timeout: 60000 });
    const tx = sent.filter((r) => r.method === 'eth_sendTransaction').at(-1).params[0];
    assert.equal(tx.data.slice(0, 10), stack.oc.interface.getFunction('cancel').selector);
    assert.equal(await stack.oc.cancelled(0), true);
    assert.equal(await page.isHidden('#runCancel'), true);
    await page.click('.lang [data-lang=zh]');
    assert.match(await page.textContent('#runStatus'), /^已取消。/);
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); server.close(); }
});

test('e2e: Run a job finds MetaMask without EIP-6963, and says so when the v2 address is not set', e2e, async () => {
  const stack = await localStack({ circuits: false });
  const set = await servePage(stack);
  const page = await open('#run', { url: `${set.origin}/`, before: async (p) => {
    await p.exposeFunction('__walletRequest', async (method) => (method === 'eth_chainId' ? '0x539' : method === 'eth_requestAccounts' ? [await stack.user.getAddress()] : null));
    await p.addInitScript(() => { window.ethereum = { isMetaMask: true, request: ({ method, params }) => window.__walletRequest(method, params) }; });
  } });
  try {
    await page.click('#walletBtn');
    await page.click('#walletSheet button:has-text("MetaMask")');
    await page.waitForSelector('#runWallet .wline.ok');
    assert.match(await page.textContent('#runWallet'), /MetaMask · 0x\w{4}…\w{4} · Local v2/);
    assert.equal(await page.isDisabled('#runPost'), false);
    assert.deepEqual(page.errors, []);
  } finally { await page.close(); set.server.close(); }
  const unset = await servePage(stack, { v2: false });
  const bare = await open('#run', { url: `${unset.origin}/` });
  try {
    assert.match(await bare.textContent('#run .runapp'), /No v2 contract is configured for this network yet[\s\S]*v2Overclock/);
    assert.equal(await bare.locator('#runPost').count(), 0, 'nothing to post to');
  } finally { await bare.close(); unset.server.close(); }
});

test.after(async () => { if (browser) await browser.close(); });

// ---------------------------------------------------------------- certificates, hero numbers, owner examples
const FAILING = CERTS.filter((c) => c.verdict === 'failed');
const circuitUrl = (hash) => new URL(`file://${out}`).href + hash;

test('web: the certificate bundle is every file in docs/certificates, owners match the outreach file, hero numbers come from files', () => {
  const bundle = inlined('certs-data').certs;
  assert.equal(bundle.length, certFiles.length);
  assert.ok(bundle.length >= 8);
  for (const row of bundle) {
    const c = read(`docs/certificates/${row.file}`);
    assert.equal(row.id, c.design.id);
    assert.equal(row.verdict, c.verdict);
    assert.equal(row.mismatches, c.mismatches);
    assert.deepEqual(row.covers, c.shape.covers.map((x) => x.id));
    assert.equal(row.settled, !!c.job);
    const meta = META[`${c.design.processor.toLowerCase()}:${c.design.id}`];
    if (meta) {
      // the first certificates carry a hand-written owner and English title, which the outreach file repeats
      assert.ok(meta.title && /^0x[0-9a-fA-F]{40}$/.test(meta.owner), `${row.id} has an owner and an English title`);
      assert.equal(row.owner, meta.owner);
      const outreach = readFileSync(new URL('../docs/outreach/READY-TO-SEND.md', import.meta.url), 'utf8');
      const sec = outreach.split(/\n### 3\.\d+ Miner #/).slice(1).find((t) => t.startsWith(`${row.id}:`));
      assert.ok(sec && sec.includes(meta.owner), `READY-TO-SEND.md lists ${meta.owner} for #${row.id}`);
    } else {
      // every other owner is read from the chain (docs/owners-196.json), or empty when the snapshot predates the miner
      const o = OWNERS.get(`${c.design.processor.toLowerCase()}:${c.design.id}`) ?? '';
      assert.equal(row.owner, o);
    }
  }
  assert.equal(bundle.reduce((t, r) => t + r.covers.length, 0), 7027, 'the certificates cover every claimed miner exactly once');
  assert.equal(new Set(bundle.flatMap((r) => r.covers.map((id) => `${r.proc}:${id}`))).size, 7027);
  assert.ok(FAILING.length >= 3 && FAILING.filter((c) => c.officialVectors.firstFailure).length >= 3 && FAILING.every((c) => c.design.status === 1 && c.firstFailingInput), 'the failing miners are marked verified on-chain and have a failing input');
  // the numbers the landing page leads with
  const cpu = read('web/cpu-live-run.json'), live = read('web/live-run.json');
  assert.equal(Math.round(34277810000 / 816083), 42003);
  assert.ok(JSON.stringify(cpu).includes('816083') || readFileSync(new URL('../docs/headline-demos.md', import.meta.url), 'utf8').includes('816,083'));
  const testnet = readFileSync(new URL('../docs/testnet-run.md', import.meta.url), 'utf8');
  assert.match(testnet, /1,644,000 leaves/);
  for (const m of html.match(/<div class="proof[\s\S]*?<\/div>/)[0].matchAll(/x-layer(-testnet)?\/tx\/(0x[0-9a-f]{64})/g)) {
    assert.ok(m[1] ? testnet.includes(m[2]) : JSON.stringify([live, cpu]).includes(m[2]) || readFileSync(new URL('../docs/film-script.md', import.meta.url), 'utf8').includes(m[2]), `${m[2]} is in a repo file`);
  }
  assert.equal(live.log.find((x) => x.fn === 'resolveLeaf').gas, 347509);
});

test('e2e: the Certificates page lists every certificate, failing miners first with the input they fail on', e2e, async () => {
  const page = await open('#certs');
  assert.equal(await page.locator('#certsBody tbody tr').count(), Math.min(25, CERTS.length), 'the first 25, then "show all"');
  assert.match(await page.textContent('#certsBody .finding h2'), new RegExp(`^${n(FAIL_MINERS)} “verified” miners fail FabX's own tests`));
  assert.equal(await page.locator('#certsBody .finding .fails .card').count(), Math.min(6, FAILING.length));
  assert.match(await page.textContent('#certsBody .specs'), new RegExp(`${n(CERTS.length)}[\\s\\S]*certificates[\\s\\S]*${n(MINERS)}[\\s\\S]*miners covered`));
  await page.click('#certAll');
  assert.equal(await page.locator('#certsBody tbody tr').count(), CERTS.length);
  const first = await page.textContent('#certsBody tbody tr:first-child');
  assert.match(first, /Fails its tests/);
  for (const c of FAILING.filter((x) => x.officialVectors.firstFailure && META[`${x.design.processor.toLowerCase()}:${x.design.id}`])) {
    const row = page.locator('#certsBody tbody tr').filter({ has: page.locator(`a.ev[href$="/${c.design.id}"]`) });
    assert.match(await row.textContent(), new RegExp(`Fails on input ${c.firstFailingInput}`));
    assert.equal(await row.locator('a[href$="JSON"], a:has-text("JSON")').getAttribute('href'), `https://github.com/nice-bills/overclock/blob/main/docs/certificates/${basename(certFiles.find((f) => f.endsWith(`-${c.design.id}.json`)))}`);
    assert.equal(await row.locator('a[href^="#owner?addr="]').getAttribute('href'), `#owner?addr=${META[`${c.design.processor.toLowerCase()}:${c.design.id}`].owner}`);
  }
  assert.match(await page.textContent('#certsBody .finding .fails'), /Fails on input 0x0302000200 at clock cycle 4/);
  assert.equal(await page.locator('#certsBody tbody .tag.ok').count(), CERTS.filter((c) => c.verdict === 'certified').length);
  assert.equal(await page.locator('#certsBody tbody .tag.warn').count(), CERTS.filter((c) => c.verdict === 'unsound-reference').length);
  // a sweep-only failure says what it is, and the filter narrows the table
  assert.match(await page.textContent('#certsBody tbody'), /Passes every official vector but differs from the reference on input 0x/);
  await page.click('#certFilters [data-cf=failed]');
  assert.equal(await page.locator('#certsBody tbody tr').count(), Math.min(25, FAILING.length));
  assert.match(await page.textContent('#certsBody'), /Issued on a local test chain/);
  assert.equal(await page.getAttribute('#tab-certs', 'aria-current'), 'page');
  assert.deepEqual(page.errors, []);
  await page.click('#certsBody .fails .card:has-text("#4890") a:has-text("Miner page")');
  assert.match(page.url(), /#c\/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6\/4890$/i);
  await page.close();
});

test('e2e: a certified miner like #4890 has a page with its verdict, and a circuit with the same netlist shares it', e2e, async () => {
  const page = await open(`#c/${FAB}/4890`);
  assert.match(await page.textContent('#circuitBody h1'), /FAB-Genisis\s*#4890/);
  assert.equal(await page.locator('#circuitBody .titlerow .tag').textContent(), 'Fails its tests');
  assert.doesNotMatch(await page.textContent('#circuitBody'), /not on the Floor/);
  const card = await page.textContent('#circuitBody .card:has(h3:text("Certificate"))');
  assert.match(card, /Fails on input 0x00\./);
  assert.match(card, /16 of 256 official test vectors fail/);
  assert.match(card, /FabX marks this miner verified/);
  assert.match(card, /GC-013 4-bit equality comparator/);
  assert.match(card, /local test chain/);
  assert.match(await page.getAttribute('#circuitBody a:has-text("Certificate (JSON)")', 'href'), /docs\/certificates\/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-4890\.json$/);
  assert.match(await page.textContent('#circuitBody'), /0x7240…3Ecd/);
  // a certified one and an unsound one
  await page.goto(circuitUrl(`#c/${FAB}/54`));
  assert.equal(await page.locator('#circuitBody .titlerow .tag').textContent(), 'Certified');
  assert.match(await page.textContent('#circuitBody'), /every possible input \(2\)/);
  await page.goto(circuitUrl(`#c/${FAB}/310`));
  assert.equal(await page.locator('#circuitBody .titlerow .tag').textContent(), 'Unsound reference');
  assert.match(await page.textContent('#circuitBody'), /gives 0 on every test/);
  // another miner with the same netlist as #4890: not in the census, still has a page and the verdict
  const other = CERTS.find((c) => c.design.id === 4890).shape.covers.find((x) => x.id !== 4890);
  await page.goto(circuitUrl(`#c/${FAB}/${other.id}`));
  assert.equal(await page.locator('#circuitBody .titlerow .tag').textContent(), 'Fails its tests');
  assert.match(await page.textContent('#circuitBody'), /same netlist as miner #4890/);
  // a circuit nobody certified is still "not on the Floor"
  await page.goto(circuitUrl('#c/0x0000000000000000000000000000000000000001/7'));
  assert.match(await page.textContent('#circuitBody h1'), /not on the Floor/);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('e2e: the owner lookup has real example owners, and a click fills and runs the lookup', e2e, async () => {
  const page = await open('#owner');
  await page.click('details.examples > summary'); // the examples wait behind one tap
  const buttons = page.locator('#ownerExamples button');
  assert.ok(await buttons.count() >= 3);
  const census = read('docs/census.json');
  const owners = new Set([...Object.values(META).map((m) => m.owner), ...census.featured.map((c) => c.owner), ...OWNERS.values()].map((a) => a.toLowerCase()));
  for (const a of await buttons.evaluateAll((bs) => bs.map((b) => b.dataset.addr))) assert.ok(owners.has(a.toLowerCase()), `${a} is a real owner`);
  const failed = page.locator('#ownerExamples button:has-text("fails")');
  await failed.click();
  assert.equal((await page.inputValue('#ownerInput')).toLowerCase(), META[`0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6:4890`].owner.toLowerCase());
  assert.match(await page.textContent('#ownerOut'), /FAB-Genisis[\s\S]*#4890[\s\S]*Fails its tests/);
  assert.match(await page.textContent('#ownerOut'), /Certificates[\s\S]*#4890[\s\S]*Fails its tests/);
  const lote = page.locator('#ownerExamples button:has-text("LoteGate")');
  await lote.click();
  assert.match(await page.textContent('#ownerRows'), /LoteGate/);
  assert.match(page.url(), /#owner\?addr=0x9280/i);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('e2e: 中文 translates the Certificates page, a verdict page and the owner examples', e2e, async () => {
  const page = await open('#certs');
  await page.click('.lang [data-lang=zh]');
  assert.match(await page.textContent('#certsBody .finding h2'), new RegExp(`${n(FAIL_MINERS)} 台“已验证”的矿机没通过 FabX 自己的测试`));
  assert.match(await page.textContent('#certsBody .finding .fails'), /在输入 0x0302000200、第 4 个时钟周期出错/);
  assert.match(await page.textContent('#certsBody'), /官方测试向量[\s\S]*未通过测试[\s\S]*参考电路不可靠/);
  assert.deepEqual(await englishLeft(page, '#certs'), []);
  assert.match(await page.textContent('#certs .intro'), /每台 FabX 矿机都用 FabX 自己的参考电路核查/);
  await page.goto(circuitUrl(`#c/${FAB}/4890`));
  assert.equal(await page.locator('#circuitBody .titlerow .tag').textContent(), '未通过测试');
  assert.match(await page.textContent('#circuitBody'), /在输入 0x00 上出错。官方答案是 1；这个矿机给出 0。/);
  assert.deepEqual(await englishLeft(page, '#circuit'), []);
  await page.goto(circuitUrl('#owner'));
  assert.deepEqual(await page.locator('#ownerExamples button').evaluateAll((bs) => bs.map((b) => b.firstChild.textContent.trim())).then((l) => l.map((t) => /持有者/.test(t))), [true, true, true, true]);
  assert.deepEqual(await englishLeft(page, '#owner'), []);
  await page.goto(circuitUrl(''));
  assert.deepEqual(await englishLeft(page, '#home'), []);
  await page.click('.lang [data-lang=en]');
  await page.goto(circuitUrl('#certs'));
  assert.match(await page.textContent('#certsBody .finding h2'), new RegExp(`^${n(FAIL_MINERS)} “verified” miners`));
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('e2e: the landing is short: a headline, one line, two buttons, and bond and challenge in plain words', e2e, async () => {
  const page = await open('');
  const text = await page.textContent('#home');
  assert.match(text, /puts down a deposit, called a bond/);
  assert.match(text, /they challenge, and both sides narrow it down to the one gate that differs/);
  assert.match(await page.textContent('#heroTag'), /MCP server · live on X Layer mainnet and testnet/);
  assert.deepEqual((await page.locator('#home .hero .cta .btn').allTextContents()).map((t) => t.replace(/\s*→\s*/, '').trim()), ['Watch it work', 'Connect wallet & run a job']);
  for (const h of ['#floor', '#certs', '#board', '#owner', '#try']) assert.equal(await page.locator(`#home .doors a[href="${h}"]`).count(), 1, h);
  await page.close();
});

test('e2e: the hero puts the MCP server first: the agents that connect, the two URLs and what to paste for each agent', e2e, async () => {
  const MAIN = 'https://overclock-mcp-mainnet.onrender.com/mcp', TEST = 'https://overclock-mcp-testnet.onrender.com/mcp';
  const page = await open('');
  assert.deepEqual((await page.locator('#home .logos li').allTextContents()).map((s) => s.trim()), ['Claude', 'Claude Code', 'Cursor', 'ChatGPT · Codex', '+ any MCP client']);
  assert.match(await page.textContent('#home .works .tm'), /not affiliated/);
  assert.equal(await page.textContent('#connect .mcpurl code'), MAIN);
  // each agent's tab shows its own snippet, with the URL of the chosen network in it
  const want = { claude: MAIN, claudecode: `claude mcp add --transport http overclock ${MAIN}`, codex: `codex mcp add overclock --url ${MAIN}`, chatgpt: MAIN };
  for (const [c, s] of Object.entries(want)) {
    await page.click(`#connect [data-client=${c}]`);
    assert.equal(await page.locator('#connect .howto:not([hidden])').count(), 1);
    assert.equal((await page.textContent('#connect .howto:not([hidden]) pre')).trim(), s);
  }
  await page.click('#connect [data-client=cursor]');
  assert.deepEqual(JSON.parse(await page.textContent('#connect .howto:not([hidden]) pre')), { mcpServers: { overclock: { url: MAIN } } });
  await page.click('#connect [data-net=testnet]');
  assert.equal(await page.getAttribute('#connect [data-net=testnet]', 'aria-pressed'), 'true');
  assert.equal(await page.textContent('#connect .mcpurl code'), TEST);
  assert.deepEqual(JSON.parse(await page.textContent('#connect .howto:not([hidden]) pre')), { mcpServers: { overclock: { url: TEST } } });
  await page.click('#connect [data-client=claudecode]');
  assert.equal((await page.textContent('#connect .howto:not([hidden]) pre')).trim(), `claude mcp add --transport http overclock ${TEST}`);
  // copying either says it worked or selects the text to copy by hand (no clipboard on a page opened from disk)
  await page.click('#connect .copy.wide');
  await page.waitForFunction(() => /^(Copied|Selected: press Ctrl\+C)$/.test(document.querySelector('#connect .copy.wide').textContent), null, { timeout: 5000 });
  assert.deepEqual(page.errors, []);
  await page.close();
  // a phone: the connect block fits, the page does not scroll sideways, and it comes before the buttons
  const ph = await open('', { width: 375, height: 812 });
  assert.ok(await ph.evaluate(() => document.documentElement.scrollWidth) <= 375, 'home scrolls sideways at 375px');
  const [c, b] = await Promise.all(['#connect', '#heroWatch'].map((s) => ph.locator(s).boundingBox()));
  assert.ok(c.x >= 0 && c.x + c.width <= 375 && c.y < b.y);
  assert.deepEqual(ph.errors, []);
  await ph.close();
});

test('e2e: one click on the landing plays the recorded mainnet run, each step linked to its real transaction', e2e, async () => {
  const live = read('web/live-run.json');
  const page = await open('');
  await page.click('#heroWatch');
  await page.waitForFunction(() => document.querySelectorAll('#storySteps li.now').length === 1);
  assert.match(page.url(), /#replay\?play$/);
  assert.equal(await page.isHidden('#home'), true);
  await page.waitForFunction(() => /^Step 7 of 7$/.test(document.getElementById('storyState').textContent), null, { timeout: 30000 });
  const links = await page.locator('#storySteps a').evaluateAll((as) => as.map((a) => a.href));
  const txs = new Set(live.log.filter((e) => e.tx).map((e) => `https://www.oklink.com/x-layer/tx/${e.tx}`));
  assert.equal(links.length, 7);
  for (const l of links) assert.ok(txs.has(l), l); // nothing made up: every link is a transaction of the recorded run
  assert.match(await page.textContent('#storyNote'), /replay of the recorded run on X Layer mainnet/);
  assert.match(await page.textContent('#storySteps'), /cheat loses its 0\.001 OKB bond[\s\S]*Final on-chain/);
  assert.match(await page.innerHTML('#storyMore'), /x-layer-testnet\/tx\/0xf6ae8766/);
  assert.deepEqual(page.errors, []);
  await page.close();
  // no wallet on Run a job: a way to the replay instead of a dead end
  const run = await open('#run');
  await run.waitForSelector('#runWallet a[href="#replay?play"]');
  await run.click('#walletBtn');
  await run.waitForSelector('#walletSheet a[href="#replay?play"]');
  await run.close();
});

// ---------------------------------------------------------------- on-chain proofs (scripts/fabx-on-chain.js)
// A certificate links its proof only when docs/fabx-on-chain.json is a testnet record with a real transaction for each step.
const SAMPLE = 'test/fixtures/fabx-on-chain-sample.json'; // a ganache run relabelled as chain 1952
function buildWith(file) {
  const to = join(mkdtempSync(join(tmpdir(), 'overclock-web-proof-')), 'page.html');
  execFileSync('node', ['scripts/build-web.js', 'web/demo-run.json', to], { cwd: new URL('..', import.meta.url), env: { ...process.env, FABX_ON_CHAIN_FILE: file } });
  return to;
}
const certsOf = (file) => JSON.parse(readFileSync(file, 'utf8').match(/<script id="certs-data" type="application\/json">([\s\S]*?)<\/script>/)[1]).certs;
const proofCerts = (file) => certsOf(file).filter((r) => r.proof);

test('web: no proof link without a testnet record with real transactions', () => {
  // docs/fabx-on-chain.json exists only after a real run on the testnet: until then the page has no proofs, and after it
  // every proof it links is a transaction of that file
  if (existsSync(new URL('../docs/fabx-on-chain.json', import.meta.url))) {
    const real = read('docs/fabx-on-chain.json'), txs = new Set(real.miners.flatMap((m) => m.txs.map((t) => t.tx)));
    assert.equal(real.chainId, 1952);
    for (const r of proofCerts(out)) for (const h of [r.proof.lie, r.proof.leaf, r.proof.finalize]) assert.ok(txs.has(h), `${h} is in docs/fabx-on-chain.json`);
  } else assert.equal(proofCerts(out).length, 0, 'the default page has no proofs');
  const sample = read(SAMPLE);
  const dir = mkdtempSync(join(tmpdir(), 'overclock-proof-'));
  const variant = (name, edit) => { const d = JSON.parse(JSON.stringify(sample)); edit(d); const f = join(dir, name); writeFileSync(f, JSON.stringify(d)); return buildWith(f); };
  // a local-chain record, or one whose explorer is not the testnet's, proves nothing on X Layer
  assert.equal(proofCerts(variant('local.json', (d) => { d.chainId = 1337; })).length, 0);
  assert.equal(proofCerts(variant('explorer.json', (d) => { d.explorer = 'https://example.com'; })).length, 0);
  // a miner whose transaction is not a transaction hash gets no link; the others keep theirs
  const broken = proofCerts(variant('broken.json', (d) => { d.miners[1].txs.find((t) => t.fn === 'resolveLeaf').tx = '0xnotreal'; }));
  assert.deepEqual(broken.map((r) => r.id).sort(), [2346, 4890]);
  // the sample: the three class-A miners, each linked to its own transactions
  const rows = proofCerts(buildWith(SAMPLE));
  assert.deepEqual(rows.map((r) => r.id).sort((a, b) => a - b), [2346, 4890, 4897]);
  for (const r of rows) {
    const m = sample.miners.find((x) => x.fabx.id === r.id);
    assert.deepEqual(r.proof, { job: m.jobId, lie: m.txs.find((t) => t.role === 'liar' && t.fn === 'claim').tx, leaf: m.txs.find((t) => t.fn === 'resolveLeaf').tx, finalize: m.txs.find((t) => t.fn === 'finalize').tx, explorer: 'https://www.oklink.com/x-layer-testnet', claimed: m.lie.claimedOutput, finalized: m.finalized.outputs, wrongLeaf: m.lie.firstWrongLeaf });
    assert.match(r.proof.leaf, /^0x[0-9a-f]{64}$/);
  }
});

test('e2e: the Certificates page and the miner page link the on-chain proof, in English and 中文', e2e, async () => {
  const withProof = new URL(`file://${buildWith(SAMPLE)}`).href;
  const sample = read(SAMPLE);
  const leaf = (id) => sample.miners.find((x) => x.fabx.id === id).txs.find((t) => t.fn === 'resolveLeaf').tx;
  const page = await open('#certs', { url: withProof });
  const card = page.locator('#certsBody .finding .fails .card:has-text("#4890")');
  assert.equal(await card.locator('a:has-text("On-chain proof")').getAttribute('href'), `https://www.oklink.com/x-layer-testnet/tx/${leaf(4890)}`);
  assert.equal(await page.locator('#certsBody .finding .fails .card:has-text("On-chain proof")').count(), 3, 'only the three proved miners');
  await page.click('#certAll');
  assert.equal(await page.locator('#certsBody tbody tr:has(a:has-text("On-chain proof"))').count(), 3);
  // a miner with the same netlist shares the certificate and its proof
  await page.goto(`${withProof}#c/${FAB}/4891`);
  await page.waitForSelector('#circuitBody .card');
  assert.equal(await page.locator('#circuitBody .card:has(h3:text("Certificate")) a:has-text("On-chain proof")').getAttribute('href'), `https://www.oklink.com/x-layer-testnet/tx/${leaf(4890)}`);
  assert.match(await page.textContent('#circuitBody .card:has(h3:text("Certificate"))'), /a liar claimed 1, which is what FabX expects, a watcher proved the one wrong gate on-chain \(leaf 10\)/);
  await page.goto(`${withProof}#certs`);
  await page.waitForSelector('#certsBody .finding');
  await page.click('.lang [data-lang=zh]');
  assert.equal(await page.locator('#certsBody .finding .fails .card:has-text("#4890") a:has-text("链上证明")').count(), 1);
  assert.deepEqual(await englishLeft(page, '#certsBody .finding'), []);
  assert.deepEqual(page.errors, []);
  await page.close();
  // the repo's own page has none until the script has run on the testnet
  const plain = await open('#certs');
  assert.equal(await plain.locator('#certsBody tbody a:has-text("On-chain proof")').count(), proofCerts(out).length);
  await plain.close();
});

// ---------------------------------------------------------------- certificates filed on X Layer (scripts/attest-certificates.js)
// A certificate links its record in the Certificates registry only when docs/certificates-on-chain.json is an X Layer record
// with a real transaction for its batch.
const CHAIN_SAMPLE = 'test/fixtures/certificates-on-chain-sample.json';
function buildWithCerts(file) {
  const to = join(mkdtempSync(join(tmpdir(), 'overclock-web-certs-')), 'page.html');
  execFileSync('node', ['scripts/build-web.js', 'web/demo-run.json', to], { cwd: new URL('..', import.meta.url), env: { ...process.env, CERTS_ON_CHAIN_FILE: file } });
  return to;
}
const certsDoc = (file) => JSON.parse(readFileSync(file, 'utf8').match(/<script id="certs-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);

test('web: no on-chain record link without an X Layer attestation snapshot with real transactions', () => {
  if (existsSync(new URL('../docs/certificates-on-chain.json', import.meta.url))) {
    const real = read('docs/certificates-on-chain.json'), txs = new Set(real.batches.map((b) => b.tx));
    assert.ok([1952, 196].includes(real.chainId));
    const d = certsDoc(out);
    for (const r of d.certs.filter((x) => x.rec !== undefined)) assert.ok(txs.has(d.onchain.txs[r.rec]), 'a row links a batch transaction of docs/certificates-on-chain.json');
  } else assert.equal(certsDoc(out).onchain, undefined, 'the default page has no on-chain records');
  const sample = read(CHAIN_SAMPLE);
  const dir = mkdtempSync(join(tmpdir(), 'overclock-certs-'));
  const variant = (name, edit) => { const d = JSON.parse(JSON.stringify(sample)); edit(d); const f = join(dir, name); writeFileSync(f, JSON.stringify(d)); return certsDoc(buildWithCerts(f)); };
  assert.equal(variant('local.json', (d) => { d.chainId = 1337; }).onchain, undefined, 'a local chain is not X Layer');
  assert.equal(variant('explorer.json', (d) => { d.explorer = 'https://example.com'; }).onchain, undefined);
  assert.equal(variant('registry.json', (d) => { d.registry = 'nope'; }).onchain, undefined);
  const broken = variant('broken.json', (d) => { d.batches[1].tx = '0xnotreal'; });
  assert.deepEqual(broken.certs.filter((r) => r.rec !== undefined).map((r) => r.id).sort((a, b) => a - b), [4890, 4897], 'a batch whose transaction is not a hash links nothing');
  const d = certsDoc(buildWithCerts(CHAIN_SAMPLE));
  assert.deepEqual(d.certs.filter((r) => r.rec !== undefined).map((r) => r.id).sort((a, b) => a - b), [1000, 2346, 4890, 4897]);
  assert.deepEqual({ ...d.onchain, txs: undefined }, { chainId: 1952, explorer: 'https://www.oklink.com/x-layer-testnet', registry: sample.registry, attester: sample.attester, checkNetlist: false, txs: undefined, count: 4 });
  assert.equal(d.onchain.txs[d.certs.find((r) => r.id === 2346).rec], sample.batches[1].tx);
});

test('e2e: the Certificates page and the miner page link the on-chain record, in English and 中文', e2e, async () => {
  const withRecords = new URL(`file://${buildWithCerts(CHAIN_SAMPLE)}`).href;
  const sample = read(CHAIN_SAMPLE);
  const page = await open('#certs', { url: withRecords });
  const card = page.locator('#certsBody .finding .fails .card:has-text("#4890")');
  assert.equal(await card.locator('a:has-text("On-chain record")').getAttribute('href'), `https://www.oklink.com/x-layer-testnet/tx/${sample.batches[0].tx}`);
  const reg = page.locator('#certsBody .onchain');
  assert.match(await reg.textContent(), /4 of 1,317 certificates/);
  assert.equal(await reg.locator(`a[href$="/address/${sample.registry}"]`).count(), 1);
  assert.match(await reg.textContent(), /without checking the netlist on-chain/);
  await page.click('#certAll');
  assert.equal(await page.locator('#certsBody tbody tr:has(a:text-is("on-chain"))').count(), 4);
  await page.goto(`${withRecords}#c/${FAB}/2346`);
  await page.waitForSelector('#circuitBody .card');
  const cert = page.locator('#circuitBody .card:has(h3:text("Certificate"))');
  assert.equal(await cert.locator('a:has-text("On-chain record")').getAttribute('href'), `https://www.oklink.com/x-layer-testnet/tx/${sample.batches[1].tx}`);
  assert.match(await cert.textContent(), /Recorded on X Layer \(testnet\)\. This verdict is filed in the Certificates registry/);
  await page.goto(`${withRecords}#certs`);
  await page.waitForSelector('#certsBody .finding');
  await page.click('.lang [data-lang=zh]');
  assert.equal(await page.locator('#certsBody .card:has(h3:text("已记录在 X Layer 测试网上"))').count(), 1);
  assert.equal(await page.locator('#certsBody .finding .fails .card:has-text("#4890") a:has-text("链上记录")').count(), 1);
  assert.deepEqual(await englishLeft(page, '#certsBody .onchain'), []);
  assert.deepEqual(page.errors, []);
  await page.close();
  // the shipped build: every filed certificate's row links its record (the "On-chain record" cards are only the featured ones)
  const plain = await open('#certs');
  await plain.click('#certAll');
  assert.equal(await plain.locator('#certsBody tbody tr:has(a:text-is("on-chain"))').count(), certsDoc(out).certs.filter((r) => r.rec !== undefined).length);
  assert.deepEqual(plain.errors, []);
  await plain.close();
});
