// The Run page with a wallet on the wrong network, and with an empty wallet: the Switch button really switches the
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
async function walletPage({ declineFirst = false, balanceWei = 0n } = {}) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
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
  await page.goto(`${base}/#run`);
  await page.waitForSelector('#runWallet button');
  return page;
}

test('e2e wallet: on the wrong network, Switch really switches the wallet (adding X Layer testnet), then Post opens', e2e, async () => {
  const page = await walletPage({ declineFirst: true, balanceWei: 10n ** 16n });
  await page.click('#runWallet button:has-text("MetaMask")');
  await page.waitForSelector('#runSwitch');
  assert.match(await page.textContent('#runWallet'), /Wrong network/);
  assert.ok(await page.isDisabled('#runPost'), 'no posting from the wrong network');
  await page.click('#runSwitch');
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
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('e2e wallet: connecting switches straight away when the wallet agrees', e2e, async () => {
  const page = await walletPage({ balanceWei: 10n ** 16n });
  await page.click('#runWallet button:has-text("MetaMask")');
  await page.waitForSelector('#runBal');
  assert.equal(await page.locator('#runSwitch').count(), 0);
  assert.equal(await page.evaluate(() => window.ethereum.request({ method: 'eth_chainId' })), '0x7a0');
  await page.close();
});

test('e2e wallet: an empty wallet gets a Get test OKB button that fills it from the faucet', e2e, async () => {
  const page = await walletPage({ balanceWei: 0n });
  await page.click('#runWallet button:has-text("MetaMask")');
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
