// Checks on Overclock's constructor arguments before a deploy (review R-12, review-2 N-5 and N-6). On X
// Layer mainnet the demo defaults would be a mistake: a short challenge window gives watchers too little
// time; without a forced-error runner nobody plants forced errors, so watchers earn only from real
// cheats; a tiny minimum bond makes stalling a claim and lying on a fee-0 job almost free; and a check
// allowed more gas than one transaction may carry could not be proven at all. All of them are immutable.

import { parseEther } from 'ethers';

export const MAINNET_CHAIN_ID = 196;
export const MIN_MAINNET_WINDOW = 3600; // seconds; security-audit.md L-2 says hours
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
 * value as typed (OKB), or undefined when it was not passed.
 */
export function deployProblems({ chainId, window, runner = ZERO, noRunner = false, bond, maxLeafGas = DEFAULT_MAX_LEAF_GAS }) {
  const out = [];
  if (!Number.isInteger(window) || window <= 0) out.push(`the window must be a positive number of seconds (got ${window})`);
  if (!Number.isInteger(maxLeafGas) || maxLeafGas <= 0) out.push(`--max-leaf-gas must be a positive number of gas (got ${maxLeafGas})`);
  let wei = null;
  if (bond !== undefined) {
    try { wei = parseEther(String(bond)); } catch { out.push(`--bond must be an amount in OKB (got ${bond})`); }
  }
  if (Number(chainId) !== MAINNET_CHAIN_ID) return out;
  if (window < MIN_MAINNET_WINDOW) out.push(`a ${window} s challenge window is too short for mainnet: use --window ${MIN_MAINNET_WINDOW} or more`);
  const hasRunner = runner && runner.toLowerCase() !== ZERO;
  if (!hasRunner && !noRunner) out.push('no forced-error runner: pass --runner 0x... (a dedicated key), or --no-runner to deploy without forced errors on purpose');
  if (hasRunner && noRunner) out.push('--runner and --no-runner contradict each other');
  if (bond === undefined) out.push(`no --bond: mainnet needs the minimum bond chosen on purpose (${MIN_MAINNET_BOND} OKB or more), not the 0.001 demo default`);
  else if (wei !== null && wei < parseEther(MIN_MAINNET_BOND)) out.push(`a ${bond} OKB minimum bond is too small for mainnet: use --bond ${MIN_MAINNET_BOND} or more`);
  if (maxLeafGas > MAX_MAINNET_LEAF_GAS) out.push(`--max-leaf-gas ${maxLeafGas} is over ${MAX_MAINNET_LEAF_GAS} (a per-transaction gas cap like EIP-7825 would make such checks unprovable): use ${DEFAULT_MAX_LEAF_GAS}`);
  return out;
}

/** The deploy's parameters as lines to print before deploying. */
export function describeParams(p) {
  return Object.entries(p).map(([k, v]) => `  ${k.padEnd(11)} ${v}`).join('\n');
}
