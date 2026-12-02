// Deploy Overclock to any EVM chain. Overclock reads circuits from whichever TapeOut processor a
// job names, so one deployment serves every circuit on the chain.
//
//   RPC_URL=https://rpc.xlayer.tech PRIVATE_KEY=0x... node scripts/deploy.js [--bond 0.001] [--window 3600] [--move-time 300]
//     [--bond-bps 10000] [--runner 0x... | --no-runner] [--factory 0x...] [--treasury 0x...] [--fee-bps 200]
//     [--max-leaf-gas 16000000] [--other-factory] [--yes]
// --window is how long after a claim anyone may challenge it; --move-time is the deadline for each move
// inside a dispute (default: the whole window; mainnet wants it chosen, at least 120 s). Both immutable.
// --runner is the one address that may post forced errors (Overclock.commitForced); default none.
// On X Layer mainnet (chain 196) the deploy refuses a window under an hour, and wants --runner or an
// explicit --no-runner (review R-12), an explicit --treasury, an explicit --bond of at least 0.01 OKB (review-2 N-6) and a
// --max-leaf-gas of at most 2^24 (N-5), TapeOut's factory (or --other-factory), a non-zero treasury,
// and, after printing the parameters, a typed "deploy" or --yes (review-3 F-3); see src/deploy-checks.js.
// On mainnet it records the ready-made machines (src/tapeout.js XLAYER.machines) and keeps the previous
// v1 contract as `retired` in deployments/196.json (review-3 F-1).
// --bond is the minimum bond; a job's bond is that plus bond-bps/10000 of its fee (Overclock.bondFor).
// --max-leaf-gas is the most gas a one-step check may need on an accepted circuit (immutable): 16M by
// default, so a check fits one transaction even under a 2^24 per-transaction gas cap (EIP-7825).
// Every parameter is printed before the deploy.
//
// The treasury defaults to the deploying wallet (not on mainnet: --treasury is required there, review-4 P1-4). Prints the address and writes deployments/<chainId>.json.

import { JsonRpcProvider, Wallet, ContractFactory, parseEther } from 'ethers';
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { artifact } from '../src/chain.js';
import { XLAYER } from '../src/tapeout.js';
import { deployProblems, describeParams, factoryProblems, confirmMainnet, DEFAULT_MAX_LEAF_GAS, MAINNET_CHAIN_ID } from '../src/deploy-checks.js';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const flag = (k) => process.argv.includes(`--${k}`);
const provider = new JsonRpcProvider(process.env.RPC_URL ?? 'https://rpc.xlayer.tech');
const wallet = new Wallet(process.env.PRIVATE_KEY, provider);
const net = await provider.getNetwork();
const a = artifact('Overclock');
const bondArg = arg('bond'), window = Number(arg('window', 3600)), moveTimeArg = arg('move-time'), moveTime = moveTimeArg === undefined ? window : Number(moveTimeArg), maxLeafGas = Number(arg('max-leaf-gas', DEFAULT_MAX_LEAF_GAS));
const factory = arg('factory', XLAYER.factory), treasuryArg = arg('treasury'), treasury = treasuryArg ?? wallet.address, feeBps = Number(arg('fee-bps', 200)), bondBps = Number(arg('bond-bps', 10000)), runner = arg('runner', '0x0000000000000000000000000000000000000000');
const mainnet = Number(net.chainId) === MAINNET_CHAIN_ID;
const problems = deployProblems({ chainId: net.chainId, window, moveTime: moveTimeArg === undefined ? undefined : moveTime, runner, noRunner: flag('no-runner'), bond: bondArg, maxLeafGas, factory, treasury: treasuryArg, otherFactory: flag('other-factory') });
if (mainnet && !problems.length) problems.push(...(await factoryProblems(provider, factory)));
if (problems.length) {
  for (const p of problems) console.error(`refusing to deploy: ${p}`);
  process.exit(1);
}
const bond = parseEther(bondArg ?? '0.001');
console.log(`deploying Overclock to chain ${net.chainId} from ${wallet.address} with:\n${describeParams({
  bond: `${bondArg ?? '0.001'} OKB${bondArg ? '' : ' (default)'}`, bondBps: `+${bondBps} bps of the fee`, window: `${window} s`, moveTime: `${moveTime} s${moveTimeArg === undefined ? ' (default: the window)' : ''}`,
  maxLeafGas, factory, treasury, feeBps: `${feeBps} bps`, runner,
})}`);
if (!(await confirmMainnet({ chainId: net.chainId, yes: flag('yes') }))) process.exit(1);
const c = await new ContractFactory(a.abi, a.bytecode, wallet).deploy(bond, window, moveTime, factory, treasury, feeBps, bondBps, maxLeafGas, runner);
await c.waitForDeployment();
const rc = await c.deploymentTransaction().wait();
const address = await c.getAddress();
console.log(`Overclock: ${address} (tx ${rc.hash}, ${rc.gasUsed} gas, block ${rc.blockNumber})`);
console.log(`export OVERCLOCK=${address}`);
mkdirSync('deployments', { recursive: true });
const file = `deployments/${net.chainId}.json`;
const dep = { chainId: Number(net.chainId), overclock: address, tx: rc.hash, block: rc.blockNumber, gas: Number(rc.gasUsed), bond: bond.toString(), window, moveTime, factory, treasury, feeBps, bondBps, maxLeafGas, runner };
if (mainnet) {
  // the machines "Run a job" and the MCP server post to, on a real TapeOut processor (never testnet's)
  dep.machines = XLAYER.machines;
  // the contract this one replaces stays readable (its finished jobs, the docs' demo runs)
  const prev = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  if (prev?.retired) dep.retired = prev.retired;
  else if (prev?.overclock && prev.overclock.toLowerCase() !== address.toLowerCase()) {
    const { machines, retired, ...rest } = prev;
    dep.retired = rest;
  }
}
writeFileSync(file, JSON.stringify(dep, null, 1) + '\n');
