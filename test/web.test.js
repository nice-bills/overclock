import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import ganache from 'ganache';
import { BrowserProvider, ContractFactory, parseEther, AbiCoder } from 'ethers';
import { load, hexToBytes, bytesToHex, pack, unpack } from '../src/tap02.js';
import { Operator, Challenger } from '../src/agents.js';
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
  assert.equal(cfg.networks.mainnet.overclock, null);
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
  assert.deepEqual(doc.certificates, [], 'no certificate is claimed before one has run');
});

test('web: World is cut from the site', () => {
  assert.ok(!html.includes('id="world"') && !html.includes('id="tab-world"') && !html.includes('world-config'));
  assert.ok(!scripts.some((s) => s.includes('"World": Overclock World')));
  assert.match(readFileSync(new URL('../web/world.js', import.meta.url), 'utf8'), /^\/\/ NOT LAUNCHED/);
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

test('web: the owner lookup reuses the wallet code in run.js', () => {
  const run = readFileSync(new URL('../web/run.js', import.meta.url), 'utf8');
  assert.match(run, /window\.OCWallet = /);
  assert.match(run, /'oc:account'/);
  assert.match(readFileSync(new URL('../web/floor.js', import.meta.url), 'utf8'), /window\.OCWallet/);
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
  assert.match(await page.textContent('#home h1'), /Every machine on X Layer, running\.\s*Every design, proven\./);
  assert.deepEqual(await page.locator('.proof b').allTextContents(), ['3', '0', '16.8M', '42,003×']);
  assert.equal(await page.textContent('#cTotal'), '1,022');
  assert.deepEqual(await page.locator('.tabs a').allTextContents(), ['The Floor', 'Owner lookup', 'Job board', 'Replay', 'Your circuit', 'Run a job']);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('e2e: the Floor draws every circuit by status and links to its page', e2e, async () => {
  const page = await open('#floor');
  assert.equal(await page.locator('#floorGrid .cell').count(), 1022);
  assert.equal(await page.locator('.cell.s-final').count(), 3);
  assert.equal(await page.locator('.cell.s-queued').count(), 1019);
  assert.equal(await page.locator('.cell.s-certified').count(), 0);
  await page.click('#floorFilters [data-f=miner]');
  assert.equal(await page.locator('#floorGrid .cell').count(), 996);
  await page.click('#floorFilters [data-f=machine]');
  assert.equal(await page.locator('#floorGrid .cell').count(), 26);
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
  await page.click('#ownerWallet button:has-text("OKX Wallet")');
  assert.equal(await page.inputValue('#ownerInput'), ADDR);
  assert.equal(await page.locator('#ownerRows tr').count(), 7);
  const deep = await open(`#owner?addr=${ADDR}`);
  assert.equal(await deep.locator('#ownerRows tr').count(), 7);
  assert.deepEqual([...page.errors, ...deep.errors], []);
  await page.close(); await deep.close();
});

test('e2e: at 390px every tab fits and nothing scrolls sideways', e2e, async () => {
  for (const hash of ['', '#floor', '#owner', '#board', '#replay', '#try', '#run', RUN_CIRCUIT]) {
    const page = await open(hash, { width: 390, height: 844 });
    const m = await page.evaluate(() => ({ tabs: [...document.querySelectorAll('.tabs a')].map((a) => Math.round(a.getBoundingClientRect().right)), left: [...document.querySelectorAll('.tabs a')].map((a) => Math.round(a.getBoundingClientRect().left)), doc: document.documentElement.scrollWidth, box: document.querySelector('.tabs').scrollWidth - document.querySelector('.tabs').clientWidth }));
    assert.equal(m.tabs.length, 6, hash);
    assert.ok(m.tabs.every((r) => r <= 390) && m.left.every((l) => l >= 0), `${hash || 'home'}: a tab is clipped ${m.tabs}`);
    assert.ok(m.box <= 0, `${hash}: the tab bar scrolls`);
    assert.ok(m.doc <= 390, `${hash}: page is ${m.doc}px wide`);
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
    assert.equal(await page.locator('.cell.s-certified').count(), 2, 'the certificate covers a second circuit');
    assert.equal(await page.locator('.cell.s-running').count(), 1);
    assert.equal(await page.locator('#floorGrid .cell').count(), 1023, 'a run on a circuit outside the census adds a cell');
    assert.equal(await page.textContent('#cCerts'), '1');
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
  for (const f of ['index.html', 'board.js', 'try.js', 'run.js', 'floor.js']) {
    const src = readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8');
    for (const m of src.matchAll(/\bT\(\s*'((?:[^'\\]|\\.)*)'/g)) {
      const key = m[1].replace(/\\'/g, "'");
      if (zh.OC_ZH[key] == null) missing.push(`${f}: ${key}`);
      // every {slot} survives translation
      else for (const slot of key.match(/\{\w+\}/g) || []) if (!/\{s\d?\}|\{es\}|\{have\}/.test(slot)) assert.ok(zh.OC_ZH[key].includes(slot), `${slot} is lost in: ${key}`);
    }
  }
  // strings chosen at run time: status labels, the nav titles, event labels
  for (const k of ['Queued', 'Running', 'Final', 'Certified', 'Overclock · The Floor', 'Overclock · Run a job', 'pick L{l}', 'reveal L{l}', 'job posted', 'forced error revealed', 'in dispute', 'open']) if (zh.OC_ZH[k] == null) missing.push(k);
  assert.deepEqual(missing, []);
});

// ---------------------------------------------------------------- Simplified Chinese
// Latin terms of art that stay as written in the Chinese UI.
const LATIN_OK = /\b(NAND|LATCH|REF|REFs|OKB|OKX|Wallet|X Layer|TapeOut|Overclock|FabX|MetaMask|gas|Gas|gwei|Merkle|MCP|GitHub|Telegram|CPU|RAM|EN|EVM|ERC-6551|TAP-02|ID|OKLink|Claude|Code|Fibonacci|Life|AlephTape|step|eval|RPC_URL|PRIVATE_KEY|L\d+|OVC|resolveLeaf|continueJob|result|RAM)\b/g;
// English words left in the visible text under `sel`: text nodes and label attributes, minus the Latin terms above,
// addresses, numbers and the names of circuits and processors (data, not UI).
const englishLeft = (page, sel) => page.evaluate(([sel, ok]) => {
  const re = new RegExp(ok, 'g'), out = [];
  const strip = (t) => t.replace(/0x[0-9a-fA-F….]+/g, '').replace(re, '').replace(/https?:\S+|\S+@\S+|[\w.-]+\/[\w./-]+/g, '');
  const root = document.querySelector(sel), w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) {
    const p = n.parentElement;
    if (p.closest('script,style,pre,code,noscript') || p.closest('.cells,.dim,.rung .where,#tryList b,#ownerRows b,.trylist a.ev,.titlerow h1,.txs span')) continue;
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
  assert.deepEqual(await page.locator('.tabs a').allTextContents(), ['车间', '持有者查询', '任务看板', '回放', '你的电路', '运行任务']);
  assert.match(await page.textContent('#home h1'), /X Layer 上的每台机器，都在运行。\s*每个设计，都经过证明。/);
  assert.deepEqual(await page.locator('.proof b').allTextContents(), ['3', '0', '16.8M', '42,003×']);
  assert.match(await page.textContent('.proof'), /台机器已运行，共 1,022 台在车间/);
  assert.match(await page.title(), /^Overclock$/);
  assert.deepEqual(await englishLeft(page, 'nav'), []);
  assert.deepEqual(await englishLeft(page, '#home'), []);
  assert.match(await page.getAttribute('meta[name=description]', 'content'), /运行链上装不下的 TapeOut 电路/);
  // the choice survives a reload, and the other buttons keep it too
  await page.reload();
  await page.waitForSelector('main:not([hidden])');
  assert.equal(await page.getAttribute('html', 'lang'), 'zh-Hans');
  assert.deepEqual(await page.locator('.tabs a').allTextContents(), ['车间', '持有者查询', '任务看板', '回放', '你的电路', '运行任务']);
  assert.equal(await page.evaluate(() => localStorage.getItem('oc:lang')), 'zh');
  // the Floor: legend, counters, the grid's labels and the filters
  await page.click('.tabs a[href="#floor"]');
  await page.waitForSelector('#floor:not([hidden])');
  assert.equal(await page.locator('#floorGrid .cell').count(), 1022);
  assert.match(await page.title(), /车间/);
  assert.deepEqual(await page.locator('#floorFilters button').allTextContents(), ['全部', '机器', '矿机']);
  assert.match(await page.textContent('#floorLegend'), /排队中 1,?019[\s\S]*已最终确认 3/);
  assert.match(await page.textContent('#floorSpecs'), /台机器已运行，共 1,022 台[\s\S]*已签发的证书[\s\S]*排队中：还没有运行过它们/);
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
  assert.deepEqual(await page.locator('#ownerOut .spec .label').allTextContents(), ['车间里的电路', '运行次数', '证书', '排队中']);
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
  assert.equal(await page.locator('#ownerOut .spec .label').first().textContent(), 'circuits on the Floor');
  assert.equal(await page.locator('#ownerRows tr').count(), 7);
  assert.deepEqual(await page.locator('.tabs a').allTextContents(), ['The Floor', 'Owner lookup', 'Job board', 'Replay', 'Your circuit', 'Run a job']);
  assert.equal(await page.evaluate(() => localStorage.getItem('oc:lang')), 'en');
  await page.click('.lang [data-lang=zh]');
  assert.equal(await page.locator('#ownerOut .spec .label').first().textContent(), '车间里的电路');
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
  assert.equal(await p.locator('.tabs a').first().textContent(), '车间');
  await p.click('.lang [data-lang=en]'); // a saved choice beats the browser's language
  await p.reload();
  assert.equal(await p.locator('.tabs a').first().textContent(), 'The Floor');
  await zh.close();
  const blocked = await browser.newContext({ locale: 'en-US' });
  await blocked.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }); });
  const q = await blocked.newPage();
  const errs = []; q.on('pageerror', (e) => errs.push(e.message));
  await q.goto(new URL(`file://${out}`).href);
  await q.click('.lang [data-lang=zh]');
  assert.equal(await q.locator('.tabs a').first().textContent(), '车间');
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
  const oc = await deploy('Overclock', poster, parseEther('1'), 3600, ZERO, await poster.getAddress(), 0, 5000, 0, await runnerS.getAddress());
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
  const page = await open('#board', { rpc: rpcRoute(answer) });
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
  const oc = await deploy('Overclock', parseEther('0.001'), 120, factory ? await factory.getAddress() : ZERO, await treasury.getAddress(), 200, 10000, 0, ZERO);
  return { gp, provider, user, operator, treasury, oc, processor, machines };
}

// web/ pointed at that chain: the built page with its run-config replaced, and a JSON-RPC endpoint on the same origin.
async function servePage(stack, { v2 = true } = {}) {
  const cfg = JSON.parse(html.match(/<script id="run-config" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  const server = createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/rpc') {
      let body = '';
      for await (const c of req) body += c;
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
    await page.click('#runWallet button:has-text("Connect Test Wallet")');
    await page.waitForSelector('#runWallet .tag.ok');
    assert.match(await page.textContent('#runWallet'), /Test Wallet connected/);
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
    const shown = await page.evaluate(() => [...document.querySelectorAll('#runResult .lifegrid i')].map((i) => (i.classList.contains('on') ? 1 : 0)));
    assert.deepEqual(shown, want);
    assert.equal(shown.reduce((x, y) => x + y, 0), 5, 'a glider keeps its five cells');
    const [, st1] = await stack.oc.result(1);
    assert.deepEqual(unpack(hexToBytes(st1), 64), want);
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
    await page.waitForSelector('#runWallet button:has-text("Connect MetaMask")');
    await page.click('#runWallet button:has-text("Connect MetaMask")');
    await page.waitForSelector('#runWallet .tag.ok');
    assert.match(await page.textContent('#runWallet'), /MetaMask connected/);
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
