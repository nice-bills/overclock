// Who owns which TapeOut circuit: the scan behind find_my_circuits, plus a committed snapshot that makes it fast.
//
// Finding a wallet's circuits means asking ownerOf for every id of a processor. FabX's miner processor has
// ~7,000 and a public RPC answers one call in 1-2 s, so the plain scan took 47-57 s. Two things shorten it
// without changing what it returns:
//   * balanceOf(owner) says how many circuits the wallet holds: 0 ends the lookup in one call, and a scan
//     stops once it has found that many.
//   * docs/owners-<chainId>.json (node scripts/owner-index.js) lists who owned what at some block. Its ids for
//     the wallet, plus every id minted since, are checked with one Multicall3 call. When that finds exactly
//     balanceOf(owner) circuits the answer is complete (ERC-721 balances count every id a wallet holds), however
//     old the snapshot; otherwise (a circuit moved to the wallet after the snapshot) the full scan runs.
import { Contract } from 'ethers';

export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
const AGGREGATE3_ABI = ['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])'];
const OWNER_ABI = ['function nextId() view returns (uint256)', 'function ownerOf(uint256 id) view returns (address)', 'function balanceOf(address owner) view returns (uint256)'];
const OWNER_OF = '0x6352211e';
const CHUNK = 400;

// concurrency: calls in flight at once across every scan of this scanner (a public RPC drops requests when flooded)
export function ownerScanner(provider, { concurrency = 8 } = {}) {
  const slots = { busy: 0, queue: [] };
  const withSlot = async (fn) => {
    if (slots.busy >= concurrency) await new Promise((r) => slots.queue.push(r));
    slots.busy++;
    try { return await fn(); } finally { slots.busy--; slots.queue.shift()?.(); }
  };
  let multicall;
  const hasMulticall = () => (multicall ??= provider.getCode(MULTICALL3).then((c) => c !== '0x', (e) => { multicall = undefined; throw e; }));
  const mc = new Contract(MULTICALL3, AGGREGATE3_ABI, provider);

  // lowercase owner (or null) of each id, in order
  async function ownersOf(processor, ids) {
    const c = new Contract(processor, OWNER_ABI, provider);
    const multi = await hasMulticall();
    const size = multi ? CHUNK : 50;
    const out = new Array(ids.length).fill(null);
    const jobs = [];
    for (let i = 0; i < ids.length; i += size) jobs.push(i);
    await Promise.all(jobs.map((i) => withSlot(async () => {
      const chunk = ids.slice(i, i + size);
      if (multi) {
        const res = await mc.aggregate3.staticCall(chunk.map((id) => ({ target: processor, allowFailure: true, callData: OWNER_OF + BigInt(id).toString(16).padStart(64, '0') })));
        chunk.forEach((_, k) => { if (res[k][0] && res[k][1].length === 66) out[i + k] = `0x${res[k][1].slice(26)}`.toLowerCase(); });
      } else {
        const res = await Promise.all(chunk.map((id) => c.ownerOf(id).catch(() => null)));
        res.forEach((o, k) => { out[i + k] = o?.toLowerCase() ?? null; });
      }
    })));
    return out;
  }

  // the ids `owner` holds in `processor`, ascending. index: that processor's entry of the snapshot, if any.
  async function ownedBy(processor, owner, index) {
    const c = new Contract(processor, OWNER_ABI, provider);
    // TapeOut's nextId is the id the next tapeout gets (ids 1..nextId-1); the local stand-in's is the last id. Reading one past the end just finds no owner.
    const [last, balance] = await Promise.all([c.nextId().then(Number), c.balanceOf(owner).then(Number, () => null), hasMulticall()]);
    if (balance === 0) return [];
    const want = owner.toLowerCase();
    if (index && balance !== null && last >= index.scanned) {
      const ids = [...new Set([...(index.owners[want] ?? []), ...Array.from({ length: last - index.scanned }, (_, i) => index.scanned + 1 + i)])].sort((a, b) => a - b);
      const now = await ownersOf(processor, ids);
      const mine = ids.filter((_, k) => now[k] === want);
      if (mine.length === balance) return mine;
    }
    // the full scan, in order of id, in waves; stops when it has found balance circuits
    const mine = [];
    const WAVE = concurrency * CHUNK;
    for (let from = 1; from <= last && !(balance !== null && mine.length >= balance); from += WAVE) {
      const ids = Array.from({ length: Math.min(WAVE, last - from + 1) }, (_, i) => from + i);
      const now = await ownersOf(processor, ids);
      ids.forEach((id, k) => { if (now[k] === want) mine.push(id); });
    }
    return mine;
  }

  // everything: { scanned, owners: { address: [ids] } } for a snapshot
  async function snapshot(processor) {
    const last = Number(await new Contract(processor, OWNER_ABI, provider).nextId());
    const ids = Array.from({ length: last }, (_, i) => i + 1);
    const now = await ownersOf(processor, ids);
    const owners = {};
    ids.forEach((id, k) => { if (now[k]) (owners[now[k]] ??= []).push(id); });
    return { scanned: last, owners };
  }
  return { ownersOf, ownedBy, snapshot };
}
