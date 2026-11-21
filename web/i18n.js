// Language switch: English (the source text) and 简体中文. Loaded before every other script on the page, after
// web/i18n-zh.js, which holds the dictionary (window.OC_ZH: English text → Chinese text).
//
//   T('Running {n} beats', { n })   English template → the current language's, with {name} filled in. Scripts build
//                                   every dynamic string with it, so a string is translated where it is made.
//   TD(text)                        the same for text that arrives as data (job descriptions, contract reasons): the
//                                   dictionary's exact entries, then its patterns (window.OC_ZH_RE); unknown text stays as is.
//   addEventListener('oc:lang', …)  fires after the language changes; a script re-draws what it drew with T().
//   OCI.set('zh' | 'en')            what the EN / 中文 buttons in the nav call.
//
// Static markup in index.html stays plain English (it is also the no-JavaScript text). apply() walks it and swaps
// each text node, each run of text with inline markup, and each label attribute that the dictionary knows. It
// remembers the English it replaced, so switching back restores it exactly; a node a script has rewritten since is
// left to that script. The choice is kept in localStorage; with no choice yet the browser's language decides.
(function () {
  const KEY = 'oc:lang';
  const DICT = window.OC_ZH || {};
  const LANGS = ['en', 'zh'];
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  const fill = (s, p) => (p ? s.replace(/\{(\w+)\}/g, (m, k) => (k in p ? p[k] : m)) : s);

  let lang = 'en';
  try { const s = localStorage.getItem(KEY); if (LANGS.includes(s)) lang = s; else throw 0; } catch (e) {
    const first = (navigator.languages && navigator.languages[0]) || navigator.language || '';
    lang = /^zh\b/i.test(first) ? 'zh' : 'en';
  }

  const T = (en, p) => fill(lang === 'zh' && DICT[en] != null ? DICT[en] : en, p);
  const RULES = window.OC_ZH_RE || [];
  const TD = (s) => {
    if (lang !== 'zh' || typeof s !== 'string') return s;
    if (DICT[s] != null) return DICT[s];
    for (const [re, to] of RULES) if (re.test(s)) return s.replace(re, to);
    return s;
  };

  // ------------------------------------------------------------ the static page
  const reg = new WeakMap(); // node → { kind → { orig, applied } }
  const ATTRS = ['aria-label', 'placeholder', 'title', 'alt'];
  const SKIP = new Set(['script', 'style', 'noscript', 'textarea']);
  const UNSAFE = '[id],input,select,textarea,button,canvas,svg,img,iframe,details';
  const lookup = (key) => (lang === 'zh' && DICT[key] != null ? DICT[key] : null);

  // Swap one value (kind: 'text', 'html' or an attribute name), remembering the English it started as. get/set read
  // and write it; key says how the dictionary sees it.
  function swap(node, kind, get, set, key) {
    const cur = get();
    const mine = reg.get(node) || reg.set(node, {}).get(node);
    let e = mine[kind];
    if (e && e.applied !== cur) e = null; // a script wrote it since: its text is the new original
    const orig = e ? e.orig : cur;
    const hit = lookup(key(orig));
    const want = hit == null ? orig : (key === norm ? lead(orig) + hit + trail(orig) : hit);
    if (want !== cur) set(want);
    mine[kind] = { orig, applied: want };
  }
  const lead = (s) => s.match(/^\s*/)[0];
  const trail = (s) => s.match(/\s*$/)[0];
  const same = (s) => s;

  function isMixed(el) {
    let text = false, tags = false;
    for (const n of el.childNodes) { if (n.nodeType === 3 && n.nodeValue.trim()) text = true; else if (n.nodeType === 1) tags = true; }
    return text && tags && !el.querySelector(UNSAFE);
  }
  const html = (el) => [() => el.innerHTML, (v) => { el.innerHTML = v; }];
  function walk(el) {
    if (SKIP.has(el.localName)) return;
    for (const a of ATTRS) if (el.hasAttribute(a)) swap(el, a, () => el.getAttribute(a), (v) => el.setAttribute(a, v), same);
    if (el.localName === 'pre') { // shell commands stay as they are; only the prose in their comments follows the language
      swap(el, 'html', ...html(el), same);
      return;
    }
    const was = reg.get(el) && reg.get(el).html;
    if (was || isMixed(el)) { // a run of text with inline markup is translated as one piece, so the word order can change
      const cur = el.innerHTML, orig = was && was.applied === cur ? was.orig : cur;
      if (DICT[norm(orig)] != null) { swap(el, 'html', ...html(el), norm); return; }
    }
    for (const n of [...el.childNodes]) {
      if (n.nodeType === 3) { if (n.nodeValue.trim()) swap(n, 'text', () => n.nodeValue, (v) => { n.nodeValue = v; }, norm); }
      else if (n.nodeType === 1) walk(n);
    }
  }
  function apply() {
    document.documentElement.lang = lang === 'zh' ? 'zh-Hans' : 'en';
    walk(document.body);
    for (const m of document.querySelectorAll('meta[name="description"],meta[property^="og:"],meta[name^="twitter:"]')) {
      if (m.hasAttribute('content') && !/^(https?:|\d+$|website$|summary_large_image$)/.test(m.content)) swap(m, 'content', () => m.getAttribute('content'), (v) => m.setAttribute('content', v), same);
    }
    for (const b of document.querySelectorAll('[data-lang]')) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
  }

  function set(next) {
    if (!LANGS.includes(next) || next === lang) return;
    lang = next;
    try { localStorage.setItem(KEY, lang); } catch (e) { /* storage blocked: the choice lasts until the page closes */ }
    apply();
    dispatchEvent(new CustomEvent('oc:lang', { detail: lang }));
  }

  window.T = T;
  window.TD = TD;
  window.OCI = { t: T, get: () => lang, set, apply };
  apply();
  for (const b of document.querySelectorAll('[data-lang]')) b.addEventListener('click', () => set(b.dataset.lang));
})();
