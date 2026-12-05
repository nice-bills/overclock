// Checks on Overclock's constructor arguments before a deploy (review R-12, review-2 N-5 and N-6). On X
// Layer mainnet the demo defaults would be a mistake: a short challenge window gives watchers too little
// time; without a forced-error runner nobody plants forced errors, so watchers earn only from real
// cheats; a tiny minimum bond makes stalling a claim and lying on a fee-0 job almost free; and a check
// allowed more gas than one transaction may carry could not be proven at all. All of them are immutable.
// The challenge window and the per-move deadline (moveTime) are separate: long windows, short moves.
// Review-3 F-3: on mainnet the factory must be TapeOut's (factory 0 turns the processor check off), the
// treasury must not be 0 (fees and slashes would burn), and the deploy waits for a confirmation.

import { parseEther, Contract } from 'ethers';
import { createInterface } from 'node:readline';
import { XLAYER } from './tapeout.js';

export const MAINNET_CHAIN_ID = 196;
export const MIN_MAINNET_WINDOW = 3600; // seconds; security-audit.md L-2 says hours
// The per-move deadline inside a dispute (Overclock.moveTime). Short on purpose, so a stalling liar can't
// drag a game out, but long enough for an honest party to land a transaction: mainnet wants at least this.
export const MIN_MAINNET_MOVE_TIME = 300; // seconds
export const MAX_MOVE_TIME = 30 * 24 * 3600; // the contract's cap (a uint64 deadline must not wrap)
// N-6: the smallest minimum bond on mainnet, in OKB. A watcher who catches a lie on a fee-0 job wins half
// of it, which must pay for a full game (about 31.5M gas, 0.00063 OKB at 0.02 gwei) many times over;
// a staller pays all of it per stall (half to the claimant).
export const MIN_MAINNET_BOND = '0.01';
// N-5: the one-step check must fit in one transaction even under a per-transaction gas cap like
// EIP-7825's 2^24, so this is the default maxLeafGas everywhere and the most mainnet accepts.
export const DEFAULT_MAX_LEAF_GAS = 16_000_000;
export const MAX_MAINNET_LEAF_GAS = 2 ** 24;
const ZERO = '0x0000000000000000000000000000000000000000';

/**
 * Problems with a deploy's arguments, as sentences; empty when it may go ahead. `bond` is the --bond
 * value as typed (OKB), or undefined when it was not passed. `moveTime` likewise: undefined when --move-time
 * was not passed (the deploy then uses the whole window, which mainnet refuses).
 */
export function deployProblems({ chainId, window, moveTime, runner = ZERO, noRunner = false, bond, maxLeafGas = DEFAULT_MAX_LEAF_GAS, factory = XLAYER.factory, treasury, otherFactory = false }) {
  const out = [];
  if (!Number.isInteger(window) || window <= 0) out.push(`the window must be a positive number of seconds (got ${window})`);
  if (moveTime !== undefined && (!Number.isInteger(moveTime) || moveTime <= 0 || moveTime > MAX_MOVE_TIME)) out.push(`--move-time must be a positive number of seconds, at most ${MAX_MOVE_TIME} (got ${moveTime})`);
  if (!Number.isInteger(maxLeafGas) || maxLeafGas <= 0) out.push(`--max-leaf-gas must be a positive number of gas (got ${maxLeafGas})`);
  let wei = null;
  if (bond !== undefined) {
    try { wei = parseEther(String(bond)); } catch { out.push(`--bond must be an amount in OKB (got ${bond})`); }
  }
  if (Number(chainId) !== MAINNET_CHAIN_ID) return out;
  if (window < MIN_MAINNET_WINDOW) out.push(`a ${window} s challenge window is too short for mainnet: use --window ${MIN_MAINNET_WINDOW} or more`);
  if (moveTime === undefined) out.push('no --move-time: mainnet needs the per-move deadline chosen on purpose (short, e.g. 300), not the default of one whole window');
  else if (moveTime < MIN_MAINNET_MOVE_TIME) out.push(`a ${moveTime} s move time is too short for mainnet: use --move-time ${MIN_MAINNET_MOVE_TIME} or more`);
  const hasRunner = runner && runner.toLowerCase() !== ZERO;
  if (!hasRunner && !noRunner) out.push('no forced-error runner: pass --runner 0x... (a dedicated key), or --no-runner to deploy without forced errors on purpose');
  if (hasRunner && noRunner) out.push('--runner and --no-runner contradict each other');
  if (bond === undefined) out.push(`no --bond: mainnet needs the minimum bond chosen on purpose (${MIN_MAINNET_BOND} OKB or more), not the 0.001 demo default`);
  else if (wei !== null && wei < parseEther(MIN_MAINNET_BOND)) out.push(`a ${bond} OKB minimum bond is too small for mainnet: use --bond ${MIN_MAINNET_BOND} or more`);
  const isZero = (a) => !a || /^0x0*$/i.test(String(a));
  if (isZero(factory)) out.push('--factory 0 turns off the TapeOut processor check (any contract, even one whose netlist changes, could be a processor): use TapeOut\'s factory');
  else if (String(factory).toLowerCase() !== XLAYER.factory.toLowerCase() && !otherFactory) out.push(`--factory ${factory} is not TapeOut's factory ${XLAYER.factory}: pass --other-factory as well if you mean it`);
  if (treasury === undefined) out.push('no --treasury: name a treasury address on purpose (a separate wallet, not the deploying key), the default would be the deployer');
  else if (isZero(treasury)) out.push('--treasury 0 would burn every fee cut and slashed bond: name a treasury address');
  if (maxLeafGas > MAX_MAINNET_LEAF_GAS) out.push(`--max-leaf-gas ${maxLeafGas} is over ${MAX_MAINNET_LEAF_GAS} (a per-transaction gas cap like EIP-7825 would make such checks unprovable): use ${DEFAULT_MAX_LEAF_GAS}`);
  return out;
}

/** The deploy's parameters as lines to print before deploying. */
export function describeParams(p) {
  return Object.entries(p).map(([k, v]) => `  ${k.padEnd(11)} ${v}`).join('\n');
}

/** Mainnet only: the factory must be a contract that answers isCPU (TapeOut's processor registry). */
export async function factoryProblems(provider, factory) {
  if ((await provider.getCode(factory)) === '0x') return [`the factory ${factory} has no code on this chain`];
  try {
    await new Contract(factory, ['function isCPU(address) view returns (bool)'], provider).isCPU(ZERO);
  } catch (e) {
    return [`the factory ${factory} does not answer isCPU: ${e.shortMessage || e.message}`];
  }
  return [];
}

/**
 * On mainnet, wait for the deployer to confirm the printed parameters: `--yes`, or typing "deploy" at a
 * prompt. Resolves true to go ahead. Without a terminal and without --yes it refuses.
 */
export async function confirmMainnet({ chainId, yes = false, input = process.stdin, output = process.stderr, word = 'deploy', what = 'These parameters are immutable. Type "deploy" to deploy to X Layer mainnet: ' }) {
  if (Number(chainId) !== MAINNET_CHAIN_ID || yes) return true;
  if (!input.isTTY) {
    output.write(`refusing to ${word}: X Layer mainnet needs a confirmation; check the parameters above and rerun with --yes\n`);
    return false;
  }
  const rl = createInterface({ input, output });
  const answer = await new Promise((ok) => rl.question(what, ok));
  rl.close();
  if (answer.trim() === word) return true;
  output.write(`not ${word}ed\n`); // not deployed, not attested
  return false;
}

/**
 * Problems with a Certificates deploy, as sentences. The registry is immutable, so on X Layer mainnet it must
 * carry the netlist guard (a record can only describe the circuit TapeOut really holds) and needs --mainnet.
 * Elsewhere the guard defaults to off (a testnet has no TapeOut) and is on only when asked for.
 */
export function certificatesDeployProblems({ chainId, checkNetlist, mainnetFlag = false }) {
  const out = [];
  if (Number(chainId) !== MAINNET_CHAIN_ID) return out;
  if (!mainnetFlag) out.push('chain 196 is X Layer mainnet: pass --mainnet as well if you mean it');
  if (!checkNetlist) out.push('the netlist guard must be on for mainnet (the registry is immutable): drop --no-netlist-check');
  return out;
}
