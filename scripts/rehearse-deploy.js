// Rehearse the mainnet deploy (scripts/deploy.js on chain 196) on a LOCAL fork of X Layer: free, and it can never
// write to the real network.
//
//   npm run rehearse                       # starts `hardhat node` (a fork of chain 196, reads only) and tears it down
//   node scripts/rehearse-deploy.js --rpc http://127.0.0.1:8545     # use the fork `npm run fork` already runs
//
// It makes a throwaway key and a throwaway treasury, funds the key on the fork (hardhat_setBalance, which a real
// RPC refuses), and runs the same `deploy.js` command the mainnet deploy would use (--bond 0.01 --window 3600 --move-time 300
// --no-runner, TapeOut's real factory, so `factoryProblems` runs against the real contract) in a scratch copy of
// the repo: deployments/196.json is never touched. It prints the gas the deploy used and what that costs at the
// chain's gas price. It refuses any RPC that is not on this machine, and any chain that is not 196.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JsonRpcProvider, Wallet, formatEther } from 'ethers';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const rpc = arg('rpc');
if (rpc && !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/.test(rpc)) {
  console.error(`refusing: ${rpc} is not on this machine. The rehearsal only ever talks to a local fork.`);
  process.exit(1);
}

let node = null;
const stop = () => { if (node) node.kill('SIGTERM'); };
process.on('exit', stop);
let url = rpc;
if (!url) {
  const port = 18000 + Math.floor(Math.random() * 2000);
  node = spawn(join(ROOT, 'node_modules/.bin/hardhat'), ['node', '--port', String(port)], { cwd: ROOT, env: { ...process.env, FORK_URL: process.env.FORK_URL || 'https://rpc.xlayer.tech' } });
  let log = '';
  node.stderr.on('data', (d) => { log += d; });
  await new Promise((ok, no) => {
    node.stdout.on('data', (d) => { log += d; if (/Started HTTP/.test(log)) ok(); });
    node.on('exit', () => no(new Error(`hardhat node exited before it started:\n${log.slice(-800)}`)));
    setTimeout(() => no(new Error(`hardhat node did not start in 120 s:\n${log.slice(-800)}`)), 120_000);
  });
  url = `http://127.0.0.1:${port}`;
}

const p = new JsonRpcProvider(url, undefined, { staticNetwork: false });
const chainId = Number((await p.getNetwork()).chainId);
if (chainId !== 196) { console.error(`refusing: the fork reports chain ${chainId}, not 196`); stop(); process.exit(1); }

const key = Wallet.createRandom(), treasury = Wallet.createRandom(); // thrown away with this process
await p.send('hardhat_setBalance', [key.address, '0x' + (10n ** 18n).toString(16)]); // a real RPC has no such method
// X Layer's gas price was 0.02 gwei on 30 Nov 2026 (eth_gasPrice on rpc.xlayer.tech); the fork's own base fee is not the chain's
const gwei = Number(arg('gwei', '0.02')), gasPrice = BigInt(Math.round(gwei * 1e9));

// a scratch checkout: deploy.js writes deployments/<chainId>.json relative to its working directory
const dir = mkdtempSync(join(tmpdir(), 'oc-rehearse-'));
mkdirSync(join(dir, 'deployments'));
copyFileSync(join(ROOT, 'deployments/196.json'), join(dir, 'deployments/196.json'));
const args = [join(ROOT, 'scripts/deploy.js'), '--bond', '0.01', '--window', '3600', '--move-time', '300', '--bond-bps', '10000', '--fee-bps', '200', '--no-runner', '--treasury', treasury.address, '--yes'];
console.log(`rehearsing: node scripts/deploy.js ${args.slice(1).join(' ')}\n  on the fork at ${url}, throwaway deployer ${key.address}\n`);
const code = await new Promise((ok) => {
  const c = spawn(process.execPath, args, { cwd: dir, env: { ...process.env, RPC_URL: url, PRIVATE_KEY: key.privateKey }, stdio: 'inherit' });
  c.on('close', ok);
});
if (code === 0) {
  const dep = JSON.parse(readFileSync(join(dir, 'deployments/196.json'), 'utf8'));
  console.log(`\nrehearsal ok: the mainnet deploy command works against the fork of chain 196`);
  console.log(`  gas used     ${dep.gas.toLocaleString('en-US')}`);
  console.log(`  at ${gwei} gwei  ${formatEther(BigInt(dep.gas) * gasPrice)} OKB (set --gwei to the current price)`);
  console.log(`  (nothing was sent to X Layer; the repo's deployments/196.json is unchanged)`);
}
stop();
process.exit(code ?? 1);
