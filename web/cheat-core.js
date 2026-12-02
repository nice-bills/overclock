// The "catch a cheat" demo's chain side, for the Run page (web/run.js) and the tests: a throwaway testnet key that signs its
// own transactions (no wallet), posts a job that asks for a lying operator, re-runs the job here, challenges the wrong
// claim and plays the dispute (pick16 down to one leaf, then resolveLeaf) by itself. No ethers: JSON-RPC, ABI and RLP by
// hand, secp256k1 and keccak from @noble. scripts/build-web.js bundles this file (with src/tap02.js, src/trace.js and
// src/game.js, the same code the operator and watcher run) into the page as window.OCCheat; the tests import it directly.
//
// The lie is asked for in the open: the postJob calldata ends with DEMO_LIAR_MARKER, which the contract ignores and the
// laptop's testnet operator (src/agents.js, demoLiar) reads from the posting transaction. Testnet and local chains only.
import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3';
import { decode, load, hexToBytes, bytesToHex, pack, unpack, REF } from '../src/tap02.js';
import { traceJob, Tree, layout } from '../src/trace.js';
import { depsOf, Bisector, foldNodes, span } from '../src/game.js';

// ascii "overclock:liar", appended to postJob's calldata (src/agents.js reads the same constant)
export const DEMO_LIAR_MARKER = '6f766572636c6f636b3a6c696172';
const TESTNETS = new Set([1952, 31337, 1337]);

// ------------------------------------------------------------ bytes, hex, keccak
const strip = (h) => (h.startsWith('0x') ? h.slice(2) : h);
const toHex = (b) => '0x' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const utf8 = (s) => new TextEncoder().encode(s);
export const keccakHex = (bytesOrHex) => toHex(keccak_256(typeof bytesOrHex === 'string' ? hexToBytes(bytesOrHex) : bytesOrHex));
export const selector = (sig) => toHex(keccak_256(utf8(sig))).slice(0, 10);
export const topic = (sig) => toHex(keccak_256(utf8(sig)));
const concat = (parts) => { const n = parts.reduce((a, p) => a + p.length, 0), out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const numBytes = (v) => { let h = BigInt(v).toString(16); if (h === '0') return new Uint8Array(0); if (h.length % 2) h = '0' + h; return hexToBytes(h); };

// ------------------------------------------------------------ ABI (only the shapes used here)
export const word = (n) => BigInt(n).toString(16).padStart(64, '0');
const addrWord = (a) => strip(a).toLowerCase().padStart(64, '0');
const dyn = (hex) => { const h = strip(hex); return word(h.length / 2) + h.padEnd(Math.ceil(h.length / 64) * 64, '0'); };
const slot = (h, i) => strip(h).slice(64 * i, 64 * i + 64);
const num = (h, i) => Number(BigInt('0x' + slot(h, i)));
const big = (h, i) => BigInt('0x' + slot(h, i));
const bytesAt = (h, i) => { const s = strip(h), off = num(h, i) * 2, len = Number(BigInt('0x' + s.slice(off, off + 64))); return '0x' + s.slice(off + 64, off + 64 + 2 * len); };

export const SEL = Object.fromEntries(Object.entries({
  postJob: 'postJob(address,uint256,bytes,bytes,uint32,bool)', jobs: 'jobs(uint256)', games: 'games(uint256)', pending: 'pending(uint256)',
  challenge: 'challenge(uint256)', pick16: 'pick16(uint256,uint8)', resolveLeaf: 'resolveLeaf(uint256,(uint256,uint8,bytes32[])[])',
  timeout: 'timeout(uint256)', bondFor: 'bondFor(uint256)', claimCount: 'claimCount(uint256)', gameClaim: 'gameClaim(uint256)',
  netlist: 'netlist(uint256)', circuitInfo: 'circuitInfo(uint256)', window: 'window()',
}).map(([k, sig]) => [k, selector(sig)]));
export const EV = { JobPosted: topic('JobPosted(uint256,address,uint256,uint32)'), Challenged: topic('Challenged(uint256,uint256,address)'), Resolved: topic('Resolved(uint256,uint256,address,string)'), Claimed: topic('Claimed(uint256,address,bytes32,bytes)') };

// postJob(cpu, id, inputs, state, beats, perBeat) + the marker that asks the operator to lie
export function postJobData({ cpu, id, inputs = '0x', state, beats, perBeat = false, liar = true }) {
  const a = dyn(inputs), s = dyn(state);
  return SEL.postJob + addrWord(cpu) + word(id) + word(192) + word(192 + a.length / 2) + word(beats) + word(perBeat ? 1 : 0) + a + s + (liar ? DEMO_LIAR_MARKER : '');
}
export const challengeData = (jobId) => SEL.challenge + word(jobId);
export const pickData = (gameId, which) => SEL.pick16 + word(gameId) + word(which);
export const timeoutData = (gameId) => SEL.timeout + word(gameId);
// resolveLeaf(gameId, Leaf[] deps), Leaf = (uint256 pos, uint8 bit, bytes32[] siblings)
export function resolveLeafData(gameId, deps) {
  const tuples = deps.map((d) => word(d.pos) + word(d.bit) + word(96) + word(d.siblings.length) + d.siblings.map(strip).join(''));
  let off = 32 * deps.length, heads = '';
  for (const t of tuples) { heads += word(off); off += t.length / 2; }
  return SEL.resolveLeaf + word(gameId) + word(64) + word(deps.length) + heads + tuples.join('');
}

// ------------------------------------------------------------ JSON-RPC
export function makeRpc(urls, { fetchFn = (...a) => fetch(...a) } = {}) {
  let id = 0;
  return async function rpc(method, params = []) {
    let err;
    for (const url of [].concat(urls)) {
      try {
        const r = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
        const b = await r.json();
        if (b.error) throw Object.assign(new Error(b.error.message), { code: b.error.code, data: b.error.data });
        return b.result;
      } catch (e) { err = e; }
    }
    throw err;
  };
}

// ------------------------------------------------------------ the throwaway key
// RLP, enough for transactions: byte strings and lists
function rlp(x) {
  const len = (n, off) => { if (n < 56) return Uint8Array.of(off + n); const b = numBytes(n); return concat([Uint8Array.of(off + 55 + b.length), b]); };
  if (Array.isArray(x)) { const body = concat(x.map(rlp)); return concat([len(body.length, 0xc0), body]); }
  if (x.length === 1 && x[0] < 0x80) return x;
  return concat([len(x.length, 0x80), x]);
}
const addressOf = (priv) => toHex(keccak_256(secp256k1.getPublicKey(priv, false).slice(1)).slice(12));
export const newKey = () => toHex(secp256k1.utils.randomPrivateKey());

// Fees for the next transaction: EIP-1559 when the chain has a base fee (X Layer does), else a legacy gas price.
export async function feeFields(rpc) {
  const b = await rpc('eth_getBlockByNumber', ['latest', false]);
  if (b && b.baseFeePerGas != null) {
    let tip = 0n;
    try { tip = BigInt(await rpc('eth_maxPriorityFeePerGas', [])); } catch { /* not every node has it */ }
    if (tip < 1_000_000n) tip = 1_000_000n; // 0.001 gwei: X Layer suggests 1 wei; a tiny tip costs nothing and no wallet frowns at it
    return { type: 2, maxPriorityFeePerGas: tip, maxFeePerGas: 2n * BigInt(b.baseFeePerGas) + tip };
  }
  return { type: 0, gasPrice: (BigInt(await rpc('eth_gasPrice', [])) * 11n) / 10n };
}
export const withHeadroom = (gas) => (BigInt(gas) * 13n) / 10n + 10_000n;

export class Burner {
  constructor(key, { rpc, chainId }) {
    if (!TESTNETS.has(Number(chainId))) throw new Error('the demo key only runs on X Layer testnet or a local chain');
    this.key = key; this.rpc = rpc; this.chainId = Number(chainId);
    this.address = addressOf(hexToBytes(key));
    this.nonce = null; // the next nonce as we count it (the higher of ours and the chain's)
  }
  async balance() { return BigInt(await this.rpc('eth_getBalance', [this.address, 'latest'])); }
  // Sign and send one transaction to `to`; resolves with the receipt (status 1) or throws with the reason.
  async send({ to, data = '0x', value = 0n, gas = null, onSent = null }) {
    const call = { from: this.address, to, data, value: '0x' + BigInt(value).toString(16) };
    if (gas === null) {
      try { gas = withHeadroom(await this.rpc('eth_estimateGas', [call])); }
      catch (e) { throw new Error(revertReason(e) || e.message); }
    }
    const fees = await feeFields(this.rpc);
    const pending = BigInt(await this.rpc('eth_getTransactionCount', [this.address, 'pending']));
    const nonce = this.nonce === null || pending > this.nonce ? pending : this.nonce;
    const raw = this.sign({ nonce, gas: BigInt(gas), to, value: BigInt(value), data, ...fees });
    let hash;
    try { hash = await this.rpc('eth_sendRawTransaction', [raw]); }
    catch (e) { this.nonce = null; throw e; }
    this.nonce = nonce + 1n;
    if (onSent) onSent(hash);
    const rc = await this.receipt(hash);
    if (rc.status !== '0x1') throw Object.assign(new Error('the transaction failed on-chain'), { hash, rc });
    return rc;
  }
  async receipt(hash, tries = 180) {
    for (let i = 0; i < tries; i++) {
      const rc = await this.rpc('eth_getTransactionReceipt', [hash]).catch(() => null);
      if (rc) return rc;
      await sleep(i < 4 ? 400 : 1000);
    }
    throw new Error('the transaction was sent but is not in a block yet');
  }
  sign({ nonce, gas, to, value, data, type, maxPriorityFeePerGas, maxFeePerGas, gasPrice }) {
    const priv = hexToBytes(this.key), d = hexToBytes(data);
    if (type === 2) {
      const body = [numBytes(this.chainId), numBytes(nonce), numBytes(maxPriorityFeePerGas), numBytes(maxFeePerGas), numBytes(gas), hexToBytes(to), numBytes(value), d, []];
      const sig = secp256k1.sign(keccak_256(concat([Uint8Array.of(2), rlp(body)])), priv);
      return toHex(concat([Uint8Array.of(2), rlp([...body, numBytes(sig.recovery), numBytes(sig.r), numBytes(sig.s)])]));
    }
    const body = [numBytes(nonce), numBytes(gasPrice), numBytes(gas), hexToBytes(to), numBytes(value), d];
    const sig = secp256k1.sign(keccak_256(rlp([...body, numBytes(this.chainId), new Uint8Array(0), new Uint8Array(0)])), priv);
    return toHex(rlp([...body, numBytes(BigInt(this.chainId) * 2n + 35n + BigInt(sig.recovery)), numBytes(sig.r), numBytes(sig.s)]));
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Error(string) reverts carry their reason in the error data
export function revertReason(e) {
  const d = typeof e?.data === 'string' ? e.data : e?.data?.data ?? e?.data?.result;
  if (typeof d === 'string' && d.startsWith('0x08c379a0')) { try { const s = bytesAt('0x' + d.slice(10), 0); return new TextDecoder().decode(hexToBytes(s)); } catch { /* fall through */ } }
  const m = /revert(?:ed)?:? ?(.*)$/i.exec(e?.message || '');
  return m ? m[1] : '';
}

// ------------------------------------------------------------ reads
export function reader(rpc, overclock) {
  const call = (to, data) => rpc('eth_call', [{ to, data }, 'latest']);
  const oc = (data) => call(overclock, data);
  return {
    call,
    async job(jobId) {
      const h = await oc(SEL.jobs + word(jobId));
      return {
        jobId: Number(jobId), cpu: '0x' + slot(h, 0).slice(24), id: big(h, 1), inputs: bytesAt(h, 2), state: bytesAt(h, 3), fee: big(h, 4), beats: num(h, 5), perBeat: num(h, 6) === 1,
        nIn: num(h, 7), nOut: num(h, 8), nState: num(h, 9), flat: num(h, 10), poster: '0x' + slot(h, 11).slice(24),
        claimant: '0x' + slot(h, 13).slice(24), traceRoot: '0x' + slot(h, 14), outputs: bytesAt(h, 15), newState: bytesAt(h, 16), claimedAt: num(h, 17), openGames: num(h, 18), finalized: num(h, 19) === 1,
      };
    },
    async game(gameId) {
      const h = await oc(SEL.games + word(gameId));
      return { jobId: num(h, 0), challenger: '0x' + slot(h, 1).slice(24), level: num(h, 2), index: num(h, 3), node: '0x' + slot(h, 4), turn: num(h, 5), deadline: num(h, 6) };
    },
    async pending(gameId) { const h = await oc(SEL.pending + word(gameId)); const n = num(h, 1); return Array.from({ length: n }, (_, i) => '0x' + slot(h, 2 + i)); },
    bondFor: async (jobId) => BigInt(await oc(SEL.bondFor + word(jobId))),
    claimCount: async (jobId) => BigInt(await oc(SEL.claimCount + word(jobId))),
    gameClaim: async (gameId) => BigInt(await oc(SEL.gameClaim + word(gameId))),
    window: async () => Number(BigInt(await oc(SEL.window))),
    now: async () => Number(BigInt((await rpc('eth_getBlockByNumber', ['latest', false])).timestamp)),
  };
}

// A circuit and the circuits it REFs, read from the processor (the netlists are on chain)
export async function loadCircuit(rpc, cpu, id) {
  const raw = new Map(), key = (a, i) => `${a.toLowerCase()}:${BigInt(i)}`;
  const call = (to, data) => rpc('eth_call', [{ to, data }, 'latest']);
  const get = async (a, i) => {
    if (raw.has(key(a, i))) return;
    const [info, nl] = await Promise.all([call(a, SEL.circuitInfo + word(i)), call(a, SEL.netlist + word(i))]);
    const r = { bytes: hexToBytes(bytesAt(nl, 0)), nIn: num(info, 0), nOut: num(info, 1) };
    raw.set(key(a, i), r);
    for (const e of decode(r.bytes, r.nIn)) if (e.op === REF) await get(e.cpu, e.id);
  };
  await get(cpu, id);
  const done = new Map();
  const resolve = (a, i) => { const k = key(a, i); if (!done.has(k)) { const r = raw.get(k); if (!r) return null; done.set(k, load(r.bytes, r.nIn, r.nOut, resolve)); } return done.get(k); };
  return resolve(cpu, id);
}

// The honest run of a job, here: its trace, Merkle tree and result.
export function honestRun(c, { state, inputs = '0x', beats, perBeat = false }) {
  const t = traceJob(c, { state: unpack(hexToBytes(state), c.nState), inputs: unpack(hexToBytes(inputs), perBeat ? beats * c.nIn : c.nIn), beats, perBeat });
  const tree = new Tree(t.leaves);
  return { t, tree, c, beats, newState: bytesToHex(pack(t.newState)), outputs: bytesToHex(pack(t.outputs)), root: tree.root };
}

// What the leaf at q is, in words for the page: a NAND gate (two inputs), or another kind of step.
export const leafKind = (c, q, beats) => { try { return depsOf(c, q, beats).length === 2 ? 'gate' : 'step'; } catch { return 'step'; } };

// ------------------------------------------------------------ the dispute
export const Turn = { Claimant: 0, Challenger: 1, Leaf: 2, Done: 3 };
// Challenge job `jobId`'s claim and play the game to the end. `run` is honestRun(...) of the same job. on(event, detail):
//   challenged {hash, gameId, bond}   revealed {level}   picked {level, which, hash, left}   leaf {q, kind}
//   resolved {won, winner, reason, hash, q, kind, prize}   stale {hash}   (and 'wait' while the operator is due to move)
// resume: { gameId, moves: [[level, index, nodes]] } picks the game up after a reload; save(state) stores it.
export async function playDispute({ rpc, burner, overclock, jobId, run, on = () => {}, resume = null, save = () => {}, poll = 1000, bond = null }) {
  const R = reader(rpc, overclock);
  const bis = new Bisector(run.tree);
  let gameId, cc;
  const moves = [];
  if (resume) {
    gameId = resume.gameId; cc = BigInt(resume.cc);
    for (const [lv, ix, nodes] of resume.moves) { bis.choose(lv, ix, nodes); moves.push([lv, ix, nodes]); }
  } else {
    bond ??= await R.bondFor(jobId);
    cc = await R.claimCount(jobId);
    const rc = await burner.send({ to: overclock, data: challengeData(jobId), value: bond });
    const log = rc.logs.find((l) => l.topics[0] === EV.Challenged && l.address.toLowerCase() === overclock.toLowerCase());
    gameId = Number(BigInt(log.topics[2]));
    save({ gameId, cc: cc.toString(), moves });
    on('challenged', { hash: rc.transactionHash, gameId, bond });
  }
  let lastTurn = null, lastLevel = null, lag = 0;
  // X Layer's public RPC is load-balanced: a read (or a gas estimate) right after a transaction can land on a node a block
  // behind and revert ("turn") or read the old state. Such a step is tried again quietly, up to `patience` times in a row.
  const patience = 12;
  for (;;) {
    let g;
    try { g = await step(); } catch (e) {
      if (++lag > patience) throw e;
      await sleep(poll);
      continue;
    }
    lag = 0;
    if (g && g.done) return g.done;
  }
  async function step() {
    const g = await R.game(gameId);
    if (g.turn === Turn.Done || g.level === 255) {
      // closed by someone else's transaction: we won if the claim was overturned
      const won = (await R.claimCount(jobId)) > cc;
      on('resolved', { won, winner: won ? burner.address : null, reason: won ? 'closed' : 'lost', hash: null });
      return { done: { won, gameId } };
    }
    if ((await R.gameClaim(gameId)) !== (await R.claimCount(jobId))) {
      // another watcher overturned the claim first: this game only refunds our bond
      const rc = await burner.send({ to: overclock, data: timeoutData(gameId) });
      on('stale', { hash: rc.transactionHash });
      return { done: { won: false, stale: true, gameId } };
    }
    if (g.turn === Turn.Challenger) {
      const nodes = await R.pending(gameId);
      if (foldNodes(nodes) !== g.node) { await sleep(poll); return null; } // a lagging RPC node: read again
      if (lastTurn !== Turn.Challenger || lastLevel !== g.level) on('revealed', { level: g.level });
      lastTurn = g.turn; lastLevel = g.level;
      const which = bis.choose(g.level, g.index, nodes);
      const rc = await burner.send({ to: overclock, data: pickData(gameId, which) });
      moves.push([g.level, g.index, nodes]);
      save({ gameId, cc: cc.toString(), moves });
      const level = g.level - span(g.level);
      on('picked', { level, which, hash: rc.transactionHash, left: 2 ** level });
      await sleep(poll); // give the RPC's other nodes a moment to see the pick
      return null;
    }
    if (g.turn === Turn.Leaf) {
      const q = g.index, { t, c, beats } = run;
      const kind = leafKind(c, q, beats);
      on('leaf', { q, kind });
      const deps = q < t.n ? depsOf(c, q, beats).map((pos) => ({ pos, bit: t.leaves[pos], siblings: bis.siblings(pos, q) })) : [];
      const rc = await burner.send({ to: overclock, data: resolveLeafData(gameId, deps) });
      const ev = rc.logs.find((l) => l.topics[0] === EV.Resolved);
      const winner = ev ? '0x' + slot(ev.data, 0).slice(24) : null;
      const reason = ev ? new TextDecoder().decode(hexToBytes(bytesAt(ev.data, 1))) : '';
      const won = !!winner && winner.toLowerCase() === burner.address.toLowerCase();
      on('resolved', { won, winner, reason, hash: rc.transactionHash, q, kind });
      return { done: { won, gameId, q, kind, hash: rc.transactionHash } };
    }
    // the operator's turn: wait for its reveal, or claim the game on time once its deadline has passed
    if (lastTurn !== g.turn || lastLevel !== g.level) on('wait', { level: g.level, deadline: g.deadline });
    lastTurn = g.turn; lastLevel = g.level;
    if (g.turn === Turn.Claimant && (await R.now()) > g.deadline) {
      const rc = await burner.send({ to: overclock, data: timeoutData(gameId) });
      on('resolved', { won: true, winner: burner.address, reason: 'claimant timed out', hash: rc.transactionHash });
      return { done: { won: true, gameId, timeout: true } };
    }
    await sleep(poll);
    return null;
  }
}

// Cells (state bits) where the claimed state differs from the honest one.
export function wrongBits(claimedHex, honestHex, n) {
  const a = unpack(hexToBytes(claimedHex), n), b = unpack(hexToBytes(honestHex), n);
  const out = [];
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) out.push(i);
  return out;
}

export { Tree, traceJob, layout, Bisector, foldNodes, depsOf };
