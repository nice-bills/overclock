# Pre-mainnet adversarial review (22 Nov 2026)

Scope: `contracts/Overclock.sol` (v2, branch `v2` at `c93dc6b`), the economics, and what the README,
`docs/submission.md`, `docs/submission.zh.md` and `docs/film-script.md` claim. Items already in
`docs/security-audit.md` are not repeated. This review fixed nothing. Each finding rated Medium or
higher has a PoC in [`test/review-opus.test.js`](../test/review-opus.test.js), and each PoC **fails on
the current contract**.

## Fix status

Fixed on branch `t3/contract-security-review-fixes`, one commit per finding (or group). Each PoC in
[`test/review-opus.test.js`](../test/review-opus.test.js) is now a regression test that asserts the
fixed behaviour.

| ID | Status | How |
|---|---|---|
| R-1 | Fixed | `_bitAt` keeps no per-signal memory; `leafGasBound` adds a memory term and a wide-REF calibration test |
| R-2, R-6, R-9 | Fixed | Every payout goes through `_send`: pushed with `PAY_GAS` and no return data copied, credited to `owed` for `withdraw` if the push fails |
| R-3 | Fixed | Each claim proven wrong doubles the job's bond (`strikes`, capped at 2^32) |
| R-4 | Fixed | A forced-error jackpot is at most the minimum `bond`, whatever the job's fee, and is paid only from `jackpotPool` |
| R-5 | Fixed | One forced-error commitment per job, ever (`forcedUsed`) |
| R-7 | Fixed | `cancel(jobId)`: the poster takes the fee back once the job has been open for a claim `CANCEL_WINDOWS` (4) windows with no claim |
| R-8 | Fixed | Half of each slashed amount goes to a separate `jackpotPool` (all of it to the treasury when there is no runner); `sweep()` sends only the treasury's part. `fundJackpot()` tops the pool up |
| R-10 | Fixed (claims); documented (`disputeOutput`) | Opt-in claim commitments: `commitClaim(claimCommitment(jobId, me, root, outputs, newState))` in an earlier block, then `claim`. If a copy of that claim got in first, `claim` takes it over: the copier gets its bond back and no fee, and the claim's games and window carry over. A copied `disputeOutput` is left as is: the cheat is still caught and slashed, so the protocol's guarantee holds and only who is paid changes. A watcher that cares can play the full `challenge` game instead |
| R-11 | Documented, no code change | A failed challenge restarts the window on purpose: every other watcher must get a full window to check the claim after a game ends. The stall is not free: each failed challenge costs the staller its whole bond b (the claimant gets b/2, the rest is slashed), and the honest claimant is paid for the wait. Posters with deadlines should pick a short-enough window and expect up to (2·rounds+1) windows per hostile challenger in the worst case. Capping challenges per claim would let a cheat's accomplice use up the cap and lock out honest watchers, which is worse |
| R-12 | Fixed | `scripts/deploy.js` defaults to a 3,600 s window, and on X Layer mainnet (chain 196) refuses a window under an hour and wants `--runner 0x…` or an explicit `--no-runner` (`src/deploy-checks.js`, `test/deploy-checks.test.js`) |

## Findings, most severe first

| ID | Sev | Where | Finding | PoC |
|---|---|---|---|---|
| R-1 | **High** | `Overclock.sol:539`, `:667` | The gas bound misses memory cost. A wide-REF circuit passes `postJob`, but its one-step check needs about 90M gas, so a lie on it can't be proven | `R-1: every circuit postJob accepts can be proven wrong…` |
| R-2 | Medium | `Overclock.sol:218`, `:448`, `:768` | Payouts are pushed. A claimant contract that rejects ETH holds a job (and its fee) hostage for as long as it likes, at no cost | `R-2: a claimant that refuses payment cannot hold a job hostage…` |
| R-3 | Medium (known) | `Overclock.sol:419` | A liar who loses can re-claim the same job right away, so it can stall the job round after round | `R-3 (known): a liar who was proven wrong cannot claim the same job again…` |
| R-4 | Medium (privileged) | `Overclock.sol:425`, `:146` | The forced runner and an accomplice can empty the whole `slashed` pool in one forced error, by posting a job whose fee scales the bond up | `R-4: the forced-error runner cannot empty the slashed pool…` |
| R-5 | Medium (privileged) | `Overclock.sol:379-401`, `:214` | The forced runner can hold any job forever for free: commit, claim an honest decoy, reveal it, then do it again | `R-5: the forced-error runner cannot hold a job forever…` |
| R-6 | Low | `:217`, `:765` | The treasury is immutable and is paid by push in `finalize`. A treasury that rejects ETH blocks every job with a fee | none |
| R-7 | Low | contract-wide | A poster can't cancel or refund a job nobody claims, so the fee is locked forever | none |
| R-8 | Low | `:762` | Anyone can call `sweep()` at any time. That empties the jackpot pool, so a watcher's forced-error reward can be griefed to 0 | none |
| R-9 | Low | `:445`, `:769` | `call` passes on all gas and copies the return data. The runner's refund, or a winner, can burn about 63/64 of the gas or return-bomb the caller | none |
| R-10 | Low | `:196`, `:340` | Front-running: anyone can copy an honest claim (same root and outputs) and take the fee, or copy a winning `disputeOutput` and take the prize | none |
| R-11 | Info | `:440` | A third party can stall an honest claim. Each failed challenge restarts the window, and a slowly played game lasts about (2·rounds+1) windows, for a cost of b | none |
| R-12 | Info | `scripts/deploy.js:21` | The deploy defaults are a 600 s window and no runner. Mainnet with the defaults would have demo parameters and no forced errors | none |

### R-1 (High): wide REFs get past `leafGasBound`

On every call, `_bitAt` allocates `sigPos = new uint256[](_countSignals(nl, nIn))`: one 32-byte word
per signal of the circuit it is walking. A REF record is 31 bytes but adds up to 255 signals. EVM
memory cost is `3w + w²/512`. The bound charges 1,500 gas per record plus 30 gas per byte, and never
counts signals.

- PoC: the sub-circuit is 255 NANDs (0 inputs, 255 outputs). The top circuit is 600 REFs to it plus one NAND, an 18.6 KB netlist.
- `postJob` accepts it: `leafGasBound` = **2,275,760** and `maxLeafGas` = 30M.
- The real `resolveLeaf` at the output NAND costs **89,968,724 gas**. That is 39× the bound and 3× a 30M block.
- So the watcher can't prove the lie inside a block, loses on `timeout`, and the wrong result finalizes. The liar keeps its bond and takes the fee.
- In TapeOut, REFs are free and the sub-circuit burns 255 transistors, so the attack is cheap.
- Who it reaches: any poster who runs third-party circuits. That includes Overclock's own runner, which posts the census's stuck machines, and certificates, where a miner the bench REFs can be wide. A wrong certificate saying "certified" is the worst case.
- Fix: stop allocating per-signal memory, by finding operand positions with `_sigPos` walks the way `_latchD` does. Or add a memory term to the bound: count signals and netlist bytes along the path, and charge `w²/512`. Or cap signals per circuit. Add a wide-REF case to the calibration tests.

### R-2 (Medium): a claimant that rejects payment holds the job hostage

`finalize` pays the claimant with `_pay`, which reverts when the receiver reverts. If the claimant
is a contract whose `receive` reverts, its honest claim can never finalize. Nobody else can claim,
challenges are closed once the window ends, and the poster has no refund path. Challenging doesn't
help either: a game the claimant wins also pays it through `_pay` (in `resolveLeaf` or `timeout`),
so that game can't settle and the challenger's bond is stuck. The contract can switch `receive` back
on whenever it likes, so the stall costs it only locked capital.

Fix: pull payments (credit `owed[addr]`, then `withdraw()`), or credit the amount when the push
fails, the same way M-5 handles the runner's refund.

### R-3 (Medium, known): a liar re-claims after losing

`_settle` clears the claim and reopens the job, and the same address can claim again. The PoC
re-claimed 4 times, and each round cost the liar one bond (3 ETH at fee 2, bondBps 10,000). The
testnet run shows the same thing, 4 times. Each round holds the job for a full dispute, up to about
(2·rounds+1) windows. Barring the address alone won't work, because a liar can just use a new one.

Fix: double the bond for each overturned claim on a job, or give the winning challenger the right
to claim first for one window.

### R-4 (Medium, privileged): the runner drains the pool

The jackpot is `min(b, slashed)`, where `b = bondFor(job)` grows with the fee. The runner posts its
own job with fee = `slashed` and commits a forced error. An accomplice catches it with one
`disputeOutput`. The runner then claims honestly and finalizes to get its fee back. PoC: the pool
went from 2 ETH to 0, and the pair netted +2 ETH. `security-audit.md` I-4 says the worst case is
"at most one bond", but the runner chooses how big that bond is.

Fix: cap the jackpot at the minimum `bond` (not `bondFor`), or pay it from a separately funded
budget with a per-epoch cap. Either way, describe the runner as able to take the pool.

### R-5 (Medium, privileged): the runner stalls any job for free

The loop is `commitForced`, then an honest `claim`, then `revealForced` after the window, then again
(the commitment is cleared on reveal). While a claim is under a commitment, a stranger can only
finalize after 2× the window, and the runner always reveals before that. PoC: 3 loops, 0 wei lost
beyond gas.

Fix: allow one commitment per job (`forcedUsed[jobId]`), and give other claimants priority after a
reveal.

## Readiness gaps (claims against code and recorded runs)

1. **"`postJob` refuses a circuit whose worst-case check would cost more than a block can hold"** (README, protocol step 1; submission, step 1). False: see R-1. Fix the contract first, or soften the claim.
2. **"Every circuit ever taped out can run at any size"** (README, "Why this needs TapeOut"; submission). Overstated: `postJob` refuses circuits with "check too costly" and traces over 2^64. Say "any circuit within the check bound".
3. **The testnet status is stale and contradicts itself.** `submission.md:182` and `submission.zh.md:106` list testnet Overclock `0x3e53…` as "predates v2". But `deployments/1952.json` holds v2 at `0xc17c…`, and `docs/testnet-run.md` records v2 runs. The README never says v2 is live on testnet. Judges will see three different stories.
4. **"Watchers earn even when nobody cheats" / "Overclock plants forced errors"** (README step 7, submission step 5, film shot 11). No deployment has a runner: testnet `runner` is zero and the `deploy.js` default is none. Forced errors have only run on a local chain. Also, anyone can empty the jackpot pool with `sweep()` (R-8), and the runner can empty it too (R-4).
5. **The testnet runs use TapeOutLocal, not TapeOut.** `testnet-run.md` says so, but the README's "Try it free on testnet" text doesn't, and it suggests the real stack.
6. **The testnet window is 120 s, and the mainnet deploy default is 600 s.** `security-audit.md` L-2 says to use hours. No doc names the window planned for the v2 mainnet deploy.
7. **The resolveLeaf number differs between docs.** A fresh `npm run demo` gives 911,340 (bound 1,721,630), which matches the README and submission. `security-audit.md`'s I-1 table still says 910,976, so update the audit. **Resolved:** after the contract fixes, the demo rerun gives 676,952 (bound 2,125,429), and the README, both submissions, the film script, `security-audit.md`'s I-1 table and the TAP draft all quote those figures.
8. **"A lie on a big job always risks more than the job pays"** (README step 6). True only when `bondBps >= 10,000`, which is a deploy argument, and only once per round: see R-3.
9. **The submission says the demo video is "to be added".** The MCP `certify` and `get_certificate` tools that shot 10 needs do exist (`src/mcp.js`).
10. **The film's Rules say "Say only what exists",** but shot 11's voiceover says Overclock plants forced errors, and no deployment runs a forced-error runner (see 4).
