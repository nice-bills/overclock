// The two off-chain roles. Each is a poll-driven state machine: call tick() as often as you like.
//
// Operator: claims open jobs (computing the trace with the TAP-02 evaluator), answers bisection
// steps on its claims, and finalizes them after the window. Pass `lie` to make it cheat.
//
// Forced errors: an Operator whose address is the contract's runner can pass `forced(job) ->
// leaf | null`. For such a job it commits (hash of jobId + salt), then claims a deliberately wrong
// trace. A watcher that catches it is paid a jackpot; if nobody does, the operator reveals the salt
// after the window and its bond comes back, then claims the job honestly.
//
// Demo liar (testnet only, `demoLiar`): a job whose posting transaction ends with DEMO_LIAR_MARKER (the Run page's
// "Catch a cheat") asks for a lying operator. The operator claims it once with one gate flipped on purpose, so the
// poster can challenge it and watch the dispute; it never finalizes such a lie, and once the lie is overturned it claims
// the job honestly like any other. Jobs without the marker are untouched.
//
// Challenger: re-runs every claim, challenges any whose trace root or result differs from its own,
// plays the 16-way dissection, and proves the one wrong step.
//
// Liveness (docs/security-audit.md, off-chain H-1 and H-2). A tick never stops on one job:
//   - open games are played first, the soonest deadline first, and again every `gamePollMs` while a
//     trace is being computed, so a long trace never costs a dispute on timeout;
//   - claims are visited soonest deadline first;
//   - a job over `maxLeaves` trace leaves is skipped and logged, not traced; every trace has a timeout
//     (`traceTimeoutMs`, and for a watcher no later than the claim's window end);
//   - each job is tried on its own: an error is logged loudly and retried with backoff (`retry`), and a
//     claim counts as checked only once it was found correct or the challenge has landed.
//
// Move deadlines (the contract's moveTime, planned 300 s on mainnet, shorter than a trace can take):
//   - a move that needs a trace this process does not have (after a restart) never waits for it inside the
//     game loop: the trace is built in the background (`traceNow`), the games whose trace is ready are answered
//     now, and the rest are tried again on the next poll; one that is still not ready as its deadline nears is
//     logged loudly;
//   - a transaction not mined within a third of the time left to its deadline (at most a third of moveTime, at least
//     10 s) is sent again with the same nonce and higher fees (a replacement), again and again until the deadline;
//     a nonce still unmined when a send gives up is re-priced by the next send before it takes a new nonce (TxSender).

import { traceJob, Tree, layout } from './trace.js';
import { depsOf, resultPos, revealNodes, Bisector, foldNodes, latchDPos } from './game.js';
import { pack, bytesToHex, hexToBytes, unpack } from './tap02.js';
import { keccak256, AbiCoder, randomBytes, hexlify, BaseWallet, Transaction } from 'ethers';
import { loadCircuit, readJob, readGame, isStale, queryLogs, blockAt, moveTimeOf, Turn, CLOSED } from './chain.js';
import { writeFileSync, readFileSync, mkdirSync, rmSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Largest trace an agent computes unless told otherwise: 2^30 leaves, about a billion steps, which one
// machine streams in well under the testnet's two-minute window (README: 1e9 steps end to end in ~137 s).
export const MAX_LEAVES = 2 ** 30;
export const TRACE_TIMEOUT_MS = 10 * 60_000;
// A transaction is waited for a third of the time left to its deadline (and at most moveTime / SEND_WAIT_DIVISOR, but not
// less than MIN_SEND_WAIT_MS) before it is replaced with a higher-fee copy (same nonce); this goes on until the deadline.
// Each replacement raises the fees by FEE_BUMP_PCT percent, a node that calls that underpriced is answered with
// UNDERPRICED_BUMP_PCT (2x) on top, or what the network wants now if that is more.
export const SEND_WAIT_DIVISOR = 3;
export const MIN_SEND_WAIT_MS = 10_000;
export const FEE_BUMP_PCT = 30n;
export const UNDERPRICED_BUMP_PCT = 100n;
export const MAX_UNDERPRICED_TRIES = 5;
// A send with no game deadline (a claim, a finalize, a post) is given this long when the contract has no moveTime.
export const DEFAULT_SEND_BUDGET_S = 300;
// The longest a demo-liar operator holds back a new job while it looks for the job's posting transaction.
export const DEMO_WAIT_MS = 20_000;

export class TraceTooBig extends Error {
  constructor(jobId, n, max) {
    super(`job ${jobId} has ${n.toLocaleString('en-US')} trace leaves, over this agent's limit of ${max.toLocaleString('en-US')} (maxLeaves): not traced`);
    Object.assign(this, { jobId, n, max });
  }
}

// ascii "overclock:liar" at the end of postJob's calldata (web/cheat-core.js appends it); the contract ignores trailing bytes
export const DEMO_LIAR_MARKER = '6f766572636c6f636b3a6c696172';
export const isDemoLiarData = (data) => typeof data === 'string' && data.toLowerCase().endsWith(DEMO_LIAR_MARKER);

// The leaf a demo lie flips: the gate that computes one cell's next state in the last beat (for a machine with RAM at
// state bits 13..76, the 4-bit CPU, a RAM bit), followed down through REF copies to the NAND (or LATCH read) behind it,
// so the claimed final state shows one wrong cell and the dispute ends on that one gate.
export function demoFault(c, job) {
  const { F, B } = layout(c, job.beats);
  const p = (job.beats - 1) * B;
  const cand = c.nState >= 77 ? Array.from({ length: 64 }, (_, i) => 13 + i) : Array.from({ length: c.nState }, (_, i) => i);
  if (!cand.length) return p + F - 1;
  const k = cand[(Number(job.jobId) * 37 + 11) % cand.length];
  let q = latchDPos(c, p, k);
  for (let i = 0; i < 256; i++) {
    const d = depsOf(c, q, job.beats);
    if (d.length !== 1 || d[0] < p) break;
    q = d[0];
  }
  return q;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (e) => e?.shortMessage ?? e?.message ?? String(e);

// How long a transaction stays unmined before it is sent again: baseMs (a third of moveTime, or what the agent was told),
// but never more than a third of the time left to its deadline, and not less than MIN_SEND_WAIT_MS (or baseMs, if less).
export const replaceWaitMs = (baseMs, leftMs) => Math.max(Math.min(MIN_SEND_WAIT_MS, baseMs), Math.min(baseMs, Math.floor(leftMs / SEND_WAIT_DIVISOR)));

// What went wrong with a broadcast, by the node's words (they differ from node to node).
function kindOf(e) {
  const text = `${e?.code ?? ''} ${e?.shortMessage ?? ''} ${e?.message ?? ''} ${e?.info?.error?.message ?? ''} ${e?.error?.message ?? ''}`.toLowerCase();
  if (e?.code === 'REPLACEMENT_UNDERPRICED' || /underpriced|fee too low|gas price too low|replacement transaction/.test(text)) return 'underpriced';
  if (/already known|known transaction|already imported|already in (the )?(mem)?pool/.test(text)) return 'known'; // a copy of it is in the pool
  if (e?.code === 'NONCE_EXPIRED' || /nonce too low|already been used|correct nonce|nonce is too low/.test(text)) return 'nonce'; // a copy of it was mined
  if (['INSUFFICIENT_FUNDS', 'CALL_EXCEPTION', 'UNPREDICTABLE_GAS_LIMIT', 'INVALID_ARGUMENT', 'ACTION_REJECTED'].includes(e?.code) || /insufficient funds|exceeds block gas limit|intrinsic gas|execution reverted/.test(text)) return 'fatal';
  if (['NETWORK_ERROR', 'TIMEOUT', 'SERVER_ERROR', 'UNKNOWN_ERROR'].includes(e?.code) || /network|timeout|timed out|socket|fetch|econn|etimedout|\b(429|502|503|504)\b/.test(text)) return 'network';
  return 'fatal';
}

// Fee overrides for a replacement of tx: both fee fields up by pct percent (a node wants at least 10% on each), rounded up.
function bumpFees(tx, pct = FEE_BUMP_PCT) {
  const up = (v) => (v * (100n + pct) + 99n) / 100n + 1n;
  if (tx.maxFeePerGas != null) return { maxFeePerGas: up(tx.maxFeePerGas), maxPriorityFeePerGas: up(tx.maxPriorityFeePerGas ?? 0n) };
  return tx.gasPrice != null ? { gasPrice: up(tx.gasPrice) } : {};
}

const sameCall = (a, b) => String(a.to).toLowerCase() === String(b.to).toLowerCase() && a.data === b.data && BigInt(a.value ?? 0) === BigInt(b.value ?? 0);

// One lane per signer: the Runner and every Operator it makes share a key, so they share its sends (one at a time, in
// order: nonces are a queue) and the one transaction a lane may have left unmined.
const lanes = new WeakMap(); // signer -> { tail: Promise, mined: first nonce not known to be mined, rec: { what, tx, sent: [hashes], accepted, consumedAt } | null }
const laneOf = (signer) => { if (!lanes.has(signer)) lanes.set(signer, { tail: Promise.resolve(), rec: null }); return lanes.get(signer); };

// Sends transactions so that none of them can cost a deadline:
//   - one not mined within replaceWaitMs() is sent again with the same nonce and higher fees, until its deadline;
//     whichever copy lands counts (every copy's hash is kept, computed from the signed transaction when this process signs);
//   - a node that refuses a copy as underpriced is answered with 2x the fees, or the network's current fees if higher;
//   - when a send gives up (replacements refused, a network error, the deadline) with its nonce still unmined, the lane
//     remembers that transaction, and the next send re-prices and resends it first: it never takes the next nonce and
//     leaves the stuck one behind (which would block every later transaction for good). If the recovered transaction is
//     the very call the next send wants, its receipt is the answer (a retried postJob or challenge is not paid twice).
// `deadline` is chain time (a game's deadline); left to wall-clock from a fresh chain timestamp, as tests warp chain time.
export class TxSender {
  constructor({ oc, signer, name = 'tx', log = () => {}, confirmations = 1, sendWaitMs = null, pollMs = 500 }) {
    Object.assign(this, { oc, signer, name, log, confirmations, sendWaitMs, pollMs });
    this.local = signer instanceof BaseWallet; // signs here, so a lost reply still leaves us the hash
  }

  get provider() { return this.oc.runner?.provider ?? this.signer.provider; }

  async sendWait(leftMs = Infinity) {
    const base = this.sendWaitMs ?? Math.max(MIN_SEND_WAIT_MS, Math.floor((await moveTimeOf(this.oc).catch(() => 0)) * 1000 / SEND_WAIT_DIVISOR));
    return replaceWaitMs(base, leftMs);
  }

  // { what, fn, args, over, deadline (chain seconds, or null), log } -> the receipt of the copy that was mined
  send(opts) {
    const lane = laneOf(this.signer);
    const run = lane.tail.then(() => this.run(lane, opts));
    lane.tail = run.then(() => {}, () => {});
    return run;
  }

  async run(lane, { what, fn, args = [], over, deadline = null, log = this.log }) {
    const t0 = Date.now();
    const chainNow = Number((await this.provider.getBlock('latest')).timestamp);
    const budgetMs = (deadline != null ? Number(deadline) - chainNow : await moveTimeOf(this.oc).catch(() => DEFAULT_SEND_BUDGET_S)) * 1000;
    const left = () => budgetMs - (Date.now() - t0);
    const call = await this.oc[fn].populateTransaction(...args, ...(over ? [over] : [])); // encoded only: no node is asked yet
    if (lane.rec) {
      const done = await this.recover(lane, lane.rec, left, log);
      if (done && sameCall(done.tx, call) && done.rc?.status === 1) return done.rc; // a failed or unknown copy: send the call afresh
    }
    this.addr ??= await this.signer.getAddress();
    // never below a nonce this lane saw mined: a node (or a provider's cache) can answer a count one transaction behind
    const nonce = Math.max(await this.signer.getNonce('pending'), lane.mined ?? 0);
    const tx = this.local ? await this.signer.populateTransaction({ ...call, nonce }) : { ...call, nonce }; // fills gas limit, fees, chain id
    const rec = (lane.rec = { what, fn, tx, sent: [], accepted: false, consumedAt: 0 });
    return this.land(lane, rec, left, log);
  }

  // A transaction an earlier send left unmined: its nonce comes first. { rc, tx } if it was mined (rc may be null if the
  // copy that was mined is not one whose hash we know), null if there was nothing left to do.
  async recover(lane, rec, left, log) {
    const count = await this.provider.getTransactionCount(this.addr ??= await this.signer.getAddress(), 'latest');
    if (count > rec.tx.nonce) {
      const rc = await this.minedCopy(rec);
      lane.rec = null;
      lane.mined = Math.max(lane.mined ?? 0, rec.tx.nonce + 1);
      return { rc, tx: rec.tx };
    }
    log({ who: this.name, level: 'error', what: `${rec.what}: nonce ${rec.tx.nonce} was left unmined by an earlier send; sending it again with higher fees before anything else`, fn: rec.fn });
    if (rec.accepted) rec.tx = { ...rec.tx, ...(await this.replacementFees(rec.tx)) };
    const rc = await this.land(lane, rec, left, log);
    return { rc, tx: rec.tx };
  }

  async land(lane, rec, left, log) {
    for (;;) {
      const state = await this.broadcast(lane, rec, log);
      const wait = state === 'retry' ? Math.min(2000, await this.sendWait(left())) : await this.sendWait(left());
      const rc = await this.waitMined(lane, rec, wait);
      if (rc) { if (lane.rec === rec) lane.rec = null; lane.mined = Math.max(lane.mined ?? 0, rec.tx.nonce + 1); return rc; }
      if (left() <= 0) throw new Error(`${rec.what}: no copy of the transaction was mined before its deadline: ${rec.sent.length} sent (nonce ${rec.tx.nonce}, last ${rec.sent.at(-1)}); the next send will take that nonce up again`);
      if (state === 'retry') { log({ who: this.name, level: 'error', what: `${rec.what}: the node could not be reached, trying again`, fn: rec.fn }); continue; }
      log({ who: this.name, level: 'error', what: `${rec.what}: not mined after ${(wait / 1000).toFixed(wait < 10_000 ? 1 : 0)} s; sending it again with the same nonce ${rec.tx.nonce} and higher fees (try ${rec.sent.length + 1})`, fn: rec.fn, lastTx: rec.sent.at(-1) });
      rec.tx = { ...rec.tx, ...(await this.replacementFees(rec.tx)) };
    }
  }

  // Put rec.tx on the network: 'ok' (accepted, or a copy is already there), 'raced' (a copy was mined), 'retry' (no answer).
  async broadcast(lane, rec, log) {
    for (let underpriced = 0; ; underpriced++) {
      try {
        await this.push(rec);
        return 'ok';
      } catch (e) {
        const kind = kindOf(e);
        if (kind === 'known') { rec.accepted = true; return 'ok'; }
        if (kind === 'nonce') return 'raced'; // waitMined finds which copy it was
        if (kind === 'underpriced' && underpriced < MAX_UNDERPRICED_TRIES) {
          log({ who: this.name, level: 'error', what: `${rec.what}: the node refused the copy as underpriced; sending it again with 2x the fees, or the network's current fees if higher`, fn: rec.fn });
          rec.tx = { ...rec.tx, ...(await this.replacementFees(rec.tx, UNDERPRICED_BUMP_PCT)) };
          continue;
        }
        if (kind === 'network') return 'retry';
        if (!rec.accepted && lane.rec === rec) lane.rec = null; // never got in: nothing is left stuck (a refused replacement keeps the old copy's record)
        throw e;
      }
    }
  }

  async push(rec) {
    if (this.local) {
      const signed = await this.signer.signTransaction({ ...rec.tx });
      const hash = Transaction.from(signed).hash;
      if (!rec.sent.includes(hash)) rec.sent.push(hash); // kept before the node answers: a lost reply must not lose the hash
      await this.provider.broadcastTransaction(signed);
    } else {
      const r = await this.signer.sendTransaction({ ...rec.tx });
      if (!rec.sent.includes(r.hash)) rec.sent.push(r.hash);
      rec.tx = { ...rec.tx, gasLimit: r.gasLimit, type: r.type, chainId: r.chainId, ...(r.maxFeePerGas != null ? { maxFeePerGas: r.maxFeePerGas, maxPriorityFeePerGas: r.maxPriorityFeePerGas } : { gasPrice: r.gasPrice }) };
    }
    rec.accepted = true;
  }

  // The receipt of the first copy of rec that was mined, or null.
  async minedCopy(rec) {
    for (const h of [...rec.sent].reverse()) {
      const rc = await this.provider.getTransactionReceipt(h).catch(() => null);
      if (rc) return rc;
    }
    return null;
  }

  // Wait up to waitMs for any copy to be mined (and confirmed); null if none was. Throws if the nonce was used by a
  // transaction that is not one of ours, or if the copy that was mined reverted.
  async waitMined(lane, rec, waitMs) {
    const end = Date.now() + waitMs;
    let mined = null;
    for (;;) {
      if (!mined) mined = await this.minedCopy(rec);
      if (mined) {
        if (mined.status !== 1) {
          if (lane.rec === rec) lane.rec = null;
          throw Object.assign(new Error(`${rec.what}: the transaction reverted (${mined.hash})`), { code: 'CALL_EXCEPTION', receipt: mined });
        }
        if (this.confirmations <= 1 || (await this.provider.getBlockNumber().catch(() => 0)) >= mined.blockNumber + this.confirmations - 1) return mined;
        if (Date.now() > end + 60_000) return mined;
      } else {
        const count = await this.provider.getTransactionCount(this.addr, 'latest').catch(() => 0);
        if (count > rec.tx.nonce) {
          // the nonce is gone: one of our copies was mined (its receipt may take a moment to show on a load-balanced RPC), or someone else's was
          rec.consumedAt ||= Date.now();
          if (Date.now() - rec.consumedAt > 2000 + 3 * this.pollMs) {
            if (lane.rec === rec) lane.rec = null;
            throw new Error(`${rec.what}: nonce ${rec.tx.nonce} was used by a transaction that is not one of ours (${rec.sent.length} copies sent, last ${rec.sent.at(-1)})`);
          }
        } else if (Date.now() >= end) return null;
      }
      await sleep(Math.min(this.pollMs, Math.max(10, end - Date.now() + 10)));
    }
  }

  // Fees for a replacement: the old ones plus pct, or what the network wants now if that is more (a stuck move may be
  // stuck because the base fee jumped, not only because it was cheap).
  async replacementFees(tx, pct = FEE_BUMP_PCT) {
    const fees = bumpFees(tx, pct);
    const now = await this.provider.getFeeData().catch(() => null);
    const big = (a, b) => (b != null && b > a ? b : a);
    if (fees.maxFeePerGas !== undefined) {
      fees.maxFeePerGas = big(fees.maxFeePerGas, now?.maxFeePerGas);
      fees.maxPriorityFeePerGas = big(fees.maxPriorityFeePerGas, now?.maxPriorityFeePerGas);
      if (fees.maxPriorityFeePerGas > fees.maxFeePerGas) fees.maxFeePerGas = fees.maxPriorityFeePerGas;
    } else if (fees.gasPrice !== undefined) fees.gasPrice = big(fees.gasPrice, now?.gasPrice);
    return fees;
  }
}

class Agent {
  // settle(receipt): optional wait after each transaction, for RPCs whose reads can lag a block
  // stream: jobs with more than `above` trace leaves use the streaming engine (src/stream-trace.js)
  // instead of holding the whole trace in memory; its other keys (dir, workers, ...) go to it
  // maxLeaves: jobs with more trace leaves are skipped (logged once), never traced
  // traceTimeoutMs: a streamed trace that runs longer is abandoned
  // retry: { baseMs, maxMs }: backoff between attempts on one job after an error
  // gamePollMs: how often open games are played while a trace is being computed
  // traceGraceMs: how long a move waits for a trace that is being built before it leaves that game for the next poll
  // confirmations: blocks a transaction waits for before it counts (the runner uses 2 on a real chain, review-4 P2-2)
  // sendWaitMs: how long a transaction may stay unmined before it is replaced with a higher-fee copy (default moveTime / 3, at least 10 s, and never more than a third of the time left to a move deadline)
  // sendPollMs: how often a sent transaction is looked for on chain
  constructor({
    oc, signer, name, log = () => {}, circuits = new Map(), settle = null, stream = { above: 2 ** 22 },
    maxLeaves = MAX_LEAVES, traceTimeoutMs = TRACE_TIMEOUT_MS, retry = {}, gamePollMs = 1000, traceGraceMs = 250, confirmations = 1, sendWaitMs = null, sendPollMs = 500,
  }) {
    this.settle = settle;
    this.confirmations = confirmations;
    this.sendWaitMs = sendWaitMs;
    this.stream = stream;
    this.maxLeaves = maxLeaves;
    this.traceTimeoutMs = traceTimeoutMs;
    this.retry = { baseMs: 2000, maxMs: 30_000, ...retry };
    this.gamePollMs = gamePollMs;
    this.traceGraceMs = traceGraceMs;
    this.failures = new Map(); // job key -> { n, next }: errors so far and when to try again
    this.tooBig = new Set(); // job keys skipped for size (logged once)
    this.inflight = new Map(); // trace key -> promise of a trace being computed
    this.dropped = new Set(); // trace keys forgotten while still being built: not cached when they finish
    this.traceErrors = new Map(); // trace key -> why a background trace (traceNow) failed, reported on the next traceNow
    this.warned = new Set(); // `${gameId}:...` game deadlines already logged as at risk
    this.playing = false;
    this.oc = oc.connect(signer);
    this.signer = signer;
    this.name = name;
    this.log = log;
    this.sender = new TxSender({ oc: this.oc, signer, name, log: (e) => this.log(e), confirmations, sendWaitMs, pollMs: sendPollMs });
    this.circuits = circuits;
    this.only = null; // a Set of job ids to restrict this agent to, or null for every job
    this.traces = new Map(); // `${jobId}:${variant}` -> { t, tree, c }
  }

  async now() {
    const b = await this.oc.runner.provider.send('eth_getBlockByNumber', ['latest', false]);
    return Number(b.timestamp);
  }

  async address() {
    return (this._addr ??= (await this.signer.getAddress()).toLowerCase());
  }

  // The contract's forced-error runner, or null for contracts without one.
  async forcedRunner() {
    if (this._runner === undefined) this._runner = await this.oc.forcedRunner().then((a) => a.toLowerCase(), () => null);
    return this._runner;
  }

  // Start (once) the build of a trace; the promise is shared by everyone who wants the same trace.
  #start(job, fault, k, deadline) {
    if (!this.inflight.has(k)) {
      const p = (async () => {
        const c = await loadCircuit(this.oc.runner, job.cpu, job.id, this.circuits);
        const { n } = layout(c, job.beats);
        if (n > this.maxLeaves) throw new TraceTooBig(job.jobId, n, this.maxLeaves);
        return this.buildTrace(c, job, fault, n, deadline ?? Date.now() + this.traceTimeoutMs);
      })()
        .then((r) => { if (this.dropped.delete(k)) r.tree.release?.(); else this.traces.set(k, r); return r; }) // forgotten while it was being built: not kept
        .finally(() => this.inflight.delete(k));
      this.inflight.set(k, p);
    }
    return this.inflight.get(k);
  }

  // The trace of a job (cached). Refuses a job over maxLeaves, and keeps playing open games while it runs.
  async trace(job, fault = -1, { deadline } = {}) {
    const k = `${job.jobId}:${fault}`;
    if (this.traces.has(k)) return this.traces.get(k);
    return this.whilePlaying(this.#start(job, fault, k, deadline));
  }

  // The trace if it is ready, else null, and it is built in the background. For code that runs inside the game loop: a
  // move must never wait for a trace (a restarted agent can need minutes for one, a move is due in moveTime), because
  // the other games' moves would wait with it. A failed background build is thrown here on the next call.
  traceNow(job, fault = -1, { deadline } = {}) {
    const k = `${job.jobId}:${fault}`;
    if (this.traces.has(k)) return this.traces.get(k);
    if (this.traceErrors.has(k)) { const e = this.traceErrors.get(k); this.traceErrors.delete(k); throw e; }
    this.#start(job, fault, k, deadline).catch((e) => this.traceErrors.set(k, e));
    return null;
  }

  // traceNow, after giving a build that is about to finish a moment (graceMs) to do so: a small trace is ready within
  // milliseconds, and answering in this very pass beats waiting for the next poll; a long one is simply not waited for.
  async traceSoon(job, fault = -1, opts) {
    const ready = this.traceNow(job, fault, opts);
    if (ready) return ready;
    let timer;
    await Promise.race([this.inflight.get(`${job.jobId}:${fault}`)?.catch(() => {}), new Promise((r) => { timer = setTimeout(r, this.traceGraceMs); })]);
    clearTimeout(timer);
    return this.traceNow(job, fault, opts);
  }

  // A game whose trace is not ready: say so once, and say it loudly once the deadline is close or gone.
  async lateTrace(game, now, why) {
    const left = Number(game.deadline) - now;
    const mt = await moveTimeOf(this.oc).catch(() => null);
    const risky = left <= 0 || (mt !== null && left < mt / 2);
    const key = `${game.gameId}:${risky ? 'risk' : 'wait'}`;
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.log({ who: this.name, level: risky ? 'error' : 'warn', what: risky ? `${why}: its trace is NOT ready and the move is due in ${Math.max(0, left)} s${left <= 0 ? ' (overdue: the bond is at risk)' : ''}` : `${why}: its trace is not ready yet, tracing in the background; other games are answered meanwhile (move due in ${left} s)` });
  }

  async buildTrace(c, job, fault, n, deadline) {
    const started = Date.now();
    if (this.stream && n > this.stream.above) {
      const { above, ...opts } = this.stream;
      const { streamedTrace } = await import('./stream-trace.js');
      return streamedTrace(c, job, { log: (what) => this.log({ who: this.name, level: 'error', what }), ...opts, fault, deadline });
    }
    // in memory: at most stream.above leaves (4M by default), so the event loop is held only briefly
    await new Promise((r) => setImmediate(r));
    const t = traceJob(c, { state: job.stateBits, inputs: job.inputBits, beats: job.beats, perBeat: job.perBeat, fault });
    return { t, tree: new Tree(t.leaves), c, ms: Date.now() - started };
  }

  // Wait for p, playing open games every gamePollMs meanwhile (not when already inside the games).
  async whilePlaying(p) {
    if (this.playing) return p;
    for (;;) {
      let timer;
      const done = await Promise.race([p.then(() => true, () => true), new Promise((r) => { timer = setTimeout(() => r(false), this.gamePollMs); })]);
      clearTimeout(timer);
      if (done) return p;
      await this.games$();
    }
  }

  // Play open games, logging (not throwing) any error.
  async games$(now) {
    if (this.playing) return;
    this.playing = true;
    try { await this.playGames(now ?? (await this.now())); } catch (e) { this.log({ who: this.name, level: 'error', what: `could not play open games: ${short(e)}` }); } finally { this.playing = false; }
  }

  // Backoff bookkeeping for one job key.
  due(key) { const f = this.failures.get(key); return !f || Date.now() >= f.next; }
  failed(key, e, what) {
    const n = (this.failures.get(key)?.n ?? 0) + 1;
    const wait = Math.min(this.retry.baseMs * 2 ** (n - 1), this.retry.maxMs);
    this.failures.set(key, { n, next: Date.now() + wait });
    this.log({ who: this.name, level: 'error', what: `${what} (attempt ${n}): ${short(e)}; retrying in ${(wait / 1000).toFixed(1)} s`, error: short(e) });
  }
  skipBig(key, e) {
    if (this.tooBig.has(key)) return;
    this.tooBig.add(key);
    this.log({ who: this.name, level: 'error', what: `skips ${e.message}`, leaves: e.n, maxLeaves: e.max });
  }

  // Drop a settled job's traces: a big job's trace and tree take hundreds of MB.
  forget(jobId) {
    this.committed?.delete(Number(jobId));
    for (const [k, v] of this.traces) if (k.startsWith(`${jobId}:`)) { v.tree.release?.(); this.traces.delete(k); }
    for (const k of this.inflight.keys()) if (k.startsWith(`${jobId}:`)) this.dropped.add(k);
  }

  playGames() {}

  // Send a transaction and wait for it (TxSender: replaced with higher fees if not mined in time, until `deadline`, a
  // game's move deadline in chain seconds; with none, moveTime). Returns the receipt and its events.
  send(what, fn, ...args) { return this.sendBy(null, what, fn, ...args); }

  async sendBy(deadline, what, fn, ...args) {
    const over = args.at(-1)?.value !== undefined ? args.pop() : undefined;
    const rc = await this.sender.send({ what, fn, args, over, deadline });
    if (this.settle) await this.settle(rc);
    const events = rc.logs.map((l) => { try { return this.oc.interface.parseLog(l); } catch { return null; } }).filter(Boolean);
    this.log({ who: this.name, what, fn, arg0: String(args[0]), gas: Number(rc.gasUsed), tx: rc.hash, events: events.map((e) => ({ name: e.name, args: plain(e.args) })) });
    return { rc, events };
  }
}

// Overclock.claimCommitment, computed off-chain
const commitmentOf = (i, who, { root, outputs, newState }) => keccak256(AbiCoder.defaultAbiCoder().encode(['uint256', 'address', 'bytes32', 'bytes', 'bytes'], [i, who, root, outputs, newState]));
const sameClaim = (job, c) => job.traceRoot === c.root && job.outputs === c.outputs && job.newState === c.newState;

const plain = (args) => Object.fromEntries(Object.entries(args.toObject()).map(([k, v]) => [k, typeof v === 'bigint' ? v.toString() : v]));

export class Operator extends Agent {
  // lie(job, layout) -> leaf index to corrupt, or -1 to be honest
  constructor(opts) {
    super(opts);
    this.lie = opts.lie ?? (() => -1);
    this.forced = opts.forced ?? (() => null); // (job, layout) -> leaf to corrupt on purpose, or null
    this.salts = new Map(); // jobId -> salt of a forced claim we have not revealed yet (also kept on disk, review-4 P0-1)
    // where forced-claim salts survive a restart; null keeps them in memory only (then a restarted runner
    // never finalizes a forced claim it cannot reveal, see `job`)
    this.saltDir = opts.saltDir === undefined ? process.env.OVERCLOCK_SALT_DIR ?? join(tmpdir(), 'overclock-salts') : opts.saltDir;
    this.forcedDone = new Set(); // jobs already forced once: the next claim is honest
    this.mine = new Map(); // jobId -> fault used
    this.skip = new Set();
    this.closed = new Set(); // games known to be over
    this.lastError = new Map(); // jobId -> the last error handling it (claim_job reports it)
    this.commit = opts.commit ?? true; // commit to each honest claim a block ahead (R-10)
    this.committed = new Map(); // jobId -> { root, outputs, newState } of a claim we committed to
    this.rebuilt = new Set(); // jobs whose commitment we looked for after a restart
    this.demoLiar = !!opts.demoLiar; // lie once on jobs whose poster asked for it (DEMO_LIAR_MARKER); testnets only
    this.demoJobs = new Map(); // jobId -> true when its posting transaction asks for a lying operator
    this.demoLied = new Set(); // jobs we lied on (memory; on chain, claimCount > 0 keeps a restarted operator honest)
    this.demoScan = null; // { from, known, since }: next block to read JobPosted from, jobs known up to, when job `known` first waited
  }

  // Read new JobPosted events and the transactions behind them, to learn which jobs ask for a lie. Returns the first job
  // id not looked at yet: an unclaimed job from there on waits a tick (never more than DEMO_WAIT_MS) instead of being
  // claimed before we know. Jobs posted before this operator started are never lied on.
  async scanDemo() {
    const provider = this.oc.runner?.provider ?? this.signer.provider;
    const latest = await provider.getBlockNumber();
    if (!this.demoScan) {
      this.demoScan = { from: latest + 1, known: Number(await this.oc.jobCount()), since: 0 };
      return this.demoScan.known;
    }
    // re-read the last blocks too: a load-balanced RPC can answer a log query from a node a block behind
    const from = Math.max(0, Math.min(this.demoScan.from, latest) - 5);
    for (let a = from; a <= latest; a += 100) {
      for (const ev of await this.oc.queryFilter(this.oc.filters.JobPosted(), a, Math.min(a + 99, latest))) {
        const id = Number(ev.args.jobId);
        if (!this.demoJobs.has(id)) {
          const tx = await provider.getTransaction(ev.transactionHash);
          this.demoJobs.set(id, isDemoLiarData(tx?.data));
          if (this.demoJobs.get(id)) this.log({ who: this.name, what: `job ${id} asks for a lying operator (demo): it will be claimed once with one wrong gate` });
        }
        if (id + 1 > this.demoScan.known) this.demoScan.known = id + 1;
      }
    }
    this.demoScan.from = latest + 1;
    return this.demoScan.known;
  }

  // The salt of our forced claim on job i: memory first, then the file a previous run wrote.
  saltFile(i) { return this.saltDir && join(this.saltDir, `${this.oc.target.toLowerCase()}-${i}.salt`); }
  saltOf(i) {
    if (this.salts.has(i)) return this.salts.get(i);
    try { const s = readFileSync(this.saltFile(i), 'utf8').trim(); this.salts.set(i, s); return s; } catch { return undefined; }
  }
  // Written (mode 0600) before commitForced: a salt we cannot read back is a lie we cannot take back.
  keepSalt(i, salt) {
    this.salts.set(i, salt);
    if (!this.saltDir) return;
    mkdirSync(this.saltDir, { recursive: true, mode: 0o700 });
    writeFileSync(this.saltFile(i), salt, { mode: 0o600 });
    chmodSync(this.saltFile(i), 0o600);
  }
  dropSalt(i) {
    this.salts.delete(i);
    if (this.saltDir) rmSync(this.saltFile(i), { force: true });
  }

  async tick() {
    const me = await this.address();
    const window = (this._window ??= Number(await this.oc.window()));
    const now = await this.now();
    await this.games$(now); // our open disputes come first: a missed reveal loses the bond
    const nJobs = Number(await this.oc.jobCount());
    let known = Infinity;
    if (this.demoLiar) {
      try { known = await this.scanDemo(); } catch (e) { known = this.demoScan?.known ?? Infinity; this.log({ who: this.name, level: 'error', what: `could not read new jobs' transactions: ${short(e)}` }); }
      if (!this.demoScan || nJobs <= known) { if (this.demoScan) this.demoScan.since = 0; }
      else if (!this.demoScan.since) this.demoScan.since = Date.now();
      else if (Date.now() - this.demoScan.since > DEMO_WAIT_MS) known = Infinity; // never hold an honest job back for long
    }
    for (let i = 0; i < nJobs; i++) {
      if (this.only && !this.only.has(i)) continue;
      if (this.skip.has(i) || !this.due(i)) continue;
      if (i >= known && !this.mine.has(i)) continue; // posted too recently to know whether it asks for a lie
      try {
        await this.job(i, me, window, now);
        this.failures.delete(i);
        this.lastError.delete(i);
      } catch (e) {
        this.lastError.set(i, e);
        if (e instanceof TraceTooBig) { this.skip.add(i); this.skipBig(i, e); } else this.failed(i, e, `could not handle job ${i}`);
      }
    }
  }

  async job(i, me, window, now) {
    const job = await readJob(this.oc, i);
    if (job.finalized) { this.skip.add(i); this.forget(i); return; }
    if (job.claimant === '0x0000000000000000000000000000000000000000') {
      this.dropSalt(i); // a forced claim that was caught needs no reveal
      let fault = this.lie(job, { flat: job.flat, block: job.flat + job.nState });
      if (fault === null) return; // this operator passes on the job
      if (fault < 0 && this.demoLiar && this.demoJobs.get(i) && !this.demoLied.has(i) && (await this.oc.claimCount(i)) === 0n) {
        fault = demoFault(await loadCircuit(this.oc.runner, job.cpu, job.id, this.circuits), job);
        this.demoLied.add(i);
        this.log({ who: this.name, what: `lies on job ${i} on purpose, as its poster asked (demo): flips leaf ${fault}`, leaf: fault });
      }
      if (fault < 0 && !this.forcedDone.has(i) && me === (await this.forcedRunner()) && !(await this.oc.forcedUsed(i))) { // forcedUsed: a restarted runner has forgotten forcedDone
        const leaf = this.forced(job, { flat: job.flat, block: job.flat + job.nState });
        if (leaf !== null && leaf >= 0) {
          const salt = hexlify(randomBytes(32));
          this.keepSalt(i, salt);
          await this.send('commits to a forced error', 'commitForced', i, keccak256(AbiCoder.defaultAbiCoder().encode(['uint256', 'bytes32'], [i, salt])));
          this.forcedDone.add(i);
          fault = leaf;
        }
      }
      const { t, tree, ms } = await this.trace(job, fault);
      this.mine.set(i, fault);
      this.log({ who: this.name, what: fault >= 0 ? `computed ${t.n} leaves and corrupted leaf ${fault}` : `computed ${t.n} leaves`, ms });
      const claim = { root: tree.root, outputs: bytesToHex(pack(t.outputs)), newState: bytesToHex(pack(t.newState)) };
      // R-10 (N-3): an honest claim is committed to first, in an earlier block, so a copy of the claim
      // transaction that gets in first can be taken over
      if (fault < 0 && this.commit && (await this.commitTo(i, me, claim))) this.committed.set(i, claim);
      try {
        await this.send(fault >= 0 ? 'claims a wrong result' : 'claims the result', 'claim', i, claim.root, claim.outputs, claim.newState, { value: await this.oc.bondFor(i) });
      } catch (e) {
        if (await this.takeOver(i, me)) return;
        // lost the race to an identical claim whose commitment is as old as ours or older (F-2): it
        // keeps the job, and there is nothing for us to do
        const now = await readJob(this.oc, i).catch(() => null);
        if (now && sameClaim(now, claim) && now.claimant.toLowerCase() !== me) {
          this.log({ who: this.name, what: `leaves job ${i} to ${now.claimant}, which holds the same claim with an earlier or equal commitment` });
          return;
        }
        throw e;
      }
    } else if (await this.takeOver(i, me, job)) {
      // a copy of our committed claim got in first; it is ours now
    } else if (this.saltOf(i) && job.claimant.toLowerCase() === me && !job.challenged && now >= job.claimedAt + window) {
      // our forced error went unnoticed: own up and get the bond back, then claim honestly
      await this.send('reveals its forced error', 'revealForced', i, this.saltOf(i));
      this.dropSalt(i);
      this.mine.delete(i);
      for (const k of [...this.traces.keys()]) if (k.startsWith(`${i}:`) && k !== `${i}:-1`) this.traces.delete(k);
    } else if (job.claimant.toLowerCase() === me && !job.challenged && now >= job.claimedAt + window && this.demoLiar && (await this.isDemoLie(job))) {
      // a demo lie nobody challenged: we never make it the result ourselves
      if (!this.skip.has(`lie:${i}`)) { this.skip.add(`lie:${i}`); this.log({ who: this.name, what: `leaves its demo lie on job ${i} unfinalized: nobody challenged it` }); }
    } else if (job.claimant.toLowerCase() === me && !job.challenged && now >= job.claimedAt + window) {
      // review-4 P0-1: our claim is a forced (deliberately wrong) one whose salt we no longer have. The contract
      // would let the runner finalize it after one window, which would make the lie the result. Never.
      if (me === (await this.forcedRunner()) && (await this.oc.forcedAt(i)) === (await this.oc.claimCount(i))) {
        this.log({ who: this.name, level: 'error', what: `job ${i} holds our forced claim and its salt is gone: not finalizing it (a watcher can still catch it)` });
        return;
      }
      await this.send('finalizes', 'finalize', i);
      this.skip.add(i);
      this.forget(i);
    }
  }

  // Our claim on this job is a demo lie: we flipped a leaf for it (this run), or, after a restart, it is not the honest trace.
  async isDemoLie(job) {
    const i = Number(job.jobId);
    if (this.mine.has(i)) return this.mine.get(i) >= 0;
    if (!this.demoJobs.get(i) && !this.demoLied.has(i)) return false;
    const { tree } = await this.trace(job, -1);
    return tree.root !== job.traceRoot;
  }

  // Commit to a claim (R-10), once. A commitment that already exists counts: anyone can copy a
  // commitClaim transaction, and the copy stores the same block (I-2). Contracts without commitClaim
  // (v1) are claimed without one. Returns true if the claim is committed.
  async commitTo(i, me, { root, outputs, newState }) {
    const c = commitmentOf(i, me, { root, outputs, newState });
    let at;
    try { at = await this.oc.claimCommits(c); } catch { return false; } // no commitClaim on this contract
    if (at !== 0n) return true;
    try {
      await this.send('commits to its claim', 'commitClaim', c);
    } catch (e) {
      if ((await this.oc.claimCommits(c)) === 0n) throw e;
    }
    return true;
  }

  // Someone else holds a claim identical to the one we committed to: claim it again, which takes it over
  // (the copier gets its bond back). The contract lets only a strictly earlier commitment take over
  // (F-2), so we try only when ours is older than the claim and than the claimant's own commitment,
  // and at most once per job. Returns true if we did.
  async takeOver(i, me, job) {
    job ??= await readJob(this.oc, i);
    if (job.finalized || job.claimant === '0x0000000000000000000000000000000000000000' || job.claimant.toLowerCase() === me) return false;
    let mine = this.committed.get(i);
    if (!mine) {
      // a restarted operator forgets its commitments: one to exactly this claim under our address
      // counts only once our own trace gives the same result (anyone can store any commitment hash)
      if (this.rebuilt.has(i) || !this.commit) return false;
      this.rebuilt.add(i);
      const c = { root: job.traceRoot, outputs: job.outputs, newState: job.newState };
      let at = 0n;
      try { at = await this.oc.claimCommits(commitmentOf(i, me, c)); } catch { return false; }
      if (at === 0n) return false;
      const { t, tree } = await this.trace(job, -1);
      mine = { root: tree.root, outputs: bytesToHex(pack(t.outputs)), newState: bytesToHex(pack(t.newState)) };
      if (!sameClaim(job, mine)) return false;
    }
    if (!sameClaim(job, mine)) return false;
    this.committed.delete(i); // one try: a refused or successful takeover is not repeated
    const [ours, theirs, claimBlock] = await Promise.all([
      this.oc.claimCommits(commitmentOf(i, me, mine)),
      this.oc.claimCommits(commitmentOf(i, job.claimant, mine)),
      this.oc.jobs(i).then((j) => j.claimBlock),
    ]);
    if (ours === 0n || ours >= claimBlock || (theirs !== 0n && ours >= theirs)) return false;
    await this.send('takes over a copy of its claim', 'claim', i, mine.root, mine.outputs, mine.newState, { value: await this.oc.bondFor(i) });
    return true;
  }

  // Answer every open game on our claims, the soonest deadline first, and close the games whose
  // challenger stopped playing: until someone calls timeout, the game holds our claim open (no finalize)
  // and its bond and the job's fee stay locked. Nobody else has a reason to call it (off-chain review).
  async playGames(now) {
    const me = await this.address();
    now ??= await this.now();
    const nGames = Number(await this.oc.gameCount());
    const open = [];
    const live = new Set(); // jobs with a game still open
    const ended = new Set(); // jobs a game closed on, whose traces may go
    for (let g = 0; g < nGames; g++) {
      if (this.closed.has(g)) continue;
      try {
        const game = await readGame(this.oc, g);
        if (game.level === CLOSED) { this.closed.add(g); ended.add(Number(game.jobId)); continue; }
        const j = Number(game.jobId);
        live.add(j);
        const due = game.turn === Turn.Claimant || ((game.turn === Turn.Challenger || game.turn === Turn.Leaf) && now > game.deadline);
        if (due && (this.mine.has(j) || !this.only || this.only.has(j))) open.push(game);
      } catch (e) { this.log({ who: this.name, level: 'error', what: `could not read game ${g}: ${short(e)}` }); }
    }
    open.sort((a, b) => a.deadline - b.deadline);
    for (const game of open) {
      const g = Number(game.gameId);
      const j = Number(game.jobId);
      try {
        // (a forced error that gets caught needs no reveal: the contract refunds the runner)
        const job = await readJob(this.oc, game.jobId);
        if (job.claimant.toLowerCase() !== me) continue;
        if (await isStale(this.oc, g, game.jobId)) continue; // a game against an earlier claim of ours
        if (game.turn !== Turn.Claimant) {
          await this.send(`wins game ${g} on time: the challenger stopped playing`, 'timeout', g);
          this.closed.add(g);
          ended.add(j);
          continue;
        }
        if (!this.mine.has(j)) {
          // a claim of ours this process does not remember: it restarted, or the claim's receipt was lost
          // (chaos tests). Answer for it when it is the honest claim, which we can recompute; else the bond
          // would be lost on timeout.
          // The trace may take minutes and a move is due in moveTime: build it in the background and answer the
          // games whose trace is ready; this one is tried again on the next poll (traceNow).
          const own = await this.traceSoon(job, -1);
          if (!own) { await this.lateTrace(game, now, `cannot answer game ${g} on its claim on job ${j} yet`); continue; }
          if (own.tree.root !== job.traceRoot) continue;
          this.mine.set(j, -1);
          this.log({ who: this.name, what: `answers game ${g} on its claim on job ${j}, from before a restart` });
        }
        const ready = await this.traceSoon(job, this.mine.get(j));
        if (!ready) { await this.lateTrace(game, now, `cannot answer game ${g} on job ${j} yet`); continue; }
        const { tree } = ready;
        await this.sendBy(game.deadline, `reveals level ${game.level}`, 'reveal16', g, revealNodes(tree, game.level, game.index));
      } catch (e) {
        this.log({ who: this.name, level: 'error', what: `could not answer game ${g} (deadline ${game.deadline}): ${short(e)}` });
      }
    }
    for (const j of ended) if (!live.has(j)) await this.dropTraces(j, me, now).catch(() => {});
  }

  // A game on job j closed: its trace is of no use unless our claim still stands and can be challenged again.
  async dropTraces(j, me, now) {
    const job = await readJob(this.oc, j);
    const window = (this._window ??= Number(await this.oc.window()));
    if (!job.finalized && job.claimant.toLowerCase() === me && now < job.claimedAt + window) return;
    this.forget(j);
  }
}

export class Challenger extends Agent {
  constructor(opts) {
    super(opts);
    this.checked = new Set(); // `${jobId}:${traceRoot}:${claimedAt}`: found correct, or our challenge has landed
    this.games = new Map(); // gameId -> Bisector
    this.unadopted = new Map(); // gameId -> jobId: games of ours found after a restart whose trace is still being built (null: its job is not known)
    this.adoptFailed = false; // the last look for games of ours failed: we cannot tell which claims we already play
  }

  async tick() {
    const window = (this._window ??= Number(await this.oc.window()));
    const now = await this.now();
    await this.games$(now); // open disputes first: they have the nearest deadlines
    if (this.playing$(-1)) this.log({ who: this.name, level: 'error', what: 'cannot tell which claims it already plays (a game of its own could not be read): checking no claim this tick, so none is challenged twice' });
    const nJobs = Number(await this.oc.jobCount());
    const claims = [];
    for (let i = 0; i < nJobs; i++) {
      if (this.only && !this.only.has(i)) continue;
      let job;
      try { job = await readJob(this.oc, i); } catch (e) { this.log({ who: this.name, level: 'error', what: `could not read job ${i}: ${short(e)}` }); continue; }
      // other games on the claim don't matter: each is decided on its own, so a cheat's
      // accomplice challenging first can't keep this watcher out
      if (job.finalized || job.claimant === '0x0000000000000000000000000000000000000000') continue;
      if (now >= job.claimedAt + window) continue;
      if (this.playing$(i)) continue; // already playing this claim (or about to: its game's trace is still being built, or we cannot tell)
      const key = `${i}:${job.traceRoot}:${job.claimedAt}`;
      if (this.checked.has(key) || this.tooBig.has(key) || !this.due(key)) continue;
      claims.push({ i, job, key });
    }
    claims.sort((a, b) => a.job.claimedAt - b.job.claimedAt); // the soonest window end first
    for (const { i, job, key } of claims) {
      try {
        await this.check(i, job, key, now, window);
        this.failures.delete(key);
      } catch (e) {
        if (e instanceof TraceTooBig) { this.skipBig(key, e); continue; }
        const left = job.claimedAt + window - (await this.now().catch(() => now));
        this.failed(key, e, `COULD NOT CHECK job ${i}, whose claim can be challenged for another ${Math.max(0, left)} s`);
      }
    }
  }

  // Whether we already play a game on job i. When a game of ours could not be read (a restarted watcher: it is stored with
  // job null) or the look for games failed, we cannot tell: answer yes, so no claim is challenged (and its bond paid) a second time.
  playing$(i) {
    if (this.adoptFailed || [...this.unadopted.values()].includes(null)) return true;
    return [...this.games.values()].some((b) => b.jobId === i) || [...this.unadopted.values()].includes(i);
  }

  // A game of ours is over: drop it, and the traces of its job unless we still play another game on it.
  endGame(g, jobId) {
    this.games.delete(g);
    if (!this.playing$(Number(jobId))) this.forget(Number(jobId));
  }

  // Re-run one claim; challenge it if it is wrong. Marks it checked only when that is settled.
  async check(i, job, key, now, window) {
    const left = Math.max(0, job.claimedAt + window - now) * 1000;
    const { t, tree, c } = await this.trace(job, -1, { deadline: Date.now() + Math.min(this.traceTimeoutMs, left) });
    if (tree.root !== job.traceRoot) {
      if (this.playing$(i)) return; // a game of ours on this claim was taken over while the trace ran: no second bond
      this.log({ who: this.name, what: `re-ran job ${i}: trace root differs, challenging` });
      const { events } = await this.send('challenges', 'challenge', i, { value: await this.oc.bondFor(i) });
      this.checked.add(key);
      const gameId = events.find((e) => e.name === 'Challenged').args.gameId;
      const bis = new Bisector(tree);
      bis.jobId = i;
      this.games.set(Number(gameId), bis);
      return;
    }
    const claimed = [...unpack(hexToBytes(job.outputs), job.nOut), ...unpack(hexToBytes(job.newState), job.nState)];
    const honest = [...t.outputs, ...t.newState];
    const k = honest.findIndex((v, idx) => v !== claimed[idx]);
    if (k < 0) {
      this.log({ who: this.name, what: `re-ran job ${i}: claim is correct` });
      this.checked.add(key);
      this.forget(i);
      return;
    }
    const pos = resultPos(c, job.beats, k);
    this.log({ who: this.name, what: `re-ran job ${i}: trace is right but result bit ${k} is not` });
    await this.send('disputes the result', 'disputeOutput', i, k, [{ pos, bit: t.leaves[pos], siblings: tree.proof(pos) }], { value: await this.oc.bondFor(i) });
    this.checked.add(key);
  }

  // Games of ours this process does not know (opened before a restart, or a challenge whose receipt was
  // lost): play them too, or their bonds are lost on timeout (chaos tests). The claimant's earlier reveals
  // are replayed from Revealed16 so the leaf proof can be built. Scans each game once.
  async adopt(me) {
    const n = Number(await this.oc.gameCount());
    const todo = [...this.unadopted.keys()];
    for (let g = this.scanned ?? 0; g < n; g++) { todo.push(g); this.scanned = g + 1; }
    for (const g of todo) {
      if (this.games.has(g)) { this.unadopted.delete(g); continue; }
      try {
        await this.adoptGame(g, me); // sets this.unadopted when its trace is not ready, so the claim is not challenged again meanwhile
      } catch (e) {
        if (!this.unadopted.has(g)) this.unadopted.set(g, null);
        this.log({ who: this.name, level: 'error', what: `could not take over game ${g}: ${short(e)}` });
      }
    }
  }

  // Take game g over if it is ours: it is in this.games, or (trace not ready) in this.unadopted, or neither (not ours).
  async adoptGame(g, me) {
    const game = await readGame(this.oc, g);
    const j = Number(game.jobId);
    if (game.level === CLOSED || game.challenger.toLowerCase() !== me || (this.only && !this.only.has(j))) { this.unadopted.delete(g); return; }
    this.unadopted.set(g, j);
    const ready = await this.traceSoon(await readJob(this.oc, game.jobId), -1);
    if (!ready) { await this.lateTrace(game, await this.now(), `cannot play its game ${g} on job ${j} yet`); return; }
    const bis = new Bisector(ready.tree);
    bis.jobId = j;
    // a game lasts at most two moves per level plus one (16-way levels of a 2^64-leaf tree are 16), each at
    // most moveTime long: look no further back
    const moveTime = await moveTimeOf(this.oc);
    const provider = this.oc.runner?.provider ?? this.oc.runner;
    const from = await blockAt(provider, game.deadline - 34 * moveTime);
    for (const e of await queryLogs(this.oc, this.oc.filters.Revealed16(g), from)) bis.choose(Number(e.args.level), Number(e.args.index), [...e.args.nodes]);
    this.games.set(g, bis);
    this.unadopted.delete(g);
    this.log({ who: this.name, what: `plays its game ${g} on job ${j}, opened before a restart or with a lost receipt` });
  }

  // Our open games, the soonest deadline first; each on its own, so one failure doesn't stop the rest.
  async playGames(now) {
    const me = await this.address();
    this.adoptFailed = false;
    try { await this.adopt(me); } catch (e) { this.adoptFailed = true; this.log({ who: this.name, level: 'error', what: `could not look for games of ours: ${short(e)}; no claim is checked until it works` }); }
    const open = [];
    for (const [g, bis] of this.games) {
      try {
        const game = await readGame(this.oc, g);
        if (game.level === CLOSED) { this.endGame(g, game.jobId); continue; }
        if (game.challenger.toLowerCase() !== me) continue;
        open.push({ g, bis, game });
      } catch (e) { this.log({ who: this.name, level: 'error', what: `could not read game ${g}: ${short(e)}` }); }
    }
    open.sort((a, b) => a.game.deadline - b.game.deadline);
    for (const { g, bis, game } of open) {
      try {
        await this.move(g, bis, game, now);
      } catch (e) {
        this.log({ who: this.name, level: 'error', what: `could not move in game ${g} (deadline ${game.deadline}): ${short(e)}` });
      }
    }
  }

  async move(g, bis, game, now) {
    if (await isStale(this.oc, g, game.jobId)) {
      // another watcher already overturned this claim
      await this.send('takes its bond back from a game on an overturned claim', 'timeout', g);
      this.endGame(g, game.jobId);
    } else if (game.turn === Turn.Challenger) {
      // pending() and games() can come from different nodes of a load-balanced RPC: a lagging one returns
      // the nodes of an earlier reveal (or none), and picking from them sends the game down a branch where
      // the claimant is right, losing the bond (chaos tests). Pick only from nodes that make the game's node.
      const nodes = [...(await this.oc.pending(g))];
      if (foldNodes(nodes) !== game.node) throw new Error(`the revealed nodes read for game ${g} do not hash to its node (a lagging RPC node?); trying again next tick`);
      const which = bis.choose(game.level, game.index, nodes);
      await this.sendBy(game.deadline, `picks node ${which} at level ${game.level}`, 'pick16', g, which);
    } else if (game.turn === Turn.Leaf) {
      const job = await readJob(this.oc, game.jobId);
      const ready = await this.traceSoon(job);
      if (!ready) { await this.lateTrace(game, now, `cannot prove the wrong step of game ${g} yet`); return; } // the trace is built in the background; the other games go on
      const { t, c } = ready;
      const q = game.index;
      const deps = q < t.n ? depsOf(c, q, job.beats).map((pos) => ({ pos, bit: t.leaves[pos], siblings: bis.siblings(pos, q) })) : [];
      this.log({ who: this.name, what: `narrowed the dispute to leaf ${q}`, leaf: q, deps: deps.length });
      const { events } = await this.sendBy(game.deadline, 'proves the wrong step', 'resolveLeaf', g, deps);
      const fc = events.find((e) => e.name === 'ForcedCaught');
      if (fc) this.log({ who: this.name, what: `caught a forced error on job ${fc.args.jobId} and earned a jackpot of ${fc.args.jackpot}`, jackpot: fc.args.jackpot.toString() });
      this.endGame(g, game.jobId);
    } else if (game.turn === Turn.Claimant && now > game.deadline) {
      await this.send('claims a timeout', 'timeout', g);
      this.endGame(g, game.jobId);
    }
  }
}

// Keeper for an Overclock World (contracts/World.sol): advances it whenever its epoch has finalized, or
// when cells are waiting and nothing is running. The world pays the keeper a tip for each epoch it posts.
export class WorldKeeper {
  constructor({ world, oc, signer, name = 'keeper', log = () => {}, settle = null }) {
    this.world = world.connect(signer);
    this.oc = oc;
    this.name = name;
    this.log = log;
    this.settle = settle;
  }

  async tick() {
    const running = await this.world.running();
    if (running === 0n) {
      if ((await this.world.alive()) === 0n && (await this.world.pendingAlive()) === 0n) return;
    } else if (!(await this.oc.jobs(running - 1n)).finalized) return;
    const rc = await (await this.world.advance()).wait();
    if (this.settle) await this.settle(rc);
    const ev = rc.logs.map((l) => { try { return this.world.interface.parseLog(l); } catch { return null; } }).filter(Boolean);
    const what = ev.map((e) => (e.name === 'EpochStarted' ? `started epoch ${e.args.epoch} as job ${e.args.jobId}` : e.name === 'EpochEnded' ? `ended epoch ${e.args.epoch}: red ${e.args.red}, blue ${e.args.blue}` : e.name === 'SeasonEnded' ? `ended season ${e.args.season}` : e.name)).join('; ');
    this.log({ who: this.name, what: what || 'advanced the world', gas: Number(rc.gasUsed), tx: rc.hash });
  }
}
