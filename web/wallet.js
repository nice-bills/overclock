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
// MetaMask is listed first, then OKX Wallet, then any other. Where the browser has no MetaMask (Safari on a phone, a
// computer without the extension), tapping MetaMask connects to the MetaMask app remotely with MetaMask Connect (see
// "MetaMask without the extension" below); a smaller link still opens this page inside the MetaMask app. OKX Wallet
// without its extension gets a link that opens this page in the OKX app.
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
  const S = { provider: null, name: '', account: null, chain: null, balance: null, via: '' };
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
      await adopt(d, a, '');
    } catch (e) { sayHere(e.code === 4001 ? () => T('You declined it in your wallet.') : (e.message || String(e)), true); }
  }
  // The wallet said yes with address a: from here on every page uses d.provider. via is 'remote' for MetaMask Connect.
  async function adopt(d, a, via) {
    S.provider = d.provider; S.name = d.info.name; S.account = a; S.via = via;
    try { localStorage.setItem(KEY, d.info.name); if (via) localStorage.setItem(VIA, via); else localStorage.removeItem(VIA); } catch (e) { /* storage blocked */ }
    listen(d.provider);
    sayHere('');
    dispatchEvent(new CustomEvent('oc:account', { detail: a }));
    await readChain();
    emit();
    // ask to switch straight away; if they decline, the button offers it again instead of failing. Not on a phone
    // connected remotely: that would send the person to the MetaMask app again with no tap of theirs, which Safari may
    // block; the Switch button there is one tap and opens the app reliably.
    if (NET && S.chain !== NET.chainId && !(via && phone)) { try { await ensureChain(); await readChain(); } catch (e) { /* the switch button stays */ } }
    await refreshBalance();
    emit();
    if (right() && !low()) close();
  }
  function disconnect() {
    if (S.via && mmClient) mmClient.disconnect().catch(() => {});
    S.provider = null; S.name = ''; S.account = null; S.chain = null; S.balance = null; S.via = '';
    try { localStorage.removeItem(KEY); localStorage.removeItem(VIA); } catch (e) { /* storage blocked */ }
    emit();
  }

  // ------------------------------------------------------------ MetaMask without the extension
  // Safari on a phone has no wallet inside it, so tapping MetaMask there starts a remote connection with MetaMask Connect
  // (@metamask/connect-evm, MetaMask's successor to @metamask/sdk): the MetaMask app opens to an approval, the person
  // approves and comes back, and the page is connected through MetaMask's relay. Later requests (switching network,
  // posting a job) open the app the same way. On a computer without the extension it gives a QR code for the app instead.
  // It needs no API key: the one network it must know is this page's, with its public RPC. It is loaded from jsdelivr,
  // pinned, only once someone opens the chooser without MetaMask in the browser, so the page itself stays light. Its own
  // pop-ups are off (headless): the chooser shows the waiting state, the QR code and the retry, in both languages.
  const MM_CONNECT = 'https://cdn.jsdelivr.net/npm/@metamask/connect-evm@2.1.1/+esm';
  const QR_LIB = 'https://cdn.jsdelivr.net/npm/@paulmillr/qr@0.2.1/+esm';
  const VIA = KEY + ':via';
  const WAIT_MS = window.OC_WAIT_MS || 120000; // after this with no answer from the app, offer Try again (OC_WAIT_MS: the tests)
  const dbg = (data) => { try { if (window.OverclockDebug) window.OverclockDebug.log('wallet', Object.assign({ wallet: 'MetaMask Connect' }, data)); } catch (e) { /* never break the page */ } };
  const R = { phase: '', link: '', qr: '', why: '', msg: '', run: 0 }; // phase: '' | 'loading' | 'waiting' | 'failed'
  let mmClient = null, mmLoading = null, mmModule = null;
  const mmPrefetch = () => { if (!mmModule) mmModule = import(MM_CONNECT).catch((e) => { mmModule = null; throw e; }); return mmModule; };
  function mmLoad() {
    if (mmLoading) return mmLoading;
    const t0 = Date.now();
    dbg({ phase: 'load' });
    mmLoading = mmPrefetch().then((m) => m.createEVMClient({
      dapp: { name: 'Overclock', url: location.href.split('#')[0] },
      api: { supportedNetworks: NET ? { [NET.chain.chainId]: NET.rpc[0] } : {} },
      analytics: { enabled: false },
      ui: { headless: true },
      skipAutoAnnounce: true, // it is MetaMask in the chooser already, not a second wallet
      mobile: { preferredOpenLink: openApp },
      eventHandlers: { displayUri: showUri },
    })).then((c) => { mmClient = c; dbg({ phase: 'loaded', ms: Date.now() - t0 }); return c; },
      (e) => { mmLoading = null; dbg({ phase: 'load-fail', msg: String(e && e.message || e).slice(0, 200) }); throw e; });
    return mmLoading;
  }
  // The SDK hands over a link to the MetaMask app: for the connection, and again for every request that needs approving.
  function openApp(link) {
    R.link = link;
    dbg({ phase: 'open-app' }); // never the link itself: it carries the session key
    if (R.phase) draw();
    try { (window.OC_LAUNCH || ((l) => { location.href = l; }))(link); } catch (e) { /* the Open MetaMask button is there */ } // OC_LAUNCH: the tests
  }
  // On a computer: the same request as a QR code for the MetaMask app's scanner.
  function showUri(uri) {
    if (phone) { if (!R.link) R.link = uri; return; }
    dbg({ phase: 'qr' });
    import(QR_LIB).then((q) => { R.qr = q.default(uri, 'svg'); R.link = uri; draw(); }, () => { R.link = uri; draw(); });
  }
  const mmProvider = (c) => {
    const p = c.getProvider();
    if (window.OverclockDebug && window.OverclockDebug.wrapWallet) window.OverclockDebug.wrapWallet(p, 'MetaMask Connect');
    return { info: { name: 'MetaMask' }, provider: p };
  };
  async function connectRemote() {
    const run = ++R.run;
    Object.assign(R, { phase: 'loading', link: '', qr: '', why: '', msg: '' });
    note = null;
    draw();
    let timer = null;
    try {
      const c = await mmLoad();
      if (run !== R.run) return;
      R.phase = 'waiting'; draw();
      const late = new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error('timeout'), { code: 'timeout' })), WAIT_MS); });
      const r = await Promise.race([c.connect({ chainIds: NET ? [NET.chain.chainId] : undefined }), late]);
      if (run !== R.run) return;
      const a = r && r.accounts && r.accounts[0];
      if (!a) throw new Error(T('The wallet gave no address.'));
      dbg({ phase: 'connected' });
      R.phase = '';
      await adopt(mmProvider(c), a, 'remote');
    } catch (e) {
      if (run !== R.run) return;
      const code = e && (e.code || (e.data && e.data.code));
      R.phase = 'failed'; R.why = code === 4001 ? 'declined' : code === 'timeout' ? 'timeout' : 'error'; R.msg = (e && (e.message || String(e))) || '';
      dbg({ phase: 'connect-fail', code: code, msg: R.msg.slice(0, 200) });
      if (mmClient) mmClient.disconnect().catch(() => {}); // a fresh request next time, not the stale one
      draw();
    } finally { clearTimeout(timer); }
  }
  function cancelRemote() {
    R.run++; R.phase = '';
    dbg({ phase: 'cancel' });
    if (mmClient) mmClient.disconnect().catch(() => {});
    draw();
  }
  // Back on the page after connecting remotely (Safari may even have reloaded it): the SDK keeps the session, so pick it up.
  async function restoreRemote() {
    try {
      const c = await mmLoad();
      if (S.account || c.status !== 'connected') return;
      const d = mmProvider(c);
      const [a] = await d.provider.request({ method: 'eth_accounts' });
      if (!a || S.account) return;
      S.provider = d.provider; S.name = d.info.name; S.account = a; S.via = 'remote';
      listen(d.provider);
      dispatchEvent(new CustomEvent('oc:account', { detail: a }));
      await readChain(); emit(); await refreshBalance(); emit();
    } catch (e) { /* stay disconnected */ }
  }
  // A wallet connected before (in this browser) is picked up again without a prompt, if it still shares the address.
  async function restore() {
    let name = null;
    try { name = localStorage.getItem(KEY); } catch (e) { /* storage blocked */ }
    if (!name || S.account) return;
    const d = wallets().find((w) => w.info.name === name);
    let via = null;
    try { via = localStorage.getItem(VIA); } catch (e) { /* storage blocked */ }
    if (via === 'remote' && !(d && kind(d) === 'metamask')) { restoreRemote(); return; }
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
    metamask: '<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#fff"/><g transform="translate(5.5 6) scale(0.6)"><g stroke-linecap="round" stroke-linejoin="round" stroke-width=".25"><path d="m32.9582 1-13.1341 9.7183 2.4424-5.72731z" fill="#e17726" stroke="#e17726"/><g fill="#e27625" stroke="#e27625"><path d="m2.66296 1 13.01714 9.809-2.3254-5.81802z"/><path d="m28.2295 23.5335-3.4947 5.3386 7.4829 2.0603 2.1436-7.2823z"/><path d="m1.27281 23.6501 2.13055 7.2823 7.46994-2.0603-3.48166-5.3386z"/><path d="m10.4706 14.5149-2.0786 3.1358 7.405.3369-.2469-7.969z"/><path d="m25.1505 14.5149-5.1575-4.58704-.1688 8.05974 7.4049-.3369z"/><path d="m10.8733 28.8721 4.4819-2.1639-3.8583-3.0062z"/><path d="m20.2659 26.7082 4.4689 2.1639-.6105-5.1701z"/></g><path d="m24.7348 28.8721-4.469-2.1639.3638 2.9025-.039 1.231z" fill="#d5bfb2" stroke="#d5bfb2"/><path d="m10.8732 28.8721 4.1572 1.9696-.026-1.231.3508-2.9025z" fill="#d5bfb2" stroke="#d5bfb2"/><path d="m15.1084 21.7842-3.7155-1.0884 2.6243-1.2051z" fill="#233447" stroke="#233447"/><path d="m20.5126 21.7842 1.0913-2.2935 2.6372 1.2051z" fill="#233447" stroke="#233447"/><path d="m10.8733 28.8721.6495-5.3386-4.13117.1167z" fill="#cc6228" stroke="#cc6228"/><path d="m24.0982 23.5335.6366 5.3386 3.4946-5.2219z" fill="#cc6228" stroke="#cc6228"/><path d="m27.2291 17.6507-7.405.3369.6885 3.7966 1.0913-2.2935 2.6372 1.2051z" fill="#cc6228" stroke="#cc6228"/><path d="m11.3929 20.6958 2.6242-1.2051 1.0913 2.2935.6885-3.7966-7.40495-.3369z" fill="#cc6228" stroke="#cc6228"/><path d="m8.392 17.6507 3.1049 6.0513-.1039-3.0062z" fill="#e27525" stroke="#e27525"/><path d="m24.2412 20.6958-.1169 3.0062 3.1049-6.0513z" fill="#e27525" stroke="#e27525"/><path d="m15.797 17.9876-.6886 3.7967.8704 4.4833.1949-5.9087z" fill="#e27525" stroke="#e27525"/><path d="m19.8242 17.9876-.3638 2.3584.1819 5.9216.8704-4.4833z" fill="#e27525" stroke="#e27525"/><path d="m20.5127 21.7842-.8704 4.4834.6236.4406 3.8584-3.0062.1169-3.0062z" fill="#f5841f" stroke="#f5841f"/><path d="m11.3929 20.6958.104 3.0062 3.8583 3.0062.6236-.4406-.8704-4.4834z" fill="#f5841f" stroke="#f5841f"/><path d="m20.5906 30.8417.039-1.231-.3378-.2851h-4.9626l-.3248.2851.026 1.231-4.1572-1.9696 1.4551 1.1921 2.9489 2.0344h5.0536l2.962-2.0344 1.442-1.1921z" fill="#c0ac9d" stroke="#c0ac9d"/><path d="m20.2659 26.7082-.6236-.4406h-3.6635l-.6236.4406-.3508 2.9025.3248-.2851h4.9626l.3378.2851z" fill="#161616" stroke="#161616"/><path d="m33.5168 11.3532 1.1043-5.36447-1.6629-4.98873-12.6923 9.3944 4.8846 4.1205 6.8983 2.0085 1.52-1.7752-.6626-.4795 1.0523-.9588-.8054-.622 1.0523-.8034z" fill="#763e1a" stroke="#763e1a"/><path d="m1 5.98873 1.11724 5.36447-.71451.5313 1.06527.8034-.80545.622 1.05228.9588-.66255.4795 1.51997 1.7752 6.89835-2.0085 4.8846-4.1205-12.69233-9.3944z" fill="#763e1a" stroke="#763e1a"/><path d="m32.0489 16.5234-6.8983-2.0085 2.0786 3.1358-3.1049 6.0513 4.1052-.0519h6.1318z" fill="#f5841f" stroke="#f5841f"/><path d="m10.4705 14.5149-6.89828 2.0085-2.29944 7.1267h6.11883l4.10519.0519-3.10487-6.0513z" fill="#f5841f" stroke="#f5841f"/><path d="m19.8241 17.9876.4417-7.5932 2.0007-5.4034h-8.9119l2.0006 5.4034.4417 7.5932.1689 2.3842.013 5.8958h3.6635l.013-5.8958z" fill="#f5841f" stroke="#f5841f"/></g></g></svg>',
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
    } else if (R.phase) {
      drawRemote();
    } else {
      const list = wallets();
      const has = (k) => list.find((d) => kind(d) === k);
      const rows = [];
      // MetaMask first: connect when the browser has it, else connect to the MetaMask app remotely (MetaMask Connect)
      const mm = has('metamask');
      if (mm) rows.push(`<button type="button" class="wopt" data-w="${esc(mm.info.uuid || mm.info.name)}">${iconOf(mm)}<span><b>${esc(mm.info.name)}</b><small>${T('Detected in this browser')}</small></span></button>`);
      else rows.push(`<button type="button" class="wopt" id="walletMM">${ICON.metamask}<span><b>MetaMask</b><small>${phone ? T('Opens MetaMask to approve, then come back here') : T('Scan a QR code with the MetaMask app')}</small></span></button>`);
      // then OKX Wallet: connect when the browser has it, else open this page in its app (or get it)
      const okx = has('okx');
      if (okx) rows.push(`<button type="button" class="wopt" data-w="${esc(okx.info.uuid || okx.info.name)}">${iconOf(okx)}<span><b>${esc(okx.info.name)}</b><small>${T('Detected in this browser')}</small></span></button>`);
      else if (phone) rows.push(`<a class="wopt" href="${esc(okxLink())}">${ICON.okx}<span><b>OKX Wallet</b><small>${T('Opens this page in the {name} app', { name: 'OKX Wallet' })}</small></span></a>`);
      else rows.push(`<a class="wopt dim" href="https://web3.okx.com/download" target="_blank" rel="noopener">${ICON.okx}<span><b>OKX Wallet</b><small>${T('Not installed · get the extension')}</small></span></a>`);
      for (const d of list.filter((x) => kind(x) === 'other')) rows.push(`<button type="button" class="wopt" data-w="${esc(d.info.uuid || d.info.name)}">${iconOf(d)}<span><b>${esc(T(d.info.name))}</b><small>${T('Detected in this browser')}</small></span></button>`);
      // the old way stays as a small fallback: this page inside MetaMask's own browser (or, on a computer, the extension)
      const alt = mm ? '' : phone ? `<a class="label wsub" id="walletMMApp" href="${esc(metamaskLink())}">${T('Or open this page in the MetaMask app')}</a>`
        : `<a class="label wsub" id="walletMMGet" href="https://metamask.io/download/" target="_blank" rel="noopener">${T('Or get the MetaMask extension')}</a>`;
      body.innerHTML = `<h2 id="walletTitle">${T('Connect a wallet')}</h2>
        <p class="label">${NET ? T('Overclock runs jobs on {net}. Connecting only shares your address.', { net: esc(netName()) }) : T('Connecting only shares your address.')}</p>
        <div class="wopts">${rows.join('')}</div>${alt}
        <p class="label" id="walletNote" role="status"></p>
        <p class="label">${T('No wallet? <a href="#replay?play" data-close>Watch a recorded run</a> instead.')}</p>`;
      if ($('walletMM')) $('walletMM').onclick = connectRemote;
    }
    if (note) sayHere(note[0], note[1]);
  }
  // The chooser while connecting to the MetaMask app: what is happening, what to do, and a way out.
  function drawRemote() {
    const loading = R.phase === 'loading', failed = R.phase === 'failed';
    let title, text, extra = '', acts = '';
    if (failed) {
      title = R.why === 'declined' ? T('You declined it in MetaMask') : R.why === 'timeout' ? T('MetaMask did not answer') : T('Could not reach MetaMask');
      text = R.why === 'declined' ? T('Nothing was shared. Try again when you are ready.')
        : R.why === 'timeout' ? T('If you approved in MetaMask, come back to this tab and try again.')
        : `${T('Check your connection and try again.')}${R.msg ? ` <small>(${esc(R.msg.slice(0, 120))})</small>` : ''}`;
      acts = `<button type="button" class="btn primary wide" id="walletRetry">${T('Try again')}</button>
        ${phone ? `<a class="btn wide" href="${esc(metamaskLink())}">${T('Open this page in the MetaMask app')}</a>` : ''}
        <button type="button" class="linkish" id="walletBack">${T('Choose another wallet')}</button>`;
    } else if (phone) {
      title = loading ? T('Starting MetaMask…') : T('Approve in MetaMask');
      text = '';
      extra = `<ol class="wsteps"><li>${T('MetaMask opens and asks to connect')}</li><li>${T('Tap Connect')}</li><li>${T('Come back to this tab. It connects by itself.')}</li></ol>`;
      acts = `${R.link ? `<a class="btn primary wide" id="walletOpenApp" href="${esc(R.link)}">${T('Open MetaMask')}</a><p class="label">${T('MetaMask did not open? Tap the button.')}</p>` : ''}
        <button type="button" class="linkish" id="walletCancel">${T('Cancel')}</button>`;
    } else {
      title = T('Scan with MetaMask');
      text = T('Open the MetaMask app on your phone, tap the scan button, and scan this code.');
      extra = R.qr ? `<div class="wqr" role="img" aria-label="${esc(T('QR code to connect MetaMask'))}">${R.qr}</div>` : `<div class="wqr empty"><span class="label">${T('Preparing the code…')}</span></div>`;
      acts = `<button type="button" class="linkish" id="walletCancel">${T('Cancel')}</button>`;
    }
    body.innerHTML = `<h2 id="walletTitle">${title}</h2>
      <div class="wwait${failed || (!phone && R.qr) ? ' stop' : ''}" aria-live="polite">
        ${!phone && !failed ? '' : `<div class="wlogo">${ICON.metamask}</div>`}
        ${text ? `<p class="label">${text}</p>` : ''}${extra}
        <div class="wacts">${acts}</div>
      </div>
      <p class="label" id="walletNote" role="status"></p>`;
    if ($('walletRetry')) $('walletRetry').onclick = connectRemote;
    if ($('walletCancel')) $('walletCancel').onclick = cancelRemote;
    if ($('walletBack')) $('walletBack').onclick = () => { R.phase = ''; draw(); };
  }
  // Once a wallet is connected the page stops asking: "Connect wallet & run a job" becomes "Run a job", and hints about
  // not needing a wallet (data-no-wallet) go away. The top-bar address pill is then the only wallet control.
  function drawPage() {
    for (const el of document.querySelectorAll('[data-connect]')) el.textContent = S.account ? T('Run a job') : T('Connect wallet & run a job');
    for (const el of document.querySelectorAll('[data-no-wallet]')) el.hidden = !!S.account;
  }
  function draw() { drawButton(); drawPage(); if (sheet && !sheet.hidden) drawSheet(); }
  let opener = null;
  function open() {
    if (!sheet) return;
    opener = document.activeElement;
    note = null;
    if (!S.account && !wallets().some((d) => kind(d) === 'metamask')) mmPrefetch().catch(() => {}); // loads the code early; nothing connects until a tap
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
