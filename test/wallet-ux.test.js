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
    assert.match(await page.textContent('#runWallet'), /MetaMask connected/);
    assert.equal((await page.evaluate(() => window.walletCalls)).filter((m) => m === 'eth_requestAccounts').length, 1, hash);
    assert.deepEqual(page.errors, [], hash);
    await page.close();
  }
});

test('e2e wallet: a phone browser with no wallet gets links that open the page in the MetaMask and OKX apps', e2e, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
  const page = await ctx.newPage();
  await page.route((u) => u.hostname !== '127.0.0.1', (r) => r.abort());
  await page.goto(`${base}/#run`);
  await page.waitForTimeout(500);
  await page.click('#walletBtn');
  const links = await page.locator('#walletSheet a.wopt').evaluateAll((as) => as.map((a) => [a.textContent, a.getAttribute('href')]));
  assert.equal(links.length, 2);
  assert.match(links[0][0], /MetaMask/);
  assert.equal(links[0][1], `https://metamask.app.link/dapp/${new URL(base).host}/#run`);
  assert.match(links[1][0], /OKX Wallet/);
  assert.match(links[1][1], /^https:\/\/www\.okx\.com\/download\?deeplink=okx/);
  assert.ok(decodeURIComponent(decodeURIComponent(links[1][1])).includes(`${base}/#run`));
  await ctx.close();
});
