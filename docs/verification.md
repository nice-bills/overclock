# Verification

What is checked by machine beyond the unit tests, what it covers, and what it does not. Run it with:

```sh
npm run verify            # drift check, then TLC on every spec/tla/*.cfg (needs Java 17+; downloads TLC once)
npm run verify -- --drift # the drift check only (also part of `npm test`, no Java needed)
node --test test/chaos.test.js   # the chaos simulations (part of `npm test`)
```

There are three parts:

1. **Drift.** The model's constants come from the contract, not from a hand copy.
2. **Model checking.** A TLA+ model of the money and race layer, checked with TLC.
3. **Chaos.** The off-chain agents run against a bad RPC and get restarted.

## 1. Drift: the model is tied to the contract

`scripts/verify.js` reads `contracts/Overclock.sol` and generates `spec/tla/OverclockConstants.tla`:

- `MAX_STRIKES`, `CANCEL_WINDOWS`, `PAY_GAS`, `CALLBACK_GAS`, and the constructor bounds on `feeBps` and `bondBps`;
- a SHA-256 fingerprint of the bodies of the 22 modelled functions (`bondFor`, `claim`, `finalize`, `commitClaim`, `cancel`, `_reopen`, `withdraw`, `challenge`, `_open`, `_move`, `reveal16`, `pick16`, `resolveLeaf`, `disputeOutput`, `timeout`, `commitForced`, `revealForced`, `_settle`, `_slash`, `fundJackpot`, `sweep`, `_send`), with comments and whitespace removed.

It also checks that `_settle` and `_slash` still contain the exact payout lines the model and the outcome table below use.

So if the contract changes in any modelled function, the committed file goes stale and `test/verify.test.js` fails in `npm test`. To fix it, re-read `spec/tla/Overclock.tla` against the new code, then run `npm run verify -- --write`. A change that only touches comments does not count as drift. The test checks this too.

### The outcome table (what `_settle`, `_slash` and `finalize` pay)

`b` is the game's bond (`gameBond`, which equals the claim's bond). `cut = b - b/2`. When there is a forced-error runner, `toPool = cut/2`; otherwise it is 0.

| Event | Challenger | Claimant | Runner | `slashed` (treasury) | `jackpotPool` |
|---|---|---|---|---|---|
| Claim proven wrong, not forced | `2b - cut` | loses its deposit `b` | | `+ cut - toPool` | `+ toPool` |
| Forced claim caught | `b + min(minBond, pool)` | (is the runner) | `b` back | | `- jackpot` |
| Challenge lost (claim right) | loses `b` | `+ (b - cut)`, window restarts | | `+ cut - toPool` | `+ toPool` |
| Stale game, `timeout` | `b` back | | | | |
| `finalize` | | `bond + fee - fee·feeBps/10⁴` | | treasury is paid `fee·feeBps/10⁴` directly | |
| `revealForced` | | | `b` back, job reopens | | |
| `cancel` | | | | poster gets `fee` back | |

Every payout goes through `_send`. A push that fails is credited to `owed` and collected later with `withdraw` (R-2).

## 2. Model checking (TLA+, TLC 1.7.4)

`spec/tla/Overclock.tla` models one job: `postJob`, `commitClaim`, a fresh `claim`, the R-10 takeover with the F-2 rule (the earliest commitment wins), `finalize` (including the second window for a forced claim), `cancel`, `challenge`, and the bisection `reveal16` / `pick16` / `resolveLeaf`, abstracted to `Depth` rounds. It also models `disputeOutput`, `timeout` (including stale games), `commitForced`, `revealForced`, `_settle`, `_slash`, `sweep`, `withdraw`, and `_send`'s fallback to `owed`.

There are three actors:

- `Op`: the honest operator.
- `Wt`: the honest watcher, who also posted the job.
- `X`: the adversary. X copies claims, lies, griefs, is the forced-error runner, and refuses every payment pushed to it. The treasury refuses payments too.

X's commits, claims, takeovers and challenges are limited by `Budget`. Its moves inside a game are not limited.

### Properties

| Property | Kind | Meaning |
|---|---|---|
| `TypeOK` | invariant | variables stay in range |
| `Solvency` | invariant | the contract holds at least what it owes |
| `ExactAccounting` | invariant | it holds exactly what it owes: no wei is created, lost or locked |
| `NoDoublePayout` | invariant | the fee leaves once, by `finalize` or by `cancel`, never both |
| `WrongNeverFinal` | invariant | a wrong claim (bad trace or bad result bits) never finalizes, given a timely watcher |
| `GamesCounted` | invariant | `openGames` equals the number of live games on the current claim |
| `TakeoverOrder` | action | a takeover moves the claim to a strictly earlier commitment (F-2) |
| `NoStuckJob` | liveness | every job ends finalized or cancelled |
| `GamesClose` | liveness | every game closes |
| `OwedDrains` | liveness | every `owed` balance is eventually withdrawn |

### Results

All four configs use `W = 1` (the window, in ticks), `Depth = 1`, `MaxBlock = 2`, `Budget = 2`, `BaseBond = 3`, `Fee = 100`, `FeeBps = 200` and `BondBps = 5000`, with X as the runner. These are the results of `npm run verify` on 2026-11-30:

| Config | Expect | Result | Distinct states | Generated | Depth |
|---|---|---|---|---|---|
| `Overclock.cfg` (the shipped contract) | pass | no error, all 10 properties hold | 242,326 | 806,089 | 25 |
| `Overclock_Buggy.cfg` (F-2 put back) | `TakeoverOrder` violated | violated, as expected | 2,939 | 5,157 | 7 (trace length) |
| `Overclock_BuggyR2.cfg` (R-2 put back) | `NoStuckJob` violated | violated, as expected | 27,970 | 62,791 | 6 (trace length) |
| `Overclock_BuggyStale.cfg` (stale games play on) | `Solvency` violated | violated, as expected | 16,206 | 35,538 | 8 (trace length) |

The buggy configs stop at the first counterexample, so their state counts change from run to run (TLC runs on several threads). `scripts/verify.js` fails if any run explores only one state, so an empty model cannot pass.

The shipped spec was also run once at larger bounds, with 4 workers and a 15-minute limit. These runs are not part of `npm run verify`. To repeat one, copy `Overclock.cfg`, change the constant, and run TLC on the copy as `scripts/verify.js` does.

| Bounds changed | Result | Distinct states | Depth |
|---|---|---|---|
| `Depth = 2` (two bisection rounds) | no error | 522,346 | 28 |
| `W = 2` (the watcher may wait a tick) | no error | 718,071 | 29 |
| `Budget = 3` (one more adversary move) | stopped at the 15-minute limit, 463,051 states still queued; no violation in the part explored | 1,329,384 (partial) | 16 (partial) |

### The buggy configs reintroduce the real bugs

- **F2** drops exactly the clause `cur == 0 || at < cur` that commit `ee2d214` added to `claim`. TLC finds the ping-pong from the review-3 proof of concept: Op and X both commit, X claims, Op takes over, and X takes it back.
- **R2** turns every push to a refusing recipient into a revert of the whole call, which is how `_send` behaved before `2997985`. TLC finds X claiming the right result and refusing payment, so `finalize` can never succeed.
- **STALE** removes the `gameClaim` check from `_move` and `timeout`. TLC finds a game opened against a claim that another game already overturned, then settled a second time against money that is no longer there.

### The invariants are not vacuous (mutation runs)

Each mutant below was checked once against `Overclock.cfg` and failed, as it should:

| Mutation | Caught by |
|---|---|
| The watcher never challenges (and is not urgent) | `WrongNeverFinal` |
| `finalize` ignores open games | `WrongNeverFinal` |
| `_settle` pays the winner 1 wei more | `Solvency` |
| No fairness on `timeout` (nobody ever calls it) | `NoStuckJob` / `GamesClose` (temporal) |

The last mutant matters: the model's liveness rests on someone calling `timeout`. The off-chain operator did not do this, which is decision 4 below.

## 3. Chaos tests (`test/chaos.test.js`)

The operator and the watcher from `src/agents.js` run against an in-process ganache, through `test/helpers/chaos-proxy.js`. The proxy is a JSON-RPC proxy that injects faults from a seeded PRNG:

- latency;
- `502 Bad Gateway` HTML pages;
- lost responses (the transaction is sent, the answer is a 502);
- socket resets;
- hangs that end in a client timeout;
- lagging reads (served from a block or two behind).

Agents are also restarted with no memory. Everything is local: no real network and no real keys.

| Test | What must hold |
|---|---|
| Operator restarted mid-dispute | it answers the open game on its claim, wins, and finalizes |
| Challenger stops playing (at its pick, or at the leaf) | the operator times it out, wins both games, and finalizes |
| Watcher restarted mid-dispute | it adopts its game (replaying `Revealed16`), opens no second challenge, and wins |
| Challenge whose response was lost | adopted, not sent again (no second bond) |
| `pending()` read from a lagging node | the watcher does not pick from stale nodes |
| Wallet-approved transaction whose lookup gets a 502 | it is found, not reported as failed |
| Seeds 7 and 1337: 4 jobs, a liar, an operator, a watcher, faults on every call, random restarts | every lie is overturned by the watcher, every job finalizes, every game closes, the liar wins nothing, nobody is left owed |

The browser pages get the same treatment in their own tests:

- `test/web.test.js`: Run a job keeps tracking through 502 pages, and shows an overturned claim as overturned.
- `test/review-offchain.test.js`: the approval page retries a lost report as sent.

## What is not verified

- **The one-step check.** The model reduces the trace, the Merkle proofs and the gate re-execution in `resolveLeaf` / `disputeOutput` to the content of the claim: right, wrong trace, or wrong result bits. A right leaf can never be proven wrong, by assumption. That logic is covered by the TAP-02 conformance vectors and the audit tests (`test/audit.test.js`, `test/review-*.test.js`), not by the model.
- **One job at a time.** `slashed`, `jackpotPool` and `owed` are shared across jobs in the contract. The model has one job, so whether one job's money can pay out for another is checked only by tests.
- **Small bounds.** `W ≤ 2`, `Depth ≤ 2`, two blocks, and an adversary with two or three disruptive moves. A bug that needs a longer run is not excluded.
- **Timely honest parties.** `Urgent` stops time from passing an honest party's last chance to act. Every optimistic protocol needs this assumption. In practice it means the watcher must poll well inside the window.
- **Not modelled:**
  - gas: `PAY_GAS`, the `pay gas` and `callback gas` requires, and `maxLeafGas`;
  - the finalize callback to the poster;
  - `fundJackpot` (the pool only grows in the model);
  - `continueJob`, `postJob`'s input checks, `MAX_STRIKES` saturation;
  - several claims with different wrong contents in one round.
- **TLC runs with `-deadlock`.** A state with nothing enabled is not reported as an error. Stuck jobs are caught by the liveness properties instead, which the R2 config shows works.
- **No proof assistant.** The Lean part was dropped (see the decision log). Nothing here is a proof for unbounded parameters.
- **Off-chain code.** Only the agents (`src/agents.js`) and the wallet bridge have chaos tests. The MCP tools, the CLI and the web pages have ordinary tests. No model covers them.

## Decision log

1. **TLA+ over a Solidity fuzzer for the race layer.** The bugs that mattered (F-2, R-2, stale games) are about the order of actions by several parties. Exhaustive search over interleavings finds them at tiny bounds. A fuzzer would have to stumble into them.
2. **Constants and a fingerprint are generated, never copied.** A model that silently drifts from the contract is worse than no model. The drift check runs in `npm test`, so it needs no Java.
3. **Lean skipped.** Downloading the toolchain took over 30 minutes on this machine, past the time budget. Instead, the outcome table's formulas are pinned by literal checks on `_settle` and `_slash` (section 1).
4. **The operator now calls `timeout`.** The model assumed someone closes a game whose challenger stopped playing (weak fairness on `Timeout`). In the agents, only the challenger ever called it. A griefer who challenged an honest claim and then went quiet kept `openGames > 0` forever: no finalize, and the operator's bond and the fee stayed locked. Fixed in `Operator.playGames`, with a chaos test. The mutation run in section 2 shows the model fails without that assumption.
5. **Flaky reads are retried, never reported as failures, wherever a transaction was already sent.** These are the wallet bridge's lookup, the approval page's report, and the Run a job tracker. A sent transaction reported as failed makes people send it again and pay twice.
6. **Larger bounds are run by hand, not in `npm run verify`.** `Depth = 2` and `W = 2` took 8 to 9 minutes each and found nothing new. `Budget = 3` did not finish in 15 minutes: the adversary's budget is what makes the state space explode. The default run stays near 1.5 minutes so people actually run it.
7. **No contract changes.** The review found no contract bug, and a change to the contract would need a new audit pass and a redeploy. Contract findings get a failing test and a report, not a fix.
