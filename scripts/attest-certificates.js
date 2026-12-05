// File the FabX miner certificates (docs/certificates/*.json) in the Certificates registry on X Layer, in batches.
//
//   node scripts/attest-certificates.js --dry-run                          estimate gas and OKB for all of them, send nothing
//   node scripts/attest-certificates.js --key-file ~/.xlayer-testnet.key --unchecked-netlist
//   node scripts/attest-certificates.js --snapshot-only                    rebuild docs/certificates-on-chain.json from the chain's events
//
// The records describe MAINNET circuits (the TapeOut processors are the real ones on chain 196). The registry on
// testnet has the netlist guard off, because testnet has no TapeOut; it stores each record unchecked and the record
// says so. --unchecked-netlist is your acknowledgement of that, and the script instead checks, off-chain and
// read-only against X Layer mainnet, that every certificate's netlistHash is what TapeOut holds (--no-verify-source
// skips that). On the registry deployed with the guard on (mainnet, or a local chain with a TapeOut stand-in) the
// contract does the check itself.
//
// The key comes from $PRIVATE_KEY or --key-file, never from a command-line value; only addresses are printed.
// Resumable: a state file (.attest-certificates.<chain>.<registry>.state.json, no secrets) holds the batches sent;
// the chain is asked what is already filed, so the same command continues after a crash or a lost response.
// Chain 196 is refused unless --mainnet is given too AND the filing is confirmed (type "attest", or --yes).
//
// Options:
//   --registry <address>     the Certificates contract (default: $CERTIFICATES, else deployments/<chainId>.json)
//   --rpc <url>              destination RPC (default $RPC_URL, else https://testrpc.xlayer.tech)
//   --key-file <path>        file holding the key (default: $PRIVATE_KEY)
//   --dir <path>             certificates (default docs/certificates)
//   --batch <n>              records per transaction (default 20; halved when a batch would exceed --max-batch-gas)
//   --max-batch-gas <gas>    default 6000000
//   --covered                also file a record for every other miner a certificate covers (same challenge and
//                            netlist), each under its own circuit id: 7,027 records instead of 1,317
//   --check-filed            also ask the chain what is filed (after a lost state file)
//   --only <ids>             comma list of circuit ids; --limit <n> the first n of what is left
//   --uri-base <url>         where the JSON files are published (default the repository's docs/certificates/ on GitHub)
//   --state <file>           state file
//   --snapshot <file>        write the snapshot of attestation txs here when done (default docs/certificates-on-chain.json on chain 1952)
//   --verify-source <rpc>    read-only RPC to check netlist hashes against TapeOut (default https://rpc.xlayer.tech)
//   --dry-run                estimate (against the registry if it exists, else a local copy of the contract); no transactions

import { readFileSync, writeFileSync, readdirSync, existsSync, renameSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, JsonRpcProvider, Wallet, Interface, formatEther, keccak256, getAddress } from 'ethers';
import { queryLogs } from '../src/chain.js';
import { CERTIFICATES_ABI, attestationOf, certificatesInterface } from '../src/certificates-onchain.js';
import { confirmMainnet, MAINNET_CHAIN_ID } from '../src/deploy-checks.js';
import { MAINNET_RPC, MULTICALL3 } from '../src/certify.js';
import { readDeployment } from '../src/config.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TESTNET = 1952;
const EXPLORER = { [TESTNET]: 'https://www.oklink.com/x-layer-testnet' };
const FLAGS = new Set(['covered', 'check-filed', 'dry-run', 'mainnet', 'yes', 'unchecked-netlist', 'no-verify-source', 'snapshot-only', 'help']);
const opts = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) { console.error(`unexpected argument ${a}`); process.exit(1); }
  const k = a.slice(2);
  opts[k] = FLAGS.has(k) ? true : process.argv[++i];
}
const fail = (m) => { console.error(`refusing: ${m}`); process.exit(1); };
const log = (m) => console.log(m);
const okb = (wei) => Number(formatEther(wei)).toFixed(6);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// ------------------------------------------------------------------------------------------ the network, the key, the registry

const rpc = opts.rpc ?? process.env.RPC_URL ?? 'https://testrpc.xlayer.tech';
const provider = new JsonRpcProvider(rpc, undefined, { cacheTimeout: -1 });
const chainId = Number((await provider.getNetwork()).chainId);
const mainnet = chainId === MAINNET_CHAIN_ID;
if (mainnet && !opts.mainnet && !opts['dry-run'] && !opts['snapshot-only']) fail('chain 196 is X Layer mainnet: filing is permanent and costs OKB. Pass --mainnet as well if you mean it (and --dry-run first).');
if (opts.mainnet && !mainnet) fail(`--mainnet is for chain 196, this RPC is chain ${chainId}`);

function readKey() {
  const raw = opts['key-file'] ? (existsSync(opts['key-file']) ? readFileSync(opts['key-file'], 'utf8') : fail(`no such key file: ${opts['key-file']}`)) : process.env.PRIVATE_KEY;
  if (!raw) return null;
  const hex = raw.trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) fail('the key must be 64 hex characters (with or without 0x)');
  return `0x${hex}`;
}
const key = readKey();
const dryRun = !!opts['dry-run'];
if (!key && !dryRun && !opts['snapshot-only']) fail('no key: pass --key-file <path> or set PRIVATE_KEY (or use --dry-run)');
const wallet = key ? new Wallet(key, provider) : null;
const DRY_FROM = '0x000000000000000000000000000000000000dEaD';

const dep = readDeployment(chainId);
let registry = opts.registry ?? process.env.CERTIFICATES ?? dep.certificates?.address ?? null;
if (registry && (await provider.getCode(registry)) === '0x') {
  if (!dryRun) fail(`no contract at ${registry} on chain ${chainId}`);
  registry = null;
}

// ------------------------------------------------------------------------------------------ the certificates

const dir = resolve(opts.dir ?? join(ROOT, 'docs/certificates'));
const uriBase = opts['uri-base'] ?? 'https://github.com/nice-bills/overclock/blob/main/docs/certificates/';
let items = readdirSync(dir).filter((f) => f.endsWith('.json')).flatMap((file) => {
  const raw = readFileSync(join(dir, file));
  const a = attestationOf(raw, { uri: uriBase + encodeURIComponent(file) });
  const out = [{ file, a }];
  if (opts.covered) {
    // the same verdict for every other miner with this netlist and challenge (shape.covers), each under its own id
    for (const x of JSON.parse(raw.toString('utf8')).shape?.covers ?? []) {
      if (getAddress(x.processor) === a.processor && BigInt(x.id) !== a.circuitId) out.push({ file, a: { ...a, circuitId: BigInt(x.id) } });
    }
  }
  return out;
}).sort((x, y) => (x.a.processor < y.a.processor ? -1 : x.a.processor > y.a.processor ? 1 : Number(x.a.circuitId - y.a.circuitId)));
if (opts.only) { const want = new Set(String(opts.only).split(',').map((s) => BigInt(s.trim()))); items = items.filter((x) => want.has(x.a.circuitId)); }
if (!items.length) fail(`no certificates found in ${dir}`);
const idOf = (x) => `${x.a.processor.toLowerCase()}#${x.a.circuitId}`;

// ------------------------------------------------------------------------------------------ the guard, off-chain

// With the guard off the contract cannot check that a record describes the circuit TapeOut holds, so the script reads
// each netlist from TapeOut on mainnet (read-only eth_calls through Multicall3) and compares its keccak256 with the
// certificate's netlistHash. A certificate that disagrees is not filed.
async function verifySource(list) {
  const src = new JsonRpcProvider(opts['verify-source'] ?? MAINNET_RPC, undefined, { cacheTimeout: -1 });
  if (Number((await src.getNetwork()).chainId) !== MAINNET_CHAIN_ID) fail(`--verify-source ${opts['verify-source']} is not chain 196`);
  const mc = new Contract(MULTICALL3, ['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) view returns ((bool success, bytes returnData)[])'], src);
  const iface = new Interface(['function netlist(uint256) view returns (bytes)']);
  const bad = [];
  for (let i = 0; i < list.length; i += 20) {
    const chunk = list.slice(i, i + 20);
    let res;
    for (let tries = 0; ; tries++) {
      try { res = await mc.aggregate3(chunk.map((x) => ({ target: x.a.processor, allowFailure: true, callData: iface.encodeFunctionData('netlist', [x.a.circuitId]) }))); break; } catch (e) { if (tries >= 4) throw e; await sleep(1500 * (tries + 1)); }
    }
    chunk.forEach((x, j) => {
      const have = res[j].success ? keccak256(iface.decodeFunctionResult('netlist', res[j].returnData)[0]) : null;
      if (have !== x.a.netlistHash) bad.push(`${idOf(x)}: TapeOut holds ${have ?? 'nothing'}, the certificate says ${x.a.netlistHash}`);
    });
  }
  return bad;
}

// ------------------------------------------------------------------------------------------ state

const stateFile = resolve(opts.state ?? join(ROOT, `.attest-certificates.${chainId}.${registry ? registry.slice(2, 10).toLowerCase() : 'none'}.state.json`));
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : { chainId, registry, attester: wallet?.address ?? null, batches: [], pending: null };
const save = () => { writeFileSync(`${stateFile}.tmp`, JSON.stringify(state, null, 1) + '\n'); renameSync(`${stateFile}.tmp`, stateFile); };

// ------------------------------------------------------------------------------------------ estimate on a local copy (no registry yet)

async function localEstimate(list, batchSize) {
  const [{ default: ganache }, { artifact }, { ContractFactory }] = [await import('ganache'), await import('../src/chain.js'), await import('ethers')];
  const server = ganache.server({ logging: { quiet: true }, chain: { hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 1, defaultBalance: 100000 } });
  const port = 22000 + Math.floor(Math.random() * 20000);
  await server.listen(port);
  try {
    const p = new JsonRpcProvider(`http://127.0.0.1:${port}`, undefined, { cacheTimeout: -1 });
    const w = new Wallet(Object.values(server.provider.getInitialAccounts())[0].secretKey, p);
    const a = artifact('Certificates');
    const c = await new ContractFactory(a.abi, a.bytecode, w).deploy(false);
    await c.waitForDeployment();
    let gas = 0n, n = 0;
    for (let i = 0; i < list.length; i += batchSize) {
      const chunk = list.slice(i, i + batchSize);
      const rc = await (await c.attestMany(chunk.map((x) => x.a))).wait();
      gas += rc.gasUsed; n++;
    }
    return { gas, batches: n };
  } finally { await server.close(); }
}

// ------------------------------------------------------------------------------------------ main

const gasPrice = (await provider.getFeeData()).gasPrice ?? 0n;
let batchSize = Number(opts.batch ?? 20);
const maxBatchGas = BigInt(opts['max-batch-gas'] ?? 6_000_000);
const attester = wallet?.address ?? state.attester;
const c = registry ? new Contract(registry, CERTIFICATES_ABI, wallet ?? provider) : null;

// What is filed already: what this state file says, and with --check-filed what the chain says too (for a lost state
// file; each check reads five storage slots, which a fork must fetch from mainnet one by one).
async function filedAlready(list) {
  const done = new Set(state.batches.flatMap((b) => b.ids));
  if (opts['check-filed'] && c && attester) {
    for (let i = 0; i < list.length; i += 20) {
      await Promise.all(list.slice(i, i + 20).map(async (x) => {
        const r = await c.latest(attester, x.a.processor, x.a.circuitId);
        if (r.certHash === x.a.certHash && Number(r.verdict) === x.a.verdict) done.add(idOf(x));
      }));
    }
  }
  return done;
}

async function writeSnapshot() {
  const target = opts.snapshot ?? (chainId === TESTNET ? join(ROOT, 'docs/certificates-on-chain.json') : null);
  if (!target) return; // only the testnet run writes the site's snapshot by default
  const file = resolve(target);
  // another registry's deploy block says nothing about this one
  const from = Math.min(...[...state.batches.map((b) => b.block), (dep.certificates?.address?.toLowerCase() === registry?.toLowerCase() ? dep.certificates.block : Infinity)].filter(Number.isFinite));
  const events = await queryLogs(c, c.filters.Attested(attester), Number.isFinite(from) ? from : 0);
  const batches = [], index = new Map(), records = {};
  for (const e of events.sort((x, y) => x.blockNumber - y.blockNumber || x.index - y.index)) {
    if (!index.has(e.transactionHash)) { index.set(e.transactionHash, batches.length); batches.push({ tx: e.transactionHash, block: e.blockNumber }); }
    (records[e.args.processor.toLowerCase()] ??= {})[String(e.args.circuitId)] = index.get(e.transactionHash); // the latest filing of a circuit wins
  }
  const doc = {
    schema: 1, chainId, explorer: EXPLORER[chainId] ?? null, generatedAt: new Date().toISOString(),
    registry: getAddress(registry), registryDeployTx: dep.certificates?.tx ?? null, checkNetlist: await c.checkNetlist(), attester,
    note: chainId === TESTNET ? 'The records describe X Layer mainnet circuits. TapeOut has no testnet, so this registry stores them without checking the netlist on-chain; scripts/attest-certificates.js checked each netlistHash against TapeOut on mainnet before filing.' : '',
    batches, records,
  };
  writeFileSync(file, JSON.stringify(doc) + '\n');
  log(`snapshot: ${Object.values(records).reduce((n, r) => n + Object.keys(r).length, 0)} records in ${batches.length} transactions → ${file}`);
}

if (opts['snapshot-only']) {
  if (!c || !attester) fail('--snapshot-only needs the registry and an attester (a key, or a state file that names it)');
  await writeSnapshot();
  process.exit(0);
}

const guardOn = c ? await c.checkNetlist() : false;
if (mainnet && c && !guardOn) fail('the registry at this address has its netlist guard off: it must be on for mainnet');
if (!guardOn && !opts['unchecked-netlist'] && !dryRun) fail('this registry has the netlist guard off (a chain with no TapeOut): records are stored unchecked and say so. Pass --unchecked-netlist to file them anyway.');
// a transaction that was signed and saved before it was sent: after a crash it is checked, or sent again unchanged
async function settle(pending) {
  for (let i = 0; i < 600; i++) {
    const rc = await provider.getTransactionReceipt(pending.hash);
    if (rc) return rc;
    if (i % 10 === 5) await provider.broadcastTransaction(pending.raw).catch(() => {});
    await sleep(2000);
  }
  throw new Error(`transaction ${pending.hash} is not mined after 20 minutes; run the same command to continue`);
}
const record = (rc, ids) => {
  if (rc.status !== 1) throw new Error(`transaction ${rc.hash} reverted`);
  const n = rc.logs.filter((l) => l.address.toLowerCase() === registry.toLowerCase() && l.topics[0] === certificatesInterface.getEvent('Attested').topicHash).length;
  if (n !== ids.length) throw new Error(`transaction ${rc.hash} filed ${n} records, expected ${ids.length}`);
  state.batches.push({ tx: rc.hash, block: rc.blockNumber, gas: Number(rc.gasUsed), ids });
  state.pending = null; save();
};

if (state.pending && !dryRun && wallet) { log(`resuming a transaction sent before: ${state.pending.hash}`); record(await settle(state.pending), state.pending.ids); }
let todo = items;
if (c && attester) { const done = await filedAlready(items); todo = items.filter((x) => !done.has(idOf(x))); log(`${done.size} of ${items.length} already filed by ${attester}`); }
if (opts.limit) todo = todo.slice(0, Number(opts.limit));
log(`${attester ? `attester ${attester}` : 'no key (dry run)'}, chain ${chainId}${mainnet ? ' (X Layer mainnet)' : chainId === TESTNET ? ' (X Layer testnet)' : ''}, registry ${registry ?? 'not deployed yet'}, netlist guard ${c ? (guardOn ? 'ON (the contract checks)' : 'OFF (records are stored unchecked)') : 'n/a'}`);
log(`${todo.length} certificates to file, ${batchSize} per transaction`);

const processorsHere = todo.length > 0 && (await provider.getCode(todo[0].a.processor)) !== '0x'; // a chain with the real TapeOut or a stand-in
if (!guardOn && !opts['no-verify-source'] && todo.length && !processorsHere) {
  log('checking each netlistHash against TapeOut on X Layer mainnet (read-only)…');
  const bad = await verifySource(todo);
  if (bad.length) { for (const b of bad.slice(0, 20)) console.error(`  ${b}`); fail(`${bad.length} certificate(s) do not match the netlist TapeOut holds; nothing was sent`); }
  log(`  all ${todo.length} match`);
}

if (dryRun) {
  let gas, how;
  if (c) {
    const sizes = [];
    for (let i = 0; i < todo.length; i += batchSize) sizes.push(todo.slice(i, i + batchSize));
    gas = 0n;
    for (const chunk of sizes) gas += await c.attestMany.estimateGas(chunk.map((x) => x.a), { from: DRY_FROM });
    how = `estimateGas against ${registry}`;
  } else {
    const r = await localEstimate(todo, batchSize);
    gas = r.gas; how = `a local chain running the same contract (guard off), ${r.batches} transactions`;
  }
  const n = BigInt(todo.length || 1);
  log(`dry run (${how}): ${gas} gas for ${todo.length} records, ${gas / n} per record`);
  log(`  at ${Number(gasPrice) / 1e9} gwei (eth_gasPrice on this RPC): ${okb(gas * gasPrice)} OKB for all of them, ${okb((gas / n) * gasPrice)} OKB per record`);
  log('  excludes any L1 data fee the chain adds on top of gas; nothing sent');
  process.exit(0);
}

if (!c) fail('no registry: deploy one (scripts/deploy-certificates.js) or pass --registry <address>');
if (!todo.length) { log('nothing left to file'); await writeSnapshot(); process.exit(0); }
const start = await provider.getBalance(wallet.address);
const perRecord = 130_000n;
if (start < perRecord * BigInt(todo.length) * gasPrice) fail(`${wallet.address} holds ${okb(start)} OKB and about ${okb(perRecord * BigInt(todo.length) * gasPrice)} is needed (see --dry-run); nothing was sent`);
if (mainnet) {
  log(`\nThis files ${todo.length} records in ${registry} on X Layer mainnet, permanently, from ${wallet.address}.`);
  if (!(await confirmMainnet({ chainId, yes: !!opts.yes, word: 'attest', what: 'Type "attest" to file them: ' }))) process.exit(1);
}
state.registry = registry; state.attester = wallet.address; save();

// a batch the registry would refuse: say which certificate and why (the contract's own error), send nothing
async function diagnose(chunk) {
  for (const x of chunk) {
    try { await c.attest.staticCall(x.a); } catch (e) {
      const why = e.revert ? `${e.revert.name}(${e.revert.args.map(String).join(', ')})` : (e.shortMessage ?? e.message);
      fail(`the registry would refuse ${idOf(x)}: ${why}. Nothing was sent for this batch.`);
    }
  }
  fail('the registry would refuse this batch for a reason no single record shows. Nothing was sent for it.');
}

let sent = 0, gasTotal = 0n;
for (let i = 0; i < todo.length;) {
  let size = Math.min(batchSize, todo.length - i), chunk, est;
  for (;;) {
    chunk = todo.slice(i, i + size);
    est = await c.attestMany.estimateGas(chunk.map((x) => x.a)).catch(() => diagnose(chunk));
    if (est <= maxBatchGas || size === 1) break;
    size = Math.max(1, size >> 1);
  }
  if (size < batchSize) batchSize = size; // later batches start at the size that fit
  const data = c.interface.encodeFunctionData('attestMany', [chunk.map((x) => x.a)]);
  const tx = await wallet.populateTransaction({ to: registry, data, gasLimit: (est * 12n) / 10n, nonce: await provider.getTransactionCount(wallet.address, 'pending'), chainId });
  const raw = await wallet.signTransaction(tx);
  const hash = keccak256(raw);
  state.pending = { hash, raw, ids: chunk.map(idOf) }; save();
  await provider.broadcastTransaction(raw).catch((e) => { if (!/already known|known transaction|nonce too low/i.test(String(e.message))) throw e; });
  const rc = await settle(state.pending);
  record(rc, chunk.map(idOf));
  sent += chunk.length; gasTotal += rc.gasUsed; i += chunk.length;
  log(`  ${sent}/${todo.length} filed: ${chunk.length} in tx ${rc.hash} (${rc.gasUsed} gas, ${rc.gasUsed / BigInt(chunk.length)} per record)`);
}
const end = await provider.getBalance(wallet.address);
log(`filed ${sent} records, ${gasTotal} gas, ${sent ? gasTotal / BigInt(sent) : 0n} per record; spent ${okb(start - end)} OKB`);
await writeSnapshot();
