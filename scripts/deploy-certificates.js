// Deploy the Certificates registry (contracts/Certificates.sol): an open, immutable record of circuit verdicts.
// It has no owner, no parameters you can change later and no money in it. One decision, made once, forever:
// the netlist guard.
//
//   X Layer testnet (1952), which has no TapeOut (the guard is off: records about mainnet circuits are stored
//   unchecked, and each record says so):
//     node scripts/deploy-certificates.js --rpc https://testrpc.xlayer.tech --key-file ~/.xlayer-testnet.key
//   A local chain with a TapeOut stand-in, guard on:      ... --check-netlist
//   X Layer mainnet (196), guard on, only with both flags and a typed confirmation:
//     node scripts/deploy-certificates.js --rpc https://rpc.xlayer.tech --key-file <file> --mainnet
//
//   --dry-run   estimate the gas and the OKB, send nothing (no key needed)
//
// The key comes from $PRIVATE_KEY or --key-file, never from a command-line value; only addresses are printed.
// It records the address in deployments/<chainId>.json under "certificates" (the MCP server and the site read it).
// The guard defaults to off everywhere except chain 196, where it is required (src/deploy-checks.js).

import { JsonRpcProvider, Wallet, ContractFactory, formatEther } from 'ethers';
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { artifact } from '../src/chain.js';
import { certificatesDeployProblems, confirmMainnet, MAINNET_CHAIN_ID } from '../src/deploy-checks.js';

const FLAGS = new Set(['dry-run', 'mainnet', 'yes', 'check-netlist', 'no-netlist-check']);
const opts = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) { console.error(`unexpected argument ${a}`); process.exit(1); }
  const k = a.slice(2);
  opts[k] = FLAGS.has(k) ? true : process.argv[++i];
}
const fail = (m) => { console.error(`refusing: ${m}`); process.exit(1); };
const rpc = opts.rpc ?? process.env.RPC_URL ?? 'https://testrpc.xlayer.tech';
const provider = new JsonRpcProvider(rpc, undefined, { cacheTimeout: -1 });
const net = await provider.getNetwork();
const chainId = Number(net.chainId);
const mainnet = chainId === MAINNET_CHAIN_ID;
if (opts['check-netlist'] && opts['no-netlist-check']) fail('--check-netlist and --no-netlist-check contradict each other');
const checkNetlist = opts['no-netlist-check'] ? false : opts['check-netlist'] ? true : mainnet;
const problems = certificatesDeployProblems({ chainId, checkNetlist, mainnetFlag: !!opts.mainnet });
if (problems.length) { for (const p of problems) console.error(`refusing to deploy: ${p}`); process.exit(1); }
if (!mainnet && opts.mainnet) fail(`--mainnet is for chain 196, this RPC is chain ${chainId}`);

const raw = opts['key-file'] ? (existsSync(opts['key-file']) ? readFileSync(opts['key-file'], 'utf8') : fail(`no such key file: ${opts['key-file']}`)) : process.env.PRIVATE_KEY;
const hex = raw?.trim().replace(/^0x/i, '');
if (raw && !/^[0-9a-fA-F]{64}$/.test(hex)) fail('the key must be 64 hex characters (with or without 0x)');
if (!raw && !opts['dry-run']) fail('no key: pass --key-file <path> or set PRIVATE_KEY (or use --dry-run)');

const a = artifact('Certificates');
const factory = new ContractFactory(a.abi, a.bytecode);
const gasPrice = (await provider.getFeeData()).gasPrice ?? 0n;
const dryFrom = raw ? new Wallet(`0x${hex}`).address : '0x000000000000000000000000000000000000dEaD';
const gas = await provider.estimateGas({ from: dryFrom, data: (await factory.getDeployTransaction(checkNetlist)).data }).catch(() => 0n);
const line = `Certificates on chain ${chainId} (${mainnet ? 'X Layer mainnet' : chainId === 1952 ? 'X Layer testnet' : 'local or other'}), netlist guard ${checkNetlist ? 'ON' : 'OFF'}`;
if (opts['dry-run']) {
  console.log(`${line}\n  dry run: about ${gas || 'an unknown amount of'} gas, ${formatEther(gas * gasPrice)} OKB at ${Number(gasPrice) / 1e9} gwei; nothing sent`);
  process.exit(0);
}
const wallet = new Wallet(`0x${hex}`, provider);
console.log(`deploying: ${line}, from ${wallet.address}\n  immutable: no owner, no upgrade, no money; the guard ${checkNetlist ? 'compares each record with the processor\'s netlist' : 'is off: records are stored unchecked and say so'}`);
if (!(await confirmMainnet({ chainId, yes: !!opts.yes }))) process.exit(1);
const c = await factory.connect(wallet).deploy(checkNetlist);
await c.waitForDeployment();
const rc = await c.deploymentTransaction().wait();
const address = await c.getAddress();
console.log(`Certificates: ${address} (tx ${rc.hash}, ${rc.gasUsed} gas, block ${rc.blockNumber})`);
console.log(`export CERTIFICATES=${address}`);
mkdirSync('deployments', { recursive: true });
const file = `deployments/${chainId}.json`;
const dep = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { chainId };
dep.certificates = { address, tx: rc.hash, block: rc.blockNumber, gas: Number(rc.gasUsed), checkNetlist };
writeFileSync(file, JSON.stringify(dep, null, 1) + '\n');
console.log(`recorded in ${file}`);
