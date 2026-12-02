// The phone debug log: web/debug.js in the built page and scripts/debug-server.js, which saves it to logs/.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { server, logFile } from '../scripts/debug-server.js';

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

const srv = server({ quiet: true });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
after(() => srv.close());

test('debug: the built page carries the debug log, inlined', () => {
  const html = readFileSync('web/overclock.html', 'utf8');
  assert.ok(html.includes('window.OverclockDebug'));
  assert.ok(!html.includes('<script src="debug.js">'));
});

test('debug-server: serves the site and refuses paths outside web/', async () => {
  const r = await fetch(`${base}/`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.equal((await fetch(`${base}/..%2Fpackage.json`)).status, 404);
  assert.equal((await fetch(`${base}/__log`, { method: 'POST', body: 'not json' })).status, 400);
});

test('e2e debug: off without ?debug=1, nothing sent and no button', e2e, async () => {
  const page = await browser.newPage();
  const posts = [];
  page.on('request', (r) => { if (r.url().endsWith('/__log')) posts.push(r); });
  await page.goto(`${base}/#floor`);
  await page.click('a[href="#certs"]');
  await page.waitForTimeout(2600);
  assert.equal(await page.evaluate(() => window.OverclockDebug), null);
  assert.equal(await page.locator('#dbgBtn').count(), 0);
  assert.equal(posts.length, 0);
  await page.close();
});

test('e2e debug: with ?debug=1, taps, scrolls, page changes and errors reach logs/', e2e, async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(`${base}/?debug=1#floor`);
  const session = await page.evaluate(() => window.OverclockDebug.session);
  await page.click('#menuBtn'); // on a phone the pages are in the menu
  await page.click('#navMenu a[href="#certs"]');
  await page.mouse.wheel(0, 1500);
  await page.waitForTimeout(700);
  await page.evaluate(() => setTimeout(() => { throw new Error('boom from the test'); }));
  await page.waitForTimeout(2600);
  const file = logFile(session, new Date().toISOString());
  after(() => rmSync(file, { force: true }));
  assert.ok(existsSync(file), 'the session log was written');
  const events = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const types = new Set(events.map((e) => e.type));
  for (const t of ['start', 'tap', 'route', 'scroll', 'error']) assert.ok(types.has(t), `logged a ${t}`);
  assert.equal(events.find((e) => e.type === 'tap' && e.el.href).el.href, '#certs');
  assert.match(events.find((e) => e.type === 'error').msg, /boom from the test/);
  // the button shows the count and opens the panel; Turn off stops it
  await page.click('#dbgBtn');
  assert.match(await page.locator('#dbgPanel').textContent(), /saving to the laptop/);
  await page.click('#dbgPanel button:text-is("Turn off")');
  await page.waitForLoadState();
  assert.equal(await page.evaluate(() => window.OverclockDebug), null);
  await page.close();
});
