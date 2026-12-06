// The film recorder: one Playwright page per shot, captured frame by frame over the Chrome DevTools screencast (sharp JPEG
// frames at full device resolution, no soft WebM), with a drawn cursor or tap dot, captions and a speed-up clock composited
// on top by ffmpeg, so captions stay put whatever the page does.
//
//   const s = await shot('s06');           // the row in shots.mjs gives the slot length, layout and corner label
//   await s.page.goto(url);
//   s.caption('One cell is wrong');        // burned in from now on ('**x**' accent green, '!!x!!' red)
//   await s.click('#runChallenge');        // glides the cursor there, then clicks
//   s.speed(8); ...; s.speed(1);           // fast-forward a wait, with an on-screen clock of real time
//   await s.finish();                      // writes docs/media/shots/<id>.mp4, 1920x1080, 30 fps
//
// Env: PLAYWRIGHT_MODULE, CHROMIUM (defaults: ~/.dev-browser's Playwright, /usr/bin/chromium); FILM_OUT (default docs/media/shots).
import { mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { SHOTS } from './shots.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const OUT = resolve(ROOT, process.env.FILM_OUT || 'docs/media/shots');
const FPS = 30;
const W = 1920, H = 1080;
// the phone: 1080x2340 pixels (a 390x845 CSS viewport at 2.769x), shown 452x980 in the 1920x1080 frame
export const PHONE = { vw: 390, vh: 845, dpr: 1080 / 390, x: 380, y: 50, w: 452, h: 980, r: 58 };

let chromium = null;
export async function browser() {
  if (!chromium) {
    const mod = process.env.PLAYWRIGHT_MODULE || `${process.env.HOME}/.dev-browser/node_modules/playwright/index.mjs`;
    ({ chromium } = await import(mod));
  }
  return chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium', args: ['--hide-scrollbars', '--force-color-profile=srgb'] });
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const rich = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/!!(.+?)!!/g, '<b class="x">$1</b>').replace(/\n/g, '<br>');

// What the page gets on every load: a cursor that follows real mouse events, a tap dot, and a smooth scroller.
function pageKit() {
  const mk = () => {
    if (document.getElementById('__filmCursor') || !document.body) return;
    const st = document.createElement('style');
    st.textContent = `#__filmCursor{position:fixed;left:0;top:0;width:30px;height:30px;z-index:2147483647;pointer-events:none;transform:translate(-200px,-200px);transition:none}
#__filmCursor svg{width:30px;height:30px;filter:drop-shadow(0 2px 4px rgba(0,0,0,.55))}
#__filmCursor.down svg{transform:scale(.86);transform-origin:4px 4px}
.__filmRing{position:fixed;z-index:2147483646;pointer-events:none;width:56px;height:56px;margin:-28px 0 0 -28px;border-radius:50%;border:3px solid #c8ff3a;animation:__filmRing .6s ease-out forwards}
.__filmTap{position:fixed;z-index:2147483647;pointer-events:none;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;background:rgba(255,255,255,.55);box-shadow:0 0 0 2px rgba(0,0,0,.25);animation:__filmTap .55s ease-out forwards}
@keyframes __filmRing{from{opacity:1;transform:scale(.3)}to{opacity:0;transform:scale(1.4)}}
@keyframes __filmTap{0%{opacity:0;transform:scale(.6)}25%{opacity:1;transform:scale(1)}100%{opacity:0;transform:scale(1.5)}}
#dbgBtn,#dbgPanel{display:none!important}`; /* the debug server's "log" button is for testing, not for the film */
    document.head.appendChild(st);
    if (!window.__filmMobile) {
      const c = document.createElement('div');
      c.id = '__filmCursor';
      c.innerHTML = '<svg viewBox="0 0 24 24"><path d="M3 2l7.5 19 2.6-7.9L21 10.5z" fill="#fff" stroke="#07080a" stroke-width="1.6" stroke-linejoin="round"/></svg>';
      document.body.appendChild(c);
      const at = window.__filmAt || [-200, -200];
      c.style.transform = `translate(${at[0] - 3}px,${at[1] - 2}px)`;
      addEventListener('mousemove', (e) => { window.__filmAt = [e.clientX, e.clientY]; c.style.transform = `translate(${e.clientX - 3}px,${e.clientY - 2}px)`; }, true);
      addEventListener('mousedown', (e) => { c.classList.add('down'); const r = document.createElement('div'); r.className = '__filmRing'; r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px'; document.body.appendChild(r); setTimeout(() => r.remove(), 700); }, true);
      addEventListener('mouseup', () => c.classList.remove('down'), true);
    }
  };
  window.__filmTap = (x, y) => { const t = document.createElement('div'); t.className = '__filmTap'; t.style.left = x + 'px'; t.style.top = y + 'px'; document.body.appendChild(t); setTimeout(() => t.remove(), 650); };
  window.__filmScroll = (to, ms) => new Promise((done) => {
    const from = scrollY, t0 = performance.now(), ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
    const step = (now) => { const k = Math.min(1, (now - t0) / ms); scrollTo(0, from + (to - from) * ease(k)); k < 1 ? requestAnimationFrame(step) : done(); };
    requestAnimationFrame(step);
  });
  document.readyState === 'loading' ? addEventListener('DOMContentLoaded', mk) : mk();
  new MutationObserver(mk).observe(document.documentElement, { childList: true });
}

export async function shot(id, { b = null, zoom = 1 } = {}) {
  const row = SHOTS.find((s) => s.id === id);
  if (!row) throw new Error(`no shot ${id} in shots.mjs`);
  const mobile = row.layout === 'phone';
  const own = !b;
  b ||= await browser();
  const ctx = await b.newContext(mobile
    ? { viewport: { width: PHONE.vw, height: PHONE.vh }, deviceScaleFactor: PHONE.dpr, isMobile: true, hasTouch: true, colorScheme: 'dark', userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' }
    : { viewport: { width: Math.round(W / zoom), height: Math.round(H / zoom) }, deviceScaleFactor: zoom, colorScheme: 'dark' });
  if (mobile) await ctx.addInitScript(() => { window.__filmMobile = true; });
  await ctx.addInitScript(pageKit);
  const page = await ctx.newPage();
  const dir = join(OUT, '.frames', id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });

  // the timeline: wall-clock seconds; speed segments map them to film seconds
  const frames = [], captions = [], speeds = [{ t: 0, v: 1 }], clocks = [];
  let t0 = null, lastOut = -1, n = 0, recording = false;
  const now = () => Date.now() / 1000;
  const outAt = (t) => { // film time of wall time t (before fitting)
    let o = 0;
    for (let i = 0; i < speeds.length; i++) {
      const a = speeds[i].t, z = i + 1 < speeds.length ? speeds[i + 1].t : Infinity;
      if (t <= a) break;
      o += (Math.min(t, z) - a) / speeds[i].v;
    }
    return o;
  };
  const cdp = await ctx.newCDPSession(page);
  cdp.on('Page.screencastFrame', async ({ data, sessionId, metadata }) => {
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    if (!recording) return;
    const t = now() - t0, o = outAt(t);
    if (o - lastOut < 1 / FPS - 1e-4 && frames.length) { frames[frames.length - 1].file = save(data); return; } // keep the newest within a film frame
    lastOut = o;
    frames.push({ t, file: save(data) });
  });
  function save(data) { const f = join(dir, `${String(n++).padStart(6, '0')}.jpg`); writeFileSync(f, Buffer.from(data, 'base64')); return f; }

  const api = {
    row, page, ctx, mobile,
    async start() {
      t0 = now(); recording = true;
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: mobile ? 1080 : W, maxHeight: mobile ? 2340 : H, everyNthFrame: 1 });
      await page.evaluate(() => { const d = document.createElement('i'); d.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:.01'; document.body.appendChild(d); setTimeout(() => d.remove(), 50); }).catch(() => {});
    },
    t: () => now() - t0,
    caption(text) { captions.push({ t: api.t(), text }); },
    speed(v) { const t = api.t(); speeds.push({ t, v }); if (v > 1) clocks.push({ on: t, off: null, v }); else if (clocks.length && clocks.at(-1).off == null) clocks.at(-1).off = t; },
    wait: (ms) => page.waitForTimeout(ms),
    async hold(ms) { // keep frames coming while nothing moves, so the hold is filmed at the right length
      const until = Date.now() + ms;
      while (Date.now() < until) { await page.evaluate(() => { const d = document.getElementById('__filmTick') || Object.assign(document.body.appendChild(document.createElement('i')), { id: '__filmTick' }); d.style.cssText = `position:fixed;left:0;top:0;width:1px;height:1px;opacity:${Math.random() * 0.02}`; }).catch(() => {}); await page.waitForTimeout(80); }
    },
    async box(sel) { const l = page.locator(sel).first(); await l.waitFor({ state: 'visible', timeout: 120_000 }); await l.scrollIntoViewIfNeeded(); const b = await l.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; },
    async move(to, ms = 700) {
      const p = typeof to === 'string' ? await api.box(to) : to;
      const from = await page.evaluate(() => window.__filmAt || [innerWidth * 0.62, innerHeight * 0.7]);
      const ease = (k) => 1 - Math.pow(1 - k, 3);
      // a slight arc, like a hand
      const mx = (from[0] + p.x) / 2 + (p.y - from[1]) * 0.08, my = (from[1] + p.y) / 2 - (p.x - from[0]) * 0.08;
      // paced by the clock, not by a step count: on a busy page each mouse event is slow, and the glide still ends on time
      const t0 = Date.now();
      for (let done = false; !done;) {
        const r = Math.min(1, (Date.now() - t0) / ms), k = ease(r), u = 1 - k;
        await page.mouse.move(u * u * from[0] + 2 * u * k * mx + k * k * p.x, u * u * from[1] + 2 * u * k * my + k * k * p.y);
        if (r >= 1) done = true; else await page.waitForTimeout(16);
      }
      return p;
    },
    async click(sel, { ms = 700, pause = 250 } = {}) {
      if (mobile) return api.tap(sel, { pause });
      const p = await api.move(sel, ms);
      await page.waitForTimeout(pause);
      await page.mouse.down(); await page.waitForTimeout(90); await page.mouse.up();
      return p;
    },
    async tap(sel, { pause = 300 } = {}) {
      const p = await api.box(sel);
      await page.waitForTimeout(pause);
      await page.evaluate(([x, y]) => window.__filmTap(x, y), [p.x, p.y]);
      await page.waitForTimeout(120);
      await page.touchscreen.tap(p.x, p.y);
      return p;
    },
    async scrollTo(target, ms = 1200, offset = 0.18) {
      const y = typeof target === 'number' ? target : await page.locator(target).first().evaluate((e, off) => e.getBoundingClientRect().top + scrollY - innerHeight * off, offset);
      await page.evaluate(([y, ms]) => window.__filmScroll(Math.max(0, y), ms), [y, ms]);
    },
    async type(sel, text, { delay = 70 } = {}) { await api.click(sel); await page.fill(sel, ''); await page.type(sel, text, { delay }); },
    async finish() {
      await api.hold(400);
      recording = false;
      await cdp.send('Page.stopScreencast').catch(() => {});
      const end = api.t();
      if (clocks.length && clocks.at(-1).off == null) clocks.at(-1).off = end;
      await ctx.close();
      const file = await render({ id, row, mobile, frames, captions, speeds, clocks, end, outAt, dir, b });
      if (own) await b.close();
      return file;
    },
  };
  return api;
}

// Fit the timeline into the shot's slot, draw the overlays, and encode.
async function render({ id, row, mobile, frames, captions, speeds, clocks, end, outAt, dir, b }) {
  if (!frames.length) throw new Error(`${id}: no frames were captured`);
  const slot = row.end - row.start;
  // film time before fitting, split into normal-speed and fast parts
  let normal = 0, fast = 0;
  for (let i = 0; i < speeds.length; i++) {
    const a = speeds[i].t, z = Math.min(end, i + 1 < speeds.length ? speeds[i + 1].t : end);
    if (z <= a) continue;
    (speeds[i].v > 1 ? (fast += (z - a) / speeds[i].v) : (normal += (z - a) / speeds[i].v));
  }
  // too long: squeeze the fast parts first, then everything; too short: the last frame holds
  let kFast = 1, kAll = 1;
  if (normal + fast > slot) {
    if (fast > 0 && slot - normal > 0.5) kFast = (slot - normal) / fast;
    else kAll = slot / (normal + fast);
  }
  const fit = (t) => { // wall time -> fitted film time
    let o = 0;
    for (let i = 0; i < speeds.length; i++) {
      const a = speeds[i].t, z = i + 1 < speeds.length ? speeds[i + 1].t : Infinity;
      if (t <= a) break;
      o += ((Math.min(t, z) - a) / speeds[i].v) * (speeds[i].v > 1 ? kFast : 1);
    }
    return o * kAll;
  };
  if (normal + fast > slot * 1.6) console.warn(`${id}: recorded ${(normal + fast).toFixed(1)} s of film for a ${slot} s slot; squeezed`);

  // frames concat
  const lines = ['ffconcat version 1.0'];
  let last = 0;
  for (let i = 0; i < frames.length; i++) {
    const a = fit(frames[i].t), z = i + 1 < frames.length ? fit(frames[i + 1].t) : slot;
    const d = Math.max(0, Math.min(z, slot) - a);
    if (a >= slot) break;
    lines.push(`file '${frames[i].file}'`, `duration ${Math.max(d, 0.001).toFixed(4)}`);
    last = i;
  }
  lines.push(`file '${frames[last].file}'`);
  writeFileSync(join(dir, 'frames.txt'), lines.join('\n') + '\n');

  // overlay states: caption x clock second
  const marks = new Set([0]);
  for (const c of captions) marks.add(Math.max(0, fit(c.t)));
  for (const c of clocks) for (let s = c.on; s <= c.off + 1e-6; s += 1) marks.add(fit(s));
  for (const c of clocks) marks.add(fit(c.off));
  const times = [...marks].filter((m) => m < slot).sort((a, z) => a - z);
  const state = (o) => {
    const cap = [...captions].reverse().find((c) => fit(c.t) <= o + 1e-6)?.text || '';
    const clk = clocks.find((c) => fit(c.on) <= o + 1e-6 && o < fit(c.off) - 1e-6);
    let clock = null;
    if (clk) {
      // invert fit inside the clock segment to show real elapsed seconds
      const real = clk.on + (o - fit(clk.on)) * clk.v / (kFast * kAll);
      const sec = Math.floor(real - clk.on);
      clock = { text: `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`, v: Math.round(clk.v / (kFast * kAll)) };
    }
    return { cap, clock };
  };
  const page = await b.newPage({ viewport: { width: W, height: H } });
  const seen = new Map(), olines = ['ffconcat version 1.0'];
  for (let i = 0; i < times.length; i++) {
    const s = state(times[i]), key = JSON.stringify(s);
    if (!seen.has(key)) {
      const f = join(dir, `ovl-${seen.size}.png`);
      await page.setContent(overlayHtml({ row, mobile, ...s }), { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: f, omitBackground: true });
      seen.set(key, f);
    }
    const z = i + 1 < times.length ? times[i + 1] : slot;
    olines.push(`file '${seen.get(key)}'`, `duration ${(z - times[i]).toFixed(4)}`);
  }
  olines.push(`file '${seen.get(JSON.stringify(state(times.at(-1))))}'`);
  writeFileSync(join(dir, 'overlay.txt'), olines.join('\n') + '\n');
  await page.close();

  const out = join(OUT, `${id}.mp4`);
  const base = mobile
    ? `color=c=0x07080a:s=${W}x${H}:r=${FPS}[bg];[0:v]scale=${PHONE.w}:${PHONE.h}:flags=lanczos,fps=${FPS}[ph];[bg][ph]overlay=${PHONE.x}:${PHONE.y}:shortest=1[v]`
    : `[0:v]scale=${W}:${H}:flags=lanczos,fps=${FPS}[v]`;
  const fc = `${base};[1:v]fps=${FPS},format=rgba[o];[v][o]overlay=0:0:format=auto,format=yuv420p[out]`;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'frames.txt'), '-f', 'concat', '-safe', '0', '-i', join(dir, 'overlay.txt'),
    '-filter_complex', fc, '-map', '[out]', '-t', String(slot), '-r', String(FPS), '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-movflags', '+faststart', out], { stdio: 'inherit' });
  if (!process.env.FILM_KEEP_FRAMES) rmSync(dir, { recursive: true, force: true });
  console.log(`${id}: ${out} (${slot} s; recorded ${(normal + fast).toFixed(1)} s${kFast !== 1 || kAll !== 1 ? ', squeezed' : ''})`);
  return out;
}

// One 1920x1080 transparent overlay: the corner label, the caption, the speed-up clock, and for phone shots the phone
// frame around the screen (everything outside the rounded screen painted the background colour).
export function overlayHtml({ row, mobile, cap, clock }) {
  const lab = row.label ? `<div class="lab ${row.labelKind || ''} ${row.nav ? 'nav' : ''}"><i></i>${esc(row.label)}</div>` : '';
  const clk = clock ? `<div class="clk ${mobile ? 'm' : ''}"><span class="ff">▶▶ ${clock.v}×</span><span class="t">${clock.text}</span><span class="r">real time</span></div>` : '';
  const capHtml = cap ? `<div class="cap ${mobile ? 'side' : ''}">${rich(cap)}</div>` : '';
  const P = PHONE;
  const phone = mobile ? `<svg class="phone" width="1920" height="1080"><defs><mask id="m"><rect width="1920" height="1080" fill="#fff"/><rect x="${P.x}" y="${P.y}" width="${P.w}" height="${P.h}" rx="${P.r}" fill="#000"/></mask></defs>
    <rect width="1920" height="1080" fill="#07080a" mask="url(#m)"/>
    <rect x="${P.x - 11}" y="${P.y - 11}" width="${P.w + 22}" height="${P.h + 22}" rx="${P.r + 11}" fill="none" stroke="#2b2f2c" stroke-width="10"/>
    <rect x="${P.x - 16}" y="${P.y - 16}" width="${P.w + 32}" height="${P.h + 32}" rx="${P.r + 16}" fill="none" stroke="#1d201f" stroke-width="2"/>
    <rect x="${P.x + P.w / 2 - 44}" y="${P.y + 14}" width="88" height="24" rx="12" fill="#000"/></svg>` : '';
  return `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400..800&family=Geist+Mono:wght@400;500;600&display=block">
<style>
html,body{margin:0;width:1920px;height:1080px;background:transparent;overflow:hidden;font-family:Geist,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.phone{position:absolute;left:0;top:0}
.lab{position:absolute;left:48px;top:40px;display:flex;align-items:center;gap:12px;padding:11px 20px 11px 16px;border-radius:999px;background:rgba(7,8,10,.86);border:1.5px solid #2b2f2c;color:#f1f2ec;font:600 22px/1 Geist;letter-spacing:.01em}
.lab.nav{top:104px;left:auto;right:40px;font-size:20px;padding:9px 16px 9px 13px}
.lab i{width:12px;height:12px;border-radius:50%;background:#c8ff3a;box-shadow:0 0 12px #c8ff3a}
.lab.testnet i{background:#ffb648;box-shadow:0 0 12px #ffb648}
.lab.card i{background:#5b8cff;box-shadow:0 0 12px #5b8cff}
.cap{position:absolute;left:50%;bottom:64px;transform:translateX(-50%);max-width:1500px;width:max-content;padding:20px 34px;border-radius:18px;background:rgba(7,8,10,.9);border:1.5px solid #2b2f2c;color:#f1f2ec;font:600 42px/1.25 Geist;letter-spacing:-.01em;text-align:center;box-shadow:0 18px 60px rgba(0,0,0,.5)}
.cap b{color:#c8ff3a;font-weight:700}
.cap b.x{color:#ff4d5e}
.cap.side{left:${P.x + P.w + 110}px;right:80px;top:50%;bottom:auto;transform:translateY(-50%);width:auto;max-width:none;text-align:left;font-size:50px;line-height:1.22;padding:0;background:none;border:0;box-shadow:none}
.clk{position:absolute;right:40px;top:164px;display:flex;align-items:baseline;gap:14px;padding:12px 22px;border-radius:14px;background:rgba(7,8,10,.9);border:1.5px solid #ffb648;color:#f1f2ec}
.clk .ff{font:700 24px/1 Geist;color:#ffb648}
.clk .t{font:600 40px/1 "Geist Mono";font-variant-numeric:tabular-nums}
.clk .r{font:500 18px/1 Geist;color:#8d918a}
</style></head><body>${phone}${lab}${clk}${capHtml}</body></html>`;
}

// Serve a card (scripts/film/cards/<name>.html) with data filled in as window.CARD.
export function cardUrl(name, data = {}) {
  const f = join(ROOT, 'scripts/film/cards', `${name}.html`);
  if (!existsSync(f)) throw new Error(`no card ${f}`);
  return `file://${f}#${encodeURIComponent(JSON.stringify(data))}`;
}
