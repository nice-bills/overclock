// The two live X Layer testnet shots, against the laptop's debug server (the site + a test-OKB faucet) and its operator.
//   s05  phone: a fresh burner wallet (made here, never saved) gets test OKB from the faucet, posts a Game of Life job,
//        and the tracker runs claimed → 2-minute window (fast-forwarded, with a real-time clock) → final → checked.
//   s06  desktop: Catch a cheat (the page's own throwaway key, no wallet): wrong cell, Challenge, narrowing, slashed.
// The burner is an EIP-1193 provider injected into the page; each request is answered here by an ethers Wallet on the
// public testnet RPC. FILM_PROBE=1 stops before anything costs test OKB and saves screenshots instead.
import { Wallet, JsonRpcProvider, toBeHex } from 'ethers';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { shot, OUT } from './lib.mjs';

const PROBE = !!process.env.FILM_PROBE;
const slotMs = (s) => (s.row.end - s.row.start) * 1000;
const cap = (s, i) => s.caption(s.row.captions[i]);
const stageIs = (page, re, timeout) => page.waitForFunction((src) => new RegExp(src).test(document.getElementById('runStage')?.dataset.stage || ''), re.source, { timeout, polling: 250 });

async function injectBurner(s, TESTRPC) {
  const provider = new JsonRpcProvider(TESTRPC, 1952, { staticNetwork: true });
  const burner = Wallet.createRandom().connect(provider);
  const asks = [];
  await s.page.exposeFunction('__filmWallet', async (method, params) => {
    asks.push(method);
    switch (method) {
      case 'eth_requestAccounts': case 'eth_accounts': return [burner.address];
      case 'eth_chainId': return toBeHex(1952);
      case 'net_version': return '1952';
      case 'wallet_switchEthereumChain': case 'wallet_addEthereumChain': return null;
      case 'eth_sendTransaction': {
        const t = params[0];
        const tx = await burner.sendTransaction({ to: t.to, data: t.data, value: t.value ? BigInt(t.value) : 0n, gasLimit: t.gas ? BigInt(t.gas) : undefined });
        return tx.hash;
      }
      default: return provider.send(method, params || []);
    }
  });
  await s.ctx.addInitScript(() => {
    // the debug server's log button is for testing, not for the film
    const hide = () => { if (!document.head) return; const st = document.createElement('style'); st.textContent = '#dbgBtn,#dbgPanel{display:none!important}'; document.head.appendChild(st); };
    document.readyState === 'loading' ? addEventListener('DOMContentLoaded', hide) : hide();
    window.ethereum = {
      isMetaMask: true,
      on() {}, removeListener() {},
      request: async ({ method, params }) => {
        // the wallet's "approve" moment, for the film: a short pause like a real tap in MetaMask
        if (method === 'eth_sendTransaction' || method === 'eth_requestAccounts') await new Promise((r) => setTimeout(r, 900));
        return window.__filmWallet(method, params || []);
      },
    };
  });
  return { burner, provider, asks };
}

export async function runJob(b, { BASE, TESTRPC }) {
  const s = await shot('s05', { b });
  const { burner, provider } = await injectBurner(s, TESTRPC);
  const { page } = s;
  const pdir = join(OUT, '.probe'); mkdirSync(pdir, { recursive: true });
  const snap = (n) => PROBE && page.screenshot({ path: join(pdir, `s05-${n}.png`) });
  const base = new URL(BASE);
  base.hash = '#run';
  await page.goto(base.href, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForSelector('#runPostCard', { timeout: 60_000 });
  // off camera: connect the burner and fill it from the faucet next to the page, so the shot starts ready to post
  await page.click('#walletBtn');
  await page.waitForTimeout(400); await snap('1-chooser');
  await page.locator('.wopt', { hasText: 'MetaMask' }).first().click();
  await page.waitForFunction(() => /0x[0-9a-f]{4}…/i.test(document.getElementById('walletBtn').textContent), null, { timeout: 30_000 });
  await page.waitForTimeout(800); await snap('2-connected');
  if (PROBE) { console.log('s05 probe: burner', burner.address, 'connected; stopping before the faucet'); await s.ctx.close(); return null; }
  const r = await page.evaluate(async (address) => (await fetch('/__faucet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address }) })).json(), burner.address);
  if (!r.ok) throw new Error(`faucet: ${JSON.stringify(r)}`);
  await provider.waitForTransaction(r.hash, 1, 120_000);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => { const b = document.getElementById('runPost'); return b && !b.disabled && b.offsetParent; }, null, { timeout: 60_000 });
  await page.evaluate(() => { document.querySelectorAll('[data-close]').forEach((e) => e.click()); });
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForTimeout(800);

  // on camera
  await s.start();
  cap(s, 0);
  await s.hold(600);
  await s.scrollTo('#runPattern', 1200, 0.25);
  await s.hold(500);
  await s.scrollTo('#runPost', 1100, 0.55);
  await s.hold(700);
  await s.tap('#runPost');
  // posting, then the operator running it off-chain and claiming: fast, with the real-time clock on screen
  // (the page's stages: prep, wallet, mining, running, window, final, checked)
  s.speed(8);
  await stageIs(page, /mining|running|window/, 90_000).catch(() => {});
  await s.scrollTo('#runTrack', 900, 0.08);
  await stageIs(page, /window|final|checked/, 240_000);
  s.speed(1);
  cap(s, 1);
  await s.hold(2500);
  cap(s, 2);
  s.speed(8);
  await page.waitForFunction(() => /final|checked/.test(document.getElementById('runStage').dataset.stage), null, { timeout: 300_000, polling: 250 });
  s.speed(1);
  await stageIs(page, /checked/, 60_000).catch(() => {});
  cap(s, 3);
  await s.hold(3500);
  console.log('s05: job', await page.evaluate(() => location.hash), 'burner', burner.address);
  return s.finish();
}

export async function catchCheat(b, { BASE }) {
  const s = await shot('s06', { b, zoom: 1.25 });
  const { page } = s;
  const base = new URL(BASE);
  base.hash = '#run';
  await page.goto(base.href, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForSelector('#runCheat', { state: 'visible', timeout: 60_000 });
  await page.fill('#runGens', '12'); // 12 generations: 54,552 steps, four rounds of 16
  await page.locator('#runCheatRow').evaluate((e) => scrollTo(0, e.getBoundingClientRect().top + scrollY - innerHeight * 0.45));
  await page.waitForTimeout(600);
  if (PROBE) { await page.screenshot({ path: join(OUT, '.probe', 's06-cta.png') }); console.log('s06 probe: ready to post'); await s.ctx.close(); return null; }

  await s.start();
  await s.hold(500);
  await s.click('#runCheat');
  s.speed(8);
  await stageIs(page, /lie/, 240_000);
  s.speed(1);
  await page.locator('#runTrack').evaluate((e) => e.scrollIntoView({ block: 'start' }));
  await s.scrollTo('#runTrack', 700, 0.04);
  cap(s, 0);
  const cell = page.locator('#runMachine i.x, #runMachine i.xo').first();
  if (await cell.count()) await s.move(await cell.boundingBox().then((x) => ({ x: x.x + x.width / 2, y: x.y + x.height / 2 })), 1000);
  await s.hold(2200);
  await s.click('#runChallenge');
  cap(s, 1);
  s.speed(6);
  await page.waitForFunction(() => /→ 4,096/.test(document.getElementById('cd-narrow')?.textContent || ''), null, { timeout: 240_000, polling: 250 });
  cap(s, 2);
  await page.waitForFunction(() => document.getElementById('runStage').dataset.stage === 'caught', null, { timeout: 400_000, polling: 250 });
  s.speed(1);
  cap(s, 3);
  await s.hold(4500);
  const title = await page.textContent('#stageTitle');
  console.log('s06:', title.trim(), '·', (await page.textContent('#cd-narrow')).trim(), '·', await page.evaluate(() => location.hash));
  return s.finish();
}
