// The local destination every certificate settles on: an in-process ganache (chain 31337) with a
// TapeOutLocal processor and an Overclock deployment. No node, no key, no mainnet or testnet
// transaction. Shared by scripts/certify.js and scripts/certify-all.js.
import ganache from 'ganache';
import { BrowserProvider, ContractFactory, parseEther } from 'ethers';
import { artifact } from './chain.js';
import { createCPU } from './tapeout.js';

export const LOCAL_CHAIN_ID = 31337;
const BOND = parseEther('1');
const WINDOW = 3600;
const FEE = 0n;
// Frames benches for 18-input challenges (GC-098) need about 30.7M leaf gas, just over Overclock's
// 30M default. The certifier is a local destination, not a production dispute venue, so allow 50M.
const MAX_LEAF_GAS = 50_000_000n;

export async function localDestination() {
  const provider = new BrowserProvider(ganache.provider({
    logging: { quiet: true },
    chain: { chainId: LOCAL_CHAIN_ID, hardfork: 'shanghai' },
    miner: { blockGasLimit: 2_000_000_000, callGasLimit: 2_000_000_000 },
    wallet: { totalAccounts: 3, defaultBalance: 1000 },
  }));
  const [owner] = await Promise.all([0].map((i) => provider.getSigner(i)));
  const factoryArt = artifact('TapeOutFactoryLocal');
  const factory = await new ContractFactory(factoryArt.abi, factoryArt.bytecode, owner).deploy();
  await factory.waitForDeployment();
  const cpu = await createCPU(owner, await factory.getAddress(), {
    name: 'Overclock Certifier', symbol: 'OCC', story: 'Local FabX certification bench.', supply: 1_000_000, mintPrice: 1n,
  });
  const ocArt = artifact('Overclock');
  const overclock = await new ContractFactory(ocArt.abi, ocArt.bytecode, owner).deploy(
    BOND, WINDOW, WINDOW, await factory.getAddress(), await owner.getAddress(), 0, 0, MAX_LEAF_GAS, '0x0000000000000000000000000000000000000000',
  );
  await overclock.waitForDeployment();
  const chainId = Number((await provider.getNetwork()).chainId);
  if (chainId === 196 || chainId === 1952) throw new Error(`certification must not run on chain ${chainId}`);
  return {
    provider,
    chainId,
    processor: (await cpu.circuits.getAddress()).toLowerCase(),
    circuits: cpu.circuits,
    transistors: cpu.transistors,
    overclock,
    signer: owner,
    window: WINDOW,
    bond: BOND,
    fee: FEE,
    advance: async () => {
      await provider.send('evm_increaseTime', [WINDOW + 1]);
      await provider.send('evm_mine', []);
    },
  };
}
