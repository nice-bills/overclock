// One wallet connection for the whole page: the Connect wallet button in the top bar, its chooser, and the state the
// Run page (web/run.js) and the owner lookup (web/floor.js) read. No libraries: EIP-1193 requests by hand.
//
//   window.OCWallet.state()        { name, account, chain, balance, right, low } (account null when not connected)
//   window.OCWallet.provider()     the connected EIP-1193 provider, or null
//   window.OCWallet.open()         shows the chooser (or, once connected, the wallet's network and balance)
//   window.OCWallet.ensureChain()  switches the wallet to the page's network, adding it first if the wallet lacks it
//   window.OCWallet.switchNow(say) the same, reporting through say(fn, bad)
//   window.OCWallet.faucet(say)    free test OKB to the connected address, from the faucet next to the page
//   'oc:wallet'                    fires whenever any of it changes; 'oc:account' fires with the address on connect
//
// The wallets: every EIP-6963 announcement, plus window.okxwallet and window.ethereum for wallets that don't announce.
// MetaMask is listed first, then OKX Wallet, then any other. A phone browser with none gets links that open this page
// inside the MetaMask or OKX app instead.
(function () {
  const $ = (id) => document.getElementById(id);
  let CFG = null;
  try { CFG = JSON.parse($('run-config').textContent); } catch (e) { /* not inlined */ }
  const NET = CFG && CFG.networks ? CFG.networks[CFG.default] : null;
  const KEY = 'oc:wallet';
  const btn = $('walletBtn'), sheet = $('walletSheet'), body = $('walletBody');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const short = (a) => a.slice(0, 6) + '…' + a.slice(-4);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const phone = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));

  // ------------------------------------------------------------ finding wallets
  const found = new Map();
  const kind = (d) => {
    const n = (d.info.name || '') + ' ' + (d.info.rdns || '');
    return /metamask/i.test(n) ? 'metamask' : /okx|okex/i.test(n) ? 'okx' : 'other';
  };
  const ORDER = { metamask: 0, okx: 1, other: 2 };
  const wallets = () => {
    fallback();
    return [...found.values()].sort((a, b) => ORDER[kind(a)] - ORDER[kind(b)]);
  };
  // Wallets that don't announce themselves still inject a provider: OKX Wallet as okxwallet, MetaMask (and others) as ethereum.
  function fallback() {
    const have = (p) => [...found.values()].some((d) => d.provider === p);
    const named = (re) => [...found.values()].some((d) => re.test(d.info.name || ''));
    if (window.okxwallet && !have(window.okxwallet) && !named(/OKX/i)) found.set('okx', { info: { name: 'OKX Wallet', icon: '' }, provider: window.okxwallet });
    const eth = window.ethereum;
    if (eth && eth !== window.okxwallet && !have(eth)) {
      const name = eth.isOkxWallet ? 'OKX Wallet' : eth.isMetaMask ? 'MetaMask' : 'Browser wallet';
      if (!named(new RegExp('^' + name + '$', 'i'))) found.set('injected', { info: { name, icon: '' }, provider: eth });
    }
  }

  // ------------------------------------------------------------ state
  const S = { provider: null, name: '', account: null, chain: null, balance: null };
  const right = () => !!S.account && (!NET || S.chain === NET.chainId);
  const low = () => !!NET && NET.chainId !== 196 && S.balance != null && S.balance < 0.002;
  const state = () => ({ name: S.name, account: S.account, chain: S.chain, balance: S.balance, right: right(), low: low() });
  const emit = () => { draw(); dispatchEvent(new CustomEvent('oc:wallet', { detail: state() })); };

  async function rpc(method, params) {
    let err;
    for (const url of (NET && NET.rpc) || []) {
      try {
        const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
        const b = await r.json();
        if (b.error) throw new Error(b.error.message);
        return b.result;
      } catch (e) { err = e; }
    }
    throw err || new Error('no RPC');
  }
  async function readChain() { try { S.chain = Number(await S.provider.request({ method: 'eth_chainId' })); } catch (e) { S.chain = null; } }
  async function refreshBalance() {
    if (!S.account || !right()) { S.balance = null; return; }
    try { S.balance = Number(BigInt(await rpc('eth_getBalance', [S.account, 'latest']))) / 1e18; } catch (e) { /* balance is a nicety */ }
  }
  function listen(p) {
    if (!p.on || p.__ocListen) return;
    p.__ocListen = true;
    p.on('chainChanged', async (c) => { if (p !== S.provider) return; S.chain = Number(c); S.balance = null; emit(); await refreshBalance(); emit(); });
    p.on('accountsChanged', async (accs) => {
      if (p !== S.provider) return;
      S.account = accs && accs[0] ? accs[0] : null;
      if (S.account) dispatchEvent(new CustomEvent('oc:account', { detail: S.account }));
      S.balance = null; emit(); await refreshBalance(); emit();
    });
  }
  async function ensureChain() {
    if (!NET || !S.provider) return;
    if (Number(await S.provider.request({ method: 'eth_chainId' })) === NET.chainId) return;
    try { await S.provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: NET.chain.chainId }] }); }
    catch (e) {
      if (e.code === 4902 || (e.data && e.data.originalError && e.data.originalError.code === 4902)) await S.provider.request({ method: 'wallet_addEthereumChain', params: [NET.chain] });
      else throw e;
    }
  }
  async function switchNow(say) {
    say = say || sayHere;
    try { say(() => T('Approve the network switch in your wallet…')); await ensureChain(); await readChain(); say(''); }
    catch (e) { say(e.code === 4001 ? () => T('You declined the switch. Overclock here needs {net}.', { net: T(NET.name) }) : (e.message || String(e)), true); }
    await refreshBalance();
    emit();
  }
  async function connect(d) {
    try {
      sayHere(() => T('Approve the connection in {name}…', { name: d.info.name }));
      const [a] = await d.provider.request({ method: 'eth_requestAccounts' });
      if (!a) throw new Error(T('The wallet gave no address.'));
      S.provider = d.provider; S.name = d.info.name; S.account = a;
      try { localStorage.setItem(KEY, d.info.name); } catch (e) { /* storage blocked */ }
      listen(d.provider);
      sayHere('');
      dispatchEvent(new CustomEvent('oc:account', { detail: a }));
      await readChain();
      emit();
      // ask to switch straight away; if they decline, the button offers it again instead of failing
      if (NET && S.chain !== NET.chainId) { try { await ensureChain(); await readChain(); } catch (e) { /* the switch button stays */ } }
      await refreshBalance();
      emit();
      if (right() && !low()) close();
    } catch (e) { sayHere(e.code === 4001 ? () => T('You declined it in your wallet.') : (e.message || String(e)), true); }
  }
  function disconnect() {
    S.provider = null; S.name = ''; S.account = null; S.chain = null; S.balance = null;
    try { localStorage.removeItem(KEY); } catch (e) { /* storage blocked */ }
    emit();
  }
  // A wallet connected before (in this browser) is picked up again without a prompt, if it still shares the address.
  async function restore() {
    let name = null;
    try { name = localStorage.getItem(KEY); } catch (e) { /* storage blocked */ }
    if (!name || S.account) return;
    const d = wallets().find((w) => w.info.name === name);
    if (!d) return;
    try {
      const [a] = await d.provider.request({ method: 'eth_accounts' });
      if (!a || S.account) return;
      S.provider = d.provider; S.name = d.info.name; S.account = a;
      listen(d.provider);
      dispatchEvent(new CustomEvent('oc:account', { detail: a }));
      await readChain(); emit(); await refreshBalance(); emit();
    } catch (e) { /* stay disconnected */ }
  }
  // One tap for free test OKB: the faucet next to this page (scripts/debug-server.js) or NET.faucetApi sends some to
  // the connected wallet. Where there is none (a static host), say so and point at the OKX faucet.
  async function faucet(say) {
    say = say || sayHere;
    say(() => T('Sending you free test OKB…'));
    try {
      const r = await fetch(NET.faucetApi || '/__faucet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address: S.account }) });
      const j = await r.json().catch(() => null);
      if (!j) throw new Error(T('There is no faucet next to this page. Use the OKX faucet link.'));
      if (!j.ok) throw new Error(j.error);
      const link = `<a href="${NET.explorer}/tx/${j.hash}" target="_blank" rel="noopener">${short(j.hash)}</a>`;
      say(() => T('{n} test OKB is on its way: {tx}', { n: j.amount, tx: link }));
      for (let i = 0; i < 20; i++) { await sleep(1500); const rc = await rpc('eth_getTransactionReceipt', [j.hash]).catch(() => null); if (rc) break; }
      say(() => T('{n} test OKB arrived. You can post a job now.', { n: j.amount }));
      await refreshBalance();
      emit();
      return true;
    } catch (e) { say(e.message || String(e), true); return false; }
  }

  // ------------------------------------------------------------ the top-bar button and the chooser
  let note = null; // [fn, bad]: what the chooser says, re-said when the language changes
  function sayHere(text, bad) {
    note = text ? [typeof text === 'function' ? text : () => text, !!bad] : null;
    const el = $('walletNote');
    if (!el) return;
    el.classList.toggle('bad', !!(note && note[1]));
    el.innerHTML = note ? note[0]() : '';
  }
  const netName = () => (NET ? T(NET.name) : '');
  const dappLink = () => location.host + location.pathname + location.search + location.hash;
  const metamaskLink = () => 'https://metamask.app.link/dapp/' + dappLink();
  const okxLink = () => 'https://www.okx.com/download?deeplink=' + encodeURIComponent('okx://wallet/dapp/url?dappUrl=' + encodeURIComponent(location.href));
  const ICON = {
    metamask: '<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#f6851b"/><path fill="#fff" d="M7 7.5l6.5 5h5l6.5-5-1.6 8.2 1.6 5.3-4.6 2.5-3.4-1.8h-2l-3.4 1.8L7 21l1.6-5.3z"/><path fill="#f6851b" d="M11.6 17.2l2.4.4-1 1.8zM20.4 17.2l-2.4.4 1 1.8z"/></svg>',
    okx: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="5" fill="#000"/><path fill="#fff" d="M5 5h4.5v4.5H5zM14.5 5H19v4.5h-4.5zM9.75 9.75h4.5v4.5h-4.5zM5 14.5h4.5V19H5zM14.5 14.5H19V19h-4.5z"/></svg>',
    other: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="13" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M15 12.5h3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M6 6l9-3 1 3" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  };
  const iconOf = (d) => (d.info.icon && /^data:image\//.test(d.info.icon) ? `<img alt="" src="${esc(d.info.icon)}">` : ICON[kind(d)]);

  function drawButton() {
    if (!btn) return;
    btn.classList.remove('on', 'warn');
    if (!S.account) { btn.innerHTML = `<span>${T('Connect wallet')}</span>`; btn.setAttribute('aria-label', T('Connect wallet')); return; }
    if (!right()) {
      btn.classList.add('warn');
      btn.innerHTML = `<i class="wdot"></i><span class="long">${T('Switch to {net}', { net: esc(netName()) })}</span><span class="short">${T('Switch network')}</span>`;
      btn.setAttribute('aria-label', T('Switch to {net}', { net: netName() }));
      return;
    }
    btn.classList.add('on');
    btn.innerHTML = `<i class="wdot"></i><span>${short(S.account)}</span>`;
    btn.setAttribute('aria-label', T('Wallet {addr} on {net}', { addr: short(S.account), net: netName() }));
  }
  function drawSheet() {
    if (!body) return;
    if (S.account) {
      const ok = right();
      body.innerHTML = `<h2 id="walletTitle">${T('Your wallet')}</h2>
        <div class="wrow"><span class="label">${esc(S.name)}</span><code>${short(S.account)}</code></div>
        <div class="wrow"><span class="label">${T('Network')}</span>${ok ? `<span class="tag ok">${esc(netName())}</span>` : `<span class="tag bad">${T('Wrong network')}</span>`}</div>
        ${ok ? '' : `<button type="button" class="btn primary wide" id="walletSwitch">${T('Switch to {net}', { net: esc(netName()) })}</button><p class="label">${T('One tap. It changes nothing else in your wallet.')}</p>`}
        ${ok && S.balance != null ? `<div class="wrow"><span class="label">${T('Balance')}</span><span id="walletBal">${T('{n} OKB', { n: S.balance.toFixed(4) })}</span></div>` : ''}
        ${ok && low() ? `<button type="button" class="btn primary wide" id="walletFaucet">${T('Get test OKB')}</button>${NET.faucet ? `<a class="label" href="${NET.faucet}" target="_blank" rel="noopener">${T('or the OKX faucet')}</a>` : ''}` : ''}
        ${ok && location.hash.split('?')[0] !== '#run' ? `<a class="btn wide" href="#run" data-close>${T('Run a job')} <span class="arr">→</span></a>` : ''}
        <p class="label" id="walletNote" role="status"></p>
        <button type="button" class="linkish" id="walletOff">${T('Disconnect')}</button>`;
      if ($('walletSwitch')) $('walletSwitch').onclick = () => switchNow();
      if ($('walletFaucet')) $('walletFaucet').onclick = async (e) => { e.target.disabled = true; if (!(await faucet())) e.target.disabled = false; };
      $('walletOff').onclick = disconnect;
    } else {
      const list = wallets();
      const has = (k) => list.find((d) => kind(d) === k);
      const rows = [];
      // MetaMask first, then OKX Wallet: connect when the browser has it, else open this page in its app (or get it)
      for (const [k, name, app, get] of [['metamask', 'MetaMask', metamaskLink(), 'https://metamask.io/download/'], ['okx', 'OKX Wallet', okxLink(), 'https://web3.okx.com/download']]) {
        const d = has(k);
        if (d) rows.push(`<button type="button" class="wopt" data-w="${esc(d.info.uuid || d.info.name)}">${iconOf(d)}<span><b>${esc(d.info.name)}</b><small>${T('Detected in this browser')}</small></span></button>`);
        else if (phone) rows.push(`<a class="wopt" href="${esc(app)}">${ICON[k]}<span><b>${name}</b><small>${T('Opens this page in the {name} app', { name })}</small></span></a>`);
        else rows.push(`<a class="wopt dim" href="${get}" target="_blank" rel="noopener">${ICON[k]}<span><b>${name}</b><small>${T('Not installed · get the extension')}</small></span></a>`);
      }
      for (const d of list.filter((x) => kind(x) === 'other')) rows.push(`<button type="button" class="wopt" data-w="${esc(d.info.uuid || d.info.name)}">${iconOf(d)}<span><b>${esc(T(d.info.name))}</b><small>${T('Detected in this browser')}</small></span></button>`);
      body.innerHTML = `<h2 id="walletTitle">${T('Connect a wallet')}</h2>
        <p class="label">${NET ? T('Overclock runs jobs on {net}. Connecting only shares your address.', { net: esc(netName()) }) : T('Connecting only shares your address.')}</p>
        <div class="wopts">${rows.join('')}</div>
        <p class="label" id="walletNote" role="status"></p>
        <p class="label">${T('No wallet? <a href="#replay?play" data-close>Watch a recorded run</a> instead.')}</p>`;
    }
    if (note) sayHere(note[0], note[1]);
  }
  function draw() { drawButton(); if (sheet && !sheet.hidden) drawSheet(); }
  let opener = null;
  function open() {
    if (!sheet) return;
    opener = document.activeElement;
    note = null;
    drawSheet();
    sheet.hidden = false;
    document.documentElement.classList.add('sheet-open');
    const first = sheet.querySelector('.wopt, button.btn, a.btn, button');
    if (first) first.focus({ preventScroll: true });
  }
  function close() {
    if (!sheet || sheet.hidden) return;
    sheet.hidden = true;
    document.documentElement.classList.remove('sheet-open');
    if (opener && opener.focus) opener.focus({ preventScroll: true });
  }
  if (btn) btn.addEventListener('click', () => { if (S.account && !right()) switchNow(); else open(); });
  if (sheet) {
    sheet.addEventListener('click', (e) => {
      const w = e.target.closest('[data-w]');
      if (w) { const d = wallets().find((x) => (x.info.uuid || x.info.name) === w.dataset.w); if (d) connect(d); return; }
      if (e.target.closest('[data-close]')) close();
    });
    addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  }
  // "Connect wallet & run a job" and the like: anything marked data-connect opens the chooser when no wallet is connected
  document.addEventListener('click', (e) => { const c = e.target.closest('[data-connect]'); if (c && !S.account) setTimeout(open, 0); });
  addEventListener('hashchange', () => { if (sheet && !sheet.hidden) drawSheet(); });
  addEventListener('oc:lang', () => { draw(); });

  // Ask for wallets last: one may answer synchronously, and drawing it needs everything above.
  addEventListener('eip6963:announceProvider', (e) => {
    const d = e.detail;
    if (!d || !d.info || !d.provider) return;
    found.set(d.info.uuid || d.info.name, d);
    draw();
  });
  dispatchEvent(new Event('eip6963:requestProvider'));
  window.OCWallet = { NET, state, provider: () => S.provider, wallets, open, close, connect, ensureChain, switchNow, faucet, refreshBalance, disconnect, short };
  setTimeout(() => { fallback(); draw(); restore(); }, 450);
  draw();
})();
