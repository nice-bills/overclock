// Debug log for testing on a phone. Off unless the address has ?debug=1 (or #...&debug=1); a normal visitor is never
// logged. When on, it records taps and clicks (what was tapped, never what was typed), scrolls (one entry per pause),
// page changes, errors, failed requests and wallet requests (the method name only), and:
//   - sends them to the debug server (scripts/debug-server.js writes them to logs/), when the page is served by it;
//   - keeps the last 2,000 in this browser, behind a small "log" button that can copy them.
// ?debug=0 turns it off again.
(function () {
  'use strict';
  var KEY = 'overclock-debug';
  var q = location.search + '&' + location.hash;
  var store = function (k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } };
  if (/[?&#]debug=0\b/.test(q)) store(KEY, null);
  else if (/[?&#]debug=1\b/.test(q)) store(KEY, '1');
  if (store(KEY) !== '1') { window.OverclockDebug = null; return; }

  var session = Math.random().toString(36).slice(2, 10);
  var t0 = Date.now();
  var all = [], outbox = [];
  var MAX = 2000;
  var sendOk = true; // becomes false once the server is not there (a plain static site)

  function short(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > (n || 80) ? s.slice(0, n || 80) + '…' : s; }
  function describe(el) {
    if (!el || el.nodeType !== 1) return null;
    var hit = el.closest('a,button,input,select,textarea,label,summary,[role=button],[data-lang],.cell,.card') || el;
    var d = { tag: hit.tagName.toLowerCase() };
    if (hit.id) d.id = hit.id;
    if (hit.className && typeof hit.className === 'string') d.cls = short(hit.className, 60);
    var label = hit.getAttribute('aria-label') || hit.getAttribute('title') || (/^(input|textarea|select)$/.test(d.tag) ? hit.name || hit.type : hit.textContent);
    if (label) d.text = short(label, 60);
    if (hit.getAttribute('href')) d.href = short(hit.getAttribute('href'), 120);
    var sec = hit.closest('section[id],[id^=view],main > div[id]');
    if (sec && sec !== hit) d.in = sec.id;
    return d;
  }
  function log(type, data) {
    var e = { t: Date.now() - t0, type: type, route: location.hash || '#', ...(data || {}) };
    all.push(e); if (all.length > MAX) all.shift();
    if (sendOk) outbox.push(e);
    badge();
  }

  // what happened
  document.addEventListener('click', function (ev) { log('tap', { el: describe(ev.target), x: Math.round(ev.clientX), y: Math.round(ev.clientY) }); }, true);
  document.addEventListener('change', function (ev) { var el = ev.target; log('change', { el: describe(el), ...(el.type === 'checkbox' || el.type === 'radio' ? { checked: el.checked } : el.tagName === 'SELECT' ? { value: short(el.value, 40) } : {}) }); }, true);
  document.addEventListener('submit', function (ev) { log('submit', { el: describe(ev.target) }); }, true);
  var scrollTimer = null, scrollFrom = null;
  window.addEventListener('scroll', function () {
    if (scrollFrom === null) scrollFrom = Math.round(scrollY);
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(function () {
      var h = document.documentElement.scrollHeight - innerHeight;
      log('scroll', { from: scrollFrom, to: Math.round(scrollY), pct: h > 0 ? Math.round((100 * scrollY) / h) : 100 });
      scrollFrom = null;
    }, 400);
  }, { passive: true });
  window.addEventListener('hashchange', function (ev) { log('route', { from: short(ev.oldURL.split('#')[1] || '', 120), to: short(location.hash, 120) }); });
  document.addEventListener('visibilitychange', function () { log('visibility', { state: document.visibilityState }); flush(true); });
  window.addEventListener('resize', function () { clearTimeout(window.__dbgResize); window.__dbgResize = setTimeout(function () { log('resize', { w: innerWidth, h: innerHeight }); }, 400); });

  // what went wrong
  window.addEventListener('error', function (ev) {
    if (ev.target && ev.target !== window && ev.target.tagName) { log('error', { kind: 'load', el: ev.target.tagName.toLowerCase(), src: short(ev.target.src || ev.target.href, 160) }); return; }
    log('error', { kind: 'js', msg: short(ev.message, 300), at: short((ev.filename || '').split('/').pop() + ':' + ev.lineno + ':' + ev.colno, 80), stack: short(ev.error && ev.error.stack, 1200) });
  }, true);
  window.addEventListener('unhandledrejection', function (ev) { var r = ev.reason; log('error', { kind: 'promise', msg: short(r && (r.shortMessage || r.message) || r, 300), stack: short(r && r.stack, 1200) }); });
  ['error', 'warn'].forEach(function (level) {
    var orig = console[level];
    console[level] = function () {
      try { log('console', { level: level, msg: short(Array.prototype.map.call(arguments, function (a) { return a && a.message ? a.message : typeof a === 'object' ? JSON.stringify(a) : String(a); }).join(' '), 400) }); } catch (e) { /* never break the page */ }
      return orig.apply(console, arguments);
    };
  });

  // requests: failures and slow ones (the URL without its query, never a body)
  var origFetch = window.fetch;
  if (origFetch) window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : input && input.url;
    if (url && url.indexOf('/__log') !== -1) return origFetch.apply(this, arguments);
    var start = Date.now(), method = (init && init.method) || 'GET';
    var rpc = null;
    try { if (init && typeof init.body === 'string' && init.body.charAt(0) !== '<') { var b = JSON.parse(init.body); rpc = Array.isArray(b) ? b.map(function (x) { return x.method; }).join(',') : b.method; } } catch (e) { /* not JSON-RPC */ }
    return origFetch.apply(this, arguments).then(function (res) {
      var ms = Date.now() - start;
      if (!res.ok || ms > 3000) log('fetch', { url: short(String(url).split('?')[0], 160), method: method, rpc: rpc || undefined, status: res.status, ms: ms });
      return res;
    }, function (err) {
      log('fetch', { url: short(String(url).split('?')[0], 160), method: method, rpc: rpc || undefined, failed: short(err && err.message, 200), ms: Date.now() - start });
      throw err;
    });
  };

  // wallet: which requests the page makes and how they end (method names, never parameters)
  function wrapWallet(p, name) {
    if (!p || p.__dbg || typeof p.request !== 'function') return;
    var orig = p.request.bind(p);
    p.request = function (args) {
      var m = args && args.method, start = Date.now();
      log('wallet', { wallet: name, method: m, phase: 'ask' });
      return orig(args).then(function (r) { log('wallet', { wallet: name, method: m, phase: 'ok', ms: Date.now() - start }); return r; },
        function (e) { log('wallet', { wallet: name, method: m, phase: 'fail', code: e && e.code, msg: short(e && e.message, 200), ms: Date.now() - start }); throw e; });
    };
    p.__dbg = true;
  }
  wrapWallet(window.ethereum, 'window.ethereum');
  if (window.okxwallet) wrapWallet(window.okxwallet, 'okxwallet');
  window.addEventListener('eip6963:announceProvider', function (ev) { var d = ev.detail || {}; log('wallet', { phase: 'found', wallet: d.info && d.info.name }); wrapWallet(d.provider, d.info && d.info.name); });
  setTimeout(function () { wrapWallet(window.ethereum, 'window.ethereum'); if (window.okxwallet) wrapWallet(window.okxwallet, 'okxwallet'); }, 1500);

  // sending: batches to the debug server; stops trying when there is none
  function flush(beacon) {
    if (!sendOk || !outbox.length) return;
    var batch = outbox.splice(0, outbox.length);
    var body = JSON.stringify({ session: session, start: new Date(t0).toISOString(), events: batch });
    if (beacon && navigator.sendBeacon) { navigator.sendBeacon('/__log', new Blob([body], { type: 'application/json' })); return; }
    origFetch('/__log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true })
      .then(function (r) { if (!r.ok) sendOk = false; }, function () { sendOk = false; });
  }
  setInterval(flush, 2000);

  // the log button: count, view, copy, clear
  var btn = null, panel = null;
  function badge() { if (btn) btn.textContent = 'log ' + all.length + (all.some(function (e) { return e.type === 'error'; }) ? ' ⚠' : ''); }
  function text() { return all.map(function (e) { return JSON.stringify(e); }).join('\n'); }
  function ui() {
    btn = document.createElement('button');
    btn.id = 'dbgBtn';
    btn.setAttribute('style', 'position:fixed;right:max(6px,env(safe-area-inset-right));bottom:calc(env(safe-area-inset-bottom) + 72px);z-index:99999;font:10px/1 ui-monospace,monospace;padding:4px 7px;border-radius:10px;border:1px solid rgba(255,255,255,.12);background:rgba(10,10,10,.55);color:rgba(204,255,0,.8);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)');
    btn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      if (panel) { panel.remove(); panel = null; return; }
      panel = document.createElement('div');
      panel.id = 'dbgPanel';
      panel.setAttribute('style', 'position:fixed;left:8px;right:8px;bottom:calc(env(safe-area-inset-bottom) + 100px);max-height:55vh;z-index:99999;background:#0b0b0b;color:#ddd;border:1px solid #444;border-radius:10px;font:11px/1.4 ui-monospace,monospace;display:flex;flex-direction:column');
      var bar = document.createElement('div');
      bar.setAttribute('style', 'display:flex;gap:8px;padding:8px;border-bottom:1px solid #333');
      var info = document.createElement('span');
      info.textContent = 'session ' + session + (sendOk ? ' · saving to the laptop' : ' · this browser only');
      info.setAttribute('style', 'flex:1;color:#888');
      var copy = document.createElement('button'); copy.textContent = 'Copy';
      copy.addEventListener('click', function (ev2) { ev2.stopPropagation(); var t = text(); (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { copy.textContent = 'Copied'; }, function () { pre.focus(); copy.textContent = 'Select the text'; }); });
      var clear = document.createElement('button'); clear.textContent = 'Clear';
      clear.addEventListener('click', function (ev2) { ev2.stopPropagation(); all.length = 0; pre.textContent = ''; badge(); });
      var off = document.createElement('button'); off.textContent = 'Turn off';
      off.addEventListener('click', function (ev2) { ev2.stopPropagation(); store(KEY, null); location.href = location.pathname + location.hash; });
      bar.append(info, copy, clear, off);
      var pre = document.createElement('pre');
      pre.setAttribute('style', 'margin:0;padding:8px;overflow:auto;white-space:pre-wrap;word-break:break-all');
      pre.textContent = all.slice(-200).reverse().map(function (e) { return (e.t / 1000).toFixed(1) + 's ' + e.type + ' ' + JSON.stringify(Object.assign({}, e, { t: undefined, type: undefined })); }).join('\n');
      panel.append(bar, pre);
      document.body.appendChild(panel);
    });
    document.body.appendChild(btn);
    badge();
  }
  if (document.body) ui(); else document.addEventListener('DOMContentLoaded', ui);

  log('start', { url: short(location.pathname + location.hash, 160), ua: navigator.userAgent, w: innerWidth, h: innerHeight, dpr: devicePixelRatio, lang: navigator.language, wallet: !!window.ethereum });
  window.OverclockDebug = { log: log, events: all, session: session, wrapWallet: wrapWallet }; // web/wallet.js wraps the MetaMask Connect provider with it
})();
