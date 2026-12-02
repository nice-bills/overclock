// The Floor, a page per circuit (#c/<processor>/<id>), the owner lookup (#owner) and the landing counters.
// Two inputs, both inlined by scripts/build-web.js:
//   #census-data  docs/census.json: every stuck machine and miner on X Layer mainnet, in compact rows.
//   #runs-data    web/runs.json, the runner's index of runs and certificates (docs/runs-schema.md).
//   #certs-data   docs/certificates/*.json, one compact row each (scripts/build-web.js): the certificate bundle behind #certs and each circuit's verdict.
// When the page is served over HTTP it also fetches runs.json (or the URL in <meta name="runs-url">) and
// switches to that copy, so a fresh index updates the page with no rebuild. A circuit with no run is queued.
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  const short = (a) => a.slice(0, 6) + '…' + a.slice(-4);
  const GAS_PER_GATE = 2400, BLOCK_GAS = 210e6, GWEI = 0.02, EST_OC_GAS = 816083;
  const EXPLORER = 'https://www.oklink.com/x-layer';
  const STATUS = { queued: ['same', 'Queued'], running: ['warn', 'Running'], final: ['info', 'Final'], certified: ['ok', 'Certified'], failed: ['bad', 'Fails its tests'], unsound: ['warn', 'Unsound reference'] };
  const REPO = 'https://github.com/nice-bills/overclock/blob/main/docs/certificates/';
  const VERDICT = { certified: 'certified', failed: 'failed', 'unsound-reference': 'unsound' }; // a certificate's verdict → a status
  const ADDR = /^0x[0-9a-fA-F]{40}$/;
  const big = (n) => n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(1)}K` : fmt(n);
  const okb = (gas) => { const v = gas * GWEI * 1e-9; return v >= 1 ? fmt(v) : v >= 1e-3 ? v.toFixed(4) : v.toFixed(7).replace(/0+$/, ''); };
  const keyOf = (cpu, id) => `${String(cpu).toLowerCase()}:${Number(id)}`;
  const parse = (id) => { try { return JSON.parse($(id).textContent); } catch (e) { return null; } };

  // ------------------------------------------------------------ data
  const census = parse('census-data');
  let runsDoc = parse('runs-data');
  const circuits = new Map(); // key → { key, cpu, id, name, owner, nIn, nOut, nState, gates, kind, shape }
  const add = (c) => {
    const k = keyOf(c.cpu, c.id);
    if (circuits.has(k)) return circuits.get(k);
    const gates = c.gates || 0;
    const kind = gates * GAS_PER_GATE > BLOCK_GAS ? 'big' : c.name === 'FAB-Genisis' ? 'miner' : 'machine';
    const o = { key: k, cpu: c.cpu, id: Number(c.id), name: c.name || '', owner: c.owner || '', nIn: c.nIn || 0, nOut: c.nOut || 0, nState: c.nState || 0, gates, kind, shape: `${gates}/${c.nIn || 0}/${c.nOut || 0}/${c.nState || 0}`, inCensus: !!c.inCensus };
    circuits.set(k, o);
    return o;
  };
  if (census && census.machines) {
    const { procs, owners, rows } = census.machines;
    for (const [p, id, o, nIn, nOut, nState, gates] of rows) add({ cpu: procs[p].a, name: procs[p].n, id, owner: owners[o], nIn, nOut, nState, gates, inCensus: true });
  }

  // The certificate bundle. Its miners get a page (and an owner) even when they are small enough to be off the Floor; the
  // circuits it covers (same netlist, same challenge) share its verdict. `viaCert` keeps those off the Floor's grid and counts.
  const bundle = ((parse('certs-data') || {}).certs || []);
  // Where the certificates are filed on X Layer (scripts/attest-certificates.js → docs/certificates-on-chain.json, inlined by the build)
  const onchain = (parse('certs-data') || {}).onchain || null;
  const coverBy = new Map(); // circuit key → the bundled certificates that cover it
  const procName = (a) => { const p = census && census.machines && census.machines.procs.find((x) => x.a.toLowerCase() === String(a).toLowerCase()); return p ? p.n : ''; };
  for (const x of bundle) {
    const o = add({ cpu: x.proc, id: x.id, name: procName(x.proc), owner: x.owner, nIn: x.nIn, nOut: x.nOut, nState: x.nState, gates: x.gates });
    if (!o.inCensus) o.viaCert = true;
    if (!o.owner) o.owner = x.owner;
    for (const id of x.covers) { const k = keyOf(x.proc, id); if (!coverBy.has(k)) coverBy.set(k, []); coverBy.get(k).push(x); }
  }
  const onFloor = () => [...circuits.values()].filter((c) => !c.viaCert);
  const bundleOf = (c) => coverBy.get(c.key) || [];
  const isOwn = (x, c) => c.key === keyOf(x.proc, x.id);
  const failedFabx = () => bundle.filter((x) => x.verdict === 'failed' && x.fabx);
  // a certificate covers every miner with the same challenge and netlist: count miners, not certificates
  const minersOf = (list) => list.reduce((t, x) => t + Math.max(1, x.covers.length), 0);

  let runsBy = new Map(), certsBy = new Map(), stats = { run: 0, certs: 0, steps: 0, runs: 0, issued: bundle.length };
  function index() {
    runsBy = new Map(); certsBy = new Map();
    const valid = runsDoc && runsDoc.schema === 1 && Array.isArray(runsDoc.runs);
    const runs = valid ? runsDoc.runs : [], certs = valid && Array.isArray(runsDoc.certificates) ? runsDoc.certificates : [];
    const touch = (c) => add({ cpu: c.processor, id: c.id, name: c.name, owner: c.owner, nIn: c.nIn, nOut: c.nOut, nState: c.nState, gates: c.gates });
    const push = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
    for (const r of runs) { if (!r.circuit) continue; touch(r.circuit); push(runsBy, keyOf(r.circuit.processor, r.circuit.id), r); }
    for (const x of certs) {
      if (!x.circuit) continue;
      touch(x.circuit); push(certsBy, keyOf(x.circuit.processor, x.circuit.id), x);
      for (const c of x.covers || []) push(certsBy, keyOf(c.processor, c.id), x);
    }
    const finals = runs.filter((r) => r.status === 'final');
    stats = { run: new Set(finals.map((r) => keyOf(r.circuit.processor, r.circuit.id))).size, runs: runs.length, certs: certs.filter((x) => x.status === 'certified').length, steps: finals.reduce((s, r) => s + (r.steps || 0), 0), issued: bundle.length + certs.length, valid };
  }
  const runsOf = (c) => runsBy.get(c.key) || [];
  const certsOf = (c) => certsBy.get(c.key) || [];
  function statusOf(c) {
    const v = bundleOf(c).map((x) => VERDICT[x.verdict]);
    if (certsOf(c).some((x) => x.status === 'certified') || v.includes('certified')) return 'certified';
    if (v.includes('failed')) return 'failed';
    if (v.includes('unsound')) return 'unsound';
    const rs = runsOf(c);
    if (rs.some((r) => r.status === 'final')) return 'final';
    return rs.length ? 'running' : 'queued';
  }
  const explorer = (chainId) => (runsDoc && runsDoc.networks && runsDoc.networks[chainId] && runsDoc.networks[chainId].explorer) || (Number(chainId) === 1952 ? `${EXPLORER}-testnet` : EXPLORER);
  const sname = (s) => T(STATUS[s][1]); // 'Queued' in the current language
  const tag = (s) => `<span class="tag ${STATUS[s][0]}">${sname(s)}</span>`;
  const circuitHref = (c) => `#c/${c.cpu}/${c.id}`;
  const label = (c) => `${c.name || short(c.cpu)} #${c.id}`;
  const sp = () => (OCI.get() === 'zh' ? '' : ' '); // what joins two sentences

  // ------------------------------------------------------------ landing counters and the Floor
  let filter = 'all', shapesOpen = false;
  function counters() {
    const total = onFloor().length;
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    set('cCerts', fmt(minersOf(bundle)));
    set('cFail', fmt(minersOf(failedFabx())));
    const q = onFloor().reduce((n, c) => n + (statusOf(c) === 'queued'), 0);
    const spec = ([v, l]) => `<div class="spec"><span class="v">${v}</span><span class="label">${l}</span></div>`;
    $('floorSpecs').innerHTML = [
      [stats.valid ? fmt(stats.run) : '—', T('of {n} machines run', { n: fmt(total) })],
      [fmt(stats.issued), T('certificates issued')],
      [stats.valid ? big(stats.steps) : '—', T('steps settled on X Layer')],
    ].map(spec).join('');
    $('floorStats').innerHTML = [[fmt(total), T('circuits on the Floor')], [fmt(q), T('queued: nothing has run them yet')]].map(spec).join('');
  }

  function renderFloor() {
    const was = $('floorShapes'); if (was) shapesOpen = was.open; // keep the long tail open across redraws
    const list = onFloor();
    const count = { queued: 0, running: 0, final: 0, certified: 0, failed: 0, unsound: 0 };
    for (const c of list) count[statusOf(c)]++;
    $('floorLegend').innerHTML = [['queued', 'var(--cell-off)'], ['running', 'var(--warn)'], ['final', 'var(--blue)'], ['certified', 'var(--accent)'], ['failed', 'var(--lie)'], ['unsound', 'var(--warn)']]
      .filter(([s]) => count[s] || !['failed', 'unsound'].includes(s))
      .map(([s, col]) => `<span style="--k: ${col}">${sname(s).toLowerCase()} ${fmt(count[s])}</span>`).join('');
    const cell = (c) => { const s = statusOf(c), w = sname(s).toLowerCase(); return `<a class="cell s-${s}" href="${circuitHref(c)}" title="${esc(T('{name} · {n} gates · {status}', { name: label(c), n: fmt(c.gates), status: w }))}" aria-label="${esc(T('{name}, {n} gates, {status}', { name: label(c), n: fmt(c.gates), status: w }))}"></a>`; };
    const miners = list.filter((c) => c.kind === 'miner'), machines = list.filter((c) => c.kind !== 'miner');
    let html = '';
    if (filter !== 'miner') {
      machines.sort((a, b) => b.gates - a.gates);
      html += `<section class="group"><div class="sec-head"><h2>${T('Machines')}</h2><p class="label">${T('{n} machines, biggest first', { n: fmt(machines.length) })}</p></div><div class="cells">${machines.map(cell).join('')}</div></section>`;
    }
    if (filter !== 'machine') {
      const shapes = new Map();
      for (const c of miners) { if (!shapes.has(c.shape)) shapes.set(c.shape, []); shapes.get(c.shape).push(c); }
      const groups = [...shapes.values()].sort((a, b) => b.length - a.length || b[0].gates - a[0].gates);
      const shapeHtml = (g) => {
        const c0 = g[0], done = g.filter((c) => statusOf(c) === 'certified').length;
        return `<div class="shape"><div class="shapehead"><b>${c0.gates === 1 ? T('1 gate') : T('{n} gates', { n: fmt(c0.gates) })}</b><span class="muted">${T('{a} in · {b} out · {c} state bits', { a: fmt(c0.nIn), b: fmt(c0.nOut), c: fmt(c0.nState) })}</span><span class="label">${T('{n} circuit{s}', { n: fmt(g.length), s: g.length > 1 ? 's' : '' })}${done ? T(' · {n} certified', { n: fmt(done) }) : ''}</span></div><div class="cells">${g.map(cell).join('')}</div></div>`;
      };
      // the biggest shapes in view; the long tail of small ones behind one tap
      const TOP = 6, rest = groups.slice(TOP);
      html += `<section class="group"><div class="sec-head"><h2>${T('Miners, by shape')}</h2><p class="label">${T('{n} FabX miner circuits in {shapes} shapes. One certificate can cover a whole shape.', { n: fmt(miners.length), shapes: fmt(groups.length) })}</p></div>`
        + groups.slice(0, TOP).map(shapeHtml).join('')
        + (rest.length ? `<div class="folds"><details class="fold" id="floorShapes"${shapesOpen ? ' open' : ''}><summary>${T('{n} more shapes', { n: fmt(rest.length) })}<span class="label">${T('{n} miners', { n: fmt(rest.reduce((t, g) => t + g.length, 0)) })}</span></summary>${rest.map(shapeHtml).join('')}</details></div>` : '')
        + '</section>';
    }
    $('floorGrid').innerHTML = html;
    for (const b of document.querySelectorAll('#floorFilters button')) b.setAttribute('aria-pressed', String(b.dataset.f === filter));
    const note = $('floorNote');
    if (census) note.textContent = T('Circuits from the census of X Layer mainnet at block {block}, plus anything the runner has run since.', { block: fmt(census.summary.block) }) + sp() + (stats.valid ? T('Runs index updated {when}.', { when: runsDoc.updatedAt || T('unknown') }) : T('No runs index loaded: every circuit shows as queued.'));
  }

  // ------------------------------------------------------------ certificates
  const dayOf = (x) => String(x.issuedAt || '').slice(0, 10);
  const jsonUrl = (x) => REPO + encodeURIComponent(x.file);
  const taskName = (x) => esc(OCI.get() === 'zh' ? x.zh : (x.title || x.zh));
  const verdictTag = (x) => tag(VERDICT[x.verdict]);
  // "Fails on input 0x00" (a combinational miner) or "…at clock cycle 4" (a sequential one)
  const failAt = (x) => !x.fail && x.sweepFail ? T('Passes every official vector but differs from the reference on input {input}', { input: esc(x.sweepFail.input) }) : x.fail ? (x.kind ? T('Fails on input {input} at clock cycle {cycle}', { input: esc(x.fail.input), cycle: x.fail.cycle }) : T('Fails on input {input}', { input: esc(x.fail.input) })) : '';
  const expectedGot = (x) => (x.fail && x.nOut === 1 && /^[01]$/.test(String(x.fail.got)) ? T('The official answer is {e}; this miner gives {g}.', { e: parseInt(x.fail.expected, 16), g: x.fail.got }) : '');
  const checkedText = (x) => (x.allInputs ? T('every possible input ({n})', { n: fmt(x.allInputs) }) : x.sweep ? T('{n} official test vectors, plus {m} swept inputs', { n: fmt(x.official.total), m: fmt(x.sweep) }) : T('{n} official test vectors', { n: fmt(x.official.total) }));
  function verdictLine(x) {
    if (x.verdict === 'certified') return x.allInputs ? T('Matches FabX\'s official reference on every possible input ({n}).', { n: fmt(x.allInputs) }) : T('Matches FabX\'s official reference on all {n} official test vectors and {m} swept inputs.', { n: fmt(x.official.total), m: fmt(x.sweep) });
    if (x.verdict === 'failed') return [failAt(x) + T('.'), expectedGot(x), x.fail ? T('{failed} of {total} official test vectors fail.', { failed: fmt(x.official.failed), total: fmt(x.official.total) }) : T('It differs from the official reference on {n} of {m} swept inputs; FabX publishes only {v} test vectors.', { n: fmt(x.sweepFail ? x.sweepFail.n : 0), m: fmt(x.sweepFail ? x.sweepFail.total : 0), v: fmt(x.official.total) }), x.fabx ? T('FabX marks this miner verified.') : ''].filter(Boolean).join(sp());
    return [T('FabX\'s official reference gives 0 on every test, so matching it proves nothing. We withhold a verdict.'), x.diverge ? T('The miner also differs from that reference on {n} swept inputs, first at {input}.', { n: fmt(x.diverge.n), input: esc(x.diverge.input) }) : ''].filter(Boolean).join(sp());
  }
  const certKv = (x) => `<dl class="kv"><dt>${T('Challenge')}</dt><dd>${esc(x.task)} ${taskName(x)}</dd><dt>${T('Checked')}</dt><dd>${checkedText(x)}</dd><dt>${T('Issued')}</dt><dd>${dayOf(x)} · ${x.settled === false ? T('replayed off-chain by the TAP-02 evaluator; no job was settled') : T('on a local test chain (chain {n}), not on mainnet', { n: x.chain })}</dd></dl>`;
  // The on-chain proof (scripts/fabx-on-chain.js, docs/fabx-on-chain.json): present only when the miner was proved wrong on X Layer testnet.
  const proofUrl = (x) => `${x.proof.explorer}/tx/${x.proof.leaf}`;
  const proofBtn = (x) => (x.proof ? `<a href="${proofUrl(x)}" target="_blank" rel="noopener">${T('On-chain proof')}</a>` : '');
  const proofText = (x) => (x.proof ? `<p class="muted">${T('Proved on X Layer testnet: a liar claimed {e}, which is what FabX expects, a watcher proved the one wrong gate on-chain (leaf {leaf}) and took the bond, and the miner\'s own output {g} finalized. TapeOut has no testnet, so this miner\'s mainnet netlist was copied byte for byte into a stand-in.', { e: esc(x.proof.claimed), leaf: fmt(x.proof.wrongLeaf), g: esc(x.proof.finalized) })} <a href="${x.proof.explorer}/tx/${x.proof.lie}" target="_blank" rel="noopener">${T('the lie')}</a> · <a href="${proofUrl(x)}" target="_blank" rel="noopener">${T('the proof')}</a> · <a href="${x.proof.explorer}/tx/${x.proof.finalize}" target="_blank" rel="noopener">${T('the result')}</a></p>` : '');
  // The record in the Certificates registry on X Layer: the batch transaction that filed it.
  const recUrl = (x) => (onchain && x.rec !== undefined ? `${onchain.explorer}/tx/${onchain.txs[x.rec]}` : '');
  const recLabel = () => (onchain && onchain.chainId === 196 ? T('Recorded on X Layer') : T('Recorded on X Layer (testnet)'));
  const recBtn = (x) => (recUrl(x) ? `<a href="${recUrl(x)}" target="_blank" rel="noopener">${T('On-chain record')}</a>` : '');
  const recText = (x) => (recUrl(x) ? `<p class="muted"><b>${recLabel()}.</b> ${T('This verdict is filed in the Certificates registry, where any app, wallet or contract can read it.')}${onchain.checkNetlist ? '' : ' ' + T('TapeOut has no testnet, so the registry here stores the record without checking the netlist on-chain; the record says so.')} <a href="${recUrl(x)}" target="_blank" rel="noopener">${T('the transaction')}</a></p>` : '');
  // The certificate on a circuit's page: its own, or the one that covers it because the netlist is the same.
  function bundleCard(x, c) {
    const own = isOwn(x, c);
    return `<div class="card"><div class="top"><h3>${T('Certificate')}</h3>${verdictTag(x)}</div>
      <p class="lead">${verdictLine(x)}</p>
      ${own ? '' : `<p class="muted">${T('This miner has exactly the same netlist as miner <a href="{href}">#{id}</a>, which this certificate checked, so the verdict holds for it too.', { href: `#c/${x.proc}/${x.id}`, id: x.id })}</p>`}
      <div class="links">${proofBtn(x)}${recBtn(x)}<a href="${jsonUrl(x)}" target="_blank" rel="noopener">${T('Certificate (JSON)')}</a><a href="#certs">${T('All certificates')}</a></div>
      <details class="txfold"><summary>${T('Details')}</summary>${proofText(x)}${recText(x)}${certKv(x)}</details></div>`;
  }
  let certFilter = 'all', certLimit = 25, certOpen = false;
  function renderCerts() {
    const el = $('certsBody');
    if (!bundle.length) { el.innerHTML = `<p class="muted">${T('No certificates are bundled with this page.')}</p>`; return; }
    const rank = { failed: 0, certified: 1, 'unsound-reference': 2 };
    const sorted = [...bundle].sort((a, b) => rank[a.verdict] - rank[b.verdict] || (b.fail ? 1 : 0) - (a.fail ? 1 : 0) || b.covers.length - a.covers.length || a.id - b.id);
    const n = (v) => bundle.filter((x) => x.verdict === v).length;
    const nm = (v) => minersOf(bundle.filter((x) => x.verdict === v));
    const fails = failedFabx(), same = minersOf(fails);
    const own = (x) => (x.owner ? `<a href="#owner?addr=${x.owner}">${short(x.owner)}</a>` : `<span class="muted">?</span>`);
    const shown = fails.slice().sort((a, b) => (b.fail ? 1 : 0) - (a.fail ? 1 : 0) || b.covers.length - a.covers.length || a.id - b.id).slice(0, 6); // published-vector failures first
    const vectors = (x) => (x.fail ? T('{failed} of {total} official test vectors fail.', { failed: fmt(x.official.failed), total: fmt(x.official.total) }) : T('It differs from the official reference on {n} of {m} swept inputs; FabX publishes only {v} test vectors.', { n: fmt(x.sweepFail ? x.sweepFail.n : 0), m: fmt(x.sweepFail ? x.sweepFail.total : 0), v: fmt(x.official.total) }));
    const finding = fails.length ? `<section><div class="card finding"><div class="top"><span class="tag bad">${T('The finding')}</span></div>
        <h2>${T('{n} “verified” miners fail FabX\'s own tests', { n: fmt(same) })}</h2>
        <p class="lead">${T('FabX lets a miner into its verified pool after a few tests. On FabX\'s own reference, these give wrong answers.')}</p>
        <div class="fails">${shown.map((x) => `<div class="card"><h3>#${x.id} <span class="dim">${esc(x.task)} ${taskName(x)}</span></h3>
          <p class="what"><b>${failAt(x)}.</b> ${expectedGot(x)}</p>
          <p class="muted">${vectors(x)} ${T('Owner')} ${own(x)}${x.covers.length > 1 ? ' · ' + T('{n} miners share this netlist', { n: fmt(x.covers.length) }) : ''}</p>
          <div class="links"><a class="go" href="#c/${x.proc}/${x.id}">${T('Miner page')} <span class="arr">→</span></a>${proofBtn(x)}${recBtn(x)}<a href="${jsonUrl(x)}" target="_blank" rel="noopener">${T('Certificate (JSON)')}</a></div></div>`).join('')}</div>
        <details class="txfold"><summary>${T('How we checked')}</summary><p class="muted">${T('FabX lets a miner into its verified pool after a small sample of tests. We checked each against FabX\'s own reference and published vectors, on every input where the design has no memory. {n} miners on X Layer have exactly these netlists for the same challenge, so they fail the same way.', { n: fmt(same) })} ${T('{n} different netlists fail; the largest are shown here and all of them are listed first in the table below.', { n: fmt(fails.length) })}</p></details></div></section>` : '';
    const spec = (v, l) => `<div class="spec"><span class="v">${fmt(v)}</span><span class="label">${l}</span></div>`;
    const specs = `<div class="specs mini">${spec(bundle.length, T('certificates'))}${spec(minersOf(bundle), T('miners covered'))}${spec(nm('certified'), T('certified'))}${spec(nm('failed'), T('fail their tests'))}${spec(nm('unsound-reference'), T('unsound reference'))}</div>
      <p class="label">${T('Counts are miners; a certificate covers every miner that has the same netlist for the same challenge ({a} certified, {b} fail, {c} unsound reference).', { a: fmt(n('certified')), b: fmt(n('failed')), c: fmt(n('unsound-reference')) })}</p>`;
    const filed = bundle.filter((x) => x.rec !== undefined).length;
    const registry = onchain && filed ? `<div class="card onchain"><div class="top"><h3>${recLabel()}</h3><span class="tag ok">${T('{n} of {m} certificates', { n: fmt(filed), m: fmt(bundle.length) })}</span></div>
        <p>${T('Each verdict is filed in the Certificates registry on X Layer, keyed by who attested, the processor and the circuit id, so any app, wallet or contract can read it with one call and choose whom to trust.')}${onchain.checkNetlist ? '' : ' ' + T('TapeOut has no testnet, so this registry stores the records about mainnet circuits without checking the netlist on-chain, and each record says so; the same contract deployed on mainnet, where TapeOut lives, would check every record against TapeOut (not deployed there yet).')}</p>
        <dl class="kv"><dt>${T('Registry')}</dt><dd><a href="${onchain.explorer}/address/${onchain.registry}" target="_blank" rel="noopener">${short(onchain.registry)}</a></dd>${onchain.attester ? `<dt>${T('Filed by')}</dt><dd><a href="${onchain.explorer}/address/${onchain.attester}" target="_blank" rel="noopener">${short(onchain.attester)}</a></dd>` : ''}<dt>${T('Transactions')}</dt><dd>${fmt(onchain.txs.length)}</dd></dl></div>` : '';
    const list = certFilter === 'all' ? sorted : sorted.filter((x) => x.verdict === certFilter);
    const rows = list.slice(0, certLimit).map((x) => `<tr><td><a class="ev" href="#c/${x.proc}/${x.id}"><b>${esc(procName(x.proc) || short(x.proc))}</b> <span class="muted">#${x.id}</span></a>${x.covers.length > 1 ? `<small>${T('{n} miners', { n: fmt(x.covers.length) })}</small>` : ''}</td>
      <td>${esc(x.task)}<small class="tname">${taskName(x)}</small></td>
      <td>${verdictTag(x)}<small>${x.verdict === 'failed' ? failAt(x) : x.verdict === 'certified' ? T('Matches on every checked input') : T('The reference is constant: verdict withheld')}</small>${x.proof ? `<small><a href="${proofUrl(x)}" target="_blank" rel="noopener">${T('On-chain proof')}</a></small>` : ''}</td>
      <td>${checkedText(x)}</td><td>${own(x)}</td><td>${dayOf(x)}</td><td><a href="${jsonUrl(x)}" target="_blank" rel="noopener">JSON</a>${recUrl(x) ? ` · <a href="${recUrl(x)}" target="_blank" rel="noopener">${T('on-chain')}</a>` : ''}</td></tr>`).join('');
    const btn = (f, label) => `<button type="button" data-cf="${f}" aria-pressed="${certFilter === f}">${label}</button>`;
    el.innerHTML = `${finding}
      <section><div class="sec-head"><h2>${T('Every certificate')}</h2>
        <div class="filters" id="certFilters">${btn('all', T('All'))}${btn('failed', T('Fail'))}${btn('certified', T('Certified'))}${btn('unsound-reference', T('Unsound reference'))}</div></div>
        <div class="log"><table class="certtable stack"><thead><tr><th>${T('Miner')}</th><th>${T('Challenge')}</th><th>${T('Verdict')}</th><th>${T('Checked')}</th><th>${T('Owner')}</th><th>${T('Issued')}</th><th>${T('File')}</th></tr></thead><tbody>${rows}</tbody></table></div>
        ${list.length > certLimit ? `<div class="row"><button type="button" class="btn" id="certMore">${T('Show {n} more', { n: fmt(Math.min(100, list.length - certLimit)) })}</button><button type="button" class="btn" id="certAll">${T('Show all {n}', { n: fmt(list.length) })}</button></div>` : ''}</section>
      <div class="folds"><details class="fold"${certOpen ? ' open' : ''} id="certMoreInfo"><summary>${T('Numbers and method')}</summary>${specs}${registry}
        <p class="label">${T('Issued on a local test chain: they are computed off-chain and cost nothing.')}</p>
        <p class="label">${T('Unsound reference: FabX\'s own reference gives the same output on every test, so no verdict can be trusted. Each file holds every number behind its verdict.')}</p></details></div>`;
    $('certMoreInfo').ontoggle = (e) => { certOpen = e.target.open; };
    for (const b of el.querySelectorAll('[data-cf]')) b.onclick = () => { certFilter = b.dataset.cf; certLimit = 25; renderCerts(); };
    const more = $('certMore'), all = $('certAll');
    if (more) more.onclick = () => { certLimit += 100; renderCerts(); };
    if (all) all.onclick = () => { certLimit = Infinity; renderCerts(); };
  }

  // ------------------------------------------------------------ a circuit
  const plural = (n) => (n > 1 ? 's' : '');
  function costs(c, run) {
    const beats = run ? run.beats : c.nState ? 1000 : 1;
    const direct = run && run.directGas ? run.directGas : c.gates * GAS_PER_GATE * beats;
    const oc = run && run.gas && run.gas.honestPath ? run.gas.honestPath : EST_OC_GAS;
    const top = Math.max(direct, oc), w = (g) => `max(2px, ${(g / top * 100).toFixed(4)}%)`;
    const ratio = direct / oc, blocks = direct / BLOCK_GAS;
    const fn = c.nState ? 'step' : 'eval';
    const beatsS = { n: fmt(beats), s: plural(beats) };
    const blocksTxt = blocks >= 1 ? T('{n} blocks', { n: blocks.toFixed(blocks < 10 ? 2 : 0) }) : T('{n}% of a block', { n: (blocks * 100).toFixed(1) });
    return `<div class="costs">
      <div class="cost"><span>${T('Directly through TapeOut\'s <code>{fn}()</code>', { fn })}</span><div class="track"><i class="${blocks > 1 ? 'over' : ''}" style="width:${w(direct)}"></i></div><b>${T('{n} gas', { n: fmt(direct) })}</b><span class="tag ${blocks > 1 ? 'bad' : 'warn'}">${blocksTxt} · ${okb(direct)} OKB</span></div>
      <div class="cost"><span>${run ? T('Through Overclock, nobody cheats') : T('Through Overclock, nobody cheats (estimate)')}</span><div class="track"><i style="width:${w(oc)}"></i></div><b>${run ? '' : '≈ '}${T('{n} gas', { n: fmt(oc) })}</b><span class="tag ${ratio >= 1 ? 'ok' : 'same'}">${ratio >= 1 ? T('{n}× less', { n: fmt(ratio) }) : T('direct is cheaper here')} · ${okb(oc)} OKB</span></div>
    </div>
    <p class="label">${run ? (run.directGas ? T('Measured: the job\'s post, claim and finalize. Direct is the measured or estimated cost of {n} beat{s} through TapeOut.', beatsS) : T('Measured: the job\'s post, claim and finalize. Direct is gates × beats × 2,400 gas for {n} beat{s} through TapeOut.', beatsS)) : T('Nothing has run this circuit yet, so this compares {n} beat{s} directly (gates × beats × 2,400 gas) with the honest path of our three mainnet jobs (0.6M to 2.2M gas, whatever the beats).', beatsS)} ${T('OKB at {gwei} gwei.', { gwei: GWEI })}</p>`;
  }
  const txChips = (list, chainId) => list && list.length ? `<div class="txs">${list.map((t) => `<a href="${explorer(chainId)}/tx/${esc(t.tx)}" target="_blank" rel="noopener"><b>${esc(TD(t.what))}</b> <span>${short(t.tx)}${t.gas ? T(' · {n} gas', { n: fmt(t.gas) }) : ''}</span></a>`).join('')}</div>` : '';

  function renderCircuit(cpu, id) {
    const el = $('circuitBody');
    let c = ADDR.test(cpu) ? circuits.get(keyOf(cpu, id)) : null;
    const cover = !c && ADDR.test(cpu) ? (coverBy.get(keyOf(cpu, id)) || [])[0] : null;
    if (cover) { c = add({ cpu, id, name: procName(cpu), owner: '', nIn: cover.nIn, nOut: cover.nOut, nState: cover.nState, gates: cover.gates }); c.viaCert = true; }
    if (!c) {
      document.title = T('Overclock · Circuit');
      const link = ADDR.test(cpu) && id >= 1 ? `<a class="btn primary" href="#try?cpu=${esc(cpu)}&id=${id}&beats=1">${T('Run it in your browser')} <span class="arr">→</span></a>` : '';
      el.innerHTML = `<div class="intro"><a class="back" href="#floor">${T('← The Floor')}</a><h1>${T('Circuit not on the Floor')}</h1><p>${ADDR.test(cpu) ? T('{addr} #{id} isn\'t in the census or the runner\'s index. It may have been taped out after the census, or the link may be wrong.', { addr: short(cpu), id: esc(id) }) : T('That link is not a processor address and circuit ID.')}</p></div>${link ? `<div class="cta">${link}</div>` : ''}`;
      return;
    }
    const st = statusOf(c), runs = runsOf(c), certs = certsOf(c);
    const run = runs.find((r) => r.status === 'final') || runs[runs.length - 1] || null;
    const chain = run ? run.chainId : 196;
    document.title = `Overclock · ${label(c)}`;
    const peers = bundleOf(c).length ? bundleOf(c)[0].sameNetlist : [...circuits.values()].filter((x) => x.shape === c.shape).length;
    const beatGas = c.gates * GAS_PER_GATE;
    const perBlock = Math.floor(BLOCK_GAS / beatGas);
    const reach = beatGas > BLOCK_GAS ? T('One beat costs {n} blocks of gas: TapeOut can\'t run it even once in a transaction.', { n: (beatGas / BLOCK_GAS).toFixed(2) }) : T('TapeOut can run {n} beat{s} in a block.', { n: fmt(perBlock), s: plural(perBlock) });
    const shape = { gates: fmt(c.gates), s0: c.gates === 1 ? '' : 's', nIn: fmt(c.nIn), s1: c.nIn === 1 ? '' : 's', nOut: fmt(c.nOut), s2: c.nOut === 1 ? '' : 's', nState: fmt(c.nState) };
    const what = [
      c.nState ? T('{gates} gate{s0}, {nIn} input{s1}, {nOut} output{s2}, {nState} bits of state: a machine that takes a step per beat.', shape) : T('{gates} gate{s0}, {nIn} input{s1}, {nOut} output{s2}, no state: one evaluation answers it.', shape),
      reach,
      c.kind === 'miner' ? T('A FabX miner design: {n} circuit{s} on X Layer {have} exactly this shape.', { n: fmt(peers), s: plural(peers), have: peers > 1 ? 'have' : 'has' }) : peers > 1 ? T('{n} circuits on X Layer share this shape.', { n: fmt(peers) }) : '',
    ].filter(Boolean).join(sp());
    const url = location.href.split('#')[0] + circuitHref(c);
    const text = T('{name} on X Layer: {status} on Overclock', { name: label(c), status: sname(st).toLowerCase() });
    const owner = c.owner ? `<a href="#owner?addr=${c.owner}">${short(c.owner)}</a> <a class="muted" href="${EXPLORER}/address/${c.owner}" target="_blank" rel="noopener">${T('explorer')}</a>` : `<span class="muted">${T('not in the census')}</span>`;
    const runCards = runs.length ? runs.map((r) => `<div class="card">
      <div class="top"><h3>${T('Job {id} <span class="dim">on {net}</span>', { id: r.jobId, net: esc((runsDoc.networks && runsDoc.networks[r.chainId] && runsDoc.networks[r.chainId].name) || T('chain {id}', { id: r.chainId })) })}</h3>${tag(r.status === 'final' ? 'final' : 'running')}</div>
      <p class="muted">${esc(TD(r.what || ''))}</p>
      ${r.outcome ? `<p class="muted">${esc(TD(r.outcome))}</p>` : ''}
      <details class="txfold"><summary>${T('Details')}</summary><dl class="kv"><dt>${T('Beats')}</dt><dd>${fmt(r.beats)}</dd><dt>${T('Steps committed')}</dt><dd>${fmt(r.steps || 0)}</dd><dt>${T('Fee · bond')}</dt><dd>${esc(r.fee || '?')} · ${esc(r.bond || '?')} OKB</dd>${r.disputes ? `<dt>${T('Disputes')}</dt><dd>${fmt(r.disputes)}${r.disputeTxs ? ` (${T('{n} transactions', { n: fmt(r.disputeTxs) })})` : ''}</dd>` : ''}<dt>${T('Contract')}</dt><dd><a href="${explorer(r.chainId)}/address/${esc(r.overclock)}" target="_blank" rel="noopener">${short(r.overclock)}</a></dd></dl>
      ${txChips(r.txs, r.chainId)}</details></div>`).join('') : `<div class="card"><div class="top"><h3>${T('Not run yet')}</h3>${tag('queued')}</div><p class="muted">${T('Nothing has run this circuit. When the runner reaches it, its job, result and transactions appear here.')}</p></div>`;
    const certCard = bundleOf(c).map((x) => bundleCard(x, c)).join('') + (certs.length ? certs.map((x) => `<div class="card"><div class="top"><h3>${T('Certificate')}</h3><span class="tag ${x.status === 'certified' ? 'ok' : 'bad'}">${x.status === 'certified' ? T('Certified') : T('Failed')}</span></div>
      <p class="muted">${x.mismatches === 0 ? T('This design matched its reference on all {n} inputs, settled as an Overclock job.', { n: fmt(x.inputs) }) : T('{m} mismatch{es} in {n} inputs', { m: fmt(x.mismatches), es: x.mismatches > 1 ? 'es' : '', n: fmt(x.inputs) }) + (x.firstFailingInput ? T('; first failing input {input}', { input: esc(x.firstFailingInput) }) : '') + T('.')}</p>
      <dl class="kv">${x.reference ? `<dt>${T('Reference')}</dt><dd>${esc(x.reference.name || short(x.reference.processor))} #${x.reference.id}</dd>` : ''}<dt>${T('Inputs checked')}</dt><dd>${fmt(x.inputs)}</dd><dt>${T('Mismatches')}</dt><dd>${fmt(x.mismatches)}</dd>${x.runId ? `<dt>${T('Job')}</dt><dd>${esc(x.runId)}</dd>` : ''}</dl>${txChips(x.txs, x.chainId || chain)}</div>`).join('')
      : bundleOf(c).length ? '' : `<div class="card"><div class="top"><h3>${T('Certificate')}</h3><span class="tag same">${T('None yet')}</span></div><p class="muted">${T('A certificate says a design matches its reference on every input, settled on X Layer as a finalized job anyone can read. None has been issued for this circuit')}${c.kind === 'miner' ? T('; miner certificates are issued per shape, and this shape has {n} circuit{s}', { n: fmt(peers), s: plural(peers) }) : ''}${T('.')}</p></div>`);
    const verdictFirst = bundleOf(c).length > 0;
    // one line on what it is, then the verdict or the run; the numbers, the cost and the addresses behind one tap
    const lead = verdictFirst ? '' : `<p>${esc(what)}</p>`;
    const share = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
    el.innerHTML = `
      <div class="intro"><a class="back" href="#floor">${T('← The Floor')}</a><div class="titlerow"><h1>${esc(c.name || short(c.cpu))} <span class="dim">#${c.id}</span></h1>${tag(st)}</div>${lead}</div>
      ${verdictFirst ? certCard : ''}
      ${c.viaCert ? '' : `<section><div class="sec-head"><h2>${T('Current state')}</h2></div>${runCards}</section>`}
      ${verdictFirst ? '' : certCard}
      <div class="share"><a class="btn" href="#try?cpu=${c.cpu}&id=${c.id}&beats=${c.nState ? 1000 : 1}">${T('Run it in your browser')} <span class="arr">→</span></a><div class="links"><button type="button" id="shareCopy">${T('Copy link')}</button><a href="${share}" target="_blank" rel="noopener">${T('Post on X')}</a><a href="https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}" target="_blank" rel="noopener">Telegram</a></div></div>
      <div class="folds"><details class="fold"><summary><h2>${T('What it is')}</h2></summary>
        <div class="specs mini"><div class="spec"><span class="v">${fmt(c.gates)}</span><span class="label">${T('gates per beat')}</span></div><div class="spec"><span class="v">${fmt(c.nState)}</span><span class="label">${T('state bits')}</span></div><div class="spec"><span class="v">${run ? fmt(run.beats) : '0'}</span><span class="label">${T('beats run')}</span></div><div class="spec"><span class="v">${run ? big(runs.filter((r) => r.status === 'final').reduce((s, r) => s + (r.steps || 0), 0)) : '0'}</span><span class="label">${T('steps settled')}</span></div></div>
        ${verdictFirst ? `<p>${esc(what)}</p>` : ''}
        <dl class="kv"><dt>${T('Owner')}</dt><dd>${owner}</dd><dt>${T('Processor')}</dt><dd><a href="${EXPLORER}/address/${c.cpu}" target="_blank" rel="noopener">${c.cpu}</a>${c.inCensus ? '' : ' · ' + T('not in the census snapshot')}</dd><dt>${T('Circuit')}</dt><dd>#${c.id}</dd><dt>${T('Link')}</dt><dd><code id="shareUrl">${esc(url)}</code></dd></dl></details>
      ${c.viaCert ? '' : `<details class="fold"><summary><h2>${T('Direct cost vs Overclock')}</h2></summary>${costs(c, run)}</details>`}</div>`;
  }

  // ------------------------------------------------------------ owner lookup
  let ownerAddr = '', lastQuery = null, noteFn = null;
  // The note under the form: text from a function, so it can be said again in another language.
  function say(fn, bad) { noteFn = fn; const note = $('ownerNote'); note.textContent = fn ? fn() : ''; note.classList.toggle('bad', !!bad && !!fn); }
  function renderOwner(addr, quiet) {
    const out = $('ownerOut');
    addr = (addr || '').trim();
    lastQuery = addr;
    out.innerHTML = ''; say(null);
    if (!addr) return;
    if (!ADDR.test(addr)) { say(() => T('That is not an address: 0x and 40 hex digits.'), true); return; }
    ownerAddr = addr;
    const mine = [...circuits.values()].filter((c) => c.owner && c.owner.toLowerCase() === addr.toLowerCase()).sort((a, b) => b.gates - a.gates);
    if (!quiet) history.replaceState(null, '', `#owner?addr=${addr}`);
    if (!mine.length) {
      out.innerHTML = `<div class="card"><h3>${T('No circuits on the Floor for {addr}', { addr: short(addr) })}</h3><p class="muted">${T('The census covers the circuits a block can\'t run (snapshot at block {block}). If this address taped one out since, paste its processor and ID in <a href="#try">Your circuit</a>.', { block: census ? fmt(census.summary.block) : '?' })}</p></div>`;
      return;
    }
    const by = { queued: 0, running: 0, final: 0, certified: 0, failed: 0, unsound: 0 };
    for (const c of mine) by[statusOf(c)]++;
    const runs = mine.flatMap((c) => runsOf(c).map((r) => [c, r]));
    // verdict, inputs checked, mismatches: the runner's certified ones, and the bundled certificates of the owner's own circuits
    const certs = [...mine.flatMap((c) => certsOf(c).filter((x) => x.status === 'certified').map((x) => [c, 'certified', x.inputs, x.mismatches])),
      ...mine.flatMap((c) => bundleOf(c).filter((x) => isOwn(x, c)).map((x) => [c, VERDICT[x.verdict], x.allInputs || x.official.total, x.mismatches]))];
    const SHOW = 50, more = mine.length - SHOW;
    const row = (c) => `<tr><td><a class="ev" href="${circuitHref(c)}"><b>${esc(c.name || short(c.cpu))}</b> <span class="muted">#${c.id}</span></a></td><td class="num" data-k="${T('Gates')}">${fmt(c.gates)}</td><td class="num" data-k="${T('State bits')}">${fmt(c.nState)}</td><td>${tag(statusOf(c))}</td></tr>`;
    out.innerHTML = `
      <div class="specs mini"><div class="spec"><span class="v">${fmt(mine.length)}</span><span class="label">${T('circuits found')}</span></div><div class="spec"><span class="v">${fmt(runs.length)}</span><span class="label">${T('runs')}</span></div><div class="spec"><span class="v">${fmt(certs.length)}</span><span class="label">${T('certificates')}</span></div><div class="spec"><span class="v">${fmt(by.queued)}</span><span class="label">${T('queued')}</span></div></div>
      <section><div class="sec-head"><h2>${T('Your circuits')}</h2><p class="label"><a href="${EXPLORER}/address/${addr}" target="_blank" rel="noopener">${short(addr)}</a></p></div>
        <div class="log"><table class="trylist stack"><thead><tr><th>${T('Circuit')}</th><th class="num">${T('Gates')}</th><th class="num">${T('State bits')}</th><th>${T('Status')}</th></tr></thead><tbody id="ownerRows">${mine.slice(0, SHOW).map(row).join('')}</tbody></table></div>
        ${more > 0 ? `<div class="row"><button type="button" id="ownerMore">${T('Show the other {n}', { n: fmt(more) })}</button></div>` : ''}</section>
      ${runs.length || certs.length ? '<div class="folds">' : ''}${runs.length ? `<details class="fold"><summary><h2>${T('Runs')}</h2><span class="label">${fmt(runs.length)}</span></summary><div class="log"><table class="trylist"><thead><tr><th>${T('Circuit')}</th><th>${T('Job')}</th><th>${T('Result')}</th><th class="num">${T('Gas, Overclock vs direct')}</th></tr></thead><tbody>${runs.map(([c, r]) => `<tr><td><a class="ev" href="${circuitHref(c)}">${esc(label(c))}</a></td><td>${r.jobId}</td><td>${tag(r.status === 'final' ? 'final' : 'running')}</td><td class="num">${r.gas && r.gas.honestPath ? fmt(r.gas.honestPath) : '?'} vs ${r.directGas ? fmt(r.directGas) : '?'}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
      ${certs.length ? `<details class="fold"><summary><h2>${T('Certificates')}</h2><span class="label">${fmt(certs.length)}</span></summary><div class="log"><table class="trylist"><thead><tr><th>${T('Circuit')}</th><th>${T('Verdict')}</th><th class="num">${T('Inputs checked')}</th><th class="num">${T('Mismatches')}</th></tr></thead><tbody>${certs.map(([c, v, inputs, mism]) => `<tr><td><a class="ev" href="${circuitHref(c)}">${esc(label(c))}</a></td><td>${tag(v)}</td><td class="num">${fmt(inputs)}</td><td class="num">${fmt(mism)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}${runs.length || certs.length ? '</div>' : ''}`;
    const btn = $('ownerMore');
    if (btn) btn.addEventListener('click', () => { $('ownerRows').innerHTML = mine.map(row).join(''); btn.remove(); });
  }

  // "Try an example": real owners, from the bundled certificates and the census (the first two processors it features).
  function drawExamples() {
    const el = $('ownerExamples'), ex = [];
    const f = [...bundle].filter((x) => x.verdict === 'failed' && x.owner).sort((a, b) => b.covers.length - a.covers.length)[0], g = bundle.find((x) => x.verdict === 'certified' && x.owner);
    if (f) ex.push([f.owner, T('Owner of miner #{id}, which fails FabX\'s tests', { id: f.id })]);
    if (g) ex.push([g.owner, T('Owner of miner #{id}, certified', { id: g.id })]);
    const seen = new Set();
    for (const c of census ? census.featured : []) if (c.owner && c.processorName && !seen.has(c.processorName) && seen.size < 2) { seen.add(c.processorName); ex.push([c.owner, T('{name}\'s owner', { name: c.processorName })]); }
    el.innerHTML = ex.map(([a, t]) => `<button type="button" data-addr="${a}">${esc(t)} <span class="muted">${short(a)}</span></button>`).join('');
  }

  // The wallet is the page's one connection (web/wallet.js, the Connect wallet button in the top bar).
  let wantOwner = false;
  function drawOwnerWallet() {
    const el = $('ownerWallet'), W = window.OCWallet, a = W && W.state().account;
    if (!W) { el.innerHTML = ''; return; }
    el.innerHTML = a
      ? `<button type="button" class="btn" id="ownerUse">${T('Look up {addr}', { addr: W.short(a) })}</button>`
      : `<button type="button" class="btn" id="ownerConnect">${T('Connect wallet')}</button>`;
    $(a ? 'ownerUse' : 'ownerConnect').onclick = () => { if (a) { $('ownerInput').value = a; renderOwner(a); } else { wantOwner = true; W.open(); } };
  }

  // ------------------------------------------------------------ routing and wiring
  function route() {
    const h = location.hash, base = h.split('?')[0];
    if (base.startsWith('#c/')) { const [, cpu, id] = base.split('/'); renderCircuit(cpu, Number(id)); }
    else if (base === '#owner') {
      const a = new URLSearchParams(h.split('?')[1] || '').get('addr');
      if (a && a !== ownerAddr) { $('ownerInput').value = a; renderOwner(a, true); }
    }
  }
  function refresh() { index(); counters(); renderFloor(); renderCerts(); drawExamples(); route(); }

  $('floorFilters').addEventListener('click', (e) => { const b = e.target.closest('button[data-f]'); if (b) { filter = b.dataset.f; renderFloor(); } });
  $('ownerExamples').addEventListener('click', (e) => { const b = e.target.closest('button[data-addr]'); if (b) { $('ownerInput').value = b.dataset.addr; renderOwner(b.dataset.addr); } });
  $('ownerForm').addEventListener('submit', (e) => { e.preventDefault(); renderOwner($('ownerInput').value); });
  $('circuitBody').addEventListener('click', async (e) => {
    if (e.target.id !== 'shareCopy') return;
    try { await navigator.clipboard.writeText($('shareUrl').textContent); e.target.textContent = T('Copied'); setTimeout(() => { e.target.textContent = T('Copy link'); }, 1500); } catch (err) { /* clipboard blocked */ }
  });
  addEventListener('hashchange', route);
  addEventListener('oc:lang', () => {
    counters(); renderFloor(); renderCerts(); drawExamples(); route(); drawOwnerWallet();
    if (lastQuery != null) renderOwner(lastQuery, true); else if (noteFn) say(noteFn, true);
  });
  addEventListener('oc:account', (e) => {
    $('ownerInput').value = e.detail;
    if (wantOwner && location.hash.startsWith('#owner')) { wantOwner = false; renderOwner(e.detail); }
  });
  addEventListener('oc:wallet', drawOwnerWallet);
  refresh();
  drawOwnerWallet();

  // Live index: only over HTTP (a file: page keeps the inlined copy), and never at the cost of a working page.
  const meta = document.querySelector('meta[name="runs-url"]');
  async function pull() {
    try {
      const r = await fetch(meta ? meta.content : 'runs.json', { cache: 'no-store' });
      const d = await r.json();
      if (d && d.schema === 1 && Array.isArray(d.runs)) { runsDoc = d; refresh(); }
    } catch (e) { /* keep what we have */ }
  }
  if (/^https?:$/.test(location.protocol)) { pull(); setInterval(pull, 60000); }
})();
