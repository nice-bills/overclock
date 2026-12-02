// Reading circuits from a processor contract, and the Overclock ABI helpers shared by the bots.

import { Contract } from 'ethers';
import { readFileSync } from 'node:fs';
import { decode, load, hexToBytes, unpack, REF } from './tap02.js';

export const CIRCUITS_ABI = [
  'function netlist(uint256 id) view returns (bytes)',
  'function circuitInfo(uint256 id) view returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount)',
];

export const artifact = (name) => JSON.parse(readFileSync(new URL(`../build/${name}.json`, import.meta.url)));

// Fetch (cpu, id) and every circuit it REFs, then load it with the TAP-02 evaluator.
export async function loadCircuit(runner, cpu, id, cache = new Map()) {
  const key = (a, i) => `${a.toLowerCase()}:${BigInt(i)}`;
  const raw = new Map();
  const fetch = async (a, i) => {
    const k = key(a, i);
    if (raw.has(k) || cache.has(k)) return;
    const p = new Contract(a, CIRCUITS_ABI, runner);
    const [nl, info] = await Promise.all([p.netlist(i), p.circuitInfo(i)]);
    const bytes = hexToBytes(nl);
    raw.set(k, { bytes, nIn: Number(info.nIn), nOut: Number(info.nOut) });
    for (const e of decode(bytes, Number(info.nIn))) if (e.op === REF) await fetch(e.cpu, e.id);
  };
  await fetch(cpu, id);
  const resolve = (a, i) => {
    const k = key(a, i);
    if (cache.has(k)) return cache.get(k);
    const r = raw.get(k);
    if (!r) return null;
    const c = load(r.bytes, r.nIn, r.nOut, resolve);
    cache.set(k, c);
    return c;
  };
  return resolve(cpu, id);
}

// Overclock.jobs(i) as plain JS, with the job's inputs and state unpacked to bits.
export async function readJob(oc, jobId) {
  const j = await oc.jobs(jobId);
  const job = {
    jobId: BigInt(jobId),
    cpu: j.cpu,
    id: j.id,
    beats: Number(j.beats),
    perBeat: j.perBeat,
    nIn: Number(j.nIn),
    nOut: Number(j.nOut),
    nState: Number(j.nState),
    flat: Number(j.flat),
    fee: j.fee,
    claimant: j.claimant,
    traceRoot: j.traceRoot,
    outputs: j.outputs,
    newState: j.newState,
    claimedAt: Number(j.claimedAt),
    openGames: Number(j.openGames),
    challenged: Number(j.openGames) > 0,
    finalized: j.finalized,
  };
  job.inputBits = unpack(hexToBytes(j.inputs), job.perBeat ? job.beats * job.nIn : job.nIn);
  job.stateBits = unpack(hexToBytes(j.state), job.nState);
  return job;
}

export async function readGame(oc, gameId) {
  const g = await oc.games(gameId);
  return { gameId: BigInt(gameId), jobId: g.jobId, challenger: g.challenger, level: Number(g.level), index: Number(g.index), node: g.node, turn: Number(g.turn), deadline: Number(g.deadline) };
}

// Whether a game's claim was already overturned by another game, so the game only refunds.
// Contracts from before parallel challenges have no claim counter: their games are never stale.
export async function isStale(oc, gameId, jobId) {
  try {
    return (await oc.gameClaim(gameId)) !== (await oc.claimCount(jobId));
  } catch {
    return false;
  }
}

export const Turn = { Claimant: 0, Challenger: 1, Leaf: 2, Done: 3 };
export const CLOSED = 255;

// settle(receipt) for the agents: wait until `provider` itself has seen the receipt's block. X Layer's public
// RPC is load-balanced, so a read right after a send can land on a node a block behind (off-chain review L-1).
export const waitForBlock = (provider, every = 1000) => async (rc) => {
  while ((await provider.getBlockNumber()) < rc.blockNumber) await new Promise((r) => setTimeout(r, every));
};

// The deadline each move of a dispute game has (Overclock.moveTime), in seconds. A contract deployed
// before the split has no moveTime(): there a move had a whole `window`, so that is the fallback. Only an
// absent getter falls back (not a network error, which would hide a short deadline behind a long one).
const moveTimes = new WeakMap();
export async function moveTimeOf(oc) {
  if (!moveTimes.has(oc)) moveTimes.set(oc, (async () => {
    if (typeof oc.moveTime !== 'function') return Number(await oc.window());
    try {
      return Number(await oc.moveTime());
    } catch (e) {
      if (e?.code !== 'CALL_EXCEPTION' && e?.code !== 'BAD_DATA') throw e;
      return Number(await oc.window());
    }
  })().catch((e) => { moveTimes.delete(oc); throw e; }));
  return moveTimes.get(oc);
}

// Can `who` cancel job `jobId` now (Overclock.cancel, R-7)? { ok, reason, from }: `from` is the unix time
// from which the poster may take the fee back (CANCEL_WINDOWS windows after the job last became open).
export async function cancelStatus(oc, jobId, who) {
  const [j, cancelled, opened, windows, window, block] = await Promise.all([
    oc.jobs(jobId), oc.cancelled(jobId), oc.openedAt(jobId), oc.CANCEL_WINDOWS(), oc.window(), oc.runner.provider.getBlock('latest'),
  ]);
  const from = Number(opened + windows * window);
  const no = (reason) => ({ ok: false, reason, from });
  if (cancelled) return no(`job ${jobId} is already cancelled`);
  if (j.finalized) return no(`job ${jobId} is finalized`);
  if (j.claimant !== '0x0000000000000000000000000000000000000000') return no(`job ${jobId} is claimed by ${j.claimant}; only an unclaimed job can be cancelled`);
  if (who && j.poster.toLowerCase() !== who.toLowerCase()) return no(`only the poster ${j.poster} can cancel job ${jobId}`);
  if (block.timestamp < from) return no(`job ${jobId} can be cancelled from ${new Date(from * 1000).toISOString()} (${windows} challenge windows after it was last open), ${from - block.timestamp} s from now`);
  return { ok: true, from, fee: j.fee };
}

// X Layer's public RPCs answer eth_getLogs over at most 100 blocks ("block range greater than 100 max").
// Ask for the whole range first (local chains, generous nodes); when the node refuses the range, walk it
// in chunks. Callers pass a sensible fromBlock: from block 0 on a live chain that is millions of calls.
export const LOG_CHUNK = 100;
export async function queryLogs(contract, filter, fromBlock = 0, toBlock = 'latest') {
  try {
    return await contract.queryFilter(filter, fromBlock, toBlock);
  } catch (e) {
    if (!/block range|range .*max|too many blocks|limit exceeded/i.test(`${e?.message} ${e?.error?.message ?? ''}`)) throw e;
  }
  const provider = contract.runner?.provider ?? contract.runner;
  const to = toBlock === 'latest' ? await provider.getBlockNumber() : Number(toBlock);
  const out = [];
  for (let a = Number(fromBlock); a <= to; a += LOG_CHUNK) out.push(...await contract.queryFilter(filter, a, Math.min(a + LOG_CHUNK - 1, to)));
  return out;
}

// The first block at or after a unix time (binary search over block timestamps).
export async function blockAt(provider, ts) {
  let lo = 0, hi = await provider.getBlockNumber();
  if (Number((await provider.getBlock(hi)).timestamp) < ts) return hi;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (Number((await provider.getBlock(mid)).timestamp) < ts) lo = mid + 1; else hi = mid;
  }
  return lo;
}
