// Source-verify Overclock's deployed contracts on OKLink (X Layer mainnet and testnet).
//
// For each contract in docs/verified-source/targets.json this script:
//   1. rebuilds the exact compiler input (sources and settings) from the git commit the contract was deployed from,
//   2. checks that the compiled creation code is exactly the start of the deploy transaction's input (so the
//      source is provably what is on-chain; the rest of the input is the constructor arguments),
//   3. writes that input to docs/verified-source/<chain>-<Name>.json, ready for OKLink's "Standard JSON Input" form,
//   4. with --key-file, submits it to OKLink's verify API and waits for the result.
//
//   node scripts/verify-source.js                 # steps 1-3 only: reads the chain, sends nothing
//   node scripts/verify-source.js --oklink        # also submit to OKLink's verify API (no key needed as of Dec 2026)
//   node scripts/verify-source.js --key-file <f>  # the same with an OKLink API key (read from the file, never printed)
//   node scripts/verify-source.js --sourcify      # also submit to Sourcify (no key)
//   node scripts/verify-source.js --only 1952     # one chain
//
// Submitting is free: it is an HTTP call to OKLink, not a transaction.
import solc from 'solc';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JsonRpcProvider, Network } from 'ethers';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'docs/verified-source');
const RPC = { 196: 'https://rpc.xlayer.tech', 1952: 'https://testrpc.xlayer.tech' };
const OKLINK_CHAIN = { 196: 'XLAYER', 1952: 'XLAYER_TESTNET' };
const EXPLORER = { 196: 'https://www.oklink.com/x-layer', 1952: 'https://www.oklink.com/x-layer-testnet' };
const API = 'https://www.oklink.com/api/v5/explorer/contract';

/// The compiler input exactly as scripts/compile.js built it at `commit`: every contracts/*.sol keyed by its bare
/// file name, and that commit's settings. The metadata hash in the bytecode covers these keys, so they must match.
export function standardInput(commit, { cwd = ROOT } = {}) {
  const git = (...a) => execFileSync('git', a, { cwd, maxBuffer: 1e8 }).toString();
  const files = git('ls-tree', '--name-only', commit, 'contracts/').trim().split('\n').filter((f) => f.endsWith('.sol'));
  const sources = Object.fromEntries(files.map((f) => [f.slice('contracts/'.length), { content: git('show', `${commit}:${f}`) }]));
  const compile = git('show', `${commit}:scripts/compile.js`);
  const m = compile.match(/settings: \{ optimizer: \{ enabled: (true|false), runs: (\d+) \}, viaIR: (true|false), evmVersion: '(\w+)'/);
  if (!m) throw new Error(`cannot read the compiler settings of ${commit}:scripts/compile.js`);
  const settings = { optimizer: { enabled: m[1] === 'true', runs: Number(m[2]) }, viaIR: m[3] === 'true', evmVersion: m[4],
    outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object', 'metadata'] } } };
  return { language: 'Solidity', sources, settings };
}

/// Compile a standard input and return { abi, creation, runtime } for `name` (hex without 0x).
export function compileNamed(input, name) {
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (out.errors ?? []).filter((e) => e.severity === 'error');
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join('\n'));
  for (const [file, cs] of Object.entries(out.contracts ?? {})) if (cs[name]) return { file, abi: cs[name].abi, creation: cs[name].evm.bytecode.object, runtime: cs[name].evm.deployedBytecode.object, metadata: JSON.parse(cs[name].metadata) };
  throw new Error(`no contract ${name}`);
}

export const compilerVersion = () => `v${solc.version().replace(/\.Emscripten.*$/, '')}`;

async function main() {
  const args = process.argv.slice(2);
  const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
  const only = opt('--only');
  const keyFile = opt('--key-file');
  const key = keyFile ? readFileSync(keyFile, 'utf8').trim() : null;
  if (keyFile && !key) throw new Error('the key file is empty');

  const targets = JSON.parse(readFileSync(join(DIR, 'targets.json'), 'utf8')).filter((t) => !only || String(t.chainId) === only);
  const statusFile = join(DIR, 'status.json');
  const status = existsSync(statusFile) ? JSON.parse(readFileSync(statusFile, 'utf8')) : {};
  mkdirSync(DIR, { recursive: true });

  for (const t of targets) {
    const id = `${t.chainId}-${t.name}`;
    const p = new JsonRpcProvider(RPC[t.chainId], Network.from(t.chainId), { staticNetwork: true, batchMaxCount: 1 });
    const full = standardInput(t.commit);
    const c0 = compileNamed(full, t.name);
    // only the files this contract is built from (its metadata lists them); the bytecode, metadata hash included, is
    // the same, and OKLink's verifier fails on an input that also holds unrelated contracts
    const input = { ...full, sources: Object.fromEntries(Object.keys(c0.metadata.sources).map((k) => [k, full.sources[k]])) };
    const c = compileNamed(input, t.name);
    if (c.creation !== c0.creation) throw new Error(`${id}: trimming the input changed the bytecode`);
    const tx = await p.getTransaction(t.deployTx);
    const receipt = await p.getTransactionReceipt(t.deployTx);
    if (receipt?.contractAddress?.toLowerCase() !== t.address.toLowerCase()) throw new Error(`${id}: ${t.deployTx} did not create ${t.address}`);
    const data = tx.data.slice(2);
    if (!data.startsWith(c.creation)) throw new Error(`${id}: the source at ${t.commit} does not compile to the creation code of ${t.deployTx}`);
    const ctorArgs = data.slice(c.creation.length);
    const file = join(DIR, `${id}.json`);
    writeFileSync(file, JSON.stringify(input, null, 1) + '\n');
    console.log(`${id} ${t.address}: the source at ${t.commit} reproduces the deploy transaction exactly; ${ctorArgs.length / 2} bytes of constructor arguments`);
    console.log(`  standard input: ${file.slice(ROOT.length + 1)} · compiler ${compilerVersion()} · contract ${c.file}:${t.name}`);

    if (args.includes('--sourcify')) {
      // Sourcify (sourcify.dev) supports X Layer mainnet and testnet and needs no API key.
      const prev = status[`sourcify-${id}`];
      if (prev?.match && prev.address === t.address) { console.log(`  Sourcify: already ${prev.match}`); }
      else {
        const S = 'https://sourcify.dev/server';
        const r = await fetch(`${S}/v2/verify/${t.chainId}/${t.address}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stdJsonInput: input, compilerVersion: compilerVersion().slice(1), contractIdentifier: `${c.file}:${t.name}`, creationTransactionHash: t.deployTx }) });
        const j = await r.json();
        let match = j.match ?? null, error = null;
        if (j.verificationId) {
          for (let i = 0; i < 60; i++) {
            await new Promise((res) => setTimeout(res, 3000));
            const s = await (await fetch(`${S}/v2/verify/${j.verificationId}`)).json();
            if (s.isJobCompleted) { match = s.contract?.match ?? null; error = s.error?.message ?? null; break; }
          }
        } else if (!r.ok) error = j.message ?? `HTTP ${r.status}`;
        status[`sourcify-${id}`] = { address: t.address, match, error, checkedAt: new Date().toISOString(), url: `https://repo.sourcify.dev/${t.chainId}/${t.address}` };
        writeFileSync(statusFile, JSON.stringify(status, null, 1) + '\n');
        console.log(`  Sourcify: ${match ?? 'not verified'}${error ? ` (${error})` : ''}`);
      }
    }

    if (!key && !args.includes('--oklink')) continue;
    if (status[id]?.result === 'Success' && status[id].address === t.address) { console.log('  already verified on OKLink'); continue; }
    const post = async (path, body) => {
      const r = await fetch(`${API}/${path}`, { method: 'POST', headers: { ...(key ? { 'Ok-Access-Key': key } : {}), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({ code: String(r.status), msg: r.statusText }));
      if (j.code !== '0') throw new Error(`${id}: OKLink ${path}: ${j.code} ${j.msg}`);
      return j.data;
    };
    const [guid] = await post('verify-source-code', {
      chainShortName: OKLINK_CHAIN[t.chainId], contractAddress: t.address, contractName: t.name,
      sourceCode: JSON.stringify(input), codeFormat: 'solidity-standard-json-input', compilerVersion: compilerVersion(),
      optimization: input.settings.optimizer.enabled ? '1' : '0', optimizationRuns: String(input.settings.optimizer.runs),
      evmVersion: input.settings.evmVersion, viaIr: input.settings.viaIR, licenseType: 'MIT License (MIT)',
    });
    let result = /already verified/i.test(guid) ? 'Success' : 'Pending'; // OKLink answers with a sentence instead of a guid
    for (let i = 0; i < 40 && result === 'Pending'; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      [result] = await post('check-verify-result', { chainShortName: OKLINK_CHAIN[t.chainId], guid });
    }
    status[id] = { address: t.address, result, checkedAt: new Date().toISOString(), url: `${EXPLORER[t.chainId]}/address/${t.address}#code` };
    writeFileSync(statusFile, JSON.stringify(status, null, 1) + '\n');
    console.log(`  OKLink: ${result} ${status[id].url}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.message); process.exit(1); });
