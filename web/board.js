// Live job board. Reads the Overclock contract on X Layer over public JSON-RPC, with no libraries, so the
// page stays one self-contained file that DeWEB can serve. Job and game state come from contract calls,
// which are always complete; transaction links come from events. Public X Layer nodes only serve
// eth_getLogs 100 blocks at a time, so the page starts from a snapshot of past events (built by
// scripts/snapshot-board.js), scans the recent blocks itself, and finds any claim or dispute move it is
// still missing from the timestamp the contract stores with it.
//
// It reads both contracts: the one on mainnet (binary dissection: Revealed carries two hashes, one bond for
// every job) and v2 (16-way dissection: Revealed16 carries 2..16 hashes, a per-job bond, forced errors and a
// slashed pool). v2's extra getters revert on the old contract, which is how the page tells them apart.
(function () {
  const $ = (id) => document.getElementById(id);
  const DEFAULT = '0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710';
  const DEFAULT_BLOCK = 73578388;
  const NODES = ['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com', 'https://xlayer.drpc.org'];
  const EXPLORER = 'https://www.oklink.com/x-layer';
  const SPAN = 100; // blocks per eth_getLogs on public nodes
  const TAIL = 1500; // most blocks scanned in one refresh
  const REFRESH = 20000;

  const params = new URLSearchParams(location.search);
  let snap = null;
  try { snap = JSON.parse($('board-data').textContent); } catch (e) { /* none inlined */ }
  // ?contract= picks another deployment; anything but an address is ignored (it reaches innerHTML below)
  const asked = (params.get('contract') || '').toLowerCase();
  const CONTRACT = /^0x[0-9a-f]{40}$/.test(asked) ? asked : DEFAULT.toLowerCase();
  if (snap && snap.contract.toLowerCase() !== CONTRACT) snap = null;
  const DEPLOY_BLOCK = snap ? snap.deployBlock : Number(params.get('from')) || (CONTRACT === DEFAULT.toLowerCase() ? DEFAULT_BLOCK : 0);
  $('contractLink').href = `${EXPLORER}/address/${CONTRACT}`;

  const TOPICS = {
    '0xd521bb07d01dfe38c9ddc989b6cbe19f6b408f2a298e263da79cd3bbc5278f4d': 'JobPosted',
    '0x855a507ff28d8878749a77d14a518c4f45c7cf33584d042add002377c34f46b4': 'Claimed',
    '0xa5f8c369e0214ca8253e5f7a94be7e6296f76d2e0283d76f7759115c6f042411': 'Challenged',
    '0xcceeb83fe4f7352f8b511ab8816c6f3f37a73798c028f0019b52b1b12a60b4d6': 'Revealed',
    '0x737b6966f713900c33ff9b56c29861c0bfc33f4ecc3b15668543725fc1960f97': 'Revealed16',
    '0x58bdb6a4f5f57c8cf3969bd320a3b34eca94998006fbc5feb273673b58d2ba04': 'Picked',
    '0xd8179ddf1c6a596713a2d7c20badda9e2caa45386409d1018fa6a6cee92be6cf': 'Resolved',
    '0x3ab77fd700217c820f33729d7e838d9e2741993bc1ad9c3c147d361efc2edf1d': 'Finalized',
    '0x1e1c1e4e68a25c69a078a396e73975691c071d69ef789015dc16a562957804e4': 'Continued',
    '0xf38216123a46ec04d2dd2c2b0da14c0b3de431230f0cdb559088afa77df28f44': 'ForcedCommitted',
    '0xd42603e02ef3a103b8da1e362bf46534130713f1479ee2270008844474c0454a': 'ForcedCaught',
    '0x01643d94bf889bce39cb2cb79e7ca42d241d8015bfcc45c400be7e51e2b697a7': 'ForcedRevealed',
    '0xc41d93b8bfbf9fd7cf5bfe271fd649ab6a6fec0ea101c23b82a2a28eca2533a9': 'Cancelled',
    '0x2789c818186ef10b3b7ba33427f0a0b8beb6bc8ff66bd31e756789843f9115de': 'TakenOver',
    '0x7393c924ac30f9256e6cebcfb78841b1e7ef11bf8b09d87c2257b32b8063c979': 'Owed',
    '0xd1c19fbcd4551a5edfb66d43d2e337c04837afda3482b42bdf569a8fccdae5fb': 'Withdrawn',
  };
  const MOVES = new Set(['Revealed', 'Revealed16', 'Picked']);
  const SEL = { jobCount: '0x4c5d8a0f', gameCount: '0x4d1975b4', bond: '0x64c9ec6f', window: '0x461645bf', moveTime: '0x092c2496', feeBps: '0x24a9d853', jobs: '0x180aedf3', games: '0x117a5b90', slashed: '0x0a1ca632', bondBps: '0x761d4a39', forcedRunner: '0xbd476cb0', cancelled: '0xe050be57' };

  // ------------------------------------------------------------ JSON-RPC
  let node = 0, nid = 0;
  async function post(url, body) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 12000);
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } finally { clearTimeout(t); }
  }
  // [[method, params, optional?], ...] → results, five per request, falling over to the next node on any error.
  // An optional call that reverts (a getter the old contract lacks) gives null instead of an error.
  const REVERTED = /revert|invalid opcode/i;
  async function batch(calls) {
    const out = [];
    for (let i = 0; i < calls.length; i += 5) {
      const slice = calls.slice(i, i + 5);
      const part = slice.map(([method, p]) => ({ jsonrpc: '2.0', id: ++nid, method, params: p }));
      let res = null, err = null;
      for (let k = 0; k < NODES.length && !res; k++) {
        const n = (node + k) % NODES.length;
        try {
          let b = await post(NODES[n], part);
          if (!Array.isArray(b)) b = [b];
          const by = new Map(b.map((r) => [r.id, r]));
          const rs = part.map((q) => by.get(q.id));
          const bad = rs.find((r, k) => !r || (r.error && !(slice[k][2] && REVERTED.test(r.error.message || ''))));
          if (bad) throw new Error(bad && bad.error ? bad.error.message : 'incomplete reply');
          res = rs.map((r) => (r.error ? null : r.result));
          node = n;
        } catch (e) { err = e; }
      }
      if (!res) throw err;
      out.push(...res);
    }
    return out;
  }
  const hex = (n) => '0x' + n.toString(16);
  const call = (data) => ['eth_call', [{ to: CONTRACT, data }, 'latest']];
  const callOpt = (data) => [...call(data), true];
  const arg = (n) => BigInt(n).toString(16).padStart(64, '0');

  // ------------------------------------------------------------ ABI decoding
  const word = (h, i) => h.slice(2 + 64 * i, 66 + 64 * i);
  const uint = (h, i) => BigInt('0x' + (word(h, i) || '0'));
  const num = (h, i) => Number(uint(h, i));
  const addr = (h, i) => '0x' + word(h, i).slice(24);
  const bytesAt = (h, i) => {
    const off = num(h, i) * 2;
    const len = Number(BigInt('0x' + h.slice(2 + off, 66 + off)));
    return '0x' + h.slice(66 + off, 66 + off + len * 2);
  };
  const hashes = (h, i) => {
    const off = num(h, i) * 2, n = Number(BigInt('0x' + h.slice(2 + off, 66 + off)));
    return Array.from({ length: n }, (_, k) => '0x' + h.slice(66 + off + 64 * k, 130 + off + 64 * k));
  };
  const utf8 = (h) => new TextDecoder().decode(new Uint8Array((h.slice(2).match(/../g) || []).map((b) => parseInt(b, 16))));
  const ZERO = '0x0000000000000000000000000000000000000000';

  function decodeJob(h, jobId) {
    return {
      jobId, cpu: addr(h, 0), id: uint(h, 1), inputs: bytesAt(h, 2), state: bytesAt(h, 3), fee: uint(h, 4),
      beats: num(h, 5), perBeat: num(h, 6) === 1, nIn: num(h, 7), nOut: num(h, 8), nState: num(h, 9), flat: num(h, 10),
      poster: addr(h, 11), parent: num(h, 12), claimant: addr(h, 13), traceRoot: '0x' + word(h, 14),
      outputs: bytesAt(h, 15), newState: bytesAt(h, 16), claimedAt: num(h, 17), challenged: num(h, 18) > 0, finalized: num(h, 19) === 1,
    };
  }
  function decodeGame(h, gameId) {
    return { gameId, jobId: num(h, 0), challenger: addr(h, 1), level: num(h, 2), index: uint(h, 3), turn: num(h, 5), deadline: num(h, 6) };
  }
  function decodeLog(l) {
    const name = TOPICS[l.topics[0]];
    if (!name) return null;
    const t1 = l.topics[1] ? Number(BigInt(l.topics[1])) : null;
    const t2 = l.topics[2] ? Number(BigInt(l.topics[2])) : null;
    const d = l.data;
    const e = { name, block: l.block, tx: l.tx, i: l.i };
    switch (name) {
      case 'JobPosted': return { ...e, jobId: t1, cpu: addr(d, 0), id: uint(d, 1), beats: num(d, 2) };
      case 'Claimed': return { ...e, jobId: t1, who: addr(d, 0), traceRoot: '0x' + word(d, 1) };
      case 'Challenged': return { ...e, jobId: t1, gameId: t2, who: addr(d, 0) };
      case 'Revealed': return { ...e, gameId: t1, level: num(d, 0), index: uint(d, 1), nodes: ['0x' + word(d, 2), '0x' + word(d, 3)] };
      case 'Revealed16': return { ...e, gameId: t1, level: num(d, 0), index: uint(d, 1), nodes: hashes(d, 2) };
      case 'Picked': return { ...e, gameId: t1, level: num(d, 0), index: uint(d, 1) };
      case 'Resolved': return { ...e, jobId: t1, gameId: t2, who: addr(d, 0), reason: utf8(bytesAt(d, 1)) };
      case 'Finalized': return { ...e, jobId: t1 };
      case 'Continued': return { ...e, jobId: t1, parentJobId: t2 };
      case 'ForcedCommitted': case 'ForcedRevealed': return { ...e, jobId: t1 };
      case 'ForcedCaught': return { ...e, jobId: t1, gameId: t2, who: addr(d, 0), jackpot: uint(d, 1) };
      case 'Cancelled': return { ...e, jobId: t1 };
      case 'TakenOver': return { ...e, jobId: t1, copier: addr(d, 0), who: addr(d, 1) }; // copier: the claimant that lost the job; who: the new one
      // a payout that could not be pushed is credited to `owed`, then taken with withdraw (no job id: the address is indexed)
      case 'Owed': return { ...e, to: '0x' + l.topics[1].slice(26), amount: uint(d, 0) };
      case 'Withdrawn': return { ...e, from: '0x' + l.topics[1].slice(26), to: addr(d, 0), amount: uint(d, 1) };
    }
    return null;
  }

  // ------------------------------------------------------------ event store: snapshot + cache + scans
  const KEY = 'overclock-board:' + CONTRACT;
  const store = { logs: new Map(), times: {}, scanned: DEPLOY_BLOCK - 1 };
  const addLog = (l) => store.logs.set(`${l.tx}:${l.i}`, l);
  if (snap) {
    snap.logs.forEach(addLog);
    Object.assign(store.times, snap.blockTimes || {});
    store.scanned = snap.toBlock;
  }
  try {
    const c = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (c && c.scanned > store.scanned) {
      c.logs.forEach(addLog);
      Object.assign(store.times, c.times || {});
      store.scanned = c.scanned;
    } else if (c) Object.assign(store.times, c.times || {});
  } catch (e) { /* storage unavailable */ }
  function save() {
    try {
      const extra = [...store.logs.values()].filter((l) => !snap || l.block > snap.toBlock);
      localStorage.setItem(KEY, JSON.stringify({ scanned: store.scanned, logs: extra, times: store.times }));
    } catch (e) { /* storage unavailable */ }
  }
  const rawLog = (l) => ({ block: Number(l.blockNumber), tx: l.transactionHash, i: Number(l.logIndex), topics: l.topics, data: l.data });
  async function scan(from, to) {
    const calls = [];
    for (let b = from; b <= to; b += SPAN) calls.push(['eth_getLogs', [{ address: CONTRACT, fromBlock: hex(b), toBlock: hex(Math.min(b + SPAN - 1, to)) }]]);
    const res = await batch(calls);
    for (const list of res) for (const l of list) addLog(rawLog(l));
  }
  let gapNote = null;
  async function scanTail(latest) {
    let from = store.scanned + 1;
    if (from > latest) return;
    if (latest - from + 1 > TAIL) {
      const [a, z] = [from.toLocaleString('en-US'), (latest - TAIL).toLocaleString('en-US')];
      gapNote = () => T('Blocks {a}–{z} were not scanned for events in this browser; claims and dispute moves in them are found from their timestamps.', { a, z });
      from = latest - TAIL + 1;
    }
    await scan(from, latest);
    store.scanned = latest;
  }
  // The block whose timestamp is ts, by interpolation on block numbers (X Layer makes about one block a second).
  async function blockAt(ts, head) {
    let lo = { n: DEPLOY_BLOCK || 0, t: null }, hi = head;
    const time = async (n) => { if (store.times[n]) return store.times[n]; const [b] = await batch([['eth_getBlockByNumber', [hex(n), false]]]); return (store.times[n] = Number(b.timestamp)); };
    lo.t = await time(lo.n);
    if (ts <= lo.t) return lo.n;
    for (let k = 0; k < 8 && hi.n - lo.n > SPAN / 2; k++) {
      const guess = Math.min(hi.n - 1, Math.max(lo.n + 1, Math.round(lo.n + (ts - lo.t) / Math.max(1, hi.t - lo.t) * (hi.n - lo.n))));
      const t = await time(guess);
      if (t === ts) return guess;
      if (t < ts) lo = { n: guess, t }; else hi = { n: guess, t };
    }
    return Math.round((lo.n + hi.n) / 2);
  }
  async function locate(ts, head) {
    const b = await blockAt(ts, head);
    await scan(Math.max(DEPLOY_BLOCK || 0, b - SPAN / 2), Math.min(head.n, b + SPAN / 2 - 1));
  }

  // ------------------------------------------------------------ formatting
  const fmt = (n) => Number(n).toLocaleString('en-US');
  const short = (a) => a.slice(0, 6) + '…' + a.slice(-4);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const okb = (wei) => {
    const s = (Number(wei) / 1e18).toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
    return s + ' OKB';
  };
  const aLink = (a) => `<a href="${EXPLORER}/address/${a}" title="${a}">${short(a)}</a>`;
  const txLink = (tx, label, cls = '') => `<a class="${cls}" href="${EXPLORER}/tx/${tx}" title="${tx}"><b>${label}</b> <span>${tx.slice(0, 8)}</span></a>`;
  const dur = (s) => {
    s = Math.max(0, Math.round(s));
    if (s < 60) return T('{s}s', { s });
    if (s < 3600) return T('{m}m {s}s', { m: Math.floor(s / 60), s: String(s % 60).padStart(2, '0') });
    if (s < 86400) return T('{h}h {m}m', { h: Math.floor(s / 3600), m: Math.floor(s % 3600 / 60) });
    return T('{d}d {h}h', { d: Math.floor(s / 86400), h: Math.floor(s % 86400 / 3600) });
  };
  const ago = (t) => (t ? T('{t} ago', { t: dur(chainNow() - t) }) : '');
  let headTs = 0, headAt = 0;
  const chainNow = () => headTs + (Date.now() - headAt) / 1000;
  const countdown = (until) => `<span data-until="${until}">${dur(until - chainNow())}</span>`;

  const bits = (h, n) => {
    const out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = (parseInt(h.substr(2 + (i >> 3) * 2, 2) || '0', 16) >> (i & 7)) & 1;
    return out;
  };
  const css = getComputedStyle(document.documentElement);
  function drawState(cv, h, n) {
    const w = Math.round(Math.sqrt(n));
    const on = css.getPropertyValue('--cell').trim(), off = css.getPropertyValue('--cell-off').trim();
    const b = bits(h, n), ctx = cv.getContext('2d');
    cv.width = w; cv.height = w;
    for (let i = 0; i < n; i++) { ctx.fillStyle = b[i] ? on : off; ctx.fillRect(i % w, Math.floor(i / w), 1, 1); }
  }

  // ------------------------------------------------------------ render
  let last = null;
  function render(d) {
    last = d;
    const { jobs, games, bond, window: win, moveTime, feeBps, v2 } = d;
    // v2 asks a job's bond: the minimum plus a share of its fee; the old contract asks the minimum for every job
    const bondOf = (j) => (v2 ? bond + j.fee * BigInt(v2.bondBps) / 10000n : bond);
    const events = [...store.logs.values()].map(decodeLog).filter(Boolean).sort((a, b) => a.block - b.block || a.i - b.i);
    const byJob = new Map(), byGame = new Map();
    for (const e of events) {
      if (e.jobId != null) (byJob.get(e.jobId) || byJob.set(e.jobId, []).get(e.jobId)).push(e);
      if (e.gameId != null) (byGame.get(e.gameId) || byGame.set(e.gameId, []).get(e.gameId)).push(e);
    }
    const gameOf = new Map(games.map((g) => [g.gameId, g]));
    const resolved = events.filter((e) => e.name === 'Resolved');
    const forcedCaught = new Map(events.filter((e) => e.name === 'ForcedCaught').map((e) => [e.gameId, e]));
    const challengerWon = (e) => { const g = gameOf.get(e.gameId); return !!g && e.who.toLowerCase() === g.challenger.toLowerCase(); };
    const stale = (e) => /^claim already overturned/.test(e.reason); // a refund, not a catch
    const caught = resolved.filter((e) => challengerWon(e) && !stale(e) && !forcedCaught.has(e.gameId));
    const finals = jobs.filter((j) => j.finalized);
    const paid = finals.reduce((a, j) => a + j.fee, 0n);
    const live = games.filter((g) => g.level !== 255 && g.deadline !== 0);

    $('liveSpecs').innerHTML = [
      [fmt(jobs.length), T('jobs posted')],
      [fmt(finals.length), T('finalized')],
      [fmt(caught.length), [T('cheats caught'), forcedCaught.size ? T('{n} forced error{s} caught', { n: forcedCaught.size, s: forcedCaught.size > 1 ? 's' : '' }) : '', live.length ? T('{n} dispute{s} live', { n: live.length, s: live.length > 1 ? 's' : '' }) : ''].filter(Boolean).join(' · ')],
      [okb(paid).replace(' OKB', '<small> OKB</small>'), T('fees paid out')],
    ].map(([v, k]) => `<div class="spec"><span class="v">${v}</span><span class="label">${k}</span></div>`).join('');

    // the landing's live line: the newest job, read from the chain like everything else here
    const hero = $('heroLive');
    if (hero && jobs.length) {
      const j = jobs[jobs.length - 1];
      const st = T(j.finalized ? 'finalized' : j.cancelled ? 'cancelled' : j.challenged ? 'in dispute' : j.claimant !== ZERO ? 'claimed' : 'open');
      hero.innerHTML = `<i></i><span>${T('Live on X Layer · job {id} {status} · {steps} steps', { id: j.jobId, status: st, steps: fmt(j.beats * (j.flat + j.nState)) })}${d.complete ? T(' · {n} cheat{s} caught', { n: fmt(caught.length), s: caught.length === 1 ? '' : 's' }) : ''}</span>`;
      hero.hidden = false;
      if ($('heroTag')) $('heroTag').hidden = true;
    }
    // jobs, newest first
    const jobHtml = [...jobs].reverse().map((j) => {
      let cls, tag, until = '';
      if (j.finalized) { cls = 's-final'; tag = `<span class="tag ok">${T('finalized')}</span>`; }
      else if (j.cancelled) { cls = 's-cancelled'; tag = `<span class="tag same">${T('cancelled')}</span>`; }
      else if (j.challenged) { cls = 's-dispute'; tag = `<span class="tag bad">${T('in dispute')}</span>`; }
      else if (j.claimant !== ZERO) {
        const end = j.claimedAt + win;
        cls = 's-claimed';
        tag = end <= chainNow() ? `<span class="tag warn">${T('ready to finalize')}</span>` : `<span class="tag warn">${T('claimed')}</span>`;
        until = end > chainNow() ? `<dt>${T('Finalizes in')}</dt><dd>${countdown(end)}</dd>` : '';
      } else { cls = 's-open'; tag = `<span class="tag same">${T('open')}</span>`; }
      const ev = byJob.get(j.jobId) || [];
      const links = [];
      let pending = null;
      const claimedB = `<b>${T('claimed')}</b>`;
      for (const e of ev) {
        if (e.name === 'JobPosted') links.push(txLink(e.tx, T('posted')));
        else if (e.name === 'Continued') links.push(txLink(e.tx, T('continues #{id}', { id: e.parentJobId })));
        else if (e.name === 'Claimed') { pending = links.length; links.push(txLink(e.tx, T('claimed'))); }
        else if (e.name === 'Cancelled') links.push(txLink(e.tx, T('cancelled, fee refunded'), 'ok'));
        else if (e.name === 'TakenOver') links.push(txLink(e.tx, T('taken over from {who}', { who: short(e.copier) }), 'ok'));
        else if (e.name === 'ForcedCommitted') links.push(txLink(e.tx, T('runner committed')));
        else if (e.name === 'ForcedRevealed') {
          if (pending != null) links[pending] = links[pending].replace(claimedB, `<b>${T('forced claim')}</b>`);
          links.push(txLink(e.tx, T('forced error revealed, bond refunded'), 'ok'));
        } else if (e.name === 'ForcedCaught') links.push(txLink(e.tx, T('forced error caught · jackpot {amt}', { amt: okb(e.jackpot) }), 'ok'));
        else if (e.name === 'Challenged') links.push(txLink(e.tx, T('challenged · game {id}', { id: e.gameId }), 'lie'));
        else if (e.name === 'Resolved') {
          if (forcedCaught.has(e.gameId)) { // its ForcedCaught link above is this transaction
            if (pending != null) links[pending] = links[pending].replace(claimedB, `<b>${T('forced claim')}</b>`);
          } else {
            const won = challengerWon(e) && !stale(e);
            if (won && pending != null) links[pending] = links[pending].replace(claimedB, `<b>${T('wrong claim')}</b>`).replace('class=""', 'class="lie"');
            links.push(txLink(e.tx, stale(e) ? T('refunded') : won ? T('cheat caught') : T('claim upheld'), won ? 'ok' : ''));
          }
        } else if (e.name === 'Finalized') links.push(txLink(e.tx, T('finalized'), 'ok'));
      }
      const square = j.nState > 0 && j.nState <= 4096 && Number.isInteger(Math.sqrt(j.nState));
      const states = square ? `<div class="states"><figure><canvas data-state="${j.state}" data-n="${j.nState}" aria-label="${T('Starting state')}"></canvas><figcaption>${T('start state')}</figcaption></figure>${j.claimant !== ZERO ? `<figure><canvas data-state="${j.newState}" data-n="${j.nState}" aria-label="${T('Claimed final state')}"></canvas><figcaption>${j.finalized ? T('final state') : T('claimed state')}</figcaption></figure>` : ''}</div>` : '';
      return `<article class="ticket ${cls}">
        <div class="top"><h3>${T('Job {id}', { id: j.jobId })}</h3>${tag}</div>
        <dl class="kv">
          <dt>${T('Circuit')}</dt><dd>${T('#{id} on {addr}', { id: j.id, addr: aLink(j.cpu) })}</dd>
          <dt>${T('Run')}</dt><dd>${T('{n} beat{s}', { n: fmt(j.beats), s: j.beats === 1 ? '' : 's' })} · ${T('{n} steps', { n: fmt(j.beats * (j.flat + j.nState)) })}</dd>
          <dt>${T('Fee')}</dt><dd>${okb(j.fee)}</dd>
          ${v2 ? `<dt>${T('Bond')}</dt><dd>${okb(bondOf(j))}</dd>` : ''}
          ${j.parent ? `<dt>${T('Continues')}</dt><dd>${T('job {id}', { id: j.parent - 1 })}</dd>` : ''}
          <dt>${T('Operator')}</dt><dd>${j.claimant !== ZERO ? aLink(j.claimant) : T('none yet')}</dd>
          ${until}
        </dl>
        ${states}
        ${links.length ? `<details class="txfold"><summary>${T('{n} transactions', { n: links.length })}</summary><div class="txs">${links.join('')}</div></details>` : `<div class="txs"><span class="empty">${T('transactions not found yet')}</span></div>`}
      </article>`;
    });
    $('jobs').innerHTML = jobHtml.join('') || `<p class="empty">${T('No jobs posted yet.')}</p>`;
    $('jobs').querySelectorAll('canvas[data-state]').forEach((cv) => drawState(cv, cv.dataset.state, Number(cv.dataset.n)));

    const TURN = [T('claimant to reveal'), T('challenger to pick'), T('challenger to prove the step')];
    $('games').innerHTML = [...games].reverse().map((g) => {
      const ev = byGame.get(g.gameId) || [];
      const res = ev.find((e) => e.name === 'Resolved');
      const start = ev.find((e) => e.name === 'Challenged');
      const moves = ev.filter((e) => MOVES.has(e.name));
      const fc = forcedCaught.get(g.gameId);
      const open = g.level !== 255 && g.deadline !== 0;
      const where = open ? T('level {l} · {turn} · {left} left', { l: g.level, turn: TURN[g.turn] || T('settling'), left: countdown(g.deadline) }) : T('{n} moves', { n: moves.length });
      let outcome = T('open');
      if (res) {
        const won = challengerWon(res);
        // v2 splits the loser's bond: half to the winner, half to the slashed pool (none of it on a refund or a forced error)
        const split = v2 && !stale(res) && !fc ? ` <small>${T('half the loser\'s bond slashed')}</small>` : '';
        const tagged = fc ? `<span class="tag ok">${T('forced error caught')}</span> ${T('jackpot {amt}', { amt: okb(fc.jackpot) })}` : stale(res) ? `<span class="tag same">${T('refunded')}</span>` : won ? `<span class="tag ok">${T('cheat caught')}</span>` : `<span class="tag warn">${T('claim upheld')}</span>`;
        outcome = `${tagged} ${esc(TD(res.reason))}${split}`;
      }
      else if (!open) outcome = T('settled');
      const moveLinks = moves.map((e) => txLink(e.tx, T(e.name === 'Picked' ? 'pick L{l}' : 'reveal L{l}', { l: e.level }))).join('');
      const txs = [start ? txLink(start.tx, T('challenge'), 'lie') : '', moves.length ? `<details><summary>${T('{n} moves', { n: moves.length })}</summary><div class="txs">${moveLinks}</div></details>` : '', res ? txLink(res.tx, T('resolve'), 'ok') : ''].join('');
      return `<tr><td data-k="${T('Game')}">${g.gameId}</td><td data-k="${T('Job')}">${g.jobId}</td><td data-k="${T('Challenger')}">${aLink(g.challenger)}</td><td>${where}</td><td>${outcome}</td><td><div class="txs">${txs}</div></td></tr>`;
    }).join('') || `<tr><td colspan="6" class="empty">${T('No disputes yet. Every claim so far has gone unchallenged or been upheld.')}</td></tr>`;

    const LABEL = Object.fromEntries(Object.entries({ JobPosted: 'job posted', Claimed: 'claimed', Challenged: 'challenged', Revealed: 'revealed', Revealed16: 'revealed', Picked: 'picked', Resolved: 'resolved', Finalized: 'finalized', Continued: 'continued', Cancelled: 'cancelled', TakenOver: 'taken over', Owed: 'payout owed', Withdrawn: 'withdrawn', ForcedCommitted: 'runner committed', ForcedCaught: 'forced error caught', ForcedRevealed: 'forced error revealed' }).map(([k, v]) => [k, T(v)]));
    const detail = (e) => {
      switch (e.name) {
        case 'JobPosted': return T('job {id} · circuit #{circuit} · {n} beats', { id: e.jobId, circuit: e.id, n: fmt(e.beats) });
        case 'Claimed': return T('job {id} by {who}', { id: e.jobId, who: aLink(e.who) });
        case 'Challenged': return T('job {id} by {who} · game {game}', { id: e.jobId, who: aLink(e.who), game: e.gameId });
        case 'Revealed': case 'Revealed16': case 'Picked': return T('game {game} · level {l}', { game: e.gameId, l: e.level }) + (e.nodes ? T(' · {n} nodes', { n: e.nodes.length }) : '');
        case 'ForcedCommitted': case 'ForcedRevealed': return T('job {id}', { id: e.jobId });
        case 'ForcedCaught': return T('job {id} · {who} earns {amt}', { id: e.jobId, who: aLink(e.who), amt: okb(e.jackpot) });
        case 'Resolved': return T('job {id} · {who} wins · {reason}', { id: e.jobId, who: aLink(e.who), reason: esc(TD(e.reason)) });
        case 'Finalized': return T('job {id}', { id: e.jobId });
        case 'Cancelled': return T('job {id}', { id: e.jobId });
        case 'TakenOver': return T('job {id} · {who} took it over from {copier}', { id: e.jobId, who: aLink(e.who), copier: aLink(e.copier) });
        case 'Owed': return T('{who} is owed {amt}', { who: aLink(e.to), amt: okb(e.amount) });
        case 'Withdrawn': return T('{who} withdrew {amt} to {to}', { who: aLink(e.from), amt: okb(e.amount), to: aLink(e.to) });
        case 'Continued': return T('job {id} continues job {parent}', { id: e.jobId, parent: e.parentJobId });
      }
      return '';
    };
    // a run of bisection moves in one game reads as one row
    const rows = [];
    for (const e of events) {
      const move = MOVES.has(e.name);
      const prev = rows.at(-1);
      if (move && prev && prev.moves && prev.gameId === e.gameId) { prev.moves++; prev.last = e; continue; }
      rows.push(move ? { moves: 1, gameId: e.gameId, last: e } : { last: e });
    }
    $('feedNote').title = gapNote ? gapNote() : '';
    $('feed').innerHTML = rows.slice(-8).reverse().map((r) => {
      const e = r.last, t = store.times[e.block];
      const what = r.moves ? (r.moves === 1 ? LABEL[e.name] : T('dissection')) : LABEL[e.name];
      const info = r.moves && r.moves > 1 ? T('game {game} · {n} moves, down to level {l}', { game: e.gameId, n: r.moves, l: e.level }) : detail(e);
      return `<tr><td title="${t ? new Date(t * 1000).toISOString() : ''}">${t ? ago(t) : T('block {n}', { n: fmt(e.block) })}</td><td><a class="ev" href="${EXPLORER}/tx/${e.tx}">${what}</a></td><td>${info}</td><td><a href="${EXPLORER}/tx/${e.tx}" title="${e.tx}">${e.tx.slice(0, 10)}</a></td></tr>`;
    }).join('') || `<tr><td colspan="4" class="empty">${T('No events found yet.')}</td></tr>`;
    const pct = (bps) => (bps / 100).toFixed(bps % 100 ? 1 : 0) + '%';
    $('feedNote').textContent = [
      v2 ? T('Bond {amt} + {p} of the fee', { amt: okb(bond), p: pct(v2.bondBps) }) : T('Bond {amt}', { amt: okb(bond) }),
      T('{t} challenge window', { t: dur(win) }),
      moveTime !== win ? T('{t} per dispute move', { t: dur(moveTime) }) : '',
      T('{p} protocol fee', { p: pct(feeBps) }),
      v2 ? T('{amt} slashed', { amt: okb(v2.slashed) }) : '',
      v2 && v2.runner !== ZERO ? T('forced errors by {who}', { who: short(v2.runner) }) : '',
    ].filter(Boolean).join(' · ');
  }

  setInterval(() => {
    document.querySelectorAll('[data-until]').forEach((el) => { el.textContent = dur(Number(el.dataset.until) - chainNow()); });
  }, 1000);
  const redraw = () => { if (last) render(last); };
  // The status line is said by a function, so it can be said again in another language.
  let statusFn = null;
  const setLive = (dot, fn, title) => { $('liveDot').className = dot; statusFn = fn; $('liveStatus').textContent = fn(); if (title !== undefined) $('liveStatus').title = title; };
  addEventListener('oc:lang', () => { redraw(); if (jobsDown && !last) $('jobs').innerHTML = `<p class="empty">${T('Jobs will appear here as soon as an X Layer node answers. Every job is also listed on <a href="{href}">OKLink</a>.', { href: esc(EXPLORER + '/address/' + CONTRACT) }) + ' ' + T('Meanwhile, <a href="#replay?play">watch a recorded run</a>, every step linked to its transaction.')}</p>`; if (statusFn) $('liveStatus').textContent = statusFn(); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redraw);
  new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  // ------------------------------------------------------------ refresh loop
  let busy = false, jobsDown = false;
  async function refresh() {
    if (busy) return;
    busy = true;
    $('liveRefresh').disabled = true;
    try {
      const [headBlock, jc, gc, bond, win, feeBps, slashed, bondBps, runner, moveTimeHex] = await batch([
        ['eth_getBlockByNumber', ['latest', false]], call(SEL.jobCount), call(SEL.gameCount), call(SEL.bond), call(SEL.window), call(SEL.feeBps),
        callOpt(SEL.slashed), callOpt(SEL.bondBps), callOpt(SEL.forcedRunner), callOpt(SEL.moveTime),
      ]);
      const head = { n: Number(headBlock.number), t: Number(headBlock.timestamp) };
      headTs = head.t; headAt = Date.now();
      const nJobs = num(jc, 0), nGames = num(gc, 0);
      const calls = [];
      for (let i = 0; i < nJobs; i++) calls.push(call(SEL.jobs + arg(i)));
      for (let i = 0; i < nJobs; i++) calls.push(callOpt(SEL.cancelled + arg(i))); // v2 only: the old contract has no cancel
      for (let i = 0; i < nGames; i++) calls.push(call(SEL.games + arg(i)));
      const res = await batch(calls);
      const jobs = res.slice(0, nJobs).map((h, i) => ({ ...decodeJob(h, i), cancelled: !!res[nJobs + i] && num(res[nJobs + i], 0) === 1 }));
      const games = res.slice(2 * nJobs).map(decodeGame);
      const isV2 = !!slashed && slashed.length > 2 && !!bondBps && bondBps.length > 2;
      const v2 = isV2 ? { slashed: uint(slashed, 0), bondBps: num(bondBps, 0), runner: runner && runner.length > 2 ? addr(runner, 0) : ZERO } : null;
      // a contract from before the split has no moveTime(): there a move had a whole window
      const windowSecs = num(win, 0), moveSecs = moveTimeHex && moveTimeHex.length > 2 ? num(moveTimeHex, 0) : windowSecs;
      const d = { jobs, games, bond: uint(bond, 0), window: windowSecs, moveTime: moveSecs, feeBps: num(feeBps, 0), v2 };
      render(d);
      setLive('dot on', () => T('Live · block {n} · finding transactions…', { n: fmt(head.n) }));

      await scanTail(head.n);
      // claims and live dispute moves the scans missed: look them up by the timestamp the contract keeps
      const have = (name, key, val) => [...store.logs.values()].some((l) => TOPICS[l.topics[0]] === name && Number(BigInt(l.topics[1])) === val && (!key || store.times[l.block] === key));
      const targets = [];
      for (const j of jobs) if (j.claimant !== ZERO && !have('Claimed', 0, j.jobId) && !have('Resolved', j.claimedAt, j.jobId)) targets.push(j.claimedAt);
      for (const g of games) if (g.level !== 255 && g.deadline && !(store.logs.size && [...store.logs.values()].some((l) => store.times[l.block] === g.deadline - d.moveTime))) targets.push(g.deadline - d.moveTime);
      for (const ts of targets.slice(0, 6)) await locate(ts, head);
      // block times for the activity feed
      const need = [...new Set([...store.logs.values()].map((l) => l.block))].filter((b) => !store.times[b]).sort((a, b) => b - a).slice(0, 40);
      const blocks = await batch(need.map((b) => ['eth_getBlockByNumber', [hex(b), false]]));
      blocks.forEach((blk, k) => { if (blk) store.times[need[k]] = Number(blk.timestamp); });
      save();
      d.complete = true;
      render(d);
      setLive('dot on', () => T('Live · block {n}', { n: fmt(head.n) }));
    } catch (e) {
      const wasLast = !!last;
      setLive('dot err', () => (wasLast ? T('X Layer nodes stopped answering. Showing the last data read; retrying.') : T('X Layer nodes are not answering right now. Retrying every 20 seconds.')), e && e.message ? e.message : String(e));
      if (!last) { jobsDown = true; $('jobs').innerHTML = `<p class="empty">${T('Jobs will appear here as soon as an X Layer node answers. Every job is also listed on <a href="{href}">OKLink</a>.', { href: esc(EXPLORER + '/address/' + CONTRACT) }) + ' ' + T('Meanwhile, <a href="#replay?play">watch a recorded run</a>, every step linked to its transaction.')}</p>`; }
    } finally {
      busy = false;
      $('liveRefresh').disabled = false;
    }
  }
  $('liveRefresh').addEventListener('click', refresh);
  refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, REFRESH);
})();
