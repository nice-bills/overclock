// Deploy a complete Overclock playground to a chain without TapeOut (X Layer testnet, a local node):
// the TapeOut stand-in (contracts/TapeOutLocal.sol), one processor holding the ready-made machines
// (the Game of Life cell and 8x8 board, the 4-bit CPU), and Overclock itself. Writes
// deployments/<chainId>.json, which the MCP server reads for the default contract and machines.
//
//   RPC_URL=https://testrpc.xlayer.tech PRIVATE_KEY=0x... node scripts/deploy-stack.js [--bond 0.001] [--bond-bps 10000] [--window 120] [--move-time 120] [--runner 0x...]
//     [--max-leaf-gas 16000000]   (the deploy refuses mainnet demo parameters: src/deploy-checks.js)
//   RPC_URL=https://testrpc.xlayer.tech node scripts/deploy-stack.js --wallet [--port 8787]
//     No key: prints a localhost page; open it, connect MetaMask or OKX Wallet, approve each transaction.

import { JsonRpcProvider, Wallet, ContractFactory, parseEther, formatEther } from 'ethers';
import { writeFileSync, mkdirSync } from 'node:fs';
import { artifact } from '../src/chain.js';
import { WalletBridge } from '../src/wallet.js';
import { createCPU, mint, burnCost, tapeout } from '../src/tapeout.js';
import { cellCircuit, boardCircuit } from '../src/life.js';
import { cpuCircuit } from '../src/cpu4.js';
import { deployProblems, describeParams, DEFAULT_MAX_LEAF_GAS } from '../src/deploy-checks.js';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const provider = new JsonRpcProvider(process.env.RPC_URL, undefined, { cacheTimeout: -1 });
// Public RPCs behind load balancers can answer a read from a node that has not seen the last block
// yet; a contract we just deployed then looks empty. Retry empty call results for a while.
const call = provider.call.bind(provider);
provider.call = async (tx) => {
  for (let i = 0; ; i++) {
    const r = await call(tx);
    if (r !== '0x' || i === 20) return r;
    await new Promise((ok) => setTimeout(ok, 1500));
  }
};
const net = await provider.getNetwork();
// review-3 F-3: the stand-in TapeOut factory accepts any processor its deployer registers, and the script
// would overwrite deployments/196.json, which the MCP server and the site read. Mainnet uses deploy.js.
if (Number(net.chainId) === 196) {
  console.error('refusing to deploy: deploy-stack.js deploys a stand-in TapeOut factory and is for testnets and local chains; on X Layer mainnet use scripts/deploy.js');
  process.exit(1);
}
const bondArg = arg('bond'), window = Number(arg('window', 120)), moveTime = Number(arg('move-time', window)), BOND_BPS = Number(arg('bond-bps', 10000)), runner = arg('runner', '0x0000000000000000000000000000000000000000'); // runner: the forced-error runner, zero = none
const maxLeafGas = Number(arg('max-leaf-gas', DEFAULT_MAX_LEAF_GAS)), bond = bondArg ?? '0.001';
const problems = deployProblems({ chainId: net.chainId, window, moveTime, runner, noRunner: process.argv.includes('--no-runner'), bond: bondArg, maxLeafGas });
if (problems.length) {
  for (const p of problems) console.error(`refusing to deploy: ${p}`);
  process.exit(1);
}
let me, bridge = null;
if (process.env.PRIVATE_KEY) {
  me = new Wallet(process.env.PRIVATE_KEY, provider);
  // The same lag can hand out a stale nonce: take the highest of a few answers once, then count.
  let nonce = null;
  me.getNonce = async () => {
    if (nonce === null) for (let i = 0; i < 5; i++) nonce = Math.max(nonce ?? 0, await provider.getTransactionCount(me.address, 'pending'));
    return nonce++;
  };
} else if (process.argv.includes('--wallet')) {
  bridge = new WalletBridge({ provider, chainId: net.chainId, rpcUrl: process.env.RPC_URL });
  await bridge.listen(Number(arg('port', 0)));
  console.log(`open ${bridge.url} and connect your wallet (MetaMask or OKX Wallet); approve each transaction there`);
  me = bridge.signer;
  me.address = await me.getAddress();
} else {
  throw new Error('set PRIVATE_KEY, or pass --wallet to sign in MetaMask / OKX Wallet');
}

const start = await provider.getBalance(me.address);
console.log(`chain ${net.chainId}, deployer ${me.address}, balance ${formatEther(start)}`);
console.log(`Overclock will be deployed with:\n${describeParams({ bond: `${bond} OKB${bondArg ? '' : ' (default)'}`, bondBps: `+${BOND_BPS} bps of the fee`, window: `${window} s`, moveTime: `${moveTime} s`, maxLeafGas, factory: 'TapeOutFactoryLocal (deployed first)', treasury: me.address, feeBps: '200 bps', runner })}`);

const deploy = async (name, ...args) => {
  const a = artifact(name);
  const c = await new ContractFactory(a.abi, a.bytecode, me).deploy(...args);
  await c.waitForDeployment();
  console.log(`${name}: ${await c.getAddress()}`);
  return c;
};

const factory = await deploy('TapeOutFactoryLocal');
const { transistors, circuits } = await createCPU(me, await factory.getAddress(), { name: 'Overclock Playground', symbol: 'OCP', story: 'Ready-made machines for trying Overclock', supply: 1_000_000, mintPrice: 1n });
const processor = (await circuits.getAddress()).toLowerCase();
console.log(`processor: ${processor}`);

const put = async (label, c) => {
  const need = burnCost(c.netlist, c.nIn);
  for (const [id, kind] of [[0, 'nand'], [1, 'latch']]) {
    const have = Number(await transistors.balanceOf(me.address, id));
    if (need[kind] > have) await mint(transistors, id, need[kind] - have);
  }
  const t = await tapeout(circuits, c);
  console.log(`${label}: circuit #${t.id} (${t.gateCount} gates)`);
  return Number(t.id);
};
const cellId = await put('life cell', cellCircuit());
const boardId = await put('life 8x8 board', boardCircuit(8, 8, processor, cellId));
const cpuId = await put('4-bit CPU', cpuCircuit());

const oc = await deploy('Overclock', parseEther(bond), window, moveTime, await factory.getAddress(), me.address, 200, BOND_BPS, maxLeafGas, runner);
// the Certificates registry (contracts/Certificates.sol): no TapeOut here, so the netlist guard is off and each record says so
const certs = await deploy('Certificates', false);
const certsRc = await certs.deploymentTransaction().wait();
const out = {
  chainId: Number(net.chainId), certificates: { address: await certs.getAddress(), tx: certsRc.hash, block: certsRc.blockNumber, gas: Number(certsRc.gasUsed), checkNetlist: false }, overclock: await oc.getAddress(), factory: await factory.getAddress(),
  bond: parseEther(bond).toString(), window, moveTime, feeBps: 200, bondBps: BOND_BPS, maxLeafGas, runner, treasury: me.address, tapeout: 'TapeOutLocal stand-in',
  machines: { life: { processor, circuitId: boardId }, cpu: { processor, circuitId: cpuId } },
};
mkdirSync('deployments', { recursive: true });
writeFileSync(`deployments/${net.chainId}.json`, JSON.stringify(out, null, 1) + '\n');
console.log(`wrote deployments/${net.chainId}.json; spent ${formatEther(start - await provider.getBalance(me.address))}`);
bridge?.close();
