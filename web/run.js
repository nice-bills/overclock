// "Run a job": post a ready-made machine as an Overclock job from the browser, approve it in OKX Wallet (or any
// injected wallet), then watch an operator claim it, the challenge window run out and the result finalize, and
// check that result with the TAP-02 evaluator in this page. No libraries: JSON-RPC and ABI by hand, like board.js.
//
// Runs against the v2 Overclock contract (contracts/Overclock.sol): X Layer mainnet (196) when deployments/196.json has
// a `v2Overclock` address, else the testnet playground (1952; set `v2Overclock` in deployments/1952.json). Both are inlined
// as #run-config by scripts/build-web.js. The poster pays only the fee; whoever claims puts up bondFor(jobId), which is
// the contract's minimum bond plus a share of the fee. If a watcher challenges, the dispute is played 16 ways at a time
// (reveal16 / pick16) down to one gate, and no wallet is needed for that: operators and watchers do it.
(function () {
  const $ = (id) => document.getElementById(id);
  let CFG = null;
  try { CFG = JSON.parse($('run-config').textContent); } catch (e) { /* not inlined */ }
  if (!CFG) { $('run').querySelector('.runapp').innerHTML = `<p class="empty">${T('This page was built without a network to post to.')}</p>`; return; }
  const NET = CFG.networks[CFG.default];
  if (!NET?.overclock) { $('run').querySelector('.runapp').innerHTML = '<p class="empty">' + T('No v2 contract is configured for this network yet. Add its address to deployments/1952.json or deployments/196.json as <code>v2Overclock</code>, then rebuild.') + '</p>'; return; }
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  // Amounts are exact: OKB text <-> wei as BigInt, never through a float.
  const parseOkb = (t) => { const m = /^(\d*)\.?(\d*)$/.exec(t.trim()); if (!m || !(m[1] + m[2]) || m[2].length > 18) return null; return BigInt(m[1] || '0') * 10n ** 18n + BigInt((m[2] + '0'.repeat(18)).slice(0, 18)); };
  const okb = (wei) => { const w = BigInt(wei), frac = (w % 10n ** 18n).toString().padStart(18, '0').replace(/0+$/, ''); return (w / 10n ** 18n).toString() + (frac ? '.' + frac : ''); };
  const short = (a) => a.slice(0, 6) + '…' + a.slice(-4);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // What this script says in words, by element id: [fn, isHtml]. It is said again if the language changes.
  const said = new Map();
  function put(id, fn, html) { said.set(id, [fn, !!html]); const el = $(id), v = fn(); if (html) el.innerHTML = v; else el.textContent = v; }
  function unput(id) { said.delete(id); $(id).innerHTML = ''; }
  // postJob(address,uint256,bytes,bytes,uint32,bool) jobs(uint256) window() bond() bondBps() feeBps() bondFor(uint256) finalize(uint256)
  const SEL = { postJob: '0x89fbb96e', jobs: '0x180aedf3', window: '0x461645bf', bond: '0x64c9ec6f', bondBps: '0x761d4a39', feeBps: '0x24a9d853', bondFor: '0xe0b91f92', finalize: '0x05261aea', cancel: '0x40e58ee5', openedAt: '0x07f9f760', cancelled: '0xe050be57', netlist: '0x3fc4be56', info: '0x084d60f1' };
  const CANCEL_WINDOWS = 4; // Overclock.CANCEL_WINDOWS: the poster may take an unclaimed job's fee back after this many windows
  const JOB_POSTED = '0xd521bb07d01dfe38c9ddc989b6cbe19f6b408f2a298e263da79cd3bbc5278f4d';
  const PATTERNS = { glider: '.O./..O/OOO', lwss: '.O..O/O..../O...O/OOOO.', rpentomino: '.OO/OO./.O.', toad: '.OOO/OOO.', blinker: 'OOO' };

  // ------------------------------------------------------------ chain reads
  let nid = 0;
  async function rpc(method, params) {
    let err;
    for (const url of NET.rpc) {
      try {
        const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++nid, method, params }) });
        const b = await r.json();
        if (b.error) throw new Error(b.error.message);
        return b.result;
      } catch (e) { err = e; }
    }
    throw err;
  }
  const word = (n) => BigInt(n).toString(16).padStart(64, '0');
  const slot = (h, i) => h.slice(2 + 64 * i, 66 + 64 * i);
  const num = (h, i) => Number(BigInt('0x' + slot(h, i)));
  const bytesAt = (h, i) => { const off = num(h, i) * 2; const len = Number(BigInt('0x' + h.slice(2 + off, 66 + off))); return '0x' + h.slice(66 + off, 66 + off + 2 * len); };
  const call = (to, data) => rpc('eth_call', [{ to, data }, 'latest']);
  const dyn = (hex) => { const h = hex.slice(2); return word(h.length / 2) + h.padEnd(Math.ceil(h.length / 64) * 64, '0'); };
  const readJob = async (jobId) => {
    const h = await call(NET.overclock, SEL.jobs + word(jobId));
    return { fee: BigInt('0x' + slot(h, 4)), poster: '0x' + slot(h, 11).slice(24), claimant: '0x' + slot(h, 13).slice(24), outputs: bytesAt(h, 15), newState: bytesAt(h, 16), claimedAt: num(h, 17), challenged: num(h, 18) > 0, finalized: num(h, 19) === 1 };
  };
  // Chain time, not the browser clock: the window is measured in block timestamps.
  const chainNow = async () => Number(BigInt((await rpc('eth_getBlockByNumber', ['latest', false])).timestamp));
  // What the contract asks (bond, bondBps, feeBps, window), read once; the bond of one job is bondFor(jobId).
  let TERMS = null;
  async function loadTerms() {
    try {
      const g = async (sel) => BigInt(await call(NET.overclock, sel));
      const [bond, bondBps, feeBps, win] = await Promise.all([g(SEL.bond), g(SEL.bondBps), g(SEL.feeBps), g(SEL.window)]);
      TERMS = { bond, bondBps, feeBps, window: Number(win) };
      preview();
    } catch (e) { /* the summary just omits the bond */ }
  }
  const bondIf = (fee) => TERMS.bond + fee * TERMS.bondBps / 10000n;
  const pct = (bps) => String(Number(bps) / 100);

  // ------------------------------------------------------------ machines
  const lifeState = (pattern) => {
    const cells = new Array(64).fill(0);
    PATTERNS[pattern].split('/').forEach((row, dy) => [...row].forEach((ch, dx) => { if (ch === 'O') cells[(1 + dy) * 8 + 1 + dx] = 1; }));
    return TAP02.bytesToHex(TAP02.pack(cells));
  };
  const nib = (bits, k) => bits.slice(13 + 4 * k, 17 + 4 * k).reduce((v, b, i) => v | (b << i), 0);
  const MACHINES = {
    life: {
      id: NET.machines.life, state: () => lifeState($('runPattern').value), beats: () => Number($('runGens').value),
      what: (b) => T('{n} generation{s} of Life', { n: fmt(b), s: b > 1 ? 's' : '' }),
      show: (stateHex) => drawBoard(TAP02.unpack(TAP02.hexToBytes(stateHex), 64)),
    },
    cpu: {
      id: NET.machines.cpu, state: () => CFG.cpuState, beats: () => 16 * Number($('runPasses').value),
      what: (b) => T('{n} beats of the 4-bit CPU', { n: fmt(b) }),
      show: (stateHex, start) => { const s = TAP02.unpack(TAP02.hexToBytes(stateHex), 205); const a = nib(s, 0) | (nib(s, 1) << 4), b = nib(s, 2) | (nib(s, 3) << 4); return `<div class="fib"><span class="label">${start ? T('RAM at the start') : T('RAM after the run')}</span><b>a = ${a}, b = ${b}</b><span class="label">${start ? T('the first two Fibonacci numbers') : T('the last two Fibonacci numbers it computed, mod 256')}</span></div>`; },
    },
  };
  let machine = 'life';
  function drawBoard(cells) {
    return `<div class="lifegrid" role="img" aria-label="${T('8 by 8 board')}">${cells.map((v) => `<i${v ? ' class="on"' : ''}></i>`).join('')}</div>`;
  }
  function preview() {
    const m = MACHINES[machine];
    for (const k of Object.keys(MACHINES)) { $('pick-' + k).setAttribute('aria-pressed', String(k === machine)); $('opts-' + k).hidden = k !== machine; }
    $('runStart').innerHTML = `<span class="label">${T('Starting state')}</span>${m.show(m.state(), true)}`;
    const b = m.beats();
    const fee = parseOkb($('runFee').value);
    const terms = () => !TERMS ? '' : ' ' + T('The operator who claims it puts up a bond of {bond} and loses it if the result is wrong. You put up no bond. {feePct}% of the fee goes to the protocol. Anyone can challenge for {m}m {s}s after the claim.', {
      bond: fee === null ? T('{base} OKB plus {pct}% of the fee', { base: okb(TERMS.bond), pct: pct(TERMS.bondBps) }) : `${okb(bondIf(fee))} OKB`,
      feePct: pct(TERMS.feeBps), m: Math.floor(TERMS.window / 60), s: String(TERMS.window % 60).padStart(2, '0') });
    put('runSummary', () => T('{what} on circuit #{id}. Fee {fee} OKB plus a little gas.', { what: m.what(b), id: m.id, fee: fee === null ? '?' : okb(fee) }) + terms());
  }

  // ------------------------------------------------------------ wallet
  const found = new Map();
  let wallet = null, walletName = '', account = null;
  addEventListener('eip6963:announceProvider', (e) => { found.set(e.detail.info.uuid, e.detail); drawWallet(); });
  dispatchEvent(new Event('eip6963:requestProvider'));
  // Wallets that don't announce themselves (EIP-6963) still inject an EIP-1193 provider: OKX Wallet as okxwallet, MetaMask as ethereum.
  const fallbackWallets = () => {
    if (found.size) return;
    if (window.okxwallet) found.set('okx', { info: { name: 'OKX Wallet', icon: '' }, provider: window.okxwallet });
    if (window.ethereum && window.ethereum !== window.okxwallet) found.set('injected', { info: { name: window.ethereum.isMetaMask ? 'MetaMask' : T('Browser wallet'), icon: '' }, provider: window.ethereum });
  };
  setTimeout(() => { fallbackWallets(); drawWallet(); }, 400);
  // Shared with the owner lookup (web/floor.js), which reads the wallets found here.
  window.OCWallet = { wallets: () => { fallbackWallets(); return [...found.values()]; } };
  function drawWallet() {
    const el = $('runWallet');
    if (account) {
      const right = walletChain === NET.chainId;
      el.innerHTML = `<span class="tag ok">${T('{name} connected', { name: esc(walletName) })}</span> <code>${short(account)}</code> ` +
        (right ? `<span class="label" id="runBal"></span>`
          : `<span class="tag bad" id="runWrongNet">${T('Wrong network')}</span><div class="row"><button type="button" class="btn primary" id="runSwitch">${T('Switch to {net}', { net: esc(NET.chain.chainName) })}</button></div><p class="label">${T('Your wallet is on another network. Overclock here runs on {net}; switching is one tap and changes nothing else.', { net: esc(NET.chain.chainName) })}</p>`);
      if (right) balance();
      else $('runSwitch').onclick = switchNow;
      $('runPost').disabled = !right;
      return;
    }
    if (!found.size) {
      const u = location.href;
      const okx = 'https://www.okx.com/download?deeplink=' + encodeURIComponent('okx://wallet/dapp/url?dappUrl=' + encodeURIComponent(u));
      el.innerHTML = `<p class="muted">${T('No wallet in this browser. On a phone, open this page in OKX Wallet; on a computer, install the OKX Wallet or MetaMask extension and reload.')}</p><div class="row"><a class="btn" href="${okx}">${T('Open in OKX Wallet')}</a><a class="btn" href="#replay?play">${T('No wallet? Watch a recorded run')}</a></div>`;
      return;
    }
    el.innerHTML = '<div class="row"></div>';
    for (const d of found.values()) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn';
      b.innerHTML = (d.info.icon ? `<img alt="" src="${esc(d.info.icon)}">` : '') + T('Connect {name}', { name: esc(d.info.name) });
      b.onclick = () => connect(d);
      el.firstChild.appendChild(b);
    }
  }
  async function ensureChain() {
    if (Number(await wallet.request({ method: 'eth_chainId' })) === NET.chainId) return;
    try { await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: NET.chain.chainId }] }); }
    catch (e) {
      if (e.code === 4902 || (e.data && e.data.originalError && e.data.originalError.code === 4902)) await wallet.request({ method: 'wallet_addEthereumChain', params: [NET.chain] });
      else throw e;
    }
  }
  // The network the wallet is on now (a number), kept current by the wallet's chainChanged event.
  let walletChain = null;
  async function readChain() { try { walletChain = Number(await wallet.request({ method: 'eth_chainId' })); } catch (e) { walletChain = null; } }
  async function switchNow() {
    try { setStatus(() => T('Approve the network switch in your wallet…')); await ensureChain(); await readChain(); setStatus(''); }
    catch (e) { setStatus(e.code === 4001 ? () => T('You declined the switch. Overclock here needs {net}.', { net: NET.chain.chainName }) : (e.message || String(e)), true); }
    drawWallet();
  }
  async function connect(d) {
    try {
      wallet = d.provider; walletName = d.info.name;
      const [a] = await wallet.request({ method: 'eth_requestAccounts' });
      account = a;
      if (wallet.on && !wallet.__ocListen) {
        wallet.on('chainChanged', (c) => { walletChain = Number(c); drawWallet(); });
        wallet.on('accountsChanged', (accs) => { account = accs && accs[0] ? accs[0] : null; if (account) dispatchEvent(new CustomEvent('oc:account', { detail: account })); drawWallet(); if (!account) $('runPost').disabled = true; });
        wallet.__ocListen = true;
      }
      dispatchEvent(new CustomEvent('oc:account', { detail: a }));
      await readChain();
      // ask to switch straight away; if they decline, the page shows a Switch button instead of failing
      if (walletChain !== NET.chainId) { try { await ensureChain(); await readChain(); } catch (e) { /* the button stays */ } }
      drawWallet();
    } catch (e) { setStatus(e.code === 4001 ? () => T('You declined it in your wallet.') : (e.message || String(e)), true); }
  }
  async function balance() {
    try {
      const wei = BigInt(await rpc('eth_getBalance', [account, 'latest']));
      const bal = Number(wei) / 1e18;
      const low = NET.chainId !== 196 && bal < 0.002;
      $('runBal').innerHTML = T('{n} OKB', { n: bal.toFixed(4) }) + (low ? ` <button type="button" class="btn" id="runFaucet">${T('Get test OKB')}</button>` + (NET.faucet ? ` <a class="label" href="${NET.faucet}" target="_blank" rel="noopener">${T('or the OKX faucet')}</a>` : '') : '');
      if (low) $('runFaucet').onclick = faucet;
    } catch (e) { /* balance is a nicety */ }
  }
  // One tap for free test OKB: the faucet next to this page (scripts/debug-server.js) or NET.faucetApi sends 0.005 to
  // the connected wallet. Where there is none (a static host), say so and point at the OKX faucet.
  async function faucet() {
    const btn = $('runFaucet');
    btn.disabled = true;
    setStatus(() => T('Sending you free test OKB…'));
    try {
      const r = await fetch(NET.faucetApi || '/__faucet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address: account }) });
      const j = await r.json().catch(() => null);
      if (!j) throw new Error(T('There is no faucet next to this page. Use the OKX faucet link.'));
      if (!j.ok) throw new Error(j.error);
      setStatus(() => T('{n} test OKB is on its way: {tx}', { n: j.amount, tx: txLink(j.hash) }));
      for (let i = 0; i < 20; i++) { await sleep(1500); const rc = await rpc('eth_getTransactionReceipt', [j.hash]).catch(() => null); if (rc) break; }
      setStatus(() => T('{n} test OKB arrived. You can post a job now.', { n: j.amount }));
      balance();
    } catch (e) { setStatus(e.message || String(e), true); btn.disabled = false; }
  }

  // ------------------------------------------------------------ post and follow
  function setStatus(text, bad) { $('runStatus').classList.toggle('bad', !!bad); put('runStatus', typeof text === 'function' ? text : () => text); }
  const steps = ['posted', 'claimed', 'window', 'finalized', 'checked'];
  function stepTo(k, detail) {
    const i = steps.indexOf(k);
    steps.forEach((s, j) => { const li = $('st-' + s); li.className = j < i ? 'done' : j === i ? 'now' : ''; });
    if (detail != null) put('sd-' + k, () => detail, true);
  }
  const txLink = (h, label) => `<a href="${NET.explorer}/tx/${h}" target="_blank" rel="noopener">${label || short(h)}</a>`;

  // Send one transaction to the Overclock contract from the connected wallet and wait for it to be mined.
  // Every send checks the wallet's network first, and names the chain, so a wallet that switched networks since
  // refuses it instead of sending to the same address on another chain.
  async function sendTx({ value, data }) {
    await ensureChain();
    const tx = { from: account, to: NET.overclock, data, chainId: '0x' + NET.chainId.toString(16) };
    if (value) tx.value = value;
    const hash = await wallet.request({ method: 'eth_sendTransaction', params: [tx] });
    setStatus(() => T('Waiting for X Layer to include it…'));
    let rc = null;
    for (let i = 0; i < 120 && !rc; i++) { rc = await rpc('eth_getTransactionReceipt', [hash]).catch(() => null); if (!rc) await sleep(1500); }
    if (!rc) throw new Error(T('The transaction was sent but not seen yet. Check your wallet for its status.'));
    if (rc.status !== '0x1') throw new Error(T('The transaction failed on-chain.'));
    return { hash, rc };
  }

  async function post() {
    const m = MACHINES[machine], beats = m.beats(), state = m.state();
    const feeWei = parseOkb($('runFee').value);
    if (feeWei === null) return setStatus(() => T('The fee is an amount of OKB, like 0.0001.'), true);
    const value = '0x' + feeWei.toString(16);
    const data = SEL.postJob + '000000000000000000000000' + NET.processor.slice(2).toLowerCase() + word(m.id) + word(192) + word(192 + 32) + word(beats) + word(0) + dyn('0x') + dyn(state);
    $('runPost').disabled = true;
    $('runTrack').hidden = false;
    ['posted', 'claimed', 'window', 'finalized', 'checked'].forEach((s) => unput('sd-' + s));
    unput('runResult');
    try {
      await ensureChain();
      setStatus(() => T('Approve the job in your wallet…'));
      stepTo('posted');
      const { hash, rc } = await sendTx({ value, data });
      const log = rc.logs.find((l) => l.topics[0] === JOB_POSTED && l.address.toLowerCase() === NET.overclock.toLowerCase());
      const jobId = Number(BigInt(log.topics[1]));
      history.replaceState(null, '', `#run?job=${jobId}`);
      stepTo('claimed');
      put('sd-posted', () => T('job {id} · fee {fee} OKB · {tx}', { id: jobId, fee: okb(feeWei), tx: txLink(hash) }), true);
      await follow(jobId, m, state, beats);
    } catch (e) {
      setStatus(e.code === 4001 ? () => T('You declined it in your wallet. Nothing was sent.') : (e.message || String(e)), true);
    } finally {
      $('runPost').disabled = !account || walletChain !== NET.chainId;
      balance();
    }
  }

  // Poll the job until it is final, then check the result in this page. Anyone may call finalize once the window has
  // closed without a challenge; the operator normally does, and the button here is for when nobody has.
  let followed = null;
  async function finalizeNow() {
    const btn = $('runFinalize');
    btn.disabled = true;
    try {
      setStatus(() => T('Approve the finalize in your wallet…'));
      const { hash } = await sendTx({ data: SEL.finalize + word(followed) });
      put('sd-finalized', () => txLink(hash, T('finalize') + ' ' + short(hash)), true);
    } catch (e) {
      setStatus(e.code === 4001 ? () => T('You declined it in your wallet. Nothing was sent.') : (e.message || String(e)), true);
      btn.disabled = false;
    }
  }
  // The poster takes back the fee of a job nobody claimed for CANCEL_WINDOWS windows: Overclock.cancel, through the same wallet path.
  async function cancelNow() {
    const btn = $('runCancel');
    btn.disabled = true;
    try {
      setStatus(() => T('Approve taking your fee back in your wallet…'));
      await sendTx({ data: SEL.cancel + word(followed) });
    } catch (e) {
      setStatus(e.code === 4001 ? () => T('You declined it in your wallet. Nothing was sent.') : (e.message || String(e)), true);
      btn.disabled = false;
    }
  }
  // A read that fails (a 502 page, a dropped connection) is retried: the job lives on chain whatever happens to this page's
  // connection, and giving up here would stop the tracker and invite posting the job again.
  async function reliably(read) {
    for (let i = 0; ; i++) {
      try { return await read(); } catch (e) {
        if (i >= 2) setStatus(() => T('Can\'t reach X Layer right now; still trying. The job is safe on chain.'), true);
        await sleep(Math.min(3000 * (i + 1), 15000));
      }
    }
  }
  async function follow(jobId, m, state, beats) {
    followed = jobId;
    $('runFinalize').disabled = false;
    if (NET.operatorUrl) fetch(NET.operatorUrl, { mode: 'no-cors' }).catch(() => {}); // wakes the hosted operator if it is asleep
    const win = await reliably(async () => num(await call(NET.overclock, SEL.window), 0));
    const ZERO = '0x0000000000000000000000000000000000000000';
    let j, claimant = null, overturned = 0;
    for (;;) {
      j = await reliably(() => readJob(jobId));
      if (j.finalized) break;
      if (j.claimant === ZERO) {
        // not claimed yet, or a claim that was proven wrong: the job is open again for an honest operator
        if (claimant) { overturned++; claimant = null; unput('sd-claimed'); }
        stepTo('claimed');
        $('runFinalize').hidden = true;
        // nobody claimed it for four windows: the poster may take the fee back (and a cancelled job takes no more claims)
        const [opened, cancelled] = await reliably(async () => [num(await call(NET.overclock, SEL.openedAt + word(jobId)), 0), num(await call(NET.overclock, SEL.cancelled + word(jobId)), 0) === 1]);
        if (cancelled) {
          $('runCancel').hidden = true;
          put('sd-window', () => T('cancelled: the fee went back to the poster'));
          setStatus(() => T('Cancelled. Your fee of {fee} OKB is back with you (or waiting under withdraw if your wallet refuses payments).', { fee: okb(j.fee) }));
          return;
        }
        const waited = opened + CANCEL_WINDOWS * win - await reliably(chainNow);
        const mine = !!account && j.poster.toLowerCase() === account.toLowerCase();
        $('runCancel').hidden = !(mine && waited <= 0);
        if (mine && waited <= 0 && !overturned) { put('sd-window', () => ''); setStatus(() => T('No operator claimed this job in {n} windows. You can take your fee back.', { n: CANCEL_WINDOWS })); await sleep(4000); continue; }
        put('sd-window', () => overturned ? T('a watcher proved the claim wrong: the job is open again for an honest claim') : '');
        setStatus(() => overturned ? T('The claim was wrong and a watcher proved it: the operator lost its bond. Waiting for a new claim…') : T('Waiting for an operator to run it and claim the result…'));
        await sleep(4000);
        continue;
      }
      if (j.claimant !== claimant) {
        claimant = j.claimant;
        stepTo('window');
        const bond = await reliably(async () => BigInt(await call(NET.overclock, SEL.bondFor + word(jobId))));
        put('sd-claimed', () => T('by <a href="{href}" target="_blank" rel="noopener">{who}</a>, with a bond of {bond} OKB', { href: `${NET.explorer}/address/${j.claimant}`, who: short(j.claimant), bond: okb(bond) }), true);
      }
      const left = j.claimedAt + win - await reliably(chainNow);
      const challenged = j.challenged, ready = !challenged && left <= 0;
      put('sd-window', () => challenged ? T('a watcher challenged the claim: the dispute is running') : left > 0 ? T('anyone can challenge for another {m}m {s}s', { m: Math.floor(left / 60), s: String(left % 60).padStart(2, '0') }) : T('window closed, waiting for the finalize transaction'));
      $('runFinalize').hidden = !ready;
      setStatus(() => challenged ? T('A watcher disagreed. The contract narrows it down 16 ways at a time (reveal16, pick16) to one gate, then checks that gate itself.') : T('The claim is public. If it were wrong, anyone could prove one gate wrong and take the bond.'));
      await sleep(3000);
    }
    $('runFinalize').hidden = true;
    $('runCancel').hidden = true;
    put('sd-window', () => T('closed without a valid challenge'));
    stepTo('checked');
    const cut = j.fee * (TERMS ? TERMS.feeBps : 0n) / 10000n;
    put('sd-finalized', () => T('any contract can now read result({id}) · the operator got its bond back and {paid} OKB of the {fee} OKB fee', { id: jobId, paid: okb(j.fee - cut), fee: okb(j.fee) }));
    put('runResult', () => `<span class="label">${T('Final state on-chain')}</span>${m.show(j.newState)}`, true);
    setStatus(() => T('Checking the result in this page…'));
    try {
      const c = await loadCircuit(NET.processor, m.id);
      let st = TAP02.unpack(TAP02.hexToBytes(state), c.nState), outs = [];
      for (let b = 0; b < beats; b++) { [st, outs] = TAP02.beat(c, st, []); if (b % 2000 === 1999) await sleep(0); }
      const ok = TAP02.bytesToHex(TAP02.pack(st)) === j.newState.toLowerCase() && TAP02.bytesToHex(TAP02.pack(outs)) === j.outputs.toLowerCase();
      put('sd-checked', () => ok ? `<span class="tag ok">${T('matches this page\'s own run, bit for bit')}</span>` : `<span class="tag bad">${T('differs from this page\'s run')}</span>`, true);
      document.querySelector('#st-checked').className = 'done';
      setStatus(() => ok ? T('Done. You ran a job on X Layer without trusting the operator.') : T('The final result differs from the run in this page.'), !ok);
    } catch (e) {
      put('sd-checked', () => T('couldn\'t check it here: {err}', { err: e.message || e }));
      setStatus('');
    }
  }

  async function loadCircuit(cpu, id) {
    const raw = new Map(), key = (a, i) => `${a.toLowerCase()}:${BigInt(i)}`;
    const get = async (a, i) => {
      if (raw.has(key(a, i))) return;
      const [info, nl] = await Promise.all([call(a, SEL.info + word(i)), call(a, SEL.netlist + word(i))]);
      const r = { bytes: TAP02.hexToBytes(bytesAt(nl, 0)), nIn: num(info, 0), nOut: num(info, 1) };
      raw.set(key(a, i), r);
      for (const e of TAP02.decode(r.bytes, r.nIn)) if (e.op === TAP02.REF) await get(e.cpu, e.id);
    };
    await get(cpu, id);
    const done = new Map();
    const resolve = (a, i) => { const k = key(a, i); if (!done.has(k)) { const r = raw.get(k); if (!r) return null; done.set(k, TAP02.load(r.bytes, r.nIn, r.nOut, resolve)); } return done.get(k); };
    return resolve(cpu, id);
  }

  // ------------------------------------------------------------ wire up
  for (const k of Object.keys(MACHINES)) $('pick-' + k).addEventListener('click', () => { machine = k; preview(); });
  for (const id of ['runPattern', 'runGens', 'runPasses', 'runFee']) $(id).addEventListener('input', preview);
  $('runPost').addEventListener('click', post);
  $('runFinalize').addEventListener('click', finalizeNow);
  $('runCancel').addEventListener('click', cancelNow);
  // The hosted operator sleeps when idle; wake it as soon as someone opens this view.
  const wake = () => { if (NET.operatorUrl && location.hash.startsWith('#run')) fetch(NET.operatorUrl, { mode: 'no-cors' }).catch(() => {}); };
  addEventListener('hashchange', wake);
  wake();
  put('runNet', () => T(NET.name));
  put('runNote', () => NET.chainId === 196 ? '' : T(' · free test OKB from the faucet · mainnet opens when its v2 contract is deployed'));
  addEventListener('oc:lang', () => { for (const [id, [fn, html]] of said) { const v = fn(); if (html) $(id).innerHTML = v; else $(id).textContent = v; } drawWallet(); preview(); });
  loadTerms();
  $('runContract').href = `${NET.explorer}/address/${NET.overclock}`;
  preview();
})();
