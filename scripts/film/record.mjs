// Record the film's shots to docs/media/shots/<id>.mp4 (1920x1080, 30 fps).
//
//   node scripts/film/record.mjs                       every shot but the live ones
//   node scripts/film/record.mjs s01 s03               just these
//   FILM_LIVE=1 node scripts/film/record.mjs s05       a live X Layer testnet shot (s05, s06)
//
// s05 and s06 run live on X Layer testnet through the laptop's debug server (FILM_BASE, default
// http://localhost:53317/?debug=1: the site, plus a faucet for test OKB) and its operator (`oc-operator`, demo liar on).
// s05 posts from a fresh burner wallet made here and funded from that faucet; s06 uses the page's own throwaway key.
// No key is read from disk. Everything else reads public pages and RPC only.
import { shot, browser, cardUrl } from './lib.mjs';
import { SHOTS } from './shots.mjs';
import { testnetProof, mainnet } from './chain-data.mjs';

const SITE = process.env.FILM_SITE || 'https://overclock-board.onrender.com/';
const BASE = process.env.FILM_BASE || 'http://localhost:53317/?debug=1';
// s12/s13 film the front page as built on this branch (`node scripts/debug-server.js`, no key needed): the MCP hero
// reaches the live site only when it is deployed. Point FILM_FRONT at the live site once it is.
const FRONT = process.env.FILM_FRONT || 'http://localhost:53317/';
const TESTRPC = 'https://testrpc.xlayer.tech';
const ZOOM = 1.25; // the live site at 125%, as a judge would see it on a laptop
const cap = (s, i) => s.caption(s.row.captions[i]);
const slotMs = (s) => (s.row.end - s.row.start) * 1000;

// a card: start its animation, put each caption up at its time, hold to the end of the slot
async function card(b, id, name, data, at = SHOTS.find((r) => r.id === id).at || []) {
  const s = await shot(id, { b });
  await s.page.goto(cardUrl(name, data));
  await s.page.evaluate(() => document.fonts.ready);
  await s.page.waitForTimeout(300);
  await s.start();
  await s.page.evaluate(() => window.go());
  const t0 = Date.now();
  for (let i = 0; i < at.length; i++) { await s.hold(Math.max(0, at[i] - (Date.now() - t0))); cap(s, i); }
  await s.hold(Math.max(0, slotMs(s) - (Date.now() - t0)));
  return s.finish();
}

async function site(b, id, path) {
  const s = await shot(id, { b, zoom: ZOOM });
  await s.page.goto(new URL(path, SITE).href, { waitUntil: 'networkidle', timeout: 90_000 }).catch(() => {});
  await s.page.evaluate(() => document.fonts.ready);
  await s.page.waitForTimeout(1500);
  return s;
}

// the front page at 150%, so the headline, the agent logos and the connect card fill the frame
async function front(b, id) {
  const s = await shot(id, { b, zoom: 1.5 });
  await s.ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(FRONT).origin });
  await s.page.goto(FRONT, { waitUntil: 'networkidle', timeout: 90_000 }).catch(() => {});
  await s.page.evaluate(() => document.fonts.ready);
  // the hero rises in, and the proof row fills from the chain: wait for both, so the first frame is the finished page
  await s.page.waitForFunction(() => /\d/.test(document.getElementById('cFail')?.textContent || ''), null, { timeout: 60_000 }).catch(() => {});
  await s.page.waitForTimeout(2500);
  return s;
}
const mid = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

const RUN = {
  async s12(b) { // the hero: the headline, then the cursor along the agent logos
    const s = await front(b, 's12');
    const logos = s.page.locator('.works .logos li:not(.any)');
    const first = mid(await logos.first().boundingBox()), last = mid(await logos.nth(3).boundingBox());
    await s.page.mouse.move(first.x - 40, first.y + 90);
    await s.start();
    cap(s, 0);
    await s.hold(900);
    await s.move(first, 700);
    await s.move(last, 1300);
    await s.hold(Math.max(0, s.row.at[1] - s.t() * 1000));
    cap(s, 1);
    await s.move({ x: last.x + 40, y: last.y - 330 }, 1100);
    await s.hold(Math.max(0, slotMs(s) - s.t() * 1000));
    return s.finish();
  },

  async s13(b) { // the connect card: pick Claude Code, copy
    const s = await front(b, 's13');
    const last = mid(await s.page.locator('.works .logos li:not(.any)').nth(3).boundingBox());
    await s.page.mouse.move(last.x + 40, last.y - 330);
    await s.start();
    cap(s, 0);
    await s.hold(500);
    await s.click('#connect [data-client="claudecode"]', { ms: 900 });
    await s.hold(1300);
    await s.click('#connect .copy.wide', { ms: 800 });
    await s.hold(Math.max(0, s.row.at[1] - s.t() * 1000));
    cap(s, 1);
    await s.move({ x: 700, y: 330 }, 1200);
    await s.hold(Math.max(0, slotMs(s) - s.t() * 1000));
    return s.finish();
  },


  async s01(b) { return card(b, 's01', 'hook', {}); },
  async s02(b) { return card(b, 's02', 'count', {}); },
  async s04(b) { return card(b, 's04', 'gas', {}); },
  async s07(b) { return card(b, 's07', 'chain', await testnetProof()); },
  async s08(b) { return card(b, 's08', 'chain', await mainnet()); },
  async s11(b) { return card(b, 's11', 'end', {}); },
  async s14(b) { return card(b, 's14', 'diff', {}); },

  async s03(b) { // The Floor: from the legend down through the machines and the miners
    const s = await site(b, 's03', '#floor');
    await s.page.evaluate(() => { const l = [...document.querySelectorAll('#floor h2, #floor h3')].find((e) => /Machines/.test(e.textContent)); scrollTo(0, (l?.getBoundingClientRect().top || 400) + scrollY - 140); });
    await s.page.waitForTimeout(500);
    await s.start();
    cap(s, 0);
    await s.move({ x: 700, y: 300 }, 800);
    await s.scrollTo(await s.page.evaluate(() => scrollY + innerHeight * 0.4), 2000);
    await s.hold(Math.max(0, s.row.at[1] - s.t() * 1000));
    cap(s, 1);
    await s.move({ x: 980, y: 420 }, 900);
    await s.hold(Math.max(0, slotMs(s) - s.t() * 1000));
    return s.finish();
  },

  async s09(b) { // the Certificates page, then miner #4890's page and its on-chain record
    const s = await site(b, 's09', '#certs');
    await s.start();
    await s.move({ x: 760, y: 360 }, 900);
    await s.scrollTo(await s.page.evaluate(() => innerHeight * 0.55), 2200);
    await s.hold(800);
    await s.page.evaluate(() => { location.hash = '#c/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6/4890'; });
    await s.page.waitForTimeout(1200);
    cap(s, 0);
    await s.move({ x: 520, y: 330 }, 900);
    await s.hold(3500);
    cap(s, 1);
    const rec = s.page.locator('#circuit a, #circuit button').filter({ hasText: /On-chain record/ }).first();
    if (await rec.count()) {
      await s.move(await rec.boundingBox().then((x) => ({ x: x.x + x.width / 2, y: x.y + x.height / 2 })), 800);
      await s.page.mouse.down(); await s.page.waitForTimeout(90); await s.page.mouse.up();
      await s.page.waitForTimeout(400);
      // the record opens on OKLink in a new tab or a panel here; stay on this page either way
      for (const p of s.ctx.pages().slice(1)) await p.close();
    }
    await s.hold(Math.max(0, slotMs(s) - s.t() * 1000));
    return s.finish();
  },

  async s10(b) { // owner lookup: a holder of #4890's group (docs/fabx-findings.md, class A row)
    const s = await site(b, 's10', '#owner');
    await s.start();
    cap(s, 0);
    const input = s.page.locator('#owner input').first();
    await s.click('#owner input');
    await input.pressSequentially('0x72404fd83e6cad26d3a4c56b93a34679e5273ecd', { delay: 25 });
    await s.page.keyboard.press('Enter');
    await s.hold(1200);
    const res = s.page.locator('#owner h2, #owner h3').filter({ hasText: /Your circuits/ }).first();
    if (await res.count()) await s.scrollTo('#owner :is(h2,h3):text("Your circuits")', 1400, 0.3).catch(() => {});
    await s.move({ x: 700, y: 420 }, 900);
    await s.hold(Math.max(0, slotMs(s) - s.t() * 1000));
    return s.finish();
  },

  s05: async (b) => (await import('./live.mjs')).runJob(b, { BASE, TESTRPC }),
  s06: async (b) => (await import('./live.mjs')).catchCheat(b, { BASE }),
};

// s05 and s06 spend test OKB and take minutes: they run only with FILM_LIVE=1, so a plain run never overwrites a good live take.
const LIVE = new Set(['s05', 's06']);
const want = process.argv.slice(2).filter((a) => /^s\d\d$/.test(a));
let ids = want.length ? want : SHOTS.map((s) => s.id);
if (!process.env.FILM_LIVE) {
  const skip = ids.filter((id) => LIVE.has(id));
  if (skip.length) console.log(`skipping live testnet shots ${skip.join(', ')} (set FILM_LIVE=1 to record them)`);
  ids = ids.filter((id) => !LIVE.has(id));
}
const b = await browser();
const failed = [];
for (const id of ids) {
  try { await RUN[id](b); } catch (e) { failed.push(id); console.error(`${id}: FAILED: ${e.stack || e.message}`); }
}
await b.close();
if (failed.length) { console.error(`not recorded: ${failed.join(', ')}`); process.exit(1); }
