# Final pre-mainnet review (28 Nov 2026)

**Verdict: NOT YET.** The contract is sound where money is concerned. I found no path that takes
funds owed to someone else, breaks solvency or lets a provably wrong result finalize. N-1 to N-6 are
fixed correctly. But four things should be fixed before a mainnet deploy that you announce:

1. **F-2 (contract + operator).** R-10 takeovers have no order between commitments. Two honest
   operators that both committed swap the claim back and forth on every poll until the window ends
   (9 swaps in 10 polls in the PoC, 67K gas each). An operator that committed *later* can take the claim
   from one that committed *first*. The operator half is an off-chain fix. Decide on the contract half
   now: the contract is immutable, and the fix is about three lines.
2. **F-1 (deploy procedure).** After `scripts/deploy.js` on chain 196 and `node scripts/build-web.js`,
   "Run a job" switches to mainnet but posts to the *testnet* stand-in processor. Every `postJob`
   from the site would revert. Fix this before you rebuild and push the site after the deploy.
3. **F-3 (deploy guards).** On chain 196, `deploy.js` accepts `--factory 0x0` (which turns off the
   TapeOut processor check) and `--treasury 0x0`. `deploy-stack.js` runs on mainnet, deploys the
   TapeOut stand-in and overwrites `deployments/196.json`. The defaults are right; the guards are cheap.
4. **F-4 (docs).** Many statements in the docs are out of date: "the bound does not yet cover every circuit", "R-1 to R-5 are open",
   "deploy.js defaults to 600 s", the old `leafGasBound` formula, and old CPU and 40-level gas figures.
   The README and HANDOFF deploy commands are refused on mainnet. Judges will read these docs. The list
   with correct values is below.

Once F-1 to F-3 are done (with F-2's contract half either fixed or accepted on purpose), it is ready
for a small mainnet deploy. F-4 must be done before the submission.

Scope: `contracts/` at `6fcb884`, compared with `pre-testnet-v2b-2026-11-27` and `pre-testnet-v2-2026-11-22`;
`scripts/deploy*.js` and `src/deploy-checks.js`, dry-run against a local ganache that reports chain 196
(throwaway key, no real network); `src/agents.js`, `src/mcp.js`, `src/config.js`, `scripts/build-web.js`
and `web/*.js`; the six docs named in the brief. I sent only read-only RPC calls to X Layer. This
review fixes nothing. Each PoC in [`test/review-3.test.js`](../test/review-3.test.js) states what
should hold, so it **fails while the finding is open**.

| ID | Severity | Finding | PoC (test/review-3.test.js) |
|---|---|---|---|
| F-1 | **Medium** (deploy, product) | After the mainnet deploy and a site rebuild, "Run a job" posts to the testnet processor `0x0834…d4e5` on chain 196, where `isCPU` is false, so every post reverts | `F-1: after the mainnet deploy, the rebuilt site's "Run a job" posts to a real mainnet TapeOut processor…` |
| F-2 | **Medium** (contract design + operator) | R-10 takeovers don't compare commitments: the shipped operators swap a claim endlessly, and a later committer can take an earlier committer's claim (and fee) at any time, even during a game | `F-2: two honest operators … do not trade it back and forth…`, `F-2: the operator that committed first keeps its claim…` |
| F-3 | Low (deploy) | On chain 196, `deploy.js` accepts factory 0 and treasury 0, and `deploy-stack.js` deploys a stand-in TapeOut and overwrites `deployments/196.json`. Neither script waits for confirmation after printing the parameters | `F-3: the mainnet deploy refuses a zero factory…`, `F-3: the playground deploy … refuses to run on X Layer mainnet` |
| F-4 | Low (docs) | Stale numbers and claims in README, HANDOFF, both submissions, the audit and the TAP draft (list below) | (docs) |
| F-5 | Low (UX) | No tool calls `cancel` (R-7) or `withdraw` (R-2): not the CLI, the MCP server or the site. A fee that no operator claims, or a payout credited to `owed`, needs a hand-built call | (argument) |
| F-6 | Low (judge UX) | The README quick-start deploy command (`--bond 0.001 --window 600`, with `RPC_URL` set to mainnet just above it) is refused by `deployProblems`. `bin/overclock.js` ignores `deployments/<chainId>.json` and always defaults to the v1 mainnet address | (dry run) |
| I-1 | Info (trust) | The TapeOut factory is a UUPS proxy whose owner is a contract (`0xB3D8…3138`, 171 bytes of code, probably a Safe). That owner could upgrade `isCPU` to accept any contract. The processors are beacon proxies whose beacon has owner 0, so netlists can't change. None of our docs say that Overclock trusts the factory owner | (read-only RPC) |
| I-2 | Info | Size: 23,533 of 24,576 bytes, 1,043 left. The testnet contract `0x52bD…5742` matches this source byte for byte, apart from immutables | (measured) |
| I-3 | Info | Test suite: 291 tests, 290 passed. `review M-3` (two approval pages) timed out once while the machine was busy with a fork run and the demo, and passed when run alone | (run) |

## Fix status (29 Nov 2026)

All findings are fixed on branch `t3/pre-mainnet-review-3-fixes`. The PoCs in
[`test/review-3.test.js`](../test/review-3.test.js) pass now and stay as regression tests, with new
cases for each fix; F-5 and F-6 are covered by [`test/cancel-withdraw.test.js`](../test/cancel-withdraw.test.js).

| ID | Status | Fix | Commit |
|---|---|---|---|
| F-1 | Fixed | `deploy.js` on chain 196 writes `machines` from `src/tapeout.js` `XLAYER.machines` (processor `0xb00f…5971`, Life #5, CPU #6, the values `src/mcp.js` uses) and keeps the v1 entry under `retired`. `build-web.js` takes mainnet machines only from `deployments/196.json` or `XLAYER.machines`, refuses a testnet processor there, and keeps "Run a job" on testnet until `deployments/196.json` has an `operatorUrl` | `5c31be7` |
| F-2 | Fixed (contract and operator) | `claim` takeover also requires the taker's commitment to be older than the current claimant's own commitment to the same claim (`cur == 0 \|\| at < cur`). No storage change and no gas change on a fresh claim; the takeover reads one more commitment. Each takeover moves the claim to a strictly earlier commitment, so the earliest committer wins and claims can't ping-pong. Mid-game takeovers stay allowed: the taker pays the same `bondFor` (it can't change during a claim), the copier is refunded exactly, and the taker answers the open games (regression test checks every balance after a mid-game takeover and a lost game). The operator compares both commitments before trying, tries at most once per job, leaves a job quietly to an earlier committer, and after a restart rebuilds its commitment only if its own trace gives the same claim (anyone can store any commitment hash). Runtime size 23,586 bytes (+53), 990 left | `ee2d214` |
| F-3 | Fixed | On chain 196 `deployProblems` refuses factory 0, a factory other than TapeOut's without `--other-factory`, and treasury 0; `deploy.js` checks the factory has code and answers `isCPU`, prints the parameters, then needs a typed "deploy" or `--yes` (without a terminal and without `--yes` it refuses). `deploy-stack.js` refuses chain 196 | `5c31be7` |
| F-4 | Fixed | Every row of the F-4 table, in README, HANDOFF, both submissions, the audit and the TAP draft (the TAP §6 interface now lists every public function and event, and §7 describes R-10 takeovers and cancel) | `79fb319`, `60004e2`, `e3e36d7`, `036e429` |
| F-5 | Fixed (CLI and MCP; no site button) | `overclock cancel N`, `overclock withdraw [--to A]`, MCP tools `cancel_job` and `withdraw` (23 tools now). Both check first (`src/chain.js` `cancelStatus`) and say when a cancel becomes possible or that nothing is owed | `234d164` |
| F-6 | Fixed | README quick start runs on testnet and shows the full mainnet command; `bin/overclock.js` resolves the contract through `src/config.js` (`OVERCLOCK`, then `deployments/<chainId>.json`, then the mainnet default) | `234d164`, `79fb319` |
| I-1 | Documented | README (status and limits), both submissions, security-audit.md (I-1) and the TAP draft (§6) say Overclock trusts the TapeOut factory owner (UUPS) for `isCPU` | `79fb319`, `60004e2`, `e3e36d7`, `036e429` |

Checked after the fixes: `npm test` 308 of 308 pass (with Playwright and Chromium; 36 minutes on a busy
machine), `npm run demo` (same gas as before: claim + finalize 248,678, dispute 2,344,771 over 14
transactions, check 676,952 vs bound 2,125,429; only the Overclock deploy grew, 5,142,393 to 5,153,861
gas) and `node scripts/bigjob.js` (1,000,000,812 steps, 317 s, 833 MB). `web/demo-run.json` and
`web/overclock.html` are regenerated. No gas figure quoted in the docs changed.

## F-1 (Medium): after the mainnet deploy, "Run a job" posts to the testnet processor

`scripts/deploy.js` writes `deployments/196.json` with `bondBps` and no `machines`. `scripts/build-web.js`
then treats mainnet as v2 (`v2Of(m)`), makes it the default network for "Run a job"
(`default: v2Of(m) ? 'mainnet' : 'testnet'`), and fills in the processor and machines from the *testnet* file:
`processor: m.machines?.life?.processor || t.machines.life.processor`, `machines: m.machines || t.machines`.

Simulated with the real scripts: `deploy.js --bond 0.01 --no-runner` on a ganache that reports chain 196,
then `build-web.js`. The page's config is `default: mainnet`, processor
`0x08348aec35f3a7a94fd11814f376b955e335d4e5`, life #2, cpu #3. That is the TapeOutLocal processor on
testnet. On X Layer mainnet `isCPU(0x0834…)` is `false` (read-only call to the factory), so every
`postJob` from the page reverts with "not a TapeOut processor". HANDOFF step 1 says to deploy, rebuild
and push, and Render deploys `main` automatically, so the site's main flow would break the day v2 goes live.

There is also no operator on mainnet (`operatorUrl: ''`), and the page has no cancel button (F-5). So
even with the right processor, a visitor's mainnet job waits with nobody to claim it. The fee can be
cancelled only after 4 windows (4 h), and only by a hand-built call.

Fix: on chain 196, have `deploy.js` write `machines: { life: { processor: '0xb00f10bb4b2f32c561bf90e205e543d0a2395971', circuitId: 5 },
cpu: { processor: '0xb00f…5971', circuitId: 6 } }`, the same values as `MACHINES` in `src/mcp.js`, and keep the
v1 address as `retired`. Or make `build-web.js` fall back to those values for mainnet. Keep "Run a job"
on testnet (an explicit `default`) until a mainnet operator is running.

## F-2 (Medium): R-10 takeovers have no order, so claims change hands endlessly

`claim()` lets anyone take over the current claim if they committed to the same claim before
`j.claimBlock`: `require(at != 0 && at < j.claimBlock)`. A takeover doesn't move `claimBlock` and
doesn't compare with the current claimant's own commitment. Any number of parties that committed
before the first claim can each take the claim, any number of times, until `finalize`, even mid-game
and after the window.

- **The shipped operators loop.** `Operator.takeOver` re-takes any claim identical to its committed one,
  and after a successful takeover it keeps the commitment (`this.committed.set(i, mine)`). Two bots that both
  computed the job and committed before the first claim landed swap the claim on every poll. PoC: 9
  takeovers in 5 polls each, 67,120 gas per takeover. `overclock operator` polls every 4 s, so that is
  about 900 transactions an hour per pair until the window closes. Who gets the fee comes down to the race
  between the claimant's `finalize` and the other bot's takeover at the end of the window. The two bots can be the hosted
  testnet operator and a judge's own.
- **A later commitment beats an earlier one.** A commits in block N, B commits in N+1, A claims in N+2,
  and B's claim in N+3 takes over (`N+1 < N+2`). review-2 states that "anyone who computes the result
  honestly and commits first has priority". That is false: the last taker before `finalize` wins.
- **Grief during a game.** A party with an earlier commitment can take over while it is the claimant's turn
  and then not reveal. The honest claim loses on timeout, the job takes a strike (its bond doubles), and
  the result is delayed. With an accomplice as challenger, the pair loses only `b/2`. The honest operator
  takes the claim back on its next poll, so this needs front-running every reveal. That is hard on X
  Layer's sequencer, but R-10 itself assumes it is possible.

No user funds are lost: every takeover refunds the previous claimant's bond exactly (`bondFor` can't
change during a claim), and the solvency invariant holds.

Fix (contract, before deploy): give each claim the commitment block that won it, and let only an
earlier commitment take over. For example, store `j.commitAt` in `claim` (`claimCommits[...]` of the
claimant's own commitment, or `type(uint64).max` when there is none) and require
`at < j.claimBlock && at < j.commitAt`. Then each claim can be taken over at most once, by the earliest committer.
Fix (operator, either way): before a takeover, read the current claimant's own commitment
(`claimCommits(claimCommitment(job, claimant, root, outputs, newState))`, which the operator can compute
from public data). Take over only if that is 0 or later than ours, and drop `committed` after one takeover.
A restarted operator also forgets its commitments (`committed` lives in memory). It can rebuild them
the same way.

## F-3 (Low): mainnet deploy guards miss the factory, the treasury and the playground script

Simulated on a ganache that reports chain 196:

- `deploy.js --bond 0.01 --no-runner --factory 0x0…0 --treasury 0x0…0 --fee-bps 1000` deployed. With
  factory 0, `_post` accepts any contract as a processor (`address(factory) == address(0) || …`). A
  processor that can change its netlist breaks the dispute game, which assumes netlists never change.
  With treasury 0, fees and the slashed pool are burned on `finalize` and `sweep`.
- `deploy-stack.js --bond 0.01 --window 3600 --no-runner` deployed `TapeOutFactoryLocal`, three
  circuits and an Overclock bound to that stand-in factory, and rewrote `deployments/196.json` (which the MCP
  server and the site read).
- Both scripts print every parameter, then deploy at once. Nobody gets the chance to stop a typo.

Fix: in `deployProblems` on chain 196, require `factory == XLAYER.factory` (or `--factory` with an
explicit `--i-know`), a non-zero treasury, and that the factory has code and answers `isCPU`. Make
`deploy-stack.js` refuse chain 196. Ask for a typed confirmation, or `--yes`, after printing the parameters on mainnet.
`RPC_URL` also defaults to mainnet in `deploy.js`. That is safer now that the checks refuse demo values,
but it is still a surprise.

## F-4 (Low): stale docs, with the correct values

Current figures: `web/demo-run.json` (reproduced by `npm run demo` today: same gas, except the
DirectEval baseline, which is 12 gas a generation higher); `node scripts/headline.js --machine cpu --fork --deploy` on a local fork
of mainnet today (v2 at this commit); the `depth-40 chain` line printed by `test/audit.test.js`; and
`deployments/*.json`.

| Where | Says | Should say |
|---|---|---|
| README.md:47, submission.md:93-94, submission.zh.md:58 | the bound "does not yet cover every circuit" (R-1) | R-1 and N-1 are fixed: adversarial shapes measure at most 74% of the bound (review-2) |
| README.md:288 | bound "30M gas by default" | the contract's default is 30M; `deploy.js` deploys 16,000,000 and mainnet refuses more than 2^24 (N-5) |
| README.md:200 (Run it) | `node scripts/deploy.js --bond 0.001 --window 600`, with `RPC_URL` set to mainnet just above | refused on chain 196: needs `--bond ≥ 0.01`, `--window ≥ 3600` and `--runner 0x…` or `--no-runner` (see F-6) |
| HANDOFF.md:91 | `node scripts/deploy.js --bond 0.01 --window 3600` | refused on chain 196: add `--runner 0x…` or `--no-runner` |
| HANDOFF.md:128-129 | "the bound misses memory cost (R-1)" (known gaps) | fixed (R-1, N-1) |
| HANDOFF.md:141-145 (step 1) | "`deploy.js` defaults to 600 s", "deploying with the defaults gives demo parameters and no runner (R-12)", "R-1 to R-5 are open" | default 3,600 s; mainnet refuses demo parameters; R-1..R-12 and N-1..N-6 are fixed; read review-2 and this review |
| HANDOFF.md:71 | hosted MCP "17 tools" | `src/mcp.js` registers 21 |
| HANDOFF.md:24 | evaluator matches on "86 mainnet circuits, 688/688" | 11,552 of 11,552 circuits (docs/conformance.json, as the README says) |
| submission.md:240, submission.zh.md:134 | "`deploy.js`'s 600 s default" | 3,600 s, and mainnet refuses less |
| submission.md:104-105 | jackpot "from the treasury's share" | from the watchers' pool (half of each slashed amount, never swept), capped at the minimum bond (R-4, R-8) |
| submission.md:247-250, submission.zh.md:138 | runner "picks the bond's size and can empty the pool, and anyone can `sweep()` it" (R-4, R-8) | fixed: one jackpot ≤ minimum bond, one commitment per job, `sweep` can't touch the pool |
| submission.md:251-253, submission.zh.md:139 | "The one-step gas bound has a known gap … R-1. A liar who loses can also re-claim … bonds are paid per round (R-3)" | fixed: R-1 and N-1 (bound), R-3 (each wrong claim doubles the bond) |
| submission.md:129 | "earn job fees, a liar's bond and a liar's bond when they catch one" | typo, the phrase is repeated |
| submission.zh.md:83 | slashed half "goes to the treasury to pay watchers' bonuses" | with a runner: half to the treasury, half to the separate jackpot pool; with none: all to the treasury |
| security-audit.md:195 | "Update 22 Nov … about 39 times the bound" | fixed by R-1 and N-1; point to review-2 |
| security-audit.md:206 | `maxLeafGas` "0 = 30M" | add: deployed with 16M (N-5) |
| security-audit.md:203-205, tap-optimistic-execution.md:332-336 | the bound is 40,000 a level + 1,500 a record + 30 a byte + the costliest child, + 300,000 | per circuit: `40,000 + 1,500 × (records, a REF counted twice) + 30 × bytes + 7,000 × REF target changes + memGas(2 × bytes + 1,024) + the costliest child's gas`; then `leafGasBound = 300,000 + that + memGas(Σ memory on the costliest path + 8,192)`, with `memGas(b) = 3w + w²/512`, `w = ⌈b/32⌉` |
| security-audit.md:213, tap-optimistic-execution.md:339-340 | 4-bit CPU: 921,886 measured vs 2,778,820 bound | **1,187,743 vs 2,785,593** (fork run today, at this commit) |
| security-audit.md:214, tap-optimistic-execution.md:340 | 40 nested REFs: 1,099,895 vs 2,038,910 | **1,008,401 vs 2,393,400** (`test/audit.test.js`) |
| security-audit.md:269-270, tap-optimistic-execution.md:274-275 | CPU dispute "2.65M gas over 14 transactions, 0.92M the one-step check" | **2,949,625 gas over 14 transactions, 1,187,743 the check** |
| security-audit.md:251-253 (M-5), tap-optimistic-execution.md:353-355 | a refused refund "goes to `slashed`" | it is credited to `owed` and collected with `withdraw` (R-2) |
| security-audit.md:228-231 (Slither) | `_pay`, `slashed += refund` | now `_send` (PAY_GAS, no return data) and `owed` |
| tap-optimistic-execution.md:356-358, :369-370 | jackpot `min(b, slashed)`; "can only come from money the contract already owes the treasury"; "at most what `slashed` holds" | `min(bond, jackpotPool)`: the minimum bond, from the watchers' pool |
| tap-optimistic-execution.md:300-301 | "The pool pays out in two ways: `sweep()` … and the forced-error jackpot" | two separate pools: `slashed` (swept) and `jackpotPool` (jackpots only) |
| tap-optimistic-execution.md:48, :321 | `bondFor = bond + fee × bondBps / 10,000` | `… << min(strikes, 32)` (R-3) |
| tap-optimistic-execution.md §6 (147-213) | "the interface … as it stands in this repository" | missing `commitClaim`, `claimCommitment`, `claimCommits`, `cancel`, `openedAt`, `cancelled`, `CANCEL_WINDOWS`, `withdraw`, `owed`, `fundJackpot`, `jackpotPool`, `strikes`, `gameBond`, `forcedUsed`, and the events `TakenOver`, `Cancelled`, `Owed`, `Withdrawn`, `JackpotFunded` |
| tap-optimistic-execution.md:6, :379 | "v2 is not deployed yet"; redeploying "first on testnet" is planned work | v2 is on testnet (`0x52bD…5742`) |
| tap-optimistic-execution.md:277 | `resolveLeaf` "(challenger, on time)" | anyone may call it, on time; the result depends only on the proofs |

These match: every demo number in README, submission.md and submission.zh.md (claim + finalize 248,678;
17,453×; 14 transactions; 6 rounds; 676,952 vs 2,125,429), the testnet figures (bond 0.001 + 100 %, 120 s,
2 %, maxLeafGas 16M, no runner, `slashed` 0.00055), `deployments/*.json`, the "291 tests" count, and
`web/overclock.html`, which rebuilds byte for byte from its sources.

## F-5 (Low): no way to `cancel` or `withdraw` without hand-building a call

Neither `bin/overclock.js`, `src/mcp.js`, `web/run.js` nor `web/board.js` calls `cancel` (R-7) or
`withdraw` (R-2). `post_job` and the site post jobs, but if nobody claims one (on mainnet no operator runs yet), the
poster has no button or tool to get the fee back after `CANCEL_WINDOWS` windows. A payout that a
recipient rejects goes to `owed`, and nothing offers `withdraw`. Fix: add a `cancel_job` and a
`withdraw` MCP tool and CLI command, and a Cancel button on "Run a job" once `openedAt + 4 × window` has passed.

## F-6 (Low): what a judge hits in the quick start

- `npm ci --include=dev`, `npm test` and `npm run demo` work. Without Playwright and Chromium, the
  browser tests skip cleanly. Ganache prints a µWS warning on Node 26 and falls back, which is harmless.
- README "Run it" sets `RPC_URL=https://rpc.xlayer.tech`, then runs `node scripts/deploy.js --bond 0.001 --window 600`.
  That prints three "refusing to deploy" lines (dry run). Show a testnet command instead, or the full
  mainnet one.
- `bin/overclock.js` uses `process.env.OVERCLOCK || XLAYER.overclock` on every chain. It doesn't go through
  `src/config.js` as the MCP server does. On testnet, without `OVERCLOCK`, it points at an address with no
  code. After the v2 mainnet deploy it keeps using v1 until `src/tapeout.js` is edited (HANDOFF lists
  that edit, but the CLI should read `deployments/<chainId>.json`).

## I-1 (Info): Overclock trusts TapeOut's factory owner

Read-only calls on chain 196:
- Factory `0x1f09…0761`: EIP-1967 implementation `0x336e…ae2a`, `UPGRADE_INTERFACE_VERSION` "5.0.0" (UUPS),
  `owner()` = `0xB3D85b42A045c1A88D800CAD0F55d2566a4D3138`, a 171-byte contract (the size of a Safe proxy).
- Processors (`cpus(0)`, `cpus(455)`): beacon proxies on beacon `0xf70d…991c`, whose `owner()` is `0x0`.
  So the processors' code, including `netlist()`, is fixed.

So the factory owner can upgrade `isCPU` to whitelist a contract whose `netlist()` changes over time.
A job on such a contract can't be disputed correctly. This is outside Overclock's control and fine to
accept, but the docs say only that Overclock "relies on TapeOut never changing a netlist". Add one
sentence on the factory owner to security-audit.md and the TAP draft.

## How the earlier fixes were checked

- **N-1.** `_latchD` now caches the last REF target exactly as `_bitAt` does, and `flatSize` counts a
  REF record twice. `_nState` is gone, and every caller reads `_nStateOf` after `flatSize` has set it. The
  review-2 adversarial shapes rerun at 28 % to 74 % of the bound. The demo check (676,952 against 2,125,429)
  and the CPU check (1,187,743 against 2,785,593) are under it with room to spare.
- **N-2.** The takeover clears `forcedCommit` and `forcedAt`, so the claim stops being forced: the runner
  can't reveal it, and `finalize` waits one window. `forcedUsed` stays set. Correct. The ordering problem
  is F-2, which is separate.
- **N-3 / I-2.** The operator commits before each honest claim and treats an existing commitment as done.
  In the testnet race (a liar claimed between the honest operator's commit and its claim), the honest
  claim reverts, `takeOver` returns false because the root differs, and the job retries with backoff. Once
  the liar is overturned the job reopens. The operator finds its commitment, which still counts because
  it is older than the new claim, and claims at the doubled `bondFor`. That is what
  `docs/testnet-run.md` shows. A same-root copy that lands first turns the operator's own claim
  transaction into a takeover (commit block < copy's block). The remaining operator gap is F-2.
- **N-4.** `Machine.cancel` deletes the request, then cancels through Overclock and forwards only the
  balance difference. `receive()` accepts only Overclock. Overclock's `_send` to the Machine (about 1K gas in
  `receive`) can't fail, so nothing gets stuck in `owed[Machine]`.
- **N-5 / N-6.** Both deploy scripts pass `maxLeafGas` (default 16M) and check it, and on chain 196
  they require `--bond ≥ 0.01`. Dry run on chain 196: the defaults are refused (no runner, no bond).
  X Layer's block gas limit is 210,000,000 today (`eth_getBlockByNumber`).
- **Solvency, fresh.** The contract holds Σ open fees + live claim bonds + open game bonds (`gameBond`) +
  `slashed` + `jackpotPool` + Σ `owed`. I checked every transition against that sum, the takeover included
  (it takes in `bondFor` and refunds the same amount; `bondFor` can't change while a claim lives).
  Payouts all go through `_send` (state written first, 50K gas, failures credited to `owed`). There is no
  path where the balance falls short of what is owed.
- **Size.** 23,533 bytes of runtime (solc 0.8.28, viaIR, 200 runs, shanghai), 1,043 left. A three-line
  F-2 fix fits.
- **Testnet bytecode.** `eth_getCode(0x52bD…5742)` on chain 1952 equals this commit's runtime with the
  immutables masked, so the testnet run exercised exactly this code.
