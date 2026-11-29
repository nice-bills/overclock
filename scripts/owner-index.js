// Snapshot who owns which circuit, for the processors find_my_circuits searches by default, into
// docs/owners-<chainId>.json. find_my_circuits uses it to answer in a few calls instead of scanning ~7,000 ids
// (src/owners.js explains why a stale snapshot cannot change an answer). Read-only.
//
//   node scripts/owner-index.js [--rpc https://rpc.xlayer.tech] [--processors 0x..,0x..] [--out docs/owners-196.json]
import { JsonRpcProvider } from 'ethers';
import { writeFileSync } from 'node:fs';
import { ownerScanner } from '../src/owners.js';
import { MACHINES } from '../src/mcp.js';
import { MINER_PROCESSOR, MAINNET_CHAIN_ID } from '../src/certify.js';
import { XLAYER } from '../src/tapeout.js';

const opt = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const provider = new JsonRpcProvider(opt('rpc', process.env.RPC_URL ?? XLAYER.rpc), undefined, { batchMaxCount: 1 });
const chainId = Number((await provider.getNetwork()).chainId);
const list = opt('processors')?.split(',') ?? [...Object.values(MACHINES).map((m) => m.processor), ...(chainId === MAINNET_CHAIN_ID ? [MINER_PROCESSOR] : [])];
const processors = {};
const scanner = ownerScanner(provider);
for (const p of [...new Set(list.map((x) => x.toLowerCase()))]) {
  if ((await provider.getCode(p)) === '0x') { console.log(`${p}: no contract here, skipped`); continue; }
  processors[p] = await scanner.snapshot(p);
  console.log(`${p}: ${processors[p].scanned} ids, ${Object.keys(processors[p].owners).length} owners`);
}
const out = opt('out', `docs/owners-${chainId}.json`);
writeFileSync(out, JSON.stringify({ chainId, block: await provider.getBlockNumber(), at: new Date().toISOString(), processors }) + '\n');
console.log(`wrote ${out}`);
