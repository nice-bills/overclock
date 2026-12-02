// "Your circuit": load any circuit taped out on X Layer mainnet, run it in this page with the TAP-02 evaluator
// (src/tap02.js, inlined as TAP02 by scripts/build-web.js), and compare what running it on-chain costs
// directly and through Overclock. Reads the chain over public JSON-RPC with no libraries, like board.js.
// The census of every circuit on mainnet (scripts/census.js) is inlined as #census-data.
//
// Links carry the circuit: #try?cpu=0x…&id=3&beats=1000 opens that circuit and runs it.
(function () {
  const $ = (id) => document.getElementById(id);
  const NODES = ['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com'];
  const EXPLORER = 'https://www.oklink.com/x-layer';
  const GAS_PER_GATE = 2400; // direct step() on mainnet: 2,354–2,970 gas per flattened gate in our measurements
  const BLOCK_GAS = 210e6;
  const HONEST_MAX = 2244073; // the most an honest Overclock job has cost on mainnet (the 161K-gate digit net)
  const WORK_MAX = 60e6; // gate evaluations this page runs before it stops and says so
  const SEL = { netlist: '0x3fc4be56', info: '0x084d60f1', owner: '0x6352211e', name: '0x06fdde03', eval: '0x934d06ea', step: '0xe8281a1a' };
  const CHECK_GAS = 30e6; // one beat this size or smaller is also run by TapeOut itself, as a free eth_call
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  const short = (a) => a.slice(0, 6) + '…' + a.slice(-4);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

  let census = null;
  try { census = JSON.parse($('census-data').textContent); } catch (e) { /* not inlined */ }

  // The v2 Overclock contract on mainnet, once deployments/196.json has `v2Overclock` (scripts/build-web.js inlines it as #run-config).
  let V2 = null;
  try { V2 = JSON.parse($('run-config').textContent).networks.mainnet.overclock || null; } catch (e) { /* not inlined */ }
  const okb = (wei) => { const w = BigInt(wei), frac = (w % 10n ** 18n).toString().padStart(18, '0').replace(/0+$/, ''); return (w / 10n ** 18n).toString() + (frac ? '.' + frac : ''); };
  // bond() bondBps() feeBps() window(): what the contract asks of an operator, in plain OKB.
  async function v2Terms() {
    const el = $('tryTerms');
    if (!V2) { el.innerHTML = T('Overclock v2 is not deployed on X Layer mainnet yet. <a href="#run">Run a job</a> posts the same flow on the testnet copy with free test OKB.'); return; }
    el.innerHTML = T('Overclock v2 on X Layer: <a href="{href}">{addr}</a>.', { href: `${EXPLORER}/address/${V2}`, addr: short(V2) });
    try {
      const g = async (sel) => BigInt(await call(V2, sel));
      const [bond, bps, fee, win] = await Promise.all([g('0x64c9ec6f'), g('0x761d4a39'), g('0x24a9d853'), g('0x461645bf')]);
      const sample = 200000000000000n; // 0.0002 OKB, the fee in the command below
      el.innerHTML += ' ' + T('You pay the fee ({fee} OKB below). The operator who claims it puts up a bond of {bond} OKB for that fee ({base} OKB plus {pct}% of the fee) and loses it if the result is wrong. {feePct}% of the fee goes to the protocol. Anyone can challenge for {min} minutes.', { fee: okb(sample), bond: okb(bond + sample * bps / 10000n), base: okb(bond), pct: Number(bps) / 100, feePct: Number(fee) / 100, min: Math.floor(Number(win) / 60) });
    } catch (e) { /* the address is enough */ }
  }

  // ------------------------------------------------------------ JSON-RPC
  let node = 0, nid = 0;
  async function rpc(method, params) {
    let err;
    for (let k = 0; k < NODES.length; k++) {
      const n = (node + k) % NODES.length;
      try {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 30000);
        const r = await fetch(NODES[n], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++nid, method, params }), signal: ctl.signal }).finally(() => clearTimeout(t));
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const b = await r.json();
        if (b.error) throw new Error(b.error.message);
        node = n;
        return b.result;
      } catch (e) { err = e; }
    }
    throw err;
  }
  const word = (n) => BigInt(n).toString(16).padStart(64, '0');
  const call = (to, data) => rpc('eth_call', [{ to, data }, 'latest']);
  const slot = (h, i) => h.slice(2 + 64 * i, 66 + 64 * i);
  const bytesAt = (h, i) => { const off = Number(BigInt('0x' + slot(h, i))) * 2; const len = Number(BigInt('0x' + h.slice(2 + off, 66 + off))); return h.slice(66 + off, 66 + off + 2 * len); };
  const utf8 = (hex) => new TextDecoder().decode(new Uint8Array((hex.match(/../g) || []).map((x) => parseInt(x, 16))));

  // A circuit and every circuit it REFs, loaded with the evaluator.
  async function fetchCircuit(cpu, id, onNote) {
    const raw = new Map();
    const key = (a, i) => `${a.toLowerCase()}:${BigInt(i)}`;
    const get = async (a, i) => {
      const k = key(a, i);
      if (raw.has(k)) return;
      onNote(() => T('Reading circuit #{id} of {addr} from X Layer…', { id: i, addr: short(a) }));
      const [info, nl] = await Promise.all([call(a, SEL.info + word(i)), call(a, SEL.netlist + word(i))]);
      if (!info || info === '0x') throw new Error(T('{addr} #{id} is not a TapeOut circuit', { addr: short(a), id: i }));
      const r = { bytes: TAP02.hexToBytes('0x' + bytesAt(nl, 0)), nIn: Number(BigInt('0x' + slot(info, 0))), nOut: Number(BigInt('0x' + slot(info, 1))), nState: Number(BigInt('0x' + slot(info, 2))), gates: Number(BigInt('0x' + slot(info, 3))) };
      raw.set(k, r);
      for (const e of TAP02.decode(r.bytes, r.nIn)) if (e.op === TAP02.REF) await get(e.cpu, e.id);
    };
    await get(cpu, id);
    const loaded = new Map();
    const resolve = (a, i) => {
      const k = key(a, i);
      if (!loaded.has(k)) { const r = raw.get(k); if (!r) return null; loaded.set(k, TAP02.load(r.bytes, r.nIn, r.nOut, resolve)); }
      return loaded.get(k);
    };
    const top = raw.get(key(cpu, id));
    const [owner, name] = await Promise.all([call(cpu, SEL.owner + word(id)).catch(() => null), call(cpu, SEL.name).catch(() => null)]);
    return {
      c: resolve(cpu, id), gates: top.gates, refs: raw.size - 1,
      owner: owner && owner.length >= 66 ? '0x' + owner.slice(26, 66) : null,
      name: name && name.length > 2 ? utf8(bytesAt(name, 0)).replace(/\0/g, '') : '',
    };
  }

  // ------------------------------------------------------------ bits
  const bitsFrom = (hex, n) => {
    const h = (hex || '').trim().replace(/^0x/i, '');
    if (h && !/^[0-9a-f]*$/i.test(h)) throw new Error(T('inputs and state are hex, like 0x01ff'));
    return TAP02.unpack(TAP02.hexToBytes('0x' + (h.length % 2 ? '0' + h : h)), n);
  };
  const hexOf = (bits) => bits.length ? TAP02.bytesToHex(TAP02.pack(bits)) : '0x';
  const randomHex = (n) => hexOf(Array.from({ length: n }, () => (Math.random() < 0.5 ? 1 : 0)));

  // ------------------------------------------------------------ view
  const form = $('tryForm'), out = $('tryOut'), note = $('tryNote');
  let loaded = null; // { cpu, id, ...fetchCircuit }
  let shown = null; // what show() last drew: drawn again if the language changes

  function renderCensus() {
    if (!census) { $('censusSpecs').hidden = true; $('tryList').closest('section').hidden = true; $('tryOwn').open = true; return; }
    const s = census.summary;
    $('censusSpecs').innerHTML = [
      [fmt(s.circuits), T('circuits on X Layer mainnet')],
      [fmt(s.tooBigForABlock), T('too big to run once in a block')],
      [fmt(s.machinesHeldBack), T('machines a block can\'t run 1,000 beats of')],
      [fmt(s.ownersToReach), T('holders of those circuits')],
    ].map(([v, l]) => `<div class="spec"><span class="v">${v}</span><span class="label">${l}</span></div>`).join('');
    $('censusNote').textContent = T('Census of all {n} processors at block {block} (scripts/census.js).', { n: fmt(s.processors), block: fmt(s.block) });
    const SHOW = 8, all = $('tryList').closest('table');
    $('tryList').innerHTML = census.featured.map((c, i) => {
      const beat = c.gates * GAS_PER_GATE;
      const reach = beat > BLOCK_GAS ? `<span class="tag bad">${T('{n} blocks per run', { n: (beat / BLOCK_GAS).toFixed(2) })}</span>` : `<span class="tag warn">${T('{n} beats per block', { n: fmt(Math.floor(BLOCK_GAS / beat)) })}</span>`;
      return `<tr${i >= SHOW ? ' class="extra"' : ''}><td><b>${esc(c.processorName || short(c.processor))}</b> <span class="muted">#${c.id}</span></td><td class="num" data-k="${T('Gates')}">${fmt(c.gates)}</td><td class="num">${fmt(c.nState)}</td><td>${reach}</td><td><button type="button" data-cpu="${c.processor}" data-id="${c.id}" data-beats="${c.nState ? 1000 : 1}">${T('Run it')}</button></td></tr>`;
    }).join('');
    // the eight biggest in view, the rest one tap away
    const more = census.featured.length - SHOW;
    $('tryListMore').innerHTML = more > 0 && !all.classList.contains('all') ? `<button type="button" class="btn" id="tryShowAll">${T('Show all {n}', { n: fmt(census.featured.length) })}</button>` : '';
    if ($('tryShowAll')) $('tryShowAll').onclick = () => { all.classList.add('all'); $('tryListMore').innerHTML = ''; };
  }

  // The note under the form: text from a function (or a string), so it can be said again in another language.
  let noteFn = null, noteBad = false;
  function setNote(text, bad) { noteFn = typeof text === 'function' ? text : () => text; noteBad = !!bad; note.textContent = noteFn(); note.classList.toggle('bad', noteBad); }

  async function run(cpu, id, beats, inputsHex, stateHex) {
    out.hidden = true;
    form.querySelector('button[type=submit]').disabled = true;
    try {
      if (!/^0x[0-9a-fA-F]{40}$/.test(cpu)) throw new Error(T('The processor is a 0x address of 40 hex digits.'));
      if (!(id >= 1)) throw new Error(T('Circuit IDs start at 1.'));
      if (!loaded || loaded.cpu !== cpu.toLowerCase() || loaded.id !== id) loaded = { cpu: cpu.toLowerCase(), id, ...(await fetchCircuit(cpu, id, setNote)) };
      const { c } = loaded;
      beats = Math.max(1, Math.floor(beats || 1));
      if (c.nState === 0) beats = 1;
      if (inputsHex == null || inputsHex === '') { inputsHex = randomHex(c.nIn); $('tryInputs').value = inputsHex; }
      const ins = bitsFrom(inputsHex, c.nIn);
      let state = bitsFrom(stateHex, c.nState);
      const work = c.nGates * beats;
      const ranBeats = Math.min(beats, Math.max(1, Math.floor(WORK_MAX / Math.max(1, c.nGates))));
      setNote(() => T('Running {n} beat{s} of {gates} gates in this page…', { n: fmt(ranBeats), s: ranBeats > 1 ? 's' : '', gates: fmt(c.nGates) }));
      const t0 = performance.now();
      let outs = [], first = null;
      const st0 = state;
      for (let b = 0; b < ranBeats;) {
        const until = Math.min(ranBeats, b + Math.max(1, Math.floor(400000 / Math.max(1, c.nGates))));
        for (; b < until; b++) { [state, outs] = TAP02.beat(c, state, ins); if (!first) first = [state, outs]; }
        if (b < ranBeats) { const at = b; setNote(() => T('Running in this page: beat {n} of {total}…', { n: fmt(at), total: fmt(ranBeats) })); await new Promise((r) => setTimeout(r)); }
      }
      const ms = performance.now() - t0;
      shown = { cpu, id, beats, ranBeats, ms, ins: inputsHex, outs, state, work, stateHex: c.nState ? hexOf(st0) : '' };
      checkState = null;
      show(shown);
      setNote('');
      check(cpu, id, c, st0, ins, first);
      history.replaceState(null, '', `#try?cpu=${cpu}&id=${id}&beats=${beats}`);
    } catch (e) {
      setNote(e.message || String(e), true);
    } finally {
      form.querySelector('button[type=submit]').disabled = false;
    }
  }

  // Run the first beat through TapeOut's own eval()/step() on mainnet and say whether it agrees.
  let checkState = null; // what the check line says, as [kind, class, detail]: drawn again if the language changes
  function drawCheck() {
    const el = $('tryCheck');
    if (!el || !checkState) return;
    const [kind, cls, fn, err] = checkState;
    const text = {
      big: () => T('too big for TapeOut to run even as a free call'),
      wait: () => T('checking beat 1 against TapeOut\'s own {fn}() on mainnet…', { fn }),
      ok: () => T('beat 1 matches TapeOut\'s own {fn}() on mainnet, bit for bit', { fn }),
      diff: () => T('beat 1 differs from TapeOut\'s {fn}(): please open an issue', { fn }),
      fail: () => T('couldn\'t check against TapeOut: {err}', { err: esc(err) }),
    }[kind]();
    el.innerHTML = `<span class="tag ${cls}">${text}</span>`;
  }
  async function check(cpu, id, c, st0, ins, [st1, out1]) {
    const fn = c.nState ? 'step' : 'eval';
    if (c.nGates * GAS_PER_GATE > CHECK_GAS) { checkState = ['big', 'same', fn]; drawCheck(); return; }
    checkState = ['wait', 'same', fn]; drawCheck();
    const dyn = (hex) => { const h = hex.slice(2); return word(h.length / 2) + h.padEnd(Math.ceil(h.length / 64) * 64, '0'); };
    try {
      let ok;
      if (c.nState) {
        const a = dyn(hexOf(st0)), b = dyn(hexOf(ins));
        const r = await call(cpu, SEL.step + word(id) + word(96) + word(96 + a.length / 2) + a + b);
        ok = bytesAt(r, 0) === hexOf(st1).slice(2) && bytesAt(r, 1) === hexOf(out1).slice(2);
      } else {
        const r = await call(cpu, SEL.eval + word(id) + word(64) + dyn(hexOf(ins)));
        ok = bytesAt(r, 0) === hexOf(out1).slice(2);
      }
      checkState = [ok ? 'ok' : 'diff', ok ? 'ok' : 'bad', fn];
    } catch (e) {
      checkState = ['fail', 'same', fn, e.message || String(e)];
    }
    drawCheck();
  }

  function show(r) {
    const { c, gates, refs, owner, name } = loaded;
    const direct = r.work * GAS_PER_GATE;
    const blocks = direct / BLOCK_GAS;
    const fits = blocks <= 1;
    $('tryTitle').innerHTML = `${esc(name || T('Circuit'))} <span class="dim">#${r.id}</span>`;
    $('tryMeta').innerHTML = `<a href="${EXPLORER}/address/${r.cpu}">${short(r.cpu)}</a>` + (owner ? ' · ' + T('held by <a href="{href}">{addr}</a>', { href: `${EXPLORER}/address/${owner}`, addr: short(owner) }) : '') + ' · ' + T('{a} in, {b} out', { a: fmt(c.nIn), b: fmt(c.nOut) }) + (refs ? ' · ' + T('REFs {n} other circuit{s}', { n: refs, s: refs > 1 ? 's' : '' }) : '');
    $('trySpecs').innerHTML = [
      [fmt(gates), T('gates per beat')],
      [fmt(c.nState), T('state bits')],
      [fmt(r.beats), r.beats > 1 ? T('beats') : T('beat')],
      [r.ms < 1000 ? `${Math.max(1, Math.round(r.ms))}<small> ms</small>` : `${(r.ms / 1000).toFixed(1)}<small> s</small>`, r.ranBeats < r.beats ? T('to run {n} beats here', { n: fmt(r.ranBeats) }) : T('to run it in this page')],
    ].map(([v, l]) => `<div class="spec"><span class="v">${v}</span><span class="label">${l}</span></div>`).join('');
    const scale = Math.log10(Math.max(direct, HONEST_MAX) * 1.4);
    const bar = (g) => `${Math.max(2, (Math.log10(Math.max(g, 10)) / scale) * 100).toFixed(1)}%`;
    $('tryGas').innerHTML = `
      <div class="cost"><span>${T('Directly through TapeOut\'s <code>{fn}()</code>', { fn: c.nState ? 'step' : 'eval' })}</span><div class="track"><i class="${fits ? '' : 'over'}" style="width:${bar(direct)}"></i></div><b>${T('{n} gas', { n: fmt(direct) })}</b><span class="tag ${fits ? 'ok' : 'bad'}">${fits ? T('fits one transaction') : T('{n} blocks: can\'t be sent', { n: blocks < 10 ? blocks.toFixed(2) : fmt(blocks) })}</span></div>
      <div class="cost"><span>${T('Through Overclock, nobody cheats')}</span><div class="track"><i style="width:${bar(HONEST_MAX)}"></i></div><b>≤ ${T('{n} gas', { n: fmt(HONEST_MAX) })}</b><span class="tag ok">${direct > HONEST_MAX ? T('{n}× less, at least', { n: fmt(direct / HONEST_MAX) }) : T('flat however many beats')}</span></div>`;
    $('tryGasNote').textContent = T('Direct cost: {gates} gates × {n} beat{s} × {per} gas, the lowest per-gate cost we measured on mainnet; a block holds {block}M. Overclock\'s honest path is a claim and a finalize, and stays the same however many beats run: the three jobs we ran on mainnet cost 182K to 2.24M gas.', { gates: fmt(gates), n: fmt(r.beats), s: r.beats > 1 ? 's' : '', per: fmt(GAS_PER_GATE), block: fmt(BLOCK_GAS / 1e6) });
    const outHex = hexOf(r.outs), stHex = hexOf(r.state);
    $('tryResult').innerHTML = `<div id="tryCheck"></div><div><span class="label">${r.ranBeats < r.beats ? T('Outputs after beat {n}', { n: fmt(r.ranBeats) }) : T('Outputs')}</span><code>${outHex}</code></div>` + (c.nState ? `<div><span class="label">${T('State after beat {n}', { n: fmt(r.ranBeats) })}</span><code>${stHex.length > 140 ? stHex.slice(0, 140) + '…' : stHex}</code></div>` : '');
    $('tryCut').hidden = r.ranBeats === r.beats;
    $('tryCut').textContent = T('This page stops after {n} beats ({m}M gate evaluations). An operator runs all {total} with the same evaluator.', { n: fmt(r.ranBeats), m: fmt(WORK_MAX / 1e6), total: fmt(r.beats) });
    const stArg = r.stateHex && /[1-9a-f]/i.test(r.stateHex.slice(2)) ? ` state ${r.stateHex}` : '';
    $('tryPrompt').textContent = T('Post an Overclock job for circuit {id} on processor {cpu}, {n} beat{s}, inputs {ins}{state}. Tell me the fee first.', { id: r.id, cpu: r.cpu, n: fmt(r.beats), s: r.beats > 1 ? 's' : '', ins: r.ins, state: stArg });
    v2Terms();
    $('tryCli').textContent = `${V2 ? `OVERCLOCK=${V2} ` : ''}node bin/overclock.js post --cpu ${r.cpu} --id ${r.id} --beats ${r.beats} --inputs ${r.ins}${stArg ? ` --state ${r.stateHex}` : ''} --fee 0.0002`;
    drawCheck();
    out.hidden = false;
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    run($('tryCpu').value.trim(), Number($('tryId').value), Number($('tryBeats').value), $('tryInputs').value.trim(), $('tryState').value.trim());
  });
  $('tryRandom').addEventListener('click', () => { if (loaded) { $('tryInputs').value = randomHex(loaded.c.nIn); form.requestSubmit(); } else $('tryInputs').value = ''; });
  $('tryList').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-cpu]');
    if (!b) return;
    $('tryCpu').value = b.dataset.cpu; $('tryId').value = b.dataset.id; $('tryBeats').value = b.dataset.beats; $('tryInputs').value = ''; $('tryState').value = '';
    $('tryOwn').open = true;
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    form.requestSubmit();
  });
  for (const id of ['tryCopyPrompt', 'tryCopyLink']) $(id).addEventListener('click', async (e) => {
    const text = id === 'tryCopyLink' ? location.href : $('tryPrompt').textContent;
    try { await navigator.clipboard.writeText(text); e.target.textContent = T('Copied'); setTimeout(() => { e.target.textContent = id === 'tryCopyLink' ? T('Copy link to this run') : T('Copy'); }, 1500); } catch (err) { /* clipboard blocked */ }
  });

  // Open a linked circuit when the view is #try?cpu=…&id=…
  function fromHash() {
    if (!location.hash.startsWith('#try')) return;
    const q = new URLSearchParams(location.hash.split('?')[1] || '');
    if (!q.get('cpu')) return;
    $('tryCpu').value = q.get('cpu'); $('tryId').value = q.get('id') || '1'; $('tryBeats').value = q.get('beats') || '1';
    if (q.get('inputs')) $('tryInputs').value = q.get('inputs');
    if (q.get('state')) $('tryState').value = q.get('state');
    $('tryOwn').open = true;
    if (!loaded || loaded.cpu !== q.get('cpu').toLowerCase()) form.requestSubmit();
  }
  renderCensus();
  addEventListener('oc:lang', () => { renderCensus(); if (shown) show(shown); note.textContent = noteFn ? noteFn() : ''; });
  addEventListener('hashchange', fromHash);
  fromHash();
})();
