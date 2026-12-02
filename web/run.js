// "Run a job": post a ready-made machine as an Overclock job from the browser, approve it in the wallet connected in
// the top bar (web/wallet.js: MetaMask, OKX Wallet or any injected wallet), then watch an operator claim it, the
// challenge window run out and the result finalize, and check that result with the TAP-02 evaluator in this page. No libraries: JSON-RPC and ABI by hand, like board.js.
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
  function put(id, fn, html) {
    said.set(id, [fn, !!html]);
    const el = $(id), v = fn(), was = el.textContent;
    if (html) el.innerHTML = v; else el.textContent = v;
    // a step's detail that appears (a transaction, a claim) rises in once; later updates of the same line don't
    if (id.startsWith('sd-') && !was && v) { el.classList.remove('land'); void el.offsetWidth; el.classList.add('land'); }
  }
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
      result: (stateHex) => { const n = TAP02.unpack(TAP02.hexToBytes(stateHex), 64).reduce((x, y) => x + y, 0); return `<div class="fib"><span class="label">${T('Final state on-chain')}</span><b>${T('{n} live cells', { n })}</b></div>`; },
    },
    cpu: {
      id: NET.machines.cpu, state: () => CFG.cpuState, beats: () => 16 * Number($('runPasses').value),
      what: (b) => T('{n} beats of the 4-bit CPU', { n: fmt(b) }),
      result: (stateHex) => MACHINES.cpu.show(stateHex),
      show: (stateHex, start) => { const s = TAP02.unpack(TAP02.hexToBytes(stateHex), 205); const a = nib(s, 0) | (nib(s, 1) << 4), b = nib(s, 2) | (nib(s, 3) << 4); return `<div class="fib"><span class="label">${start ? T('RAM at the start') : T('RAM after the run')}</span><b>a = ${a}, b = ${b}</b><span class="label">${start ? T('the first two Fibonacci numbers') : T('the last two Fibonacci numbers it computed, mod 256')}</span></div>`; },
    },
  };
  let machine = 'life';
  let flying = false; // a job of ours is being followed: the Post button gives way to the tracker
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
    // the same terms as three facts; the sentence above sits behind "How the money moves"
    $('factFee').textContent = fee === null ? '?' : `${okb(fee)} OKB`;
    $('factBond').textContent = !TERMS ? '…' : fee === null ? `${okb(TERMS.bond)}+ OKB` : `${okb(bondIf(fee))} OKB`;
    $('factWin').textContent = !TERMS ? '…' : clock(TERMS.window);
    if (!flying) track.machine(machine, m.state());
  }
  const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

  // ------------------------------------------------------------ wallet
  // One connection for the whole page, made with the Connect wallet button in the top bar (web/wallet.js).
  const W = window.OCWallet;
  const account = () => W.state().account;
  // Connected: one compact line (wallet · address · network · balance) and the Post button; the top bar's address pill is
  // where the account and Disconnect live, so nothing here asks to connect again. Not connected: one Connect button.
  function drawWallet() {
    const el = $('runWallet'), s = W.state();
    $('runPost').hidden = !s.account;
    if (s.account) {
      put('runPostH', () => T('2 · Post it'));
      const head = `<i class="wdot"></i><b>${esc(s.name)}</b><span class="sep"> · </span><code>${short(s.account)}</code><span class="sep"> · </span>`;
      el.innerHTML = s.right
        ? `<div class="wline ok">${head}<span>${esc(T(NET.name))}</span><span class="sep"> · </span><span id="runBal">…</span></div><div id="runFaucetRow"></div>`
        : `<div class="wline warn">${head}<span id="runWrongNet">${T('Wrong network')}</span><button type="button" class="btn primary" id="runSwitch">${T('Switch to {net}', { net: esc(T(NET.name)) })}</button></div><p class="label">${T('Your wallet is on another network. Overclock here runs on {net}; switching is one tap and changes nothing else.', { net: esc(T(NET.name)) })}</p>`;
      if (s.right) balance(s);
      else $('runSwitch').onclick = () => W.switchNow(setStatus);
      $('runPost').disabled = !s.right || flying;
      return;
    }
    put('runPostH', () => T('2 · Connect a wallet and post it'));
    el.innerHTML = `<div class="row"><button type="button" class="btn primary" id="runConnect">${T('Connect wallet')}</button><a class="label" href="#replay?play">${T('No wallet? Watch a recorded run')}</a></div>`;
    $('runConnect').onclick = () => W.open();
    $('runPost').disabled = true;
  }
  function balance(s) {
    if (s.balance == null) return;
    $('runBal').textContent = T('{n} OKB', { n: s.balance.toFixed(4) });
    $('runFaucetRow').innerHTML = s.low ? `<div class="row"><button type="button" class="btn" id="runFaucet">${T('Get test OKB')}</button>` + (NET.faucet ? ` <a class="label" href="${NET.faucet}" target="_blank" rel="noopener">${T('or the OKX faucet')}</a>` : '') + '</div>' : '';
    if (s.low) $('runFaucet').onclick = async () => { $('runFaucet').disabled = true; if (!(await W.faucet(setStatus)) && $('runFaucet')) $('runFaucet').disabled = false; };
  }
  addEventListener('oc:wallet', drawWallet);

  // ------------------------------------------------------------ the tracker
  // The job as one live picture: the machine in a ring, and a line of copy under it. While the operator runs the job
  // off-chain, the board (or the CPU's 16 RAM words, as 2x2 blocks of bits) replays the same run here and the ring spins;
  // once a claim lands, the claimed final state sits in the ring and the ring counts the challenge window down in chain
  // time; a dispute turns it amber and narrows a frame down to one cell; when the job is final the ring closes, the cells
  // sweep and a check lands. With prefers-reduced-motion nothing replays or sweeps: the same states, drawn still.
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const RING = 2 * Math.PI * 92;
  const lifeStep = (c) => c.map((v, i) => {
    const x = i & 7, y = i >> 3;
    let n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) n += c[((y + dy + 8) & 7) * 8 + ((x + dx + 8) & 7)];
    return n === 3 || (v && n === 2) ? 1 : 0;
  });
  // The 4-bit CPU (src/cpu4.js), one instruction a beat: PC[4] A[4] C OUT[4] RAM[16][4] ROM[16][8], bits LSB first.
  const nibAt = (b, o, n = 4) => b.slice(o, o + n).reduce((v, x, i) => v | (x << i), 0);
  const cpuOf = (bits) => ({ pc: nibAt(bits, 0), a: nibAt(bits, 4), c: bits[8], ram: Array.from({ length: 16 }, (_, w) => nibAt(bits, 13 + 4 * w)), rom: Array.from({ length: 16 }, (_, i) => nibAt(bits, 77 + 8 * i, 8)) });
  function cpuStep(s) {
    const ins = s.rom[s.pc], op = ins >> 4, n = ins & 15, M = s.ram;
    let pc = (s.pc + 1) & 15, r, touched = -1;
    const flag = (v) => { s.a = v & 15; s.c = v >> 4 & 1; };
    switch (op) {
      case 1: s.a = n; break;
      case 2: s.a = M[n]; touched = n; break;
      case 3: M[n] = s.a; touched = n; break;
      case 4: flag(s.a + M[n]); touched = n; break;
      case 5: flag(s.a + M[n] + s.c); touched = n; break;
      case 6: flag(s.a + (~M[n] & 15) + 1); touched = n; break;
      case 7: flag(s.a + n); break;
      case 8: s.a &= M[n]; touched = n; break;
      case 9: s.a ^= M[n]; touched = n; break;
      case 10: pc = n; break;
      case 11: if (s.c) pc = n; break;
      case 12: if (!s.a) pc = n; break;
      case 13: if (s.a) pc = n; break;
      case 15: pc = s.pc; break;
      default: r = 0;
    }
    s.pc = pc;
    return touched;
  }
  const ramBits = (s) => s.ram.flatMap((v) => [0, 1, 2, 3].map((k) => (v >> k) & 1));
  const track = (() => {
    const grid = $('runMachine'), stageEl = $('runStage'), arc = $('ringArc'), copy = document.querySelector('.stagecopy');
    let kind = null, cells = [], blocks = [], stage = null, raf = 0, tick = 0, play = null, bis = null, last = null;
    // 60 ticks around the ring, every fifth longer: a bezel for the countdown
    $('ringTicks').innerHTML = Array.from({ length: 60 }, (_, i) => {
      const t = (i / 60) * 2 * Math.PI, r0 = i % 5 ? 98 : 96.5, r1 = 101;
      return `<line${i % 5 ? '' : ' class="major"'} x1="${100 + r0 * Math.sin(t)}" y1="${100 - r0 * Math.cos(t)}" x2="${100 + r1 * Math.sin(t)}" y2="${100 - r1 * Math.cos(t)}"/>`;
    }).join('');
    function build(k) {
      if (kind === k) return;
      kind = k;
      grid.className = 'mgrid' + (k === 'cpu' ? ' cpu' : '');
      grid.innerHTML = k === 'cpu'
        ? Array.from({ length: 16 }, (_, w) => `<b>${[0, 1, 2, 3].map((j) => `<i style="--i:${w * 4 + j}"></i>`).join('')}</b>`).join('')
        : Array.from({ length: 64 }, (_, i) => `<i style="--i:${i}"></i>`).join('');
      cells = [...grid.querySelectorAll('i')];
      blocks = [...grid.querySelectorAll('b')];
      last = null;
    }
    // Draw 64 bits; cells that just came on flash lime, then settle (the next draw clears the flash, and CSS fades it).
    function draw(bits, flash) {
      cells.forEach((c, i) => {
        c.classList.remove('b');
        const on = !!bits[i];
        if (flash && on && last && !last[i]) c.classList.add('b');
        c.classList.toggle('on', on);
      });
      last = bits.slice();
    }
    const bitsOf = (k, hex) => k === 'cpu' ? TAP02.unpack(TAP02.hexToBytes(hex), 205).slice(13, 77) : TAP02.unpack(TAP02.hexToBytes(hex), 64);
    function say(kicker, title, meta, clockish) {
      put('stageKicker', kicker); put('stageTitle', title); put('stageMeta', meta);
      $('stageTitle').classList.toggle('clock', !!clockish);
    }
    function arcTo(frac) { arc.style.strokeDashoffset = String(RING * (1 - Math.max(0, Math.min(1, frac)))); }
    function stop() { cancelAnimationFrame(raf); raf = 0; clearInterval(tick); tick = 0; play = null; if (bis) { bis.remove(); bis = null; } }
    // Replays the job here while the operator computes it: about 8 generations or 16 beats a second, faster for long jobs
    // so a replay takes at most half a minute, then a pause and again from the start.
    function replay(k, startHex, beats) {
      const fps = k === 'cpu' ? 16 : 8, per = Math.max(1, Math.ceil(beats / (fps * 30)));
      const fresh = () => ({ n: 0, bits: k === 'cpu' ? null : bitsOf('life', startHex), cpu: k === 'cpu' ? cpuOf(TAP02.unpack(TAP02.hexToBytes(startHex), 205)) : null });
      play = { ...fresh(), at: 0, hold: 0 };
      const frame = (t) => {
        raf = requestAnimationFrame(frame);
        if (t - play.at < 1000 / fps) return;
        play.at = t;
        if (play.n >= beats) { if (!play.hold) play.hold = t; if (t - play.hold < 1400) return; Object.assign(play, fresh(), { hold: 0 }); }
        let hot = -1;
        for (let i = 0; i < per && play.n < beats; i++, play.n++) {
          if (k === 'cpu') { const w = cpuStep(play.cpu); if (w >= 0) hot = w; } else play.bits = lifeStep(play.bits);
        }
        draw(k === 'cpu' ? ramBits(play.cpu) : play.bits, true);
        blocks.forEach((b, w) => b.classList.toggle('hot', w === hot));
        $('stageMeta').textContent = T(k === 'cpu' ? 'Beat {g} of {n}, replayed in this page' : 'Generation {g} of {n}, replayed in this page', { g: fmt(play.n), n: fmt(beats) });
      };
      draw(k === 'cpu' ? ramBits(play.cpu) : play.bits, false);
      if (!still()) raf = requestAnimationFrame(frame);
    }
    // A dispute: a frame halves over the cells, towards one, then starts over.
    function bisect() {
      bis = document.createElement('span');
      bis.className = 'bisect';
      grid.appendChild(bis);
      let lo = 0, hi = 64;
      const box = () => {
        const a = cells[lo], z = cells[hi - 1], xs = [], ys = [];
        for (let i = lo; i < hi; i++) { const c = cells[i]; xs.push(c.offsetLeft + (c.offsetParent === grid ? 0 : c.offsetParent.offsetLeft)); ys.push(c.offsetTop + (c.offsetParent === grid ? 0 : c.offsetParent.offsetTop)); }
        const l = Math.min(...xs) - 3, t = Math.min(...ys) - 3;
        Object.assign(bis.style, { left: l + 'px', top: t + 'px', width: Math.max(...xs) - l + a.offsetWidth + 3 + 'px', height: Math.max(...ys) - t + z.offsetHeight + 3 + 'px' });
      };
      box();
      if (still()) return;
      tick = setInterval(() => {
        if (hi - lo <= 1) { lo = 0; hi = 64; } else { const mid = (lo + hi) >> 1; if (Math.random() < .5) hi = mid; else lo = mid; }
        box();
      }, 750);
    }
    function set(name) {
      stop();
      if (stage !== name) { copy.classList.remove('swap'); void copy.offsetWidth; copy.classList.add('swap'); }
      stage = name;
      stageEl.dataset.stage = name;
      grid.classList.remove('sweep');
      blocks.forEach((b) => b.classList.remove('hot'));
    }
    return {
      // the picked machine, before anything is posted
      machine(k, hex) { build(k); draw(bitsOf(k, hex), false); },
      get stage() { return stage; },
      wallet() { set('wallet'); arcTo(0); say(() => T('Step 1 of 5'), () => T('Approve in your wallet'), () => T('Nothing is sent until you approve it.')); },
      mining() { set('mining'); arcTo(0); say(() => T('Step 1 of 5'), () => T('Posting to X Layer'), () => T('Waiting for the next block…')); },
      running(k, startHex, beats, again) {
        if (stage === 'running' && play) return;
        set('running'); build(k); arcTo(0);
        say(() => T('Step 2 of 5 · off-chain'), () => again ? T('The claim was wrong. Running it again') : T('An operator is running it'), () => T('Waiting for an operator to pick it up…'));
        replay(k, startHex, beats);
      },
      // claimed: the claimed result in the ring, the ring counting down to deadline (chain seconds); skew = chain − local clock
      window(k, newHex, deadline, win, skew, bond) {
        const fresh = stage !== 'window';
        set('window'); build(k); draw(bitsOf(k, newHex), fresh);
        const left = () => Math.max(0, deadline - (Date.now() / 1000 + skew));
        const show = () => { const l = left(); arcTo(l / win); $('stageTitle').textContent = clock(Math.ceil(l)); };
        say(() => T('Step 3 of 5 · challenge window'), () => clock(Math.ceil(left())), () => T('Anyone can prove a wrong gate and take the {bond} OKB bond.', { bond }), true);
        if (fresh) { arc.style.transition = 'none'; arcTo(1); void arc.getBoundingClientRect(); arc.style.transition = ''; }
        show();
        tick = setInterval(show, 250);
      },
      dispute(k, newHex) { set('dispute'); build(k); draw(bitsOf(k, newHex), false); arcTo(1); say(() => T('Dispute'), () => T('Narrowing it down to one gate'), () => T('A watcher disagreed. The contract checks that one gate itself; the liar loses its bond.')); bisect(); },
      closed(k, newHex) { set('closed'); build(k); draw(bitsOf(k, newHex), false); arcTo(0); say(() => T('Step 4 of 5'), () => T('Window closed'), () => T('No valid challenge. Waiting for the finalize transaction.')); },
      final(k, newHex) { set('final'); build(k); draw(bitsOf(k, newHex), false); arcTo(1); say(() => T('Step 5 of 5'), () => T('Final on X Layer'), () => T('Checking it in your browser…')); },
      checked(ok) {
        set(ok ? 'checked' : 'differs'); arcTo(1);
        say(() => ok ? T('Done') : T('Check failed'), () => ok ? T('Matches bit for bit') : T('The result differs'), () => ok ? T('This page ran it again and got the same final state.') : T('This page\'s run disagrees with the result on chain.'));
        if (ok && !still()) { void grid.offsetWidth; grid.classList.add('sweep'); }
      },
      cancelled() { set('cancelled'); arcTo(0); say(() => T('Cancelled'), () => T('Your fee is back'), () => T('Nobody claimed it, so you took the fee back.')); },
      stop,
    };
  })();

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
  async function sendTx({ value, data, sent }) {
    await W.ensureChain();
    const tx = { from: account(), to: NET.overclock, data, chainId: '0x' + NET.chainId.toString(16) };
    if (value) tx.value = value;
    const hash = await W.provider().request({ method: 'eth_sendTransaction', params: [tx] });
    setStatus(() => T('Waiting for X Layer to include it…'));
    if (sent) sent(hash);
    let rc = null;
    for (let i = 0; i < 120 && !rc; i++) { rc = await rpc('eth_getTransactionReceipt', [hash]).catch(() => null); if (!rc) await sleep(1500); }
    if (!rc) throw new Error(T('The transaction was sent but not seen yet. Check your wallet for its status.'));
    if (rc.status !== '0x1') throw new Error(T('The transaction failed on-chain.'));
    return { hash, rc };
  }

  // In flight, the post card steps aside (its status line moves into the tracker) and the tracker comes into view.
  function fly(on) {
    flying = on;
    $('runPostCard').hidden = on;
    $('runAgain').hidden = true;
    (on ? $('runTrackStatus') : $('runPostCard').querySelector('.postrow')).appendChild($('runStatus'));
    if (!on) { track.stop(); $('runTrack').hidden = true; preview(); }
    drawWallet();
  }
  const landed = () => { $('runAgain').hidden = false; };

  async function post() {
    const m = MACHINES[machine], beats = m.beats(), state = m.state();
    const feeWei = parseOkb($('runFee').value);
    if (feeWei === null) return setStatus(() => T('The fee is an amount of OKB, like 0.0001.'), true);
    const value = '0x' + feeWei.toString(16);
    const data = SEL.postJob + '000000000000000000000000' + NET.processor.slice(2).toLowerCase() + word(m.id) + word(192) + word(192 + 32) + word(beats) + word(0) + dyn('0x') + dyn(state);
    $('runPost').disabled = true;
    ['posted', 'claimed', 'window', 'finalized', 'checked'].forEach((s) => unput('sd-' + s));
    unput('runResult');
    $('runResult').classList.remove('reveal-in');
    $('runTrack').hidden = false;
    fly(true);
    track.wallet();
    stepTo('posted');
    $('runTrack').scrollIntoView({ behavior: still() ? 'auto' : 'smooth', block: 'start' });
    let posted = false;
    try {
      await W.ensureChain();
      setStatus(() => T('Approve the job in your wallet…'));
      const { hash, rc } = await sendTx({ value, data, sent: () => track.mining() });
      posted = true;
      const log = rc.logs.find((l) => l.topics[0] === JOB_POSTED && l.address.toLowerCase() === NET.overclock.toLowerCase());
      const jobId = Number(BigInt(log.topics[1]));
      history.replaceState(null, '', `#run?job=${jobId}`);
      stepTo('claimed');
      put('sd-posted', () => T('job {id} · fee {fee} OKB · {tx}', { id: jobId, fee: okb(feeWei), tx: txLink(hash) }), true);
      await follow(jobId, m, state, beats);
    } catch (e) {
      if (!posted) fly(false); // nothing on chain: back to the Post button, with the reason under it
      setStatus(e.code === 4001 ? () => T('You declined it in your wallet. Nothing was sent.') : (e.message || String(e)), true);
    } finally {
      $('runPost').disabled = !W.state().right || flying;
      W.refreshBalance().then(drawWallet);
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
    let j, claimant = null, overturned = 0, bondNow = 0n;
    const machine0 = m === MACHINES.cpu ? 'cpu' : 'life';
    for (;;) {
      j = await reliably(() => readJob(jobId));
      if (j.finalized) break;
      if (j.claimant === ZERO) {
        // not claimed yet, or a claim that was proven wrong: the job is open again for an honest operator
        if (claimant) { overturned++; claimant = null; unput('sd-claimed'); }
        stepTo('claimed');
        track.running(machine0, state, beats, overturned > 0);
        $('runFinalize').hidden = true;
        // nobody claimed it for four windows: the poster may take the fee back (and a cancelled job takes no more claims)
        const [opened, cancelled] = await reliably(async () => [num(await call(NET.overclock, SEL.openedAt + word(jobId)), 0), num(await call(NET.overclock, SEL.cancelled + word(jobId)), 0) === 1]);
        if (cancelled) {
          $('runCancel').hidden = true;
          put('sd-window', () => T('cancelled: the fee went back to the poster'));
          track.cancelled(); landed();
          setStatus(() => T('Cancelled. Your fee of {fee} OKB is back with you (or waiting under withdraw if your wallet refuses payments).', { fee: okb(j.fee) }));
          return;
        }
        const waited = opened + CANCEL_WINDOWS * win - await reliably(chainNow);
        const mine = !!account() && j.poster.toLowerCase() === account().toLowerCase();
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
        bondNow = bond;
        put('sd-claimed', () => T('by <a href="{href}" target="_blank" rel="noopener">{who}</a>, with a bond of {bond} OKB', { href: `${NET.explorer}/address/${j.claimant}`, who: short(j.claimant), bond: okb(bond) }), true);
      }
      const now = await reliably(chainNow), left = j.claimedAt + win - now;
      const challenged = j.challenged, ready = !challenged && left <= 0;
      if (challenged) { if (track.stage !== 'dispute') track.dispute(machine0, j.newState); }
      else if (ready) { if (track.stage !== 'closed') track.closed(machine0, j.newState); }
      else track.window(machine0, j.newState, j.claimedAt + win, win, now - Date.now() / 1000, okb(bondNow));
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
    track.final(machine0, j.newState);
    setStatus(() => T('Checking the result in this page…'));
    try {
      const c = await loadCircuit(NET.processor, m.id);
      let st = TAP02.unpack(TAP02.hexToBytes(state), c.nState), outs = [];
      for (let b = 0; b < beats; b++) { [st, outs] = TAP02.beat(c, st, []); if (b % 2000 === 1999) await sleep(0); }
      const ok = TAP02.bytesToHex(TAP02.pack(st)) === j.newState.toLowerCase() && TAP02.bytesToHex(TAP02.pack(outs)) === j.outputs.toLowerCase();
      put('sd-checked', () => ok ? `<span class="tag ok">${T('matches this page\'s own run, bit for bit')}</span>` : `<span class="tag bad">${T('differs from this page\'s run')}</span>`, true);
      document.querySelector('#st-checked').className = 'done';
      track.checked(ok);
      // the result, revealed under the ring: the CPU's last two Fibonacci numbers, or the board's live cells
      put('runResult', () => m.result(j.newState), true);
      $('runResult').classList.add('reveal-in');
      landed();
      setStatus(() => ok ? T('Done. You ran a job on X Layer without trusting the operator.') : T('The final result differs from the run in this page.'), !ok);
    } catch (e) {
      put('sd-checked', () => T('couldn\'t check it here: {err}', { err: e.message || e }));
      setStatus('');
      landed();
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
  $('runAgain').addEventListener('click', () => { fly(false); history.replaceState(null, '', '#run'); $('run').scrollIntoView({ behavior: still() ? 'auto' : 'smooth' }); });
  // Screenshots and tests draw the tracker in any state without a chain: OCRunTrack(stage, { newState, deadline, … }).
  window.OCRunTrack = (stage, o = {}) => {
    const k = machine, m = MACHINES[k], st = o.newState || m.state();
    $('runTrack').hidden = false; fly(true);
    const at = { wallet: 'posted', mining: 'posted', running: 'claimed', window: 'window', dispute: 'window', closed: 'window', final: 'finalized', checked: 'checked', cancelled: 'window' }[stage];
    stepTo(at);
    if (stage !== 'checked') { unput('runResult'); $('runResult').classList.remove('reveal-in'); }
    if (stage === 'wallet') track.wallet(); else if (stage === 'mining') track.mining();
    else if (stage === 'running') track.running(k, m.state(), m.beats());
    else if (stage === 'window') track.window(k, st, (o.left ?? 103) + Date.now() / 1000, o.win ?? 120, 0, o.bond ?? '0.0011');
    else if (stage === 'dispute') track.dispute(k, st); else if (stage === 'closed') track.closed(k, st); else if (stage === 'final') track.final(k, st);
    else if (stage === 'checked') { track.final(k, st); track.checked(true); put('runResult', () => m.result(st), true); $('runResult').classList.add('reveal-in'); document.querySelector('#st-checked').className = 'done'; landed(); }
    else if (stage === 'cancelled') { track.cancelled(); landed(); }
    return track.stage;
  };
  // The hosted operator sleeps when idle; wake it as soon as someone opens this view.
  const wake = () => { if (NET.operatorUrl && location.hash.startsWith('#run')) fetch(NET.operatorUrl, { mode: 'no-cors' }).catch(() => {}); };
  addEventListener('hashchange', wake);
  wake();
  put('runNet', () => T(NET.name));
  put('runNote', () => NET.chainId === 196 ? '' : T(' · test OKB is free'));
  addEventListener('oc:lang', () => { for (const [id, [fn, html]] of said) { const v = fn(); if (html) $(id).innerHTML = v; else $(id).textContent = v; } drawWallet(); preview(); });
  loadTerms();
  drawWallet();
  $('runContract').href = `${NET.explorer}/address/${NET.overclock}`;
  preview();
})();
