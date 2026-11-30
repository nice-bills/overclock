import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);

// src/stream-trace.js
import { createHash, createHmac, hash as cryptoHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { availableParallelism, homedir } from "node:os";
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, statSync, chmodSync } from "node:fs";
import { join } from "node:path";

// ../../../../code/overclock/node_modules/@noble/hashes/esm/_assert.js
function number(n) {
  if (!Number.isSafeInteger(n) || n < 0)
    throw new Error(`Wrong positive integer: ${n}`);
}
function bytes(b, ...lengths) {
  if (!(b instanceof Uint8Array))
    throw new Error("Expected Uint8Array");
  if (lengths.length > 0 && !lengths.includes(b.length))
    throw new Error(`Expected Uint8Array of length ${lengths}, not of length=${b.length}`);
}
function exists(instance, checkFinished = true) {
  if (instance.destroyed)
    throw new Error("Hash instance has been destroyed");
  if (checkFinished && instance.finished)
    throw new Error("Hash#digest() has already been called");
}
function output(out, instance) {
  bytes(out);
  const min = instance.outputLen;
  if (out.length < min) {
    throw new Error(`digestInto() expects output buffer of length at least ${min}`);
  }
}

// ../../../../code/overclock/node_modules/@noble/hashes/esm/_u64.js
var U32_MASK64 = /* @__PURE__ */ BigInt(2 ** 32 - 1);
var _32n = /* @__PURE__ */ BigInt(32);
function fromBig(n, le = false) {
  if (le)
    return { h: Number(n & U32_MASK64), l: Number(n >> _32n & U32_MASK64) };
  return { h: Number(n >> _32n & U32_MASK64) | 0, l: Number(n & U32_MASK64) | 0 };
}
function split(lst, le = false) {
  let Ah = new Uint32Array(lst.length);
  let Al = new Uint32Array(lst.length);
  for (let i = 0; i < lst.length; i++) {
    const { h, l } = fromBig(lst[i], le);
    [Ah[i], Al[i]] = [h, l];
  }
  return [Ah, Al];
}
var rotlSH = (h, l, s) => h << s | l >>> 32 - s;
var rotlSL = (h, l, s) => l << s | h >>> 32 - s;
var rotlBH = (h, l, s) => l << s - 32 | h >>> 64 - s;
var rotlBL = (h, l, s) => h << s - 32 | l >>> 64 - s;

// ../../../../code/overclock/node_modules/@noble/hashes/esm/utils.js
var u8a = (a) => a instanceof Uint8Array;
var u32 = (arr) => new Uint32Array(arr.buffer, arr.byteOffset, Math.floor(arr.byteLength / 4));
var isLE = new Uint8Array(new Uint32Array([287454020]).buffer)[0] === 68;
if (!isLE)
  throw new Error("Non little-endian hardware is not supported");
function utf8ToBytes(str) {
  if (typeof str !== "string")
    throw new Error(`utf8ToBytes expected string, got ${typeof str}`);
  return new Uint8Array(new TextEncoder().encode(str));
}
function toBytes(data) {
  if (typeof data === "string")
    data = utf8ToBytes(data);
  if (!u8a(data))
    throw new Error(`expected Uint8Array, got ${typeof data}`);
  return data;
}
var Hash = class {
  // Safe version that clones internal state
  clone() {
    return this._cloneInto();
  }
};
var toStr = {}.toString;
function wrapConstructor(hashCons) {
  const hashC = (msg) => hashCons().update(toBytes(msg)).digest();
  const tmp = hashCons();
  hashC.outputLen = tmp.outputLen;
  hashC.blockLen = tmp.blockLen;
  hashC.create = () => hashCons();
  return hashC;
}
function wrapXOFConstructorWithOpts(hashCons) {
  const hashC = (msg, opts) => hashCons(opts).update(toBytes(msg)).digest();
  const tmp = hashCons({});
  hashC.outputLen = tmp.outputLen;
  hashC.blockLen = tmp.blockLen;
  hashC.create = (opts) => hashCons(opts);
  return hashC;
}

// ../../../../code/overclock/node_modules/@noble/hashes/esm/sha3.js
var [SHA3_PI, SHA3_ROTL, _SHA3_IOTA] = [[], [], []];
var _0n = /* @__PURE__ */ BigInt(0);
var _1n = /* @__PURE__ */ BigInt(1);
var _2n = /* @__PURE__ */ BigInt(2);
var _7n = /* @__PURE__ */ BigInt(7);
var _256n = /* @__PURE__ */ BigInt(256);
var _0x71n = /* @__PURE__ */ BigInt(113);
for (let round = 0, R = _1n, x = 1, y = 0; round < 24; round++) {
  [x, y] = [y, (2 * x + 3 * y) % 5];
  SHA3_PI.push(2 * (5 * y + x));
  SHA3_ROTL.push((round + 1) * (round + 2) / 2 % 64);
  let t = _0n;
  for (let j = 0; j < 7; j++) {
    R = (R << _1n ^ (R >> _7n) * _0x71n) % _256n;
    if (R & _2n)
      t ^= _1n << (_1n << /* @__PURE__ */ BigInt(j)) - _1n;
  }
  _SHA3_IOTA.push(t);
}
var [SHA3_IOTA_H, SHA3_IOTA_L] = /* @__PURE__ */ split(_SHA3_IOTA, true);
var rotlH = (h, l, s) => s > 32 ? rotlBH(h, l, s) : rotlSH(h, l, s);
var rotlL = (h, l, s) => s > 32 ? rotlBL(h, l, s) : rotlSL(h, l, s);
function keccakP(s, rounds = 24) {
  const B = new Uint32Array(5 * 2);
  for (let round = 24 - rounds; round < 24; round++) {
    for (let x = 0; x < 10; x++)
      B[x] = s[x] ^ s[x + 10] ^ s[x + 20] ^ s[x + 30] ^ s[x + 40];
    for (let x = 0; x < 10; x += 2) {
      const idx1 = (x + 8) % 10;
      const idx0 = (x + 2) % 10;
      const B0 = B[idx0];
      const B1 = B[idx0 + 1];
      const Th = rotlH(B0, B1, 1) ^ B[idx1];
      const Tl = rotlL(B0, B1, 1) ^ B[idx1 + 1];
      for (let y = 0; y < 50; y += 10) {
        s[x + y] ^= Th;
        s[x + y + 1] ^= Tl;
      }
    }
    let curH = s[2];
    let curL = s[3];
    for (let t = 0; t < 24; t++) {
      const shift = SHA3_ROTL[t];
      const Th = rotlH(curH, curL, shift);
      const Tl = rotlL(curH, curL, shift);
      const PI = SHA3_PI[t];
      curH = s[PI];
      curL = s[PI + 1];
      s[PI] = Th;
      s[PI + 1] = Tl;
    }
    for (let y = 0; y < 50; y += 10) {
      for (let x = 0; x < 10; x++)
        B[x] = s[y + x];
      for (let x = 0; x < 10; x++)
        s[y + x] ^= ~B[(x + 2) % 10] & B[(x + 4) % 10];
    }
    s[0] ^= SHA3_IOTA_H[round];
    s[1] ^= SHA3_IOTA_L[round];
  }
  B.fill(0);
}
var Keccak = class _Keccak extends Hash {
  // NOTE: we accept arguments in bytes instead of bits here.
  constructor(blockLen, suffix, outputLen, enableXOF = false, rounds = 24) {
    super();
    this.blockLen = blockLen;
    this.suffix = suffix;
    this.outputLen = outputLen;
    this.enableXOF = enableXOF;
    this.rounds = rounds;
    this.pos = 0;
    this.posOut = 0;
    this.finished = false;
    this.destroyed = false;
    number(outputLen);
    if (0 >= this.blockLen || this.blockLen >= 200)
      throw new Error("Sha3 supports only keccak-f1600 function");
    this.state = new Uint8Array(200);
    this.state32 = u32(this.state);
  }
  keccak() {
    keccakP(this.state32, this.rounds);
    this.posOut = 0;
    this.pos = 0;
  }
  update(data) {
    exists(this);
    const { blockLen, state } = this;
    data = toBytes(data);
    const len = data.length;
    for (let pos = 0; pos < len; ) {
      const take = Math.min(blockLen - this.pos, len - pos);
      for (let i = 0; i < take; i++)
        state[this.pos++] ^= data[pos++];
      if (this.pos === blockLen)
        this.keccak();
    }
    return this;
  }
  finish() {
    if (this.finished)
      return;
    this.finished = true;
    const { state, suffix, pos, blockLen } = this;
    state[pos] ^= suffix;
    if ((suffix & 128) !== 0 && pos === blockLen - 1)
      this.keccak();
    state[blockLen - 1] ^= 128;
    this.keccak();
  }
  writeInto(out) {
    exists(this, false);
    bytes(out);
    this.finish();
    const bufferOut = this.state;
    const { blockLen } = this;
    for (let pos = 0, len = out.length; pos < len; ) {
      if (this.posOut >= blockLen)
        this.keccak();
      const take = Math.min(blockLen - this.posOut, len - pos);
      out.set(bufferOut.subarray(this.posOut, this.posOut + take), pos);
      this.posOut += take;
      pos += take;
    }
    return out;
  }
  xofInto(out) {
    if (!this.enableXOF)
      throw new Error("XOF is not possible for this instance");
    return this.writeInto(out);
  }
  xof(bytes2) {
    number(bytes2);
    return this.xofInto(new Uint8Array(bytes2));
  }
  digestInto(out) {
    output(out, this);
    if (this.finished)
      throw new Error("digest() was already called");
    this.writeInto(out);
    this.destroy();
    return out;
  }
  digest() {
    return this.digestInto(new Uint8Array(this.outputLen));
  }
  destroy() {
    this.destroyed = true;
    this.state.fill(0);
  }
  _cloneInto(to) {
    const { blockLen, suffix, outputLen, rounds, enableXOF } = this;
    to || (to = new _Keccak(blockLen, suffix, outputLen, enableXOF, rounds));
    to.state32.set(this.state32);
    to.pos = this.pos;
    to.posOut = this.posOut;
    to.finished = this.finished;
    to.rounds = rounds;
    to.suffix = suffix;
    to.outputLen = outputLen;
    to.enableXOF = enableXOF;
    to.destroyed = this.destroyed;
    return to;
  }
};
var gen = (suffix, blockLen, outputLen) => wrapConstructor(() => new Keccak(blockLen, suffix, outputLen));
var sha3_224 = /* @__PURE__ */ gen(6, 144, 224 / 8);
var sha3_256 = /* @__PURE__ */ gen(6, 136, 256 / 8);
var sha3_384 = /* @__PURE__ */ gen(6, 104, 384 / 8);
var sha3_512 = /* @__PURE__ */ gen(6, 72, 512 / 8);
var keccak_224 = /* @__PURE__ */ gen(1, 144, 224 / 8);
var keccak_256 = /* @__PURE__ */ gen(1, 136, 256 / 8);
var keccak_384 = /* @__PURE__ */ gen(1, 104, 384 / 8);
var keccak_512 = /* @__PURE__ */ gen(1, 72, 512 / 8);
var genShake = (suffix, blockLen, outputLen) => wrapXOFConstructorWithOpts((opts = {}) => new Keccak(blockLen, suffix, opts.dkLen === void 0 ? outputLen : opts.dkLen, true));
var shake128 = /* @__PURE__ */ genShake(31, 168, 128 / 8);
var shake256 = /* @__PURE__ */ genShake(31, 136, 256 / 8);

// src/tap02.js
var NAND = 0;
var LATCH = 1;
var MAX_SIGNALS = 1 << 24;
var MAX_PINS = 1 << 16;

// src/trace.js
function flatSize(c) {
  if (c._flat !== void 0) return c._flat;
  let n = 2 + c.nIn;
  for (const e of c.elements) n += e.op === NAND || e.op === LATCH ? 1 : flatSize(e.sub) + e.nOut;
  c._flat = n;
  return n;
}
var LEAF_B = [keccak_256(new Uint8Array([0])), keccak_256(new Uint8Array([1]))];
var PAD_B = new Uint8Array(32);
var toHex = (b) => "0x" + Buffer.from(b).toString("hex");
var LEAF = LEAF_B.map(toHex);
var PAD = toHex(PAD_B);

// src/stream-trace.js
var nativeOK = (() => {
  try {
    return Buffer.from(cryptoHash("keccak-256", new Uint8Array(64), "buffer")).equals(Buffer.from(keccak_256(new Uint8Array(64))));
  } catch {
    return false;
  }
})();
var H = nativeOK ? (b) => cryptoHash("keccak-256", b, "buffer") : (b) => Buffer.from(keccak_256(b));
var SCRATCH = Buffer.alloc(64);
var hp = (l, r) => {
  SCRATCH.set(l, 0);
  SCRATCH.set(r, 32);
  return H(SCRATCH);
};
var LEAF2 = [H(new Uint8Array([0])), H(new Uint8Array([1])), Buffer.alloc(32)];
var toHex2 = (b) => "0x" + Buffer.from(b.buffer, b.byteOffset, b.length).toString("hex");
function smallNode(bits, off, w) {
  if (w === 1) return LEAF2[bits[off]];
  const h = w >> 1;
  return Buffer.from(hp(smallNode(bits, off, h), smallNode(bits, off + h, h)));
}
var TABLE = null;
function buildTable() {
  if (TABLE) return TABLE;
  const up = (prev, bitsPerHalf) => {
    const half = 1 << bitsPerHalf, out = Buffer.alloc(half * half * 32);
    for (let i = 0; i < half * half; i++) out.set(hp(prev.subarray((i & half - 1) * 32, (i & half - 1) * 32 + 32), prev.subarray((i >> bitsPerHalf) * 32, (i >> bitsPerHalf) * 32 + 32)), i * 32);
    return out;
  };
  const l0 = Buffer.concat([LEAF2[0], LEAF2[1]]);
  const l1 = up(l0, 1), l2 = up(l1, 2), l3 = up(l2, 4);
  return TABLE = up(l3, 8);
}
var K = { ZERO: 0, ONE: 1, IN: 2, NAND: 3, LATCH: 4, COPY: 5 };
function compile(c) {
  if (c._prog) return c._prog;
  const F = flatSize(c), S = c.nState, B = F + S;
  const kind = new Uint8Array(B), X = new Uint32Array(B), Y = new Uint32Array(B), D = new Uint32Array(S);
  const inv = (cc, p, inPos, stOff) => {
    kind[p] = K.ZERO;
    kind[p + 1] = K.ONE;
    const sig = [p, p + 1];
    for (let i = 0; i < cc.nIn; i++) {
      kind[p + 2 + i] = inPos ? K.COPY : K.IN;
      X[p + 2 + i] = inPos ? inPos[i] : i;
      sig.push(p + 2 + i);
    }
    let pos = p + 2 + cc.nIn;
    cc.elements.forEach((e, k) => {
      if (e.op === NAND) {
        kind[pos] = K.NAND;
        X[pos] = sig[e.ins[0]];
        Y[pos] = sig[e.ins[1]];
        sig.push(pos++);
      } else if (e.op === LATCH) {
        kind[pos] = K.LATCH;
        X[pos] = stOff + cc.stateBase[k];
        sig.push(pos++);
      } else {
        const sub = inv(e.sub, pos, e.ins.map((s) => sig[s]), stOff + cc.stateBase[k]);
        pos += flatSize(e.sub);
        for (let i = 0; i < e.nOut; i++) {
          kind[pos] = K.COPY;
          X[pos] = sub[sub.length - e.nOut + i];
          sig.push(pos++);
        }
      }
    });
    cc.elements.forEach((e, k) => {
      if (e.op === LATCH) D[stOff + cc.stateBase[k]] = sig[e.ins[0]];
    });
    return sig;
  };
  const top = inv(c, 0, null, 0);
  for (let k = 0; k < S; k++) {
    kind[F + k] = K.COPY;
    X[F + k] = D[k];
  }
  c._prog = { F, S, B, nIn: c.nIn, kind, X, Y, outPos: Uint32Array.from(top.slice(top.length - c.nOut)) };
  return c._prog;
}
function evalRange(P, buf, st, ins, from, to) {
  const { kind, X, Y } = P;
  for (let j = from; j < to; j++) {
    switch (kind[j]) {
      case 3:
        buf[j] = 1 - (buf[X[j]] & buf[Y[j]]);
        break;
      case 5:
        buf[j] = buf[X[j]];
        break;
      case 4:
        buf[j] = st[X[j]];
        break;
      case 2:
        buf[j] = ins[X[j]];
        break;
      case 1:
        buf[j] = 1;
        break;
      default:
        buf[j] = 0;
    }
  }
}
var Runner = class {
  constructor(P, { inputs, perBeat, fault, nIn }) {
    this.P = P;
    this.inputs = inputs;
    this.perBeat = perBeat;
    this.fault = fault;
    this.nIn = nIn;
    this.buf = new Uint8Array(P.B);
    this.stIn = new Uint8Array(P.S);
    this.ins = new Uint8Array(nIn);
    this.cur = -1;
  }
  seek(beat, state) {
    this.stIn.set(state);
    this.cur = beat;
    this._eval();
  }
  next() {
    this.stIn.set(this.buf.subarray(this.P.F, this.P.B));
    this.cur++;
    this._eval();
  }
  _eval() {
    const { P, buf, ins, cur } = this;
    if (this.perBeat) for (let i = 0; i < this.nIn; i++) ins[i] = this.inputs[cur * this.nIn + i] ?? 0;
    else ins.set(this.inputs);
    const f = this.fault - cur * P.B;
    if (f >= 0 && f < P.B) {
      evalRange(P, buf, this.stIn, ins, 0, f + 1);
      buf[f] ^= 1;
      evalRange(P, buf, this.stIn, ins, f + 1, P.B);
    } else evalRange(P, buf, this.stIn, ins, 0, P.B);
  }
  // Leaves [start, end) of the trace into dst[0 ..]; start must not be before the current beat.
  fill(dst, start, end) {
    const B = this.P.B;
    for (let g = start; g < end; ) {
      const b = Math.floor(g / B);
      while (this.cur < b) this.next();
      const off = g - b * B, m = Math.min(end - g, B - off);
      dst.set(this.buf.subarray(off, off + m), g - start);
      g += m;
    }
  }
};
function chunkTree(cb, start, n, chunkBits, table, pad4, keep) {
  const n4 = 1 << chunkBits - 4;
  let cur = Buffer.allocUnsafe(n4 * 32);
  const whole = start + cb.length <= n;
  for (let blk = 0; blk < n4; blk++) {
    const o = blk * 16, s = start + o;
    if (whole || s + 16 <= n) {
      const p = cb[o] | cb[o + 1] << 1 | cb[o + 2] << 2 | cb[o + 3] << 3 | cb[o + 4] << 4 | cb[o + 5] << 5 | cb[o + 6] << 6 | cb[o + 7] << 7 | cb[o + 8] << 8 | cb[o + 9] << 9 | cb[o + 10] << 10 | cb[o + 11] << 11 | cb[o + 12] << 12 | cb[o + 13] << 13 | cb[o + 14] << 14 | cb[o + 15] << 15;
      cur.set(table.subarray(p * 32, p * 32 + 32), blk * 32);
    } else cur.set(s >= n ? pad4 : smallNode(cb, o, 16), blk * 32);
  }
  const levels = [cur];
  for (let count = n4 >> 1; count >= 1; count >>= 1) {
    const out = keep ? Buffer.allocUnsafe(count * 32) : cur;
    for (let i = 0; i < count; i++) out.set(H(cur.subarray(64 * i, 64 * i + 64)), 32 * i);
    cur = out;
    if (keep) levels.push(cur);
  }
  return keep ? levels : cur.subarray(0, 32);
}
var padNodes = (() => {
  const p = [LEAF2[2]];
  return (l) => {
    while (p.length <= l) p.push(Buffer.from(hp(p.at(-1), p.at(-1))));
    return p[l];
  };
})();
function runTask(ctx, t) {
  const { P, runner, CH, n, chunkBits, table, pad4 } = ctx;
  const nc = t.c1 - t.c0;
  const roots = new Uint8Array(nc * 32), states = new Uint8Array(nc * P.S), cb = new Uint8Array(CH);
  runner.seek(t.beat, t.state);
  for (let c = t.c0; c < t.c1; c++) {
    const start = c * CH, end = Math.min(start + CH, n);
    while (runner.cur < Math.floor(start / P.B)) runner.next();
    states.set(runner.stIn, (c - t.c0) * P.S);
    runner.fill(cb, start, end);
    cb.fill(2, end - start);
    roots.set(chunkTree(cb, start, n, chunkBits, table, pad4, false), (c - t.c0) * 32);
  }
  return { roots, states };
}
var mkCtx = (w) => ({
  P: w.P,
  CH: 2 ** w.chunkBits,
  n: w.n,
  chunkBits: w.chunkBits,
  table: w.table,
  pad4: padNodes(4),
  runner: new Runner(w.P, w)
});
if (!isMainThread && workerData?.overclockStream) {
  const ctx = mkCtx(workerData);
  parentPort.on("message", (t) => {
    const r = runTask(ctx, t);
    parentPort.postMessage({ id: t.id, ...r }, [r.roots.buffer, r.states.buffer]);
  });
}
var TraceTimeout = class extends Error {
};
var defaultCacheDir = (env = process.env) => env.OVERCLOCK_CACHE_DIR || join(env.XDG_CACHE_HOME || join(homedir(), ".cache"), "overclock", "stream");
function privateDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 448 });
  const st = statSync(dir);
  if (!st.isDirectory()) return `${dir} is not a directory`;
  if (typeof process.getuid === "function" && st.uid !== process.getuid()) return `${dir} belongs to another user`;
  if (st.mode & 63) {
    try {
      chmodSync(dir, 448);
    } catch (e) {
      return `${dir} is open to other users and can't be made private: ${e.message}`;
    }
  }
  return null;
}
var secrets = /* @__PURE__ */ new Map();
function cacheSecret(root) {
  if (secrets.has(root)) return secrets.get(root);
  const f = join(root, ".secret");
  let k = null;
  try {
    k = readFileSync(f);
    if (k.length !== 32 || statSync(f).mode & 63) k = null;
  } catch {
  }
  if (!k) {
    k = randomBytes(32);
    writeFileSync(f, k, { mode: 384 });
    chmodSync(f, 384);
  }
  secrets.set(root, k);
  return k;
}
var VERSION = 2;
var StreamTrace = class _StreamTrace {
  // c: loaded circuit. opts: { state, inputs, beats, perBeat, fault } as for traceJob, plus
  //   dir      where checkpoints are kept, one folder per distinct trace (an identical build is reused)
  //   workers  worker threads (default: one per core; 0 = run in this thread)
  //   chunkBits  log2 of the chunk size (default 16 = 65,536 leaves)
  //   taskChunks chunks handed to a worker at a time
  //   onProgress(doneChunks, totalChunks)
  //   deadline   a Date.now() value: past it, the build stops with TraceTimeout
  //   log(text)  told when the cache can't be used
  // A cache folder is used only if it is private to this user (0700), and a saved trace only if its
  // signature checks out and its states and result match a fresh serial pass (see _load).
  static async build(c, opts = {}) {
    const { state = [], inputs = [], beats = 1, perBeat = false, fault = -1, chunkBits = 16, workers = availableParallelism(), taskChunks = 8, onProgress, deadline = Infinity, log = () => {
    } } = opts;
    let { dir = null } = opts;
    if (dir) {
      const why = privateDir(dir);
      if (why) {
        log(`stream cache not used: ${why}`);
        dir = null;
      }
    }
    if (chunkBits < 4) throw new Error("chunkBits must be at least 4");
    const P = compile(c);
    const st0 = new Uint8Array(P.S);
    for (let i = 0; i < P.S; i++) st0[i] = state[i] ?? 0;
    const inp = new Uint8Array(perBeat ? beats * P.nIn : P.nIn);
    for (let i = 0; i < inp.length; i++) inp[i] = inputs[i] ?? 0;
    const n = beats * P.B, CH = 2 ** chunkBits, nChunks = Math.ceil(n / CH);
    const key = createHash("sha256").update(JSON.stringify([VERSION, beats, perBeat, fault, chunkBits, P.F, P.S, P.nIn])).update(P.kind).update(P.X).update(P.Y).update(inp).update(st0).digest("hex");
    const self = new _StreamTrace();
    Object.assign(self, { c, P, n, beats, perBeat, fault, chunkBits, CH, nChunks, inp, key, st0, deadline, cacheRoot: dir, dir: dir && join(dir, key.slice(0, 16)) });
    self.depth = 0;
    while (2 ** self.depth < n) self.depth++;
    self.table = buildTable();
    self.cache = /* @__PURE__ */ new Map();
    self.runner = new Runner(P, { inputs: inp, perBeat, fault, nIn: P.nIn });
    if (self.dir && await self._load()) return self;
    await self._compute({ workers, taskChunks, onProgress });
    self._upper();
    if (self.dir) self._save();
    return self;
  }
  async _compute({ workers, taskChunks, onProgress }) {
    const { P, n, CH, chunkBits, nChunks, beats } = this;
    const roots = this.roots = Buffer.alloc(nChunks * 32);
    const states = this.states = new Uint8Array(nChunks * P.S);
    const w = { P, n, chunkBits, table: this.table, inputs: this.inp, perBeat: this.perBeat, fault: this.fault, nIn: P.nIn, overclockStream: true };
    const nTasks = Math.ceil(nChunks / taskChunks);
    let done = 0, failure = null;
    const store = (t, r2) => {
      roots.set(r2.roots, t.c0 * 32);
      states.set(r2.states, t.c0 * P.S);
      done += t.c1 - t.c0;
      onProgress?.(done, nChunks);
    };
    const pool = [], free = [], pending = /* @__PURE__ */ new Map();
    let wake = null;
    const nWorkers = Math.min(workers, nTasks);
    for (let i = 0; i < nWorkers; i++) {
      const wk = new Worker(new URL("./stream-trace.js", import.meta.url), { workerData: w });
      wk.on("message", (m) => {
        store(pending.get(m.id), m);
        pending.delete(m.id);
        free.push(wk);
        wake?.();
      });
      wk.on("error", (e) => {
        failure = e;
        wake?.();
      });
      pool.push(wk);
      free.push(wk);
    }
    const inline = nWorkers === 0 ? mkCtx(w) : null;
    const r = new Runner(P, { inputs: this.inp, perBeat: this.perBeat, fault: this.fault, nIn: P.nIn });
    try {
      const late = () => {
        if (Date.now() > this.deadline) throw new TraceTimeout(`trace of ${n.toLocaleString("en-US")} leaves timed out (${Math.round(done / nChunks * 100)}% done)`);
      };
      for (let id = 0; id < nTasks; id++) {
        late();
        const c0 = id * taskChunks, c1 = Math.min(c0 + taskChunks, nChunks), beat = Math.floor(c0 * CH / P.B);
        if (r.cur < 0) r.seek(beat, this.st0);
        while (r.cur < beat) r.next();
        const t = { id, c0, c1, beat, state: r.stIn.slice() };
        if (inline) {
          store(t, runTask(inline, t));
          continue;
        }
        while (!free.length && !failure) await new Promise((res) => {
          wake = res;
        });
        if (failure) throw failure;
        late();
        pending.set(id, t);
        free.pop().postMessage(t);
      }
      for (let k = 0; r.cur < beats - 1; k++) {
        r.next();
        if ((k & 65535) === 0) late();
      }
      this.outputs = Array.from(P.outPos, (p) => r.buf[p]);
      this.newState = Array.from(r.buf.subarray(P.F, P.B));
      while (pending.size && !failure) {
        await new Promise((res) => {
          wake = res;
          setTimeout(res, 1e3);
        });
        late();
      }
      if (failure) throw failure;
    } finally {
      await Promise.all(pool.map((wk) => wk.terminate()));
    }
  }
  // The tree above the chunks: levels chunkBits .. depth, kept whole (2^(depth - chunkBits) nodes).
  _upper() {
    const { chunkBits, depth, nChunks, roots } = this;
    if (depth < chunkBits) {
      this.up = null;
      return;
    }
    let cur = Buffer.alloc(2 ** (depth - chunkBits) * 32);
    cur.set(roots);
    for (let i = nChunks; i < cur.length / 32; i++) cur.set(padNodes(chunkBits), i * 32);
    this.up = [cur];
    for (let l = chunkBits + 1; l <= depth; l++) {
      const next = Buffer.allocUnsafe(cur.length / 2);
      for (let i = 0; i < next.length / 32; i++) next.set(H(cur.subarray(64 * i, 64 * i + 64)), 32 * i);
      this.up.push(cur = next);
    }
  }
  _mac(meta) {
    return createHmac("sha256", cacheSecret(this.cacheRoot)).update(JSON.stringify(meta)).update(this.roots).update(this.states).digest();
  }
  _save() {
    mkdirSync(this.dir, { recursive: true, mode: 448 });
    const meta = { version: VERSION, key: this.key, n: this.n, beats: this.beats, chunkBits: this.chunkBits, nChunks: this.nChunks, depth: this.depth };
    writeFileSync(join(this.dir, "roots.bin"), this.roots, { mode: 384 });
    writeFileSync(join(this.dir, "states.bin"), this.states, { mode: 384 });
    writeFileSync(join(this.dir, "meta.json"), JSON.stringify({ ...meta, mac: this._mac(meta).toString("hex") }), { mode: 384 });
  }
  // A saved trace is used only if (1) its signature, under this user's secret, covers its files, and (2) a
  // fresh serial pass (the fast evaluator, no hashing) gives the same checkpoint states. The outputs and
  // new state always come from that pass, never from the file.
  async _load() {
    let m, roots, states;
    try {
      m = JSON.parse(readFileSync(join(this.dir, "meta.json"), "utf8"));
      if (m.version !== VERSION || m.key !== this.key) return false;
      roots = readFileSync(join(this.dir, "roots.bin"));
      states = new Uint8Array(readFileSync(join(this.dir, "states.bin")));
    } catch {
      return false;
    }
    if (roots.length !== this.nChunks * 32 || states.length !== this.nChunks * this.P.S) return false;
    this.roots = roots;
    this.states = states;
    const { mac, ...meta } = m;
    const want = this._mac(meta), got = Buffer.from(String(mac ?? ""), "hex");
    if (got.length !== want.length || !timingSafeEqual(got, want)) return this._reject();
    const { P, CH, nChunks, beats } = this;
    const r = new Runner(P, { inputs: this.inp, perBeat: this.perBeat, fault: this.fault, nIn: P.nIn });
    r.seek(0, this.st0);
    for (let c = 0; c < nChunks; c++) {
      const beat = Math.floor(c * CH / P.B);
      while (r.cur < beat) r.next();
      const s = this.states.subarray(c * P.S, (c + 1) * P.S);
      for (let j = 0; j < P.S; j++) if (s[j] !== r.stIn[j]) return this._reject();
      if ((c & 255) === 0) {
        if (Date.now() > this.deadline) throw new TraceTimeout("trace check timed out");
        await new Promise((res) => setImmediate(res));
      }
    }
    while (r.cur < beats - 1) r.next();
    this.outputs = Array.from(P.outPos, (p) => r.buf[p]);
    this.newState = Array.from(r.buf.subarray(P.F, P.B));
    this.resumed = true;
    this._upper();
    return true;
  }
  _reject() {
    this.roots = this.states = null;
    rmSync(this.dir, { recursive: true, force: true });
    return false;
  }
  // Delete the checkpoints on disk.
  purge() {
    if (this.dir) rmSync(this.dir, { recursive: true, force: true });
  }
  // Drop the in-memory chunk cache (the checkpoints stay).
  release() {
    this.cache.clear();
  }
  // Leaves of chunk c, re-run from its checkpoint; levels 4.. built when asked.
  _chunk(c, levels = false) {
    let e = this.cache.get(c);
    if (!e) {
      const { P, CH, n, runner } = this;
      const start = c * CH, end = Math.min(start + CH, n);
      runner.seek(Math.floor(start / P.B), this.states.subarray(c * P.S, (c + 1) * P.S));
      const bits = new Uint8Array(CH);
      runner.fill(bits, start, end);
      bits.fill(2, end - start);
      e = { bits, levels: null };
      if (this.cache.size >= 8) this.cache.delete(this.cache.keys().next().value);
    } else this.cache.delete(c);
    this.cache.set(c, e);
    if (levels && !e.levels) e.levels = chunkTree(e.bits, c * this.CH, this.n, this.chunkBits, this.table, padNodes(4), true);
    return e;
  }
  // Leaf bit at trace position pos.
  leaf(pos) {
    if (!(pos >= 0 && pos < this.n)) throw new RangeError(`leaf ${pos} outside the trace`);
    return this._chunk(Math.floor(pos / this.CH)).bits[pos % this.CH];
  }
  _node(level, index) {
    if (level > this.depth) throw new RangeError(`level ${level} above the root (${this.depth})`);
    const first = index * 2 ** level;
    if (first >= this.n) return padNodes(level);
    if (level >= this.chunkBits) return this.up[level - this.chunkBits].subarray(index * 32, index * 32 + 32);
    const c = Math.floor(first / this.CH);
    if (level < 4) return smallNode(this._chunk(c).bits, first - c * this.CH, 2 ** level);
    const e = this._chunk(c, true), local = index - c * 2 ** (this.chunkBits - level);
    return e.levels[level - 4].subarray(local * 32, local * 32 + 32);
  }
  node(level, index) {
    return toHex2(this._node(level, index));
  }
  get root() {
    return this.node(this.depth, 0);
  }
  proof(index) {
    const sib = [];
    for (let d = 0; d < this.depth; d++) {
      sib.push(this.node(d, index % 2 === 0 ? index + 1 : index - 1));
      index = Math.floor(index / 2);
    }
    return sib;
  }
};
async function streamedTrace(c, job, opts = {}) {
  const started = Date.now();
  const { fault = -1, ...rest } = opts;
  const tree = await StreamTrace.build(c, { state: job.stateBits, inputs: job.inputBits, beats: job.beats, perBeat: job.perBeat, fault, dir: defaultCacheDir(), ...rest });
  const leaves = new Proxy({}, { get: (_, k) => typeof k === "string" && /^\d+$/.test(k) ? tree.leaf(Number(k)) : void 0 });
  return { t: { n: tree.n, outputs: tree.outputs, newState: tree.newState, leaves }, tree, c, ms: Date.now() - started };
}
export {
  StreamTrace,
  TraceTimeout,
  buildTable,
  compile,
  defaultCacheDir,
  privateDir,
  streamedTrace
};
