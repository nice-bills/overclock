// certify-all: the off-chain certificate path, and the saved certificates against the enumeration of every FabX miner.
// No network: everything here is the committed data (docs/fabx-miners.json, docs/certificates, docs/fabx-findings.json)
// or an in-memory circuit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Builder } from '../src/hdl.js';
import { load, beat, bytesToHex, pack } from '../src/tap02.js';
import { certifyOffchain } from '../src/certify.js';

const read = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
const P = '0x' + 'aa'.repeat(20), R = '0x' + 'bb'.repeat(20);
const bits = (v, n) => Array.from({ length: n }, (_, i) => (v >> i) & 1);
const asCircuit = (built, nIn, nOut, nState = 0) => ({ netlist: built.netlist, nIn, nOut, nState, gateCount: built.gateCount ?? 0, refs: [] });

// a one-state 1-input machine: out = state, state' = in (reference) or in XOR state (a miner that drifts after the first 1)
function ticker(flip) {
  const b = new Builder(1);
  const q = b.latch();
  b.setLatch(q, flip ? b.xor(q, b.in[0]) : b.in[0]);
  return b.build([q]);
}
function sourceFor(design, reference, { cycles, vectors }) {
  const circuits = new Map([[`${P}#1`, design], [`${R}#1`, reference]]);
  return {
    chainId: 196,
    circuit: async (cpu, id) => circuits.get(`${cpu}#${id}`),
    miner: async () => ({ taskId: 7, status: 1 }),
    task: async () => ({ taskId: 7, kind: 1, cycles, nIn: 1, nOut: 1, vectorCount: vectors.length, vectorsRoot: '0x00', name: 'test ticker', refCircuits: R, refCircuitId: 1n }),
    vectors: async () => vectors,
  };
}
const vectorsOf = (reference, cycles) => Array.from({ length: 2 ** cycles }, (_, x) => {
  const c = load(reference.netlist, 1, 1);
  let s = new Array(c.nState).fill(0);
  const frames = bits(x, cycles).map((v) => [v]), outs = [];
  for (const f of frames) { const [n, o] = beat(c, s, f); s = n; outs.push(o); }
  // one byte per cycle on both sides (a frame is ceil(n / 8) bytes), as FabX's vectors are packed
  const bytes = (list) => bytesToHex(Uint8Array.from(list.flatMap((f) => [...pack(f)])));
  return { index: x, input: bytes(frames), expectedOut: bytes(outs) };
});

test('off-chain certificate: a design equal to its reference is certified, with every input sequence swept', async () => {
  const ref = asCircuit(ticker(false), 1, 1, 1);
  const cert = await certifyOffchain({ processor: P, id: 1, source: sourceFor(ref, ref, { cycles: 3, vectors: vectorsOf(ref, 3) }) });
  assert.equal(cert.verdict, 'certified');
  assert.equal(cert.job, null);
  assert.equal(cert.chain.settlement, null);
  assert.equal(cert.settlement.kind, 'none');
  assert.equal(cert.mismatches, 0);
  assert.equal(cert.sweeps[0].kind, 'reset-sequences');
  assert.equal(cert.sweeps[0].exhaustive, true);
  assert.equal(cert.sweeps[0].beats, 8, 'every 3-cycle input sequence');
  assert.match(cert.coverage, /all 8 input sequences of 3 cycles from reset/);
});

test('off-chain certificate: a design that agrees on the published vectors but differs on another sequence fails, naming the sequence and cycle', async () => {
  const ref = asCircuit(ticker(false), 1, 1, 1), bad = asCircuit(ticker(true), 1, 1, 1);
  // publish three sequences (000, 010, 001 in time order) where the XOR design still agrees with the reference
  const vectors = vectorsOf(ref, 3).filter((v) => [0, 2, 4].includes(v.index));
  const cert = await certifyOffchain({ processor: P, id: 1, source: sourceFor(bad, ref, { cycles: 3, vectors }) });
  assert.equal(cert.officialVectors.failed, 0, 'the published vectors do not catch it');
  assert.equal(cert.verdict, 'failed');
  assert.ok(cert.sweeps[0].mismatches > 0);
  assert.equal(cert.firstFailingInput, cert.sweeps[0].firstInput);
  // replay the recorded sequence by hand: the two machines differ exactly at the recorded cycle
  const frames = [...Buffer.from(cert.firstFailingInput.slice(2), 'hex')].map((b) => [b & 1]);
  let a = [0], r = [0], first = -1;
  const ca = load(bad.netlist, 1, 1), cr = load(ref.netlist, 1, 1);
  frames.forEach((f, k) => { const [na, oa] = beat(ca, a, f), [nr, or] = beat(cr, r, f); a = na; r = nr; if (first < 0 && oa[0] !== or[0]) first = k; });
  assert.equal(first, cert.sweeps[0].firstCycle);
});

test('off-chain certificate: a constant reference is unsound, never certified', async () => {
  const b = new Builder(1);
  const q = b.latch();
  b.setLatch(q, b.zero);
  const zero = asCircuit(b.build([q]), 1, 1, 1);
  const cert = await certifyOffchain({ processor: P, id: 1, source: sourceFor(zero, zero, { cycles: 2, vectors: vectorsOf(zero, 2) }) });
  assert.equal(cert.verdict, 'unsound-reference');
  assert.ok(cert.caveat);
});

// ---------------------------------------------------------------- the committed data
const index = read('docs/fabx-miners.json');
const dir = new URL('../docs/certificates/', import.meta.url);
const certs = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => ({ f, c: JSON.parse(readFileSync(new URL(f, dir), 'utf8')) }));

test('every claimed FabX miner is covered by exactly one certificate, and the groups match the enumeration', () => {
  const byKey = new Map(certs.map(({ f, c }) => [c.shape.key, { f, c }]));
  assert.equal(byKey.size, certs.length, 'one certificate per shape');
  let miners = 0;
  const seen = new Set();
  for (const g of index.shapes) {
    const hit = byKey.get(g.key);
    assert.ok(hit, `${g.challenge} #${g.ids[0]} has a certificate`);
    assert.equal(hit.c.shape.count, g.count);
    assert.deepEqual(hit.c.shape.covers.map((x) => x.id).sort((a, b) => a - b), [...g.ids].sort((a, b) => a - b), `${hit.f} covers exactly its group`);
    for (const id of g.ids) { assert.ok(!seen.has(id), `#${id} is in one group`); seen.add(id); }
    miners += g.count;
  }
  assert.equal(miners, index.totals.claimedMiners);
  assert.equal(seen.size, 7027);
  assert.equal(certs.length, index.shapes.length);
});

test('docs/fabx-findings.json agrees with the certificates, and every failing group was re-checked live', () => {
  const f = read('docs/fabx-findings.json'), cross = read('docs/fabx-crosscheck.json');
  const count = (v) => certs.filter(({ c }) => c.verdict === v);
  for (const v of ['certified', 'failed', 'unsound-reference']) {
    assert.equal(f.byVerdict[v].shapes, count(v).length, v);
    assert.equal(f.byVerdict[v].miners, count(v).reduce((t, { c }) => t + c.shape.count, 0), v);
  }
  assert.equal(f.byVerdict.error.shapes, 0, 'no certification run is left unfinished');
  assert.equal(f.failing.length, count('failed').length);
  for (const { c } of count('failed')) {
    const x = cross[`${c.design.processor}#${c.design.id}`];
    assert.equal(x?.status, 'confirmed-fail', `#${c.design.id} is confirmed by TapeOut's live eval/step`);
    assert.ok(c.firstFailingInput && c.design.status === 1);
  }
  // the original findings still stand
  for (const id of [2346, 4890, 4897]) assert.equal(certs.find(({ c }) => c.design.id === id).c.verdict, 'failed');
});

test('an off-chain certificate says so, and a settled one carries its job', () => {
  for (const { f, c } of certs) {
    if (c.job) assert.equal(c.chain.settlement, 31337, f);
    else { assert.equal(c.chain.settlement, null, f); assert.equal(c.settlement.kind, 'none', f); assert.equal(c.job, null, f); }
  }
  assert.ok(certs.filter(({ c }) => c.job).length > 100, 'most small groups are settled as Overclock jobs');
});
