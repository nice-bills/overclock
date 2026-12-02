// The top-bar wallet button and its chooser (web/wallet.js), and the Run page with a wallet on the wrong network, and with an empty wallet: the Switch button really switches the
// wallet (adding X Layer testnet first when the wallet lacks it), and Get test OKB asks the faucet and shows the coins.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { server } from '../scripts/debug-server.js';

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

const ADDR = '0x1111111111111111111111111111111111111111';
const HASH = '0x' + 'ab'.repeat(32);
const asks = [];
const srv = server({ quiet: true, faucet: { give: async (address) => { asks.push(address); return { ok: true, status: 200, hash: HASH, amount: '0.005', to: address }; } } });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
after(() => srv.close());

// A MetaMask-like wallet on Ethereum (chain 1) that does not know X Layer testnet yet: switching fails with 4902 until
// the chain is added. `declineFirst` makes it refuse the first switch, as a person tapping Cancel would.
async function walletPage({ declineFirst = false, balanceWei = 0n, hash = '#run', width = 390 } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 844 } });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  let bal = balanceWei;
  page.setBalance = (w) => { bal = w; };
  await page.route((u) => !/^(data|about):/.test(u.protocol) && u.hostname !== '127.0.0.1', (r) => r.abort());
  await page.route('https://testrpc.xlayer.tech/', async (r) => {
    const req = JSON.parse(r.request().postData());
    const one = (q) => ({ jsonrpc: '2.0', id: q.id, result: q.method === 'eth_getBalance' ? '0x' + bal.toString(16) : q.method === 'eth_getTransactionReceipt' ? { status: '0x1', logs: [] } : q.method === 'eth_blockNumber' ? '0x1' : null });
    await r.fulfill({ contentType: 'application/json', body: JSON.stringify(Array.isArray(req) ? req.map(one) : one(req)) });
  });
  await page.addInitScript(({ a, declineFirst }) => {
    const listeners = {};
    let chain = '0x1', known = new Set(['0x1']), declined = !declineFirst;
    window.walletCalls = [];
    window.ethereum = {
      isMetaMask: true,
      on: (ev, f) => { (listeners[ev] ||= []).push(f); },
      request: async ({ method, params }) => {
        window.walletCalls.push(method);
        if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [a];
        if (method === 'eth_chainId') return chain;
        if (method === 'wallet_switchEthereumChain') {
          if (!declined) { declined = true; throw Object.assign(new Error('User rejected the request.'), { code: 4001 }); }
          const want = params[0].chainId;
          if (!known.has(want)) throw Object.assign(new Error('Unrecognized chain ID'), { code: 4902 });
          chain = want; (listeners.chainChanged || []).forEach((f) => f(chain)); return null;
        }
        if (method === 'wallet_addEthereumChain') { known.add(params[0].chainId); chain = params[0].chainId; (listeners.chainChanged || []).forEach((f) => f(chain)); return null; }
        return null;
      },
    };
  }, { a: ADDR, declineFirst });
  await page.goto(`${base}/${hash}`);
  await page.waitForSelector('#walletBtn');
  await page.waitForTimeout(500); // wallets that don't announce themselves are picked up after 450 ms
  return page;
}
// Connect with the top-bar button and the chooser, MetaMask first in the list.
async function connect(page) {
  await page.click('#walletBtn');
  assert.match(await page.textContent('#walletSheet .wopt >> nth=0'), /MetaMask/);
  await page.click('#walletSheet button:has-text("MetaMask")');
}

test('e2e wallet: on the wrong network, Switch really switches the wallet (adding X Layer testnet), then Post opens', e2e, async () => {
  const page = await walletPage({ declineFirst: true, balanceWei: 10n ** 16n });
  await connect(page);
  await page.waitForSelector('#runSwitch', { state: 'attached' });
  assert.match(await page.textContent('#runWallet'), /Wrong network/);
  assert.match(await page.textContent('#walletBtn'), /Switch network/);
  assert.ok(await page.isDisabled('#runPost'), 'no posting from the wrong network');
  await page.click('#walletSwitch'); // the chooser offers the switch right away
  await page.waitForSelector('#runBal');
  assert.equal(await page.evaluate(() => window.ethereum.request({ method: 'eth_chainId' })), '0x7a0', 'the wallet is on X Layer testnet now');
  const calls = await page.evaluate(() => window.walletCalls);
  assert.ok(calls.includes('wallet_addEthereumChain'), 'it added the network the wallet lacked');
  assert.equal(await page.locator('#runSwitch').count(), 0);
  assert.ok(!(await page.isDisabled('#runPost')));
  // switching away in the wallet brings the button back
  await page.evaluate(() => window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x1' }] }));
  await page.waitForSelector('#runSwitch');
  assert.ok(await page.isDisabled('#runPost'));
  // and the top-bar button is then a one-tap switch
  await page.keyboard.press('Escape');
  await page.click('#walletBtn');
  await page.waitForSelector('#runBal');
  assert.match(await page.textContent('#walletBtn'), /0x1111…1111/);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('e2e wallet: connecting switches straight away when the wallet agrees', e2e, async () => {
  const page = await walletPage({ balanceWei: 10n ** 16n });
  await connect(page);
  await page.waitForSelector('#runBal');
  await page.waitForSelector('#walletSheet', { state: 'hidden' }); // nothing left to do there
  assert.equal(await page.locator('#runSwitch').count(), 0);
  assert.equal(await page.evaluate(() => window.ethereum.request({ method: 'eth_chainId' })), '0x7a0');
  await page.close();
});

test('e2e wallet: an empty wallet gets a Get test OKB button that fills it from the faucet', e2e, async () => {
  const page = await walletPage({ balanceWei: 0n });
  await connect(page);
  await page.waitForSelector('#walletFaucet'); // the chooser stays open with the faucet when the wallet is empty
  await page.keyboard.press('Escape');
  await page.waitForSelector('#runFaucet');
  assert.match(await page.textContent('#runBal'), /0\.0000 OKB/);
  page.setBalance(5n * 10n ** 15n);
  await page.click('#runFaucet');
  await page.waitForFunction(() => /arrived/.test(document.getElementById('runStatus').textContent));
  assert.deepEqual(asks, [ADDR]);
  await page.waitForFunction(() => /0\.0050 OKB/.test(document.getElementById('runBal').textContent));
  assert.equal(await page.locator('#runFaucet').count(), 0, 'no button once the wallet has test OKB');
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('e2e wallet: every page has the top-bar Connect wallet button, and one connection serves them all', e2e, async () => {
  for (const hash of ['', '#floor', '#certs', '#owner', '#board', '#replay', '#try', '#run']) {
    const page = await walletPage({ hash, balanceWei: 10n ** 16n, width: hash === '#floor' ? 1280 : 390 });
    assert.equal((await page.textContent('#walletBtn')).trim(), 'Connect wallet', hash);
    await connect(page);
    await page.waitForFunction(() => /0x1111…1111/.test(document.getElementById('walletBtn').textContent));
    assert.ok(await page.evaluate(() => document.getElementById('walletBtn').classList.contains('on')), `${hash}: shown as on the right network`);
    // the Run page uses the same connection: no second request to the wallet
    await page.evaluate(() => { location.hash = '#run'; });
    await page.waitForSelector('#runBal');
    assert.match(await page.textContent('#runWallet'), /MetaMask · 0x1111…1111/);
    assert.equal((await page.evaluate(() => window.walletCalls)).filter((m) => m === 'eth_requestAccounts').length, 1, hash);
    assert.deepEqual(page.errors, [], hash);
    await page.close();
  }
});

test('e2e wallet: a phone browser with no wallet gets MetaMask (remote) first, and links that open the page in the MetaMask and OKX apps', e2e, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
  const page = await ctx.newPage();
  await page.route((u) => u.hostname !== '127.0.0.1', (r) => r.abort());
  await page.goto(`${base}/#run`);
  await page.waitForTimeout(500);
  await page.click('#walletBtn');
  // MetaMask first, connecting to the app remotely; opening the page in MetaMask's own browser is the small fallback
  assert.match(await page.textContent('#walletSheet .wopt >> nth=0'), /MetaMask.*Opens MetaMask to approve, then come back here/);
  assert.equal(await page.getAttribute('#walletMMApp', 'href'), `https://metamask.app.link/dapp/${new URL(base).host}/#run`);
  const links = await page.locator('#walletSheet a.wopt').evaluateAll((as) => as.map((a) => [a.textContent, a.getAttribute('href')]));
  assert.equal(links.length, 1);
  assert.match(links[0][0], /OKX Wallet/);
  assert.match(links[0][1], /^https:\/\/www\.okx\.com\/download\?deeplink=okx/);
  assert.ok(decodeURIComponent(decodeURIComponent(links[0][1])).includes(`${base}/#run`));
  await ctx.close();
});

// MetaMask Connect, stubbed: the page imports it from jsdelivr (pinned) only when the chooser is opened with no MetaMask in
// the browser. The stub stands in for @metamask/connect-evm: connect() hands the page a link to the MetaMask app (phone) or a
// URI for a QR code (computer), then answers as window.MM says: approve (after `delay` ms), decline, or never.
const MM_CONNECT = 'https://cdn.jsdelivr.net/npm/@metamask/connect-evm@2.1.1/+esm';
const QR_LIB = 'https://cdn.jsdelivr.net/npm/@paulmillr/qr@0.2.1/+esm';
const STUB = `
export async function createEVMClient(o) {
  window.MM.created = o;
  const L = {}; let accounts = [], chain = '0x1', status = 'disconnected';
  const provider = {
    on: (e, f) => { (L[e] ||= []).push(f); },
    request: async ({ method, params }) => {
      window.MM.calls.push(method);
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return accounts;
      if (method === 'eth_chainId') return chain;
      if (method === 'wallet_switchEthereumChain') { o.mobile.preferredOpenLink('metamask://connect/mwp?switch'); chain = params[0].chainId; (L.chainChanged || []).forEach((f) => f(chain)); return null; }
      return null;
    },
  };
  return {
    get status() { return status; },
    getProvider: () => provider,
    disconnect: async () => { status = 'disconnected'; accounts = []; window.MM.disconnects++; },
    connect: (opts) => {
      window.MM.connects.push(opts);
      o.eventHandlers.displayUri('metamask://connect/mwp?p=test');
      o.mobile.preferredOpenLink('metamask://connect/mwp?p=test');
      const mode = window.MM.modes.shift() || 'approve';
      return new Promise((ok, no) => {
        if (mode === 'never') return;
        setTimeout(() => {
          if (mode === 'decline') return no(Object.assign(new Error('User rejected the request.'), { code: 4001 }));
          accounts = [window.MM.addr]; chain = window.MM.chain; status = 'connected';
          ok({ accounts, chainId: chain });
        }, window.MM.delay);
      });
    },
  };
}`;
async function phonePage({ modes = [], delay = 300, chain = '0x7a0', width = 390, ua = true, debug = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, ...(ua ? { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' } : {}) });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.sdkLoads = 0;
  await page.route((u) => !/^(data|about):/.test(u.protocol) && u.hostname !== '127.0.0.1', (r) => r.abort());
  await page.route(MM_CONNECT, (r) => { page.sdkLoads++; return r.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: STUB }); });
  await page.route(QR_LIB, (r) => r.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: 'export default (t, f) => `<svg id="qrStub" viewBox="0 0 10 10" data-for="${t}"><rect width="10" height="10"/></svg>`;' }));
  await page.route('https://testrpc.xlayer.tech/', async (r) => {
    const req = JSON.parse(r.request().postData());
    const one = (q) => ({ jsonrpc: '2.0', id: q.id, result: q.method === 'eth_getBalance' ? '0x' + (10n ** 16n).toString(16) : null });
    await r.fulfill({ contentType: 'application/json', body: JSON.stringify(Array.isArray(req) ? req.map(one) : one(req)) });
  });
  await page.addInitScript(({ modes, delay, chain, a }) => { window.MM = { modes, delay, chain, addr: a, calls: [], connects: [], disconnects: 0, opened: [] }; window.OC_LAUNCH = (l) => window.MM.opened.push(l); window.OC_WAIT_MS = 1500; }, { modes, delay, chain, a: ADDR });
  await page.goto(`${base}/${debug ? '?debug=1' : ''}#run`);
  await page.waitForTimeout(500);
  page.ctx = ctx;
  return page;
}
const SHOTS = process.env.WALLET_SHOTS;
const shot = async (page, name) => { if (SHOTS) await page.waitForTimeout(400), await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

test('e2e wallet: Safari on a phone, no wallet: MetaMask connects through the MetaMask app (MetaMask Connect) and lands in the top bar', e2e, async () => {
  const page = await phonePage({ delay: 1200, debug: true });
  assert.equal(page.sdkLoads, 0, 'not loaded with the page');
  await page.click('#walletBtn');
  await shot(page, '1-chooser');
  await page.click('#walletMM');
  await page.waitForSelector('#walletOpenApp');
  assert.match(await page.textContent('#walletTitle'), /Approve in MetaMask/);
  assert.match(await page.textContent('#walletBody'), /Come back to this tab/);
  assert.equal(await page.getAttribute('#walletOpenApp', 'href'), 'metamask://connect/mwp?p=test', 'a button to open the app, should Safari not');
  await shot(page, '2-connecting');
  await page.waitForFunction(() => /0x1111…1111/.test(document.getElementById('walletBtn').textContent));
  assert.equal(page.sdkLoads, 1);
  assert.deepEqual(await page.evaluate(() => window.MM.opened), ['metamask://connect/mwp?p=test'], 'the MetaMask app was opened with the link');
  const made = await page.evaluate(() => ({ c: window.MM.created, n: window.MM.connects }));
  assert.deepEqual(made.c.api.supportedNetworks, { '0x7a0': 'https://testrpc.xlayer.tech' }, 'only the page network, its public RPC, no API key');
  assert.equal(made.c.ui.headless, true);
  assert.equal(made.c.analytics.enabled, false);
  assert.deepEqual(made.n, [{ chainIds: ['0x7a0'] }]);
  assert.ok(await page.evaluate(() => document.getElementById('walletBtn').classList.contains('on')));
  await page.waitForSelector('#runBal');
  assert.match(await page.textContent('#runWallet'), /MetaMask · 0x1111…1111/);
  assert.equal(await page.isDisabled('#runPost'), false, 'ready to post through the same provider');
  // debug.js logs the remote provider's requests like any injected wallet's
  const logged = await page.evaluate(() => window.OverclockDebug.events.filter((e) => e.type === 'wallet' && e.wallet === 'MetaMask Connect').map((e) => e.method || e.phase));
  for (const x of ['load', 'loaded', 'open-app', 'connected', 'eth_chainId']) assert.ok(logged.includes(x), `logged ${x}: ${logged}`);
  assert.ok(!JSON.stringify(await page.evaluate(() => window.OverclockDebug.events)).includes('mwp?p='), 'never the link with the session key');
  // a reload (Safari may drop the tab while MetaMask is open) picks the session up again without asking
  assert.equal(await page.evaluate(() => localStorage.getItem('oc:wallet:via')), 'remote');
  assert.deepEqual(page.errors, []);
  await page.ctx.close();
});

test('e2e wallet: MetaMask Connect on a phone: wrong network waits for a tap to switch; declining and never answering both offer Try again', e2e, async () => {
  const page = await phonePage({ modes: ['decline', 'approve'], chain: '0x1' });
  await page.click('#walletBtn');
  await page.click('#walletMM');
  await page.waitForSelector('#walletRetry');
  assert.match(await page.textContent('#walletTitle'), /You declined it in MetaMask/);
  await shot(page, '3-declined');
  await page.click('#walletRetry');
  await page.waitForFunction(() => /Switch/.test(document.getElementById('walletBtn').textContent));
  assert.ok(!(await page.evaluate(() => window.MM.calls)).includes('wallet_switchEthereumChain'), 'no second trip to the app without a tap');
  await page.click('#walletSwitch');
  await page.waitForFunction(() => document.getElementById('walletBtn').classList.contains('on'));
  assert.equal((await page.evaluate(() => window.MM.opened)).at(-1), 'metamask://connect/mwp?switch', 'the switch went to the app too');
  // Disconnect ends the remote session too
  await page.keyboard.press('Escape');
  await page.click('#walletBtn');
  await page.click('#walletOff');
  assert.ok((await page.evaluate(() => window.MM.disconnects)) >= 2);
  assert.equal(await page.evaluate(() => localStorage.getItem('oc:wallet:via')), null);
  // never coming back from the app: after the wait (2 minutes; 1.5 s here) it says so and offers Try again
  await page.evaluate(() => { window.MM.modes.push('never', 'never'); });
  await page.click('#walletMM');
  await page.waitForSelector('#walletRetry');
  assert.match(await page.textContent('#walletTitle'), /MetaMask did not answer/);
  assert.match(await page.textContent('#walletBody'), /come back to this tab and try again/);
  await shot(page, '5-timeout');
  // and Cancel goes back to the list at any time
  await page.click('#walletRetry');
  await page.waitForSelector('#walletCancel');
  await page.click('#walletCancel');
  assert.match(await page.textContent('#walletTitle'), /Connect a wallet/);
  assert.deepEqual(page.errors, []);
  await page.ctx.close();
});

test('e2e wallet: a computer without the MetaMask extension gets a QR code for the MetaMask app', e2e, async () => {
  const page = await phonePage({ width: 1280, ua: false, delay: 60000 });
  await page.click('#walletBtn');
  assert.match(await page.textContent('#walletMM'), /Scan a QR code with the MetaMask app/);
  assert.equal(await page.getAttribute('#walletMMGet', 'href'), 'https://metamask.io/download/');
  await page.click('#walletMM');
  await page.waitForSelector('#qrStub');
  assert.equal(await page.getAttribute('#qrStub', 'data-for'), 'metamask://connect/mwp?p=test');
  assert.match(await page.textContent('#walletTitle'), /Scan with MetaMask/);
  await shot(page, '4-qr-desktop');
  await page.evaluate(() => document.querySelector('.lang [data-lang=zh]').click()); // the chooser covers the switch; the words follow the language
  assert.match(await page.textContent('#walletTitle'), /用 MetaMask 扫码/);
  assert.deepEqual(page.errors, []);
  await page.ctx.close();
});

// Once connected, the page stops asking: no connect prompt on home or Run, only the top-bar pill. It follows disconnect too.
test('e2e wallet: connected, home and Run show no connect prompts; the Run card is one compact line and the Post button', e2e, async () => {
  const page = await walletPage({ hash: '', balanceWei: 10n ** 16n });
  assert.equal((await page.textContent('#heroRun')).trim(), 'Connect wallet & run a job');
  assert.ok(await page.isVisible('#heroHint'));
  await connect(page);
  await page.waitForFunction(() => document.getElementById('walletBtn').classList.contains('on'));
  await page.keyboard.press('Escape');
  const prompts = () => page.evaluate(() => [...document.querySelectorAll('main:not([hidden]) :is(button, a)')].filter((e) => e.offsetParent && /connect/i.test(e.textContent)).map((e) => e.textContent.trim()));
  assert.equal((await page.textContent('#heroRun')).trim(), 'Run a job');
  assert.ok(!(await page.isVisible('#heroHint')), 'no "Watching needs no wallet." once connected');
  assert.deepEqual(await prompts(), [], 'home');
  await page.evaluate(() => { location.hash = '#run'; });
  await page.waitForSelector('#runBal');
  assert.deepEqual(await prompts(), [], 'run');
  assert.equal((await page.textContent('#runPostH')).trim(), '2 · Post it');
  assert.match((await page.textContent('#runWallet .wline')).replace(/\s+/g, ' '), /MetaMask · 0x1111…1111 · X Layer testnet · 0\.0100 OKB/);
  assert.equal(await page.locator('#runWallet button').count(), 0);
  assert.ok(await page.isVisible('#runPost') && !(await page.isDisabled('#runPost')));
  assert.match(await page.textContent('#runFacts'), /Fee0\.0001 OKB[\s\S]*Challenge window/);
  // the owner lookup drops its "connecting only reads" note
  await page.evaluate(() => { location.hash = '#owner'; });
  assert.deepEqual(await prompts(), [], 'owner');
  // disconnecting brings the prompts back, live
  await page.click('#walletBtn');
  await page.click('#walletOff');
  await page.evaluate(() => { location.hash = '#run'; });
  await page.waitForSelector('#runConnect');
  assert.equal((await page.textContent('#runPostH')).trim(), '2 · Connect a wallet and post it');
  assert.ok(await page.isHidden('#runPost'));
  assert.equal((await page.textContent('#heroRun')).trim(), 'Connect wallet & run a job');
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('e2e wallet: the job tracker draws every stage: ring, machine, copy and timeline', e2e, async () => {
  const page = await walletPage({ balanceWei: 10n ** 16n });
  await connect(page);
  await page.waitForSelector('#runBal');
  await page.keyboard.press('Escape');
  const want = {
    wallet: [/Approve in your wallet/, ['now', '', '', '', '']],
    mining: [/Posting to X Layer/, ['now', '', '', '', '']],
    running: [/An operator is running it/, ['done', 'now', '', '', '']],
    window: [/^1:4\d$/, ['done', 'done', 'now', '', '']],
    dispute: [/Narrowing it down to one gate/, ['done', 'done', 'now', '', '']],
    closed: [/Window closed/, ['done', 'done', 'now', '', '']],
    final: [/Final on X Layer/, ['done', 'done', 'done', 'now', '']],
    checked: [/Matches bit for bit/, ['done', 'done', 'done', 'done', 'done']],
    cancelled: [/Your fee is back/, ['done', 'done', 'now', '', '']],
  };
  for (const [stage, [title, steps]] of Object.entries(want)) {
    assert.equal(await page.evaluate((s) => window.OCRunTrack(s), stage), stage === 'checked' ? 'checked' : stage);
    assert.equal(await page.getAttribute('#runStage', 'data-stage'), stage);
    assert.match((await page.textContent('#stageTitle')).trim(), title, stage);
    assert.deepEqual(await page.evaluate(() => ['posted', 'claimed', 'window', 'finalized', 'checked'].map((s) => document.getElementById('st-' + s).className)), steps, stage);
    assert.equal(await page.locator('#runMachine i').count(), 64);
    assert.ok(await page.isVisible('#runTrack') && await page.isHidden('#runPostCard'), `${stage}: the tracker takes the Post card's place`);
  }
  // the glider is in the ring, and the dispute frame went away with the dispute
  assert.equal(await page.locator('#runMachine i.on').count(), 5);
  assert.equal(await page.locator('.bisect').count(), 0);
  // running replays the board: it changes over time
  await page.evaluate(() => window.OCRunTrack('running'));
  const a = await page.evaluate(() => [...document.querySelectorAll('#runMachine i')].map((i) => +i.classList.contains('on')).join(''));
  await page.waitForTimeout(700);
  const b = await page.evaluate(() => [...document.querySelectorAll('#runMachine i')].map((i) => +i.classList.contains('on')).join(''));
  assert.notEqual(a, b, 'the board moves while the operator runs it');
  assert.match(await page.textContent('#stageMeta'), /Generation \d+ of 40, replayed in this page/);
  // the words follow the language, and Post another brings the Post card back
  await page.evaluate(() => document.querySelector('.lang [data-lang=zh]').click());
  await page.evaluate(() => window.OCRunTrack('checked'));
  assert.match(await page.textContent('#stageTitle'), /逐位一致/);
  await page.evaluate(() => document.querySelector('.lang [data-lang=en]').click());
  await page.click('#runAgain');
  assert.ok(await page.isVisible('#runPost') && await page.isHidden('#runTrack'));
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('e2e wallet: with reduced motion the tracker draws still frames', e2e, async () => {
  const page = await walletPage({ balanceWei: 10n ** 16n });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await connect(page);
  await page.waitForSelector('#runBal');
  await page.evaluate(() => window.OCRunTrack('running'));
  const a = await page.evaluate(() => document.getElementById('runMachine').innerHTML);
  await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => document.getElementById('runMachine').innerHTML), a);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.ring .rspin')).animationName), 'none');
  await page.close();
});

// Task: the wallet prompt comes up faster. The page works out the postJob transaction's gas and fees as soon as a job is
// chosen and a wallet is connected, and hands them over with the transaction, so the wallet (MetaMask Connect on a phone
// especially) skips its own estimate; and the tap sends eth_sendTransaction before awaiting anything else.
test('e2e wallet: Post hands the wallet a precomputed gas limit and EIP-1559 fees, and asks nothing before eth_sendTransaction', e2e, async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [], estimates = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route((u) => !/^(data|about):/.test(u.protocol) && u.hostname !== '127.0.0.1', (r) => r.abort());
  await page.route('https://testrpc.xlayer.tech/', async (r) => {
    const q = JSON.parse(r.request().postData());
    if (q.method === 'eth_estimateGas') estimates.push(q.params[0]);
    const result = {
      eth_estimateGas: '0x30d40', // 200,000
      eth_getBlockByNumber: { number: '0x10', timestamp: '0x6b1064df', baseFeePerGas: '0x1312d00' }, // 0.02 gwei, as on X Layer
      eth_maxPriorityFeePerGas: '0x1',
      eth_getBalance: '0x2386f26fc10000',
      eth_call: '0x' + '0'.repeat(64),
      eth_getTransactionReceipt: null,
    }[q.method] ?? null;
    await r.fulfill({ contentType: 'application/json', body: JSON.stringify({ jsonrpc: '2.0', id: q.id, result }) });
  });
  await page.addInitScript((a) => {
    window.walletCalls = []; window.sent = null;
    window.ethereum = {
      isMetaMask: true, on() {},
      request: async ({ method, params }) => {
        window.walletCalls.push(method);
        if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [a];
        if (method === 'eth_chainId') return '0x7a0';
        if (method === 'eth_sendTransaction') { window.sent = params[0]; throw Object.assign(new Error('User rejected the request.'), { code: 4001 }); }
        return null;
      },
    };
  }, ADDR);
  await page.goto(`${base}/#run`);
  await page.waitForTimeout(500);
  await connect(page);
  await page.waitForSelector('#runBal');
  await page.keyboard.press('Escape');
  // worked out in the background, for the job on screen
  for (let i = 0; i < 40 && !estimates.length; i++) await page.waitForTimeout(100);
  assert.ok(estimates.length >= 1, 'the gas was estimated before the tap');
  assert.equal(estimates.at(-1).from.toLowerCase(), ADDR);
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => window.walletCalls.length);
  await page.click('#runPost');
  await page.waitForFunction(() => window.sent);
  const tx = await page.evaluate(() => window.sent);
  assert.equal(tx.gas, '0x' + (200000n * 13n / 10n + 10000n).toString(16), 'gas limit: the estimate plus 30% and 10,000');
  assert.equal(tx.maxPriorityFeePerGas, '0x' + (1000000n).toString(16));
  assert.equal(tx.maxFeePerGas, '0x' + (2n * 0x1312d00n + 1000000n).toString(16));
  assert.equal(tx.chainId, '0x7a0');
  assert.equal(tx.nonce, undefined, 'the wallet keeps choosing the nonce');
  assert.deepEqual((await page.evaluate(() => window.walletCalls)).slice(before), ['eth_sendTransaction'], 'nothing is asked of the wallet before the transaction');
  // a fee changed since the estimate: the stale numbers are not used, the wallet estimates instead
  // (declining sent the page back to the Post button)
  assert.ok(await page.isVisible('#runPost'));
  await page.evaluate(() => { window.sent = null; });
  await page.fill('#runFee', '0.0002');
  await page.evaluate(() => { const r = document.getElementById('runFee'); r.dispatchEvent(new Event('input')); });
  await page.route('https://testrpc.xlayer.tech/', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'down' } }) }));
  await page.waitForTimeout(600);
  await page.click('#runPost');
  await page.waitForFunction(() => window.sent);
  const t2 = await page.evaluate(() => window.sent);
  assert.equal(t2.gas, undefined, 'no precomputed gas: the wallet works it out, as before');
  assert.equal(t2.value, '0x' + (200000000000000n).toString(16));
  assert.deepEqual(errors, []);
  await page.close();
});
