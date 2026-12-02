// "Run a job": post a ready-made machine as an Overclock job from the browser, approve it in the wallet connected in
// the top bar (web/wallet.js: MetaMask, OKX Wallet or any injected wallet), then watch an operator claim it, the
// challenge window run out and the result finalize, and check that result with the TAP-02 evaluator in this page. No libraries: JSON-RPC and ABI by hand, like board.js.
//
// Runs against the v2 Overclock contract (contracts/Overclock.sol): X Layer mainnet (196) when deployments/196.json has
// a `v2Overclock` address, else the testnet playground (1952; set `v2Overclock` in deployments/1952.json). Both are inlined
// as #run-config by scripts/build-web.js. The poster pays only the fee; whoever claims puts up bondFor(jobId), which is
// the contract's minimum bond plus a share of the fee. If a watcher challenges, the dispute is played 16 ways at a time
// (reveal16 / pick16) down to one gate, and no wallet is needed for that: operators and watchers do it.
//
// Gas before the tap: as soon as a job is chosen and a wallet is connected, the page works out the postJob transaction's
// gas limit (eth_estimateGas on the public RPC, plus headroom) and its fees (EIP-1559 from the latest block, or a gas
// price), refreshes them every 20 s, and hands them to the wallet with the transaction, so the wallet skips its own
// estimate. With MetaMask Connect on a phone that is a relay round trip less before MetaMask shows the approval. The tap
// itself sends eth_sendTransaction before anything else is awaited (when the wallet is known to be on the right
// network), so the request, and the link that opens the MetaMask app, leave inside the tap.
//
// Catch a cheat (testnets only): "Post it with a lying operator" posts the same job from a throwaway key kept in this tab
// (sessionStorage), funded by the faucet next to the page, with a marker in the calldata that asks the laptop's operator
// to lie once (src/agents.js, demoLiar). The page re-runs the job itself, shows the wrong cell, and on Challenge plays the
// whole dispute from that key (web/cheat-core.js, bundled as window.OCCheat): no wallet prompts at all, and the key, not
// a server, is the challenger that gets half the liar's bond. The operator then claims the job honestly and it settles.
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
    if (id.startsWith('cd-')) el.parentElement.classList.toggle('on', !!v); // a line of the cheat demo's story
  }
  function unput(id) { said.delete(id); $(id).innerHTML = ''; if (id.startsWith('cd-')) $(id).parentElement.classList.remove('on'); }
  // postJob(address,uint256,bytes,bytes,uint32,bool) jobs(uint256) window() moveTime() bond() bondBps() feeBps() bondFor(uint256) finalize(uint256)
  const SEL = { postJob: '0x89fbb96e', jobs: '0x180aedf3', window: '0x461645bf', moveTime: '0x092c2496', bond: '0x64c9ec6f', bondBps: '0x761d4a39', feeBps: '0x24a9d853', bondFor: '0xe0b91f92', finalize: '0x05261aea', cancel: '0x40e58ee5', openedAt: '0x07f9f760', cancelled: '0xe050be57', netlist: '0x3fc4be56', info: '0x084d60f1' };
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
      // moveTime: how long each side has per move in a dispute; a contract from before the split has none, and there a move had a whole window
      const [bond, bondBps, feeBps, win, move] = await Promise.all([g(SEL.bond), g(SEL.bondBps), g(SEL.feeBps), g(SEL.window), g(SEL.moveTime).catch(() => 0n)]);
      TERMS = { bond, bondBps, feeBps, window: Number(win), moveTime: move > 0n ? Number(move) : Number(win) };
      preview();
    } catch (e) { /* the summary just omits the bond */ }
  }
  const bondIf = (fee) => TERMS.bond + fee * TERMS.bondBps / 10000n;
  const pct = (bps) => String(Number(bps) / 100);

  // ------------------------------------------------------------ machines
  // postJob(processor, id, inputs = '', state, beats, perBeat = false)
  const postData = (m, beats, state) => SEL.postJob + '000000000000000000000000' + NET.processor.slice(2).toLowerCase() + word(m.id) + word(192) + word(192 + 32) + word(beats) + word(0) + dyn('0x') + dyn(state);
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
    soonGas();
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
        c.classList.remove('b', 'x', 'xo');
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
    // The demo: cells where the claim differs from this page's own run, red (claimed alive) or a red outline (claimed empty)
    function mark(wrong, bits) { for (const i of wrong) if (cells[i]) cells[i].classList.add(bits[i] ? 'x' : 'xo'); }
    // ... and a frame that closes in on the wrong cell as the dispute narrows (t from 0, the whole board, to 1, one cell)
    function focus(target, t) {
      if (!bis) { bis = document.createElement('span'); bis.className = 'bisect focus'; grid.appendChild(bis); }
      const at = (c) => { const o = c.offsetParent === grid ? { l: 0, t: 0 } : { l: c.offsetParent.offsetLeft, t: c.offsetParent.offsetTop }; return { x: c.offsetLeft + o.l, y: c.offsetTop + o.t, w: c.offsetWidth, h: c.offsetHeight }; };
      const all = cells.map(at), one = all[target] || all[0];
      const full = { l: Math.min(...all.map((p) => p.x)), t: Math.min(...all.map((p) => p.y)), r: Math.max(...all.map((p) => p.x + p.w)), b: Math.max(...all.map((p) => p.y + p.h)) };
      const e = 1 - (1 - Math.max(0, Math.min(1, t))) ** 2, mix = (a, b) => a + (b - a) * e;
      const l = mix(full.l, one.x) - 3, tp = mix(full.t, one.y) - 3, r = mix(full.r, one.x + one.w) + 3, bt = mix(full.b, one.y + one.h) + 3;
      Object.assign(bis.style, { left: l + 'px', top: tp + 'px', width: r - l + 'px', height: bt - tp + 'px' });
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
      // the cheat demo
      prep() { set('prep'); arcTo(0); say(() => T('Demo · testnet'), () => T('Setting up a demo key'), () => T('A throwaway key in this tab plays your side, with free test OKB. No wallet.')); },
      lie(k, newHex, wrong, deadline, win, skew) {
        const fresh = stage !== 'lie';
        set('lie'); build(k);
        const bits = bitsOf(k, newHex);
        draw(bits, false); mark(wrong, bits);
        const left = () => Math.max(0, deadline - (Date.now() / 1000 + skew));
        const kick = () => T('Wrong claim · {t} left to challenge', { t: clock(Math.ceil(left())) });
        say(kick, () => k === 'cpu' ? T('The operator claimed the wrong memory') : T('The operator claimed a wrong board'), () => T('This page ran the job too. The red cell is wrong.'));
        if (fresh) { arc.style.transition = 'none'; arcTo(1); void arc.getBoundingClientRect(); arc.style.transition = ''; }
        const show = () => { arcTo(left() / win); $('stageKicker').textContent = kick(); };
        show();
        tick = setInterval(show, 250);
      },
      // round `done` of `total` played; chain: the narrowing so far, as HTML
      narrow(k, newHex, wrong, target, done, total, chain) {
        if (stage !== 'narrow') { set('narrow'); build(k); const bits = bitsOf(k, newHex); draw(bits, false); mark(wrong, bits); }
        arcTo(total ? done / total : 0);
        say(() => T('Dispute · round {r} of {n}', { r: Math.min(done + 1, total), n: total }), () => done >= total ? T('Down to one gate') : T('Narrowing it down'), () => T('Each round the operator opens 16 pieces of its work; this page picks the piece that differs.'));
        put('runResult', chain, true);
        requestAnimationFrame(() => focus(target, total ? done / total : 0));
      },
      caught(k, newHex, wrong, target, title, amounts) {
        set('caught'); build(k);
        const bits = bitsOf(k, newHex);
        draw(bits, false); mark(wrong, bits); arcTo(1);
        say(() => T('Caught'), title, () => T('Liar\'s bond slashed: half to you, half to treasury.'));
        put('runResult', amounts, true);
        requestAnimationFrame(() => focus(target, 1));
      },
      stop,
    };
  })();

  // ------------------------------------------------------------ gas, worked out before the tap
  // GAS: the postJob transaction it was worked out for (from, data, value), when, and the fields for the wallet. Used only
  // for that exact transaction and for 60 s; otherwise the wallet estimates as before.
  let GAS = null, gasTimer = 0, gasRun = 0;
  const hx = (n) => '0x' + BigInt(n).toString(16);
  const gasKey = (tx) => `${String(tx.from).toLowerCase()}|${tx.data}|${tx.value || '0x0'}`;
  async function feeFields() {
    const b = await rpc('eth_getBlockByNumber', ['latest', false]);
    if (b && b.baseFeePerGas != null) {
      let tip = 0n;
      try { tip = BigInt(await rpc('eth_maxPriorityFeePerGas', [])); } catch (e) { /* not every node has it */ }
      if (tip < 1000000n) tip = 1000000n; // 0.001 gwei: X Layer suggests 1 wei, which some wallets frown at; it costs nothing
      return { maxPriorityFeePerGas: hx(tip), maxFeePerGas: hx(2n * BigInt(b.baseFeePerGas) + tip) };
    }
    return { gasPrice: hx(BigInt(await rpc('eth_gasPrice', [])) * 11n / 10n) };
  }
  async function precomputeGas() {
    const run = ++gasRun, s = W.state();
    if (!s.account || !s.right || flying) return;
    const m = MACHINES[machine], fee = parseOkb($('runFee').value);
    if (fee === null || !(m.beats() >= 1)) return;
    const tx = { from: s.account, to: NET.overclock, data: postData(m, m.beats(), m.state()), value: hx(fee) };
    try {
      const [gas, fees] = await Promise.all([rpc('eth_estimateGas', [tx]), feeFields()]);
      if (run !== gasRun) return;
      GAS = { key: gasKey(tx), at: Date.now(), fields: { gas: hx(BigInt(gas) * 13n / 10n + 10000n), ...fees } };
    } catch (e) { if (run === gasRun) GAS = null; } // the wallet estimates it then
  }
  function soonGas(ms = 250) { clearTimeout(gasTimer); gasTimer = setTimeout(precomputeGas, ms); }
  const gasFor = (tx) => (GAS && GAS.key === gasKey(tx) && Date.now() - GAS.at < 60000 ? GAS.fields : null);
  setInterval(() => { if (location.hash.startsWith('#run') && !flying && !document.hidden) precomputeGas(); }, 20000);
  addEventListener('oc:wallet', () => soonGas());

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
  // When the page already knows the wallet is on the right network, nothing is awaited before eth_sendTransaction: the
  // chainId in the transaction still makes a wallet on another network refuse it.
  async function sendTx({ value, data, sent }) {
    if (!W.state().right) await W.ensureChain();
    const tx = { from: account(), to: NET.overclock, data, chainId: '0x' + NET.chainId.toString(16) };
    if (value) tx.value = value;
    const g = gasFor(tx);
    if (g) Object.assign(tx, g);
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
    const data = postData(m, beats, state);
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
  // D: the cheat demo being played on this job (catch a cheat), or null for an ordinary job
  async function follow(jobId, m, state, beats, D = null) {
    followed = jobId;
    $('runFinalize').disabled = false;
    // wakes the hosted operator if it is asleep (not for the demo: the lying operator is the one next to this page)
    if (NET.operatorUrl && !D) fetch(NET.operatorUrl, { mode: 'no-cors' }).catch(() => {});
    const win = await reliably(async () => num(await call(NET.overclock, SEL.window), 0));
    const ZERO = '0x0000000000000000000000000000000000000000';
    let j, claimant = null, claimedAt = -1, overturned = 0, bondNow = 0n;
    const machine0 = m === MACHINES.cpu ? 'cpu' : 'life';
    for (;;) {
      j = await reliably(() => readJob(jobId));
      if (j.finalized) break;
      if (D && D.owns) { await sleep(1000); continue; } // the demo draws the lie and the dispute itself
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
      // a new claim (the demo's liar and the honest operator after it are the same address: a new claim has a new time)
      if (j.claimant !== claimant || j.claimedAt !== claimedAt) {
        claimant = j.claimant; claimedAt = j.claimedAt;
        stepTo('window');
        const bond = await reliably(async () => BigInt(await call(NET.overclock, SEL.bondFor + word(jobId))));
        bondNow = bond;
        put('sd-claimed', () => T('by <a href="{href}" target="_blank" rel="noopener">{who}</a>, with a bond of {bond} OKB', { href: `${NET.explorer}/address/${j.claimant}`, who: short(j.claimant), bond: okb(bond) }), true);
        if (D && !D.seen) { D.seen = true; D.bond = bond; if (await demoClaim(D, jobId, win)) continue; }
      }
      const now = await reliably(chainNow), left = j.claimedAt + win - now;
      const challenged = j.challenged, ready = !challenged && left <= 0;
      if (challenged) { if (track.stage !== 'dispute') track.dispute(machine0, j.newState); }
      else if (ready) { if (track.stage !== 'closed') track.closed(machine0, j.newState); }
      else track.window(machine0, j.newState, j.claimedAt + win, win, now - Date.now() / 1000, okb(bondNow));
      put('sd-window', () => challenged ? T('a watcher challenged the claim: the dispute is running') : left > 0 ? T('anyone can challenge for another {m}m {s}s', { m: Math.floor(left / 60), s: String(left % 60).padStart(2, '0') }) : T('window closed, waiting for the finalize transaction'));
      $('runFinalize').hidden = !ready;
      setStatus(() => challenged ? T('A watcher disagreed. The contract narrows it down 16 ways at a time (reveal16, pick16) to one gate, then checks that gate itself.') + (TERMS ? ' ' + T('Each side has {m}m {s}s per move.', { m: Math.floor(TERMS.moveTime / 60), s: String(TERMS.moveTime % 60).padStart(2, '0') }) : '') : T('The claim is public. If it were wrong, anyone could prove one gate wrong and take the bond.'));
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
      if (D) cheatLog('honest', () => ok ? T('The honest result is final on X Layer, and this page checked it bit for bit.') : T('The final result differs from the run in this page.'));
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


  // ------------------------------------------------------------ catch a cheat (testnets only)
  const C = window.OCCheat;
  const DEMO = !!C && NET.chainId !== 196;
  const KEYSLOT = 'oc:demo-key', RUNSLOT = 'oc:demo-run';
  const DEMO_LEAVES = 300000; // the page re-runs the job and keeps its Merkle tree: about this many steps is easy on a phone
  // sessionStorage: the throwaway key and the demo in flight survive a reload of this tab, and nothing else sees them
  const keep = {
    get: (k) => { try { return JSON.parse(sessionStorage.getItem(k)); } catch (e) { return null; } },
    set: (k, v) => { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage blocked: the demo still runs, it just won't survive a reload */ } },
  };
  let crpc = null, demo = null;
  const cheatRpc = () => (crpc = crpc || C.makeRpc(NET.rpc));
  function demoKey() {
    let k = keep.get(KEYSLOT);
    if (!/^0x[0-9a-f]{64}$/.test(k || '')) { k = C.newKey(); keep.set(KEYSLOT, k); }
    return new C.Burner(k, { rpc: cheatRpc(), chainId: NET.chainId });
  }
  const cheatLog = (key, fn) => put('cd-' + key, fn, true);
  function demoMode(on) {
    put('runTrackH', () => on ? T('3 · Catch the cheat') : T('3 · Watch it settle'));
    for (const k of ['lie', 'challenged', 'narrow', 'checked', 'slashed', 'honest']) unput('cd-' + k);
    $('runCheatLog').hidden = !on;
    $('runChallengeBox').hidden = true;
    if (!on && demo) { clearInterval(demo.auto); demo = null; }
  }
  // The honest run of the job, in this page: what the claim is checked against, and what the dispute is played from.
  const honestly = (id, state, beats) => C.loadCircuit(cheatRpc(), NET.processor, id).then(async (c) => { await sleep(30); return C.honestRun(c, { state, beats }); });
  // Where the lie is, in words: the board's cell, or the CPU's RAM bit.
  function whereWrong(D) {
    const b = D.wrongBits[0];
    if (b === undefined) return '';
    const claimed = TAP02.unpack(TAP02.hexToBytes(D.claim.newState), D.run.c.nState)[b];
    if (D.k === 'cpu') return T('RAM word {w}, bit {b} should be {v}', { w: (b - 13) >> 2, b: (b - 13) & 3, v: claimed ? 0 : 1 });
    return T('the cell at row {r}, column {c} should be {v}', { r: (b >> 3) + 1, c: (b & 7) + 1, v: claimed ? T('empty') : T('alive') });
  }

  async function cheat() {
    const m = MACHINES[machine], k = machine, state = m.state();
    const feeWei = parseOkb($('runFee').value);
    if (feeWei === null) return setStatus(() => T('The fee is an amount of OKB, like 0.0001.'), true);
    $('runCheat').disabled = true;
    ['posted', 'claimed', 'window', 'finalized', 'checked'].forEach((s) => unput('sd-' + s));
    unput('runResult'); $('runResult').classList.remove('reveal-in');
    $('runTrack').hidden = false;
    fly(true); demoMode(true);
    const D = demo = { k, m, state, fee: feeWei };
    track.prep(); stepTo('posted');
    $('runTrack').scrollIntoView({ behavior: still() ? 'auto' : 'smooth', block: 'start' });
    let posted = false;
    try {
      const b = D.burner = demoKey();
      setStatus(() => T('Reading the machine from X Layer…'));
      const c = await C.loadCircuit(cheatRpc(), NET.processor, m.id);
      // a long job is cut down for the demo, so this page can re-run it and keep its proof tree
      const per = C.layout(c, 1).B, cap = Math.max(1, Math.floor(DEMO_LEAVES / per));
      let beats = m.beats();
      if (beats > cap) beats = k === 'cpu' ? Math.max(16, cap - (cap % 16)) : cap;
      D.beats = beats;
      D.runP = honestly(m.id, state, beats);
      if (!TERMS) await loadTerms();
      const need = feeWei + (TERMS ? bondIf(feeWei) : 0n) + 500000000000000n; // fee, the challenge bond and gas (0.0005)
      let bal = await b.balance();
      if (bal < need) {
        setStatus(() => T('Getting free test OKB for the demo key…'));
        const r = await fetch(NET.faucetApi || '/__faucet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address: b.address }) }).catch(() => null);
        const j = r && await r.json().catch(() => null);
        if (!j) throw new Error(T('The demo needs the faucet next to this page, and there is none here.'));
        if (!j.ok) throw new Error(T('Could not get test OKB for the demo key: {err}', { err: j.error }));
        for (let i = 0; i < 40 && bal < need; i++) { await sleep(1500); bal = await b.balance().catch(() => bal); }
        if (bal < need) throw new Error(T('The test OKB has not arrived yet. Try again in a minute.'));
      }
      setStatus(() => T('Posting the job from the demo key. No wallet needed.'));
      track.mining();
      const rc = await b.send({ to: NET.overclock, data: C.postJobData({ cpu: NET.processor, id: m.id, state, beats }), value: feeWei });
      posted = true;
      const log = rc.logs.find((l) => l.topics[0] === JOB_POSTED && l.address.toLowerCase() === NET.overclock.toLowerCase());
      const jobId = D.jobId = Number(BigInt(log.topics[1]));
      keep.set(RUNSLOT, { jobId, k, state, beats, at: Date.now() });
      history.replaceState(null, '', `#run?job=${jobId}`);
      stepTo('claimed');
      put('sd-posted', () => T('job {id} · fee {fee} OKB · {tx}', { id: jobId, fee: okb(feeWei), tx: txLink(rc.transactionHash) }) + ' · ' + T('asks for a lying operator'), true);
      await follow(jobId, m, state, beats, D);
    } catch (e) {
      if (!posted) { demoMode(false); fly(false); }
      setStatus(e.message || String(e), true);
    } finally { $('runCheat').disabled = false; }
  }

  // The claim arrived: compare it with this page's own run. A lie: show it, offer Challenge (and challenge by itself if
  // time is nearly up). Returns true when the demo takes over the tracker.
  async function demoClaim(D, jobId, win) {
    const [run, claim] = await Promise.all([D.runP, reliably(() => C.reader(cheatRpc(), NET.overclock).job(jobId))]);
    D.run = run; D.claim = claim;
    const saved = keep.get(RUNSLOT);
    if (claim.traceRoot.toLowerCase() === run.root.toLowerCase()) {
      D.done = true;
      if (!(saved && saved.game)) cheatLog('lie', () => T('An honest operator claimed it first, so there is no lie to catch this time.'));
      return false;
    }
    D.owns = true;
    D.wrongBits = C.wrongBits(claim.newState, run.newState, run.c.nState);
    D.cells = D.k === 'cpu' ? D.wrongBits.filter((b) => b >= 13 && b < 77).map((b) => b - 13) : D.wrongBits.slice();
    D.target = D.cells.length ? D.cells[0] : 0;
    const now = await reliably(chainNow);
    D.deadline = claim.claimedAt + win; D.skew = now - Date.now() / 1000; D.win = win;
    stepTo('window');
    track.lie(D.k, claim.newState, D.cells, D.deadline, win, D.skew);
    cheatLog('lie', () => `<b>${D.k === 'cpu' ? T('The operator claimed the wrong memory') : T('The operator claimed a wrong board')}</b> · ${esc(whereWrong(D))}`);
    put('sd-window', () => T('the claim differs from this page\'s own run'));
    if (saved && saved.game) { challengeNow(false); return true; } // a reload in the middle of the dispute: pick it up
    put('runChallengeNote', () => T('Your demo key puts up {bond} OKB. It comes back, plus half the liar\'s bond, when you are right.', { bond: okb(D.bond) }));
    $('runChallengeBox').hidden = false;
    $('runChallenge').disabled = false;
    setStatus(() => T('This page ran the job too, and its result differs. Tap Challenge before the time runs out.'));
    D.auto = setInterval(() => {
      const left = D.deadline - (Date.now() / 1000 + D.skew);
      if (!D.challenging && left <= 12) { clearInterval(D.auto); challengeNow(true); }
    }, 500);
    return true;
  }

  const narrowing = (D) => `<div class="narrowing">${D.chain.map((n, i) => i === D.chain.length - 1 && i ? `<b>${fmt(n)}</b>` : fmt(n)).join(' → ')}</div>`;
  async function challengeNow(auto) {
    const D = demo;
    if (!D || D.challenging || !D.run) return;
    D.challenging = true;
    clearInterval(D.auto);
    $('runChallenge').disabled = true;
    if (auto) put('runChallengeNote', () => T('Time was nearly up, so this page challenged for you.'));
    setStatus(() => T('Challenging from the demo key…'));
    D.rounds = Math.ceil(D.run.tree.depth / 4);
    D.chain = [D.run.t.n]; D.done_ = 0;
    let resume = (keep.get(RUNSLOT) || {}).game || null;
    if (resume) { for (const [lv] of resume.moves) { D.chain.push(2 ** (lv - Math.min(4, lv))); D.done_++; } }
    for (let attempt = 0; ; attempt++) {
      try {
        await C.playDispute({
          rpc: cheatRpc(), burner: D.burner || (D.burner = demoKey()), overclock: NET.overclock, jobId: D.jobId, run: D.run, resume, poll: 1200, bond: D.bond,
          save: (g) => { resume = g; keep.set(RUNSLOT, { ...(keep.get(RUNSLOT) || {}), game: g }); },
          on: (ev, d) => onDispute(D, ev, d),
        });
        return;
      } catch (e) {
        if (!resume && attempt >= 2) {
          // the challenge itself never landed (the window closed, or no test OKB): say so and offer the button again
          setStatus(() => T('The challenge did not go through: {err}', { err: (e.message || String(e)).slice(0, 140) }), true);
          D.challenging = false; $('runChallenge').disabled = false;
          return;
        }
        // the game is on chain whatever happened here: pick it up again
        setStatus(() => T('A move did not go through ({err}). Trying again…', { err: (e.message || String(e)).slice(0, 80) }), true);
        await sleep(3000);
      }
    }
  }
  function onDispute(D, ev, d) {
    const k = D.k, hex = D.claim.newState;
    if (ev === 'challenged') {
      $('runChallengeBox').hidden = true;
      cheatLog('challenged', () => `<b>${T('You challenged')}</b> · ${T('bond {bond} OKB', { bond: okb(d.bond) })} · ${txLink(d.hash)}`);
      put('sd-window', () => T('you challenged the claim: the dispute is running'));
    }
    if (ev === 'challenged' || ev === 'picked' || (ev === 'wait' && !D.drawn)) {
      if (ev === 'picked') { D.chain.push(d.left); D.done_++; }
      D.drawn = true;
      track.narrow(k, hex, D.cells, D.target, D.done_, D.rounds, () => narrowing(D));
      if (D.chain.length > 1) cheatLog('narrow', () => `<b>${T('Narrowing')}</b>: ${T('{n} steps', { n: fmt(D.chain[0]) })} → ${D.chain.slice(1).map(fmt).join(' → ')}`);
    }
    if (ev === 'wait') setStatus(() => T('The operator opens the disputed part of its work, 16 pieces at a time…'));
    if (ev === 'revealed') setStatus(() => T('The operator opened 16 pieces. This page picks the one that differs from its own run…'));
    if (ev === 'leaf') { D.q = d.q; D.kind = d.kind; setStatus(() => d.kind === 'gate' ? T('Down to one gate. Asking the contract to check gate #{q} itself…', { q: fmt(d.q) }) : T('Down to one step. Asking the contract to check step #{q} itself…', { q: fmt(d.q) })); }
    if (ev === 'stale') {
      cheatLog('checked', () => T('Another watcher caught it first. Your bond came back.'));
      return release(D, 3000);
    }
    if (ev !== 'resolved') return;
    if (!d.won) {
      cheatLog('checked', () => T('The contract sided with the operator this time.'));
      setStatus(() => T('The contract sided with the operator this time.'), true);
      return release(D, 3000);
    }
    const q = d.q !== undefined ? d.q : D.q, kind = d.kind || D.kind;
    const title = () => q === undefined ? (d.reason === 'claimant timed out' ? T('The operator ran out of time: the claim is void') : T('The claim was proven wrong on-chain')) : kind === 'gate' ? T('Gate #{q} checked on-chain: the claim was wrong', { q: fmt(q) }) : T('Step #{q} checked on-chain: the claim was wrong', { q: fmt(q) });
    const bond = D.bond || 0n, half = bond / 2n;
    track.caught(k, hex, D.cells, D.target, title, () => `<div class="narrowing">${T('+{you} OKB to you · {tre} OKB to the treasury', { you: okb(half), tre: okb(bond - half) })}</div>`);
    cheatLog('checked', () => `<b>${title()}</b>${d.hash ? ' · ' + txLink(d.hash) : ''}`);
    cheatLog('slashed', () => `<b>${T('Liar\'s bond slashed: half to you, half to treasury')}</b> · ${T('+{you} OKB to your demo key', { you: okb(half) })}`);
    put('sd-window', () => T('you proved the claim wrong: the liar lost its bond and the job is open again'));
    setStatus(() => T('Caught. The job is open again, and the honest operator runs it now.'));
    release(D, 7000);
  }
  // after the verdict has been on screen for a while, hand the tracker back: the job settles honestly from here
  function release(D, ms) {
    setTimeout(() => {
      D.owns = false; D.done = true;
      unput('runResult');
      cheatLog('honest', () => T('The job reopened. The honest operator is running it now; its result settles below.'));
    }, ms);
  }
  // A reload of this tab during the demo: follow the same job again, and pick the dispute up where it was.
  function resumeDemo() {
    if (!DEMO) return;
    const r = keep.get(RUNSLOT), want = /[#&?]job=(\d+)/.exec(location.hash);
    if (!r || !want || Number(want[1]) !== r.jobId || Date.now() - r.at > 30 * 60000) return;
    machine = r.k;
    const m = MACHINES[machine];
    $('runTrack').hidden = false;
    fly(true); demoMode(true);
    const D = demo = { k: r.k, m, state: r.state, beats: r.beats, jobId: r.jobId, burner: demoKey() };
    D.runP = honestly(m.id, r.state, r.beats);
    stepTo('claimed');
    track.running(r.k, r.state, r.beats);
    follow(r.jobId, m, r.state, r.beats, D).catch((e) => setStatus(e.message || String(e), true));
  }

  // ------------------------------------------------------------ wire up
  for (const k of Object.keys(MACHINES)) $('pick-' + k).addEventListener('click', () => { machine = k; preview(); });
  for (const id of ['runPattern', 'runGens', 'runPasses', 'runFee']) $(id).addEventListener('input', preview);
  $('runPost').addEventListener('click', post);
  $('runCheatRow').hidden = !DEMO;
  if (DEMO) { $('runCheat').addEventListener('click', cheat); $('runChallenge').addEventListener('click', () => challengeNow(false)); }
  $('runFinalize').addEventListener('click', finalizeNow);
  $('runCancel').addEventListener('click', cancelNow);
  $('runAgain').addEventListener('click', () => { demoMode(false); fly(false); history.replaceState(null, '', '#run'); $('run').scrollIntoView({ behavior: still() ? 'auto' : 'smooth' }); });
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
    else if (['prep', 'lie', 'narrow', 'caught'].includes(stage) && DEMO) demoStage(stage, k, o);
    return track.stage;
  };
  // The cheat demo's stages with made-up numbers, for screenshots and tests (OCRunTrack('lie'), ('narrow', { done: 2 }), ...)
  function demoStage(stage, k, o) {
    const m = MACHINES[k], bits = TAP02.unpack(TAP02.hexToBytes(m.state()), k === 'cpu' ? 205 : 64);
    const bit = o.bit !== undefined ? o.bit : k === 'cpu' ? 13 + 22 : 45;
    bits[bit] ^= 1;
    const hex = TAP02.bytesToHex(TAP02.pack(bits)), cell = k === 'cpu' ? bit - 13 : bit;
    const D = demo && demo.fake ? demo : (demoMode(true), demo = { fake: true, k, bond: 1100000000000000n });
    Object.assign(D, { wrongBits: [bit], cells: [cell], target: cell, claim: { newState: hex }, run: { c: { nState: bits.length } }, rounds: o.rounds || 5, chain: o.chain || [181840, 16384, 1024, 64, 4, 1] });
    const tx = (n) => '0x' + String(n).repeat(64).slice(0, 64);
    stepTo(stage === 'prep' ? 'posted' : 'window');
    if (stage === 'prep') { track.prep(); return; }
    cheatLog('lie', () => `<b>${k === 'cpu' ? T('The operator claimed the wrong memory') : T('The operator claimed a wrong board')}</b> · ${esc(whereWrong(D))}`);
    if (stage === 'lie') {
      track.lie(k, hex, D.cells, (o.left ?? 97) + Date.now() / 1000, o.win ?? 120, 0);
      put('runChallengeNote', () => T('Your demo key puts up {bond} OKB. It comes back, plus half the liar\'s bond, when you are right.', { bond: okb(D.bond) }));
      $('runChallengeBox').hidden = false; $('runChallenge').disabled = false;
      return;
    }
    $('runChallengeBox').hidden = true;
    const done = stage === 'caught' ? D.rounds : Math.min(o.done ?? 2, D.rounds);
    D.chain = D.chain.slice(0, done + 1); D.done_ = done;
    cheatLog('challenged', () => `<b>${T('You challenged')}</b> · ${T('bond {bond} OKB', { bond: okb(D.bond) })} · ${txLink(tx(3))}`);
    if (done) cheatLog('narrow', () => `<b>${T('Narrowing')}</b>: ${T('{n} steps', { n: fmt(D.chain[0]) })} → ${D.chain.slice(1).map(fmt).join(' → ')}`);
    if (stage === 'narrow') { track.narrow(k, hex, D.cells, D.target, done, D.rounds, () => narrowing(D)); return; }
    onDispute(D, 'resolved', { won: true, q: o.q ?? 181233, kind: 'gate', hash: tx(7) });
  }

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
  resumeDemo();
})();
