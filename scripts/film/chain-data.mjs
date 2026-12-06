// Read what the chain cards show, live over public RPC (no keys, read-only): the testnet transaction that proved step
// 777,777 of 1,644,000 wrong, and Overclock v2, the Certificates registry and Overclock v1 on X Layer mainnet.
//   node scripts/film/chain-data.mjs   → prints the JSON the cards get
import { JsonRpcProvider, Contract, Interface, formatEther } from 'ethers';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.mjs';
import { artifact } from '../../src/chain.js';

const MAIN = 'https://rpc.xlayer.tech', TEST = 'https://testrpc.xlayer.tech';
const D196 = JSON.parse(readFileSync(join(ROOT, 'deployments/196.json'), 'utf8'));
export const PROOF_777 = '0xf6ae8766fb1e2de06216944a6489ff5be9f11777337d4e009fa79e0699ddf14c';
const FABX = '0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6';
const fmt = (n) => Number(n).toLocaleString('en-US');
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export async function testnetProof() {
  const p = new JsonRpcProvider(TEST, 1952, { staticNetwork: true });
  const oc = new Interface(artifact('Overclock').abi);
  const [tx, r, head] = await Promise.all([p.getTransaction(PROOF_777), p.getTransactionReceipt(PROOF_777), p.getBlockNumber()]);
  const call = oc.parseTransaction(tx);
  const leaf = 777_777; // the step the liar corrupted (`overclock operator --lie-at 777777`, docs/testnet-run.md); this tx proves it
  const ev = r.logs.map((l) => { try { return oc.parseLog(l); } catch { return null; } }).find((e) => e?.name === 'Resolved');
  const block = await p.getBlock(r.blockNumber);
  const total = 1_644_000;
  return {
    title: 'One wrong step in 1,644,000',
    source: [`read from X Layer testnet RPC`, `chain 1952 · head block ${fmt(head)}`],
    stagger: [300, 2200, 4400],
    rows: [
      { k: 'The job', ks: '4-bit CPU · 1,000 beats', v: `${fmt(total)} steps`, vs: `Overclock v2 testnet ${short(tx.to)}` },
      { k: 'The liar’s wrong step', ks: 'found by narrowing 16 ways a round', v: `<span class="bad">step ${fmt(leaf)}</span> of ${fmt(total)}`, bar: (leaf / total).toFixed(4) },
      { k: 'Checked on-chain', ks: `${call.name} · block ${fmt(r.blockNumber)}`, v: `<span class="ok">${ev ? `Resolved: “${ev.args.reason}”` : 'status ' + r.status}</span>`, vs: `${fmt(r.gasUsed)} gas · ${new Date(block.timestamp * 1000).toISOString().slice(0, 10)} · tx ${PROOF_777.slice(0, 10)}…${PROOF_777.slice(-6)}` },
    ],
    leaf, gas: Number(r.gasUsed),
  };
}

// Count the verdicts on the mainnet registry from its Attested events (one per filing; unique by attester, processor, id).
export async function certCount(p = new JsonRpcProvider(MAIN, 196, { staticNetwork: true, batchMaxCount: 1 })) {
  const I = new Interface(artifact('Certificates').abi), topic = I.getEvent('Attested').topicHash;
  const head = await p.getBlockNumber(), ids = new Set();
  const from = [];
  for (let a = D196.certificates.block; a <= head; a += 100) from.push(a); // the public RPC serves 100 blocks a call
  for (let i = 0; i < from.length; i += 12) {
    const got = await Promise.all(from.slice(i, i + 12).map((a) => p.getLogs({ address: D196.certificates.address, topics: [topic], fromBlock: a, toBlock: Math.min(head, a + 99) })));
    for (const l of got.flat()) { const e = I.parseLog(l); ids.add(`${e.args[0]}:${e.args[1]}:${e.args[2]}`.toLowerCase()); }
  }
  return ids.size;
}

export async function mainnet() {
  const p = new JsonRpcProvider(MAIN, 196, { staticNetwork: true, batchMaxCount: 1 });
  const head = await p.getBlockNumber();
  const v2 = D196.overclock, v1 = D196.retired.overclock, certs = D196.certificates.address;
  const abi = artifact('Overclock').abi;
  const [code2, deploy2, jobs1, jobs2, codeC, filed] = await Promise.all([
    p.getCode(v2), p.getTransactionReceipt(D196.tx), new Contract(v1, abi, p).jobCount(), new Contract(v2, abi, p).jobCount(), p.getCode(certs), certCount(p),
  ]);
  const C = new Contract(certs, artifact('Certificates').abi, p);
  const attester = D196.certificates.attester || JSON.parse(readFileSync(join(ROOT, 'docs/certificates-on-chain.196.json'), 'utf8')).attester;
  const rec = await C.latest(attester, FABX, 4890);
  const verdict = ['none', 'certified', 'failed', 'unsound reference'][Number(rec.verdict)] || `verdict ${rec.verdict}`;
  return {
    title: 'Live on X Layer mainnet',
    source: ['read from X Layer mainnet RPC', `chain 196 · head block ${fmt(head)}`],
    stagger: [300, 3000, 6200, 9400],
    rows: [
      { k: 'Overclock v2', ks: `deployed block ${fmt(deploy2.blockNumber)}`, v: v2, vs: `${fmt((code2.length - 2) / 2)} bytes of code · 1 h window · 0.01 OKB min bond` },
      { k: 'Certificates registry', ks: 'open, no owner, no money', v: certs, vs: `contract code ${fmt((codeC.length - 2) / 2)} bytes · ${fmt(filed)} verdicts filed (Attested events)` },
      { k: 'Miner #4890’s record', ks: 'latest(attester, FabX, 4890)', v: `<span class="${rec.verdict == 2n ? 'bad' : 'ok'}">${verdict}</span> · passed ${rec.passed} of ${rec.total}`, vs: `first failing vector #${rec.failVector} · netlist ${rec.netlistHash.slice(0, 12)}…` },
      { k: 'Overclock v1 (retired)', ks: `${short(v1)} · mainnet`, v: `<span class="ok">jobCount() = ${fmt(jobs1)}</span>`, vs: 'a cheat caught and slashed in each (docs/mainnet-run.md)' },
    ],
    jobs1: Number(jobs1), jobs2: Number(jobs2), verdict, filed,
  };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  console.log(JSON.stringify({ testnet: await testnetProof(), mainnet: await mainnet() }, (k, v) => (typeof v === 'bigint' ? String(v) : v), 2));
}
