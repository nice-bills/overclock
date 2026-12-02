// "Catch a cheat" on the Run page, in a real browser against a local chain: the built page (web/overclock.html) with its
// testnet RPC routed to ganache (chain 1952) and its contract addresses pointed at a local stack, the faucet next to the page
// answered by the test, and the laptop's operator (src/agents.js, demoLiar) ticking in the test. One tap posts the job from
// the page's throwaway key (no wallet at all), the operator claims a wrong board, the page shows the red cell, one tap on
// Challenge plays the whole dispute from the page, the liar's bond is slashed, and the honest result then settles and is
// checked in the page. SHOTS=<dir> saves a 390x844 screenshot of each stage.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import ganache from 'ganache';
import { JsonRpcProvider, Wallet, ContractFactory, Contract, parseEther } from 'ethers';
import { artifact } from '../src/chain.js';
import { cellCircuit, boardCircuit } from '../src/life.js';
import { load } from '../src/tap02.js';
import { Operator } from '../src/agents.js';

async function launch() {
  const mod = process.env.PLAYWRIGHT_MODULE || (existsSync(`${process.env.HOME}/.dev-browser/node_modules/playwright/index.mjs`) ? `${process.env.HOME}/.dev-browser/node_modules/playwright/index.mjs` : 'playwright');
  const { chromium } = await import(mod);
  const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find((f) => f && existsSync(f));
  return chromium.launch(exe ? { executablePath: exe } : {});
}
let browser = null;
try { browser = await launch(); } catch (e) { /* no browser here */ }
const e2e = { skip: browser ? false : 'no Playwright and Chromium here' };
after(async () => { await browser?.close(); });

const SHOTS = process.env.SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ZERO = '0x0000000000000000000000000000000000000000';
const WINDOW = 120;

test('e2e cheat demo: post with a lying operator, see the wrong cell, Challenge, watch it narrow to one gate, liar slashed, honest result checked', { ...e2e, timeout: 240_000 }, async () => {
  if (!existsSync('web/overclock.html')) execFileSync(process.execPath, ['scripts/build-web.js']);
  // a local X Layer "testnet": chain 1952, the testnet's terms (0.001 OKB + 100% of the fee, 2% fee, 2-minute window)
  const port = 22000 + Math.floor(Math.random() * 20000);
  const chain = ganache.server({ logging: { quiet: true }, chain: { hardfork: 'shanghai', chainId: 1952 }, wallet: { deterministic: true, totalAccounts: 4, defaultBalance: 1000 } });
  await chain.listen(port);
  const keys = Object.values(chain.provider.getInitialAccounts()).map((a) => a.secretKey);
  const provider = new JsonRpcProvider(`http://127.0.0.1:${port}`, undefined, { cacheTimeout: -1, polling: true, pollingInterval: 50 });
  const owner = new Wallet(keys[0], provider);
  const deploy = async (name, ...args) => { const a = artifact(name); const c = await new ContractFactory(a.abi, a.bytecode, owner).deploy(...args); await c.waitForDeployment(); return c; };
  const cpu = await deploy('MockProcessor');
  const proc = (await cpu.getAddress()).toLowerCase();
  const cell = cellCircuit(), cc = load(cell.netlist, 9, 1);
  await (await cpu.store(cell.netlist, 9, 1, 0, cc.nGates)).wait(); // circuit 1
  await (await cpu.store(boardCircuit(8, 8, proc, 1).netlist, 0, 64, 64, 64 * cc.nGates)).wait(); // circuit 2: the page's "life"
  const oc = await deploy('Overclock', parseEther('0.001'), WINDOW, WINDOW, ZERO, new Wallet(keys[2]).address, 200, 10000, 0, ZERO);
  const OC = await oc.getAddress();

  // the laptop's operator, with the demo liar on
  const logs = [];
  const operator = new Operator({ oc: new Contract(OC, artifact('Overclock').abi, provider), signer: new Wallet(keys[1], provider), name: 'operator', demoLiar: true, log: (e) => logs.push(e), gamePollMs: 100, retry: { baseMs: 200, maxMs: 1000 } });
  let running = true;
  const ticking = (async () => { while (running) { try { await operator.tick(); } catch (e) { logs.push({ what: `tick: ${e.message}` }); } await new Promise((r) => setTimeout(r, 200)); } })();

  // the page, pointed at the local stack; the faucet next to it pays from a ganache account
  const html = readFileSync('web/overclock.html', 'utf8').replace(/<script id="run-config" type="application\/json">(.*?)<\/script>/s, (_, j) => {
    const cfg = JSON.parse(j);
    Object.assign(cfg.networks.testnet, { overclock: OC, processor: proc, operatorUrl: '' });
    return `<script id="run-config" type="application/json">${JSON.stringify(cfg)}</script>`;
  });
  const drips = [];
  const web = createServer((req, res) => {
    if (req.url === '/__faucet') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', async () => {
        const { address } = JSON.parse(body);
        drips.push(address);
        const tx = await owner.sendTransaction({ to: address, value: parseEther('0.005') });
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, hash: tx.hash, amount: '0.005', to: address }));
      });
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
  });
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const errors = [], walletAsks = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route((u) => !/^(data|about):/.test(u.protocol) && u.hostname !== '127.0.0.1', (r) => r.abort());
  await page.route('https://testrpc.xlayer.tech/', async (r) => {
    const res = await fetch(`http://127.0.0.1:${port}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: r.request().postData() });
    await r.fulfill({ contentType: 'application/json', body: await res.text() });
  });
  // a wallet in the browser that records anything asked of it: the demo must ask nothing
  await page.addInitScript(() => { window.ethereum = { isMetaMask: true, on() {}, request: async (q) => { (window.walletAsks ||= []).push(q.method); throw Object.assign(new Error('no'), { code: 4001 }); } }; });
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
  const stage = () => page.getAttribute('#runStage', 'data-stage');
  try {
    await page.goto(`http://127.0.0.1:${web.address().port}/#run`);
    await page.waitForSelector('#runCheat', { state: 'visible' });
    await page.fill('#runGens', '12'); // 12 generations: 54,552 steps, four rounds
    await page.locator('#runCheatRow').scrollIntoViewIfNeeded();
    await shot('0-cta');
    await page.click('#runCheat');
    // the lie: one red cell in the ring, a countdown, the Challenge button
    await page.waitForFunction(() => document.getElementById('runStage').dataset.stage === 'lie', null, { timeout: 60_000 });
    assert.equal(drips.length, 1, 'the demo key was funded from the faucet once');
    assert.match(await page.textContent('#stageTitle'), /The operator claimed a wrong board/);
    assert.match(await page.textContent('#stageKicker'), /Wrong claim · [12]:\d\d left to challenge/);
    assert.equal(await page.locator('#runMachine i.x, #runMachine i.xo').count(), 1, 'one wrong cell, in red');
    assert.match(await page.textContent('#cd-lie'), /The operator claimed a wrong board · the cell at row \d, column \d should be (alive|empty)/);
    assert.ok(await page.isVisible('#runChallenge'));
    await page.waitForTimeout(700);
    await shot('1-lie');
    await page.click('#runChallenge');
    // the dispute: the frame narrows round by round, and the story under the ring grows
    await page.waitForFunction(() => /Narrowing: 54,552 steps → 4,096/.test(document.getElementById('cd-narrow').textContent), null, { timeout: 60_000 });
    assert.equal(await stage(), 'narrow');
    assert.match(await page.textContent('#stageKicker'), /Dispute · round \d of 4/);
    assert.match(await page.textContent('#cd-challenged'), /You challenged · bond 0\.0011 OKB/);
    await page.waitForTimeout(900);
    await shot('2-narrow');
    // caught: one gate checked on-chain, the bond split
    await page.waitForFunction(() => document.getElementById('runStage').dataset.stage === 'caught', null, { timeout: 90_000 });
    assert.match(await page.textContent('#cd-narrow'), /Narrowing: 54,552 steps → 4,096 → 256 → 16 → 1/);
    assert.match(await page.textContent('#stageTitle'), /Gate #[\d,]+ checked on-chain: the claim was wrong/);
    assert.match(await page.textContent('#cd-slashed'), /Liar's bond slashed: half to you, half to treasury · \+0\.00055 OKB to your demo key/);
    assert.match(await page.textContent('#runResult'), /\+0\.00055 OKB to you · 0\.00055 OKB to the treasury/);
    assert.equal(await oc.strikes(Number((await page.evaluate(() => location.hash)).match(/job=(\d+)/)[1])), 1n);
    await page.waitForTimeout(1300);
    await shot('3-caught');
    await page.locator('#runCheatLog').scrollIntoViewIfNeeded();
    await shot('4-story');
    // then the honest operator claims it, the window runs out, it finalizes, and the page checks the board
    await page.waitForFunction(() => document.getElementById('runStage').dataset.stage === 'window', null, { timeout: 60_000 });
    await page.locator('#runTrack').scrollIntoViewIfNeeded();
    await shot('5-honest-window');
    await provider.send('evm_increaseTime', [WINDOW + 1]); await provider.send('evm_mine', []);
    await page.waitForFunction(() => document.getElementById('runStage').dataset.stage === 'checked', null, { timeout: 60_000 });
    assert.match(await page.textContent('#stageTitle'), /Matches bit for bit/);
    assert.match(await page.textContent('#cd-honest'), /The honest result is final on X Layer/);
    await page.waitForTimeout(1500);
    await shot('6-checked');
    // and the Chinese words for the same story
    await page.evaluate(() => document.querySelector('.lang [data-lang=zh]').click());
    assert.match(await page.textContent('#cd-slashed'), /说谎者的保证金被罚没/);
    await page.locator('#runCheatLog').scrollIntoViewIfNeeded();
    await shot('7-story-zh');
    assert.deepEqual(await page.evaluate(() => window.walletAsks || []), [], 'no wallet prompt at all');
    assert.deepEqual(errors, []);
  } finally {
    running = false; await ticking;
    await page.close(); web.close(); await chain.close();
  }
});
