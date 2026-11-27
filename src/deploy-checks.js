// Checks on Overclock's constructor arguments before a deploy (review R-12). On X Layer mainnet the
// demo defaults would be a mistake: a short challenge window gives watchers too little time, and
// without a forced-error runner nobody plants forced errors, so watchers earn only from real cheats.

export const MAINNET_CHAIN_ID = 196;
export const MIN_MAINNET_WINDOW = 3600; // seconds; security-audit.md L-2 says hours
const ZERO = '0x0000000000000000000000000000000000000000';

/** Problems with a deploy's arguments, as sentences; empty when it may go ahead. */
export function deployProblems({ chainId, window, runner = ZERO, noRunner = false }) {
  const out = [];
  if (!Number.isInteger(window) || window <= 0) out.push(`the window must be a positive number of seconds (got ${window})`);
  if (Number(chainId) !== MAINNET_CHAIN_ID) return out;
  if (window < MIN_MAINNET_WINDOW) out.push(`a ${window} s challenge window is too short for mainnet: use --window ${MIN_MAINNET_WINDOW} or more`);
  const hasRunner = runner && runner.toLowerCase() !== ZERO;
  if (!hasRunner && !noRunner) out.push('no forced-error runner: pass --runner 0x... (a dedicated key), or --no-runner to deploy without forced errors on purpose');
  if (hasRunner && noRunner) out.push('--runner and --no-runner contradict each other');
  return out;
}
