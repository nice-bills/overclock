# Review 4: what is left before the mainnet deploy and the submission (30 Nov 2026)

Gap-finding pass on branch `t3/60273ff0` (from v2 `4669787`, 344/344 green). Nothing was fixed here. Nothing was
sent to any network; the only network calls were read-only (`eth_getBalance`, `eth_gasPrice`, `eth_getBlockByNumber`
on `rpc.xlayer.tech`, a GET of the live site, one MCP `initialize`). New tests: [`test/review-4.test.js`](../test/review-4.test.js)
(two `todo` tests that fail today and reproduce P0-1 and P0-2, one passing guard).

**Count: 6 P0, 8 P1, 7 P2.** A fix pass on 30 Nov (branch `t3/review-4-gap-fixes`) fixed everything that is code or text; P0-2, P0-3, P0-4 and P2-5 are marked **Owner** because only the owner can do them (money, merging to `main`, the video, `npm publish`). The `todo` test for P0-1 now passes and is no longer a `todo`. Sizes: S = under an hour, M = a few hours, L = a day or more.

## P0: must fix before the mainnet deploy or the submission

| # | Finding | Evidence | Fix (one line) | Size | Fix status |
|---|---|---|---|---|---|
| P0-1 | **A forced-error runner that restarts finalizes its own deliberate lie.** The salt of a forced claim lives only in memory (`this.salts = new Map()`). After a restart (any Render redeploy, a crash) the bot cannot reveal, then sees "my claim, window over" and calls `finalize`, which the contract lets the `forcedRunner` do after one window instead of two. A deliberately wrong result becomes the job's final result and the runner takes the fee | [src/agents.js:183](../src/agents.js:183), [src/agents.js:260](../src/agents.js:260), [contracts/Overclock.sol:287](../contracts/Overclock.sol:287); `todo` test *a restarted forced-error runner does not finalize its own deliberately wrong claim* fails with "a deliberately wrong claim was finalized" | Write the salt to disk (0600) before `commitForced`, and never `finalize` a job whose on-chain `forcedAt == claimCount` without the salt. Simplest for this deadline: deploy mainnet with `--no-runner` | S | **Fixed.** `Operator` writes the salt to disk (0600, `OVERCLOCK_SALT_DIR` or the temp dir) before `commitForced`, reveals from the file after a restart, and never finalizes a job whose on-chain `forcedAt == claimCount` without the salt. It also skips a forced round the contract already used. Tests in `test/review-4.test.js` |
| P0-2 | **The budget cannot pay for one claim on mainnet v2.** `deploy.js` refuses a mainnet bond under 0.01 OKB (N-6), so every claim locks at least 0.01 OKB + the fee. The deployer/treasury wallet holds **0.002413 OKB** (read 30 Nov). The runner's guard needs bond + fee + reserve + floor ≈ 0.0108 OKB before it starts. PLAN §3's "redeploy, about 100 runs and one flagship certificate" on 0.0024 OKB is no longer possible | [src/deploy-checks.js:17](../src/deploy-checks.js:17), [src/runner.js:200](../src/runner.js:200) (`budgetBlock`), [PLAN.md](../PLAN.md) §3; `todo` test *the mainnet budget covers at least one runner claim* fails: 2.41e15 < 1.08e16 wei | Decide: get ≥ 0.05 OKB (grant ask already drafted in `docs/outreach/grant-ask.md`), or deploy v2 to mainnet as "deployed, no runs yet" and say so. Do not lower the 0.01 floor | S (decision) | **Owner.** The money decision: no code change; the `todo` test stays until the budget changes |
| P0-3 | **Judges get an old build.** Render deploys `main`; `main` is 34 commits behind `v2`. The live page (438 KB) lacks the round-2 judge fixes ("Watch it work, no wallet needed", the replay tx links, the no-wallet exits); the repo build is 1.2 MB | `git rev-list --count origin/main..origin/v2` = 34; live HTML has 0 matches for "Watch it work"; sha256 of live vs `web/overclock.html` differ | After the last pass, merge `v2` into `main` and check the live page again | S | **Owner.** Merging `v2` into `main` |
| P0-4 | **No demo video.** It is one of the five judging criteria; the plan is ready but nothing is recorded | [docs/submission.md](submission.md) "Demo video: not recorded yet"; [docs/film-plan.md](film-plan.md) "Nothing here has been recorded" | Record from film-plan.md by 3 Dec; leave 4–5 Dec for the form (PLAN I4) | L | **Owner.** The film |
| P0-5 | **The headline says "every input", but 1,413 miners were checked on a sample.** Submission one-liner: "checks FabX miners on every input instead of a sample". fabx-findings: 619 groups (1,413 miners) were checked on 4,096 pseudo-random input sequences, and 717 of the 1,317 certificates were replayed off-chain with no Overclock job at all. README says "A certificate … is a finalized Overclock job" and "Every claimed FabX miner … has one" | [docs/submission.md](submission.md) "One line"; [docs/fabx-findings.md:18](fabx-findings.md:18), [:26-30](fabx-findings.md:26); `docs/certificates/*.json`: 717 with `chain.settlement = null`, `job = null` | Say "every input for 567 combinational groups (4,556 miners); 4,096 random sequences for sequential ones", and "1,317 verdicts, 600 of them settled as Overclock jobs on a local chain" | S | **Fixed.** README, `docs/submission.md` and `.zh.md`, the site, film plan and script say "every input" only for the 567 combinational groups (4,556 miners), 4,096 random sequences for 619 sequential groups (1,413 miners), and "1,317 verdicts, 600 settled as jobs on a local chain, 717 replayed off-chain" |
| P0-6 | **After deploy, the v1 address is still hard-coded.** If v2 goes to mainnet without these edits, the board, MCP and skill keep reading v1 | [web/board.js:13](../web/board.js:13) `DEFAULT` + `DEFAULT_BLOCK`, [src/tapeout.js:13](../src/tapeout.js:13), [skills/overclock/SKILL.md:24](../skills/overclock/SKILL.md:24), README status box, both submission docs; the board snapshot (`scripts/snapshot-board.js`) is for v1 | Derive board/tapeout defaults from `deployments/196.json` at build time (as `run.js` already does), then re-snapshot | S | **Fixed.** `src/tapeout.js` imports the address from `deployments/196.json`; `scripts/build-web.js` fills the board's default contract and first block and the page's link from it; SKILL.md points at the file. Test: a build from a changed file. After the deploy only that file (and the prose status boxes) change; re-snapshot with `scripts/snapshot-board.js` |

## P1: should fix

| # | Finding | Evidence | Fix | Size | Fix status |
|---|---|---|---|---|---|
| P1-1 | Forced errors have no production entry point. Only tests pass `forced:` to `Operator`; the CLI, MCP and `scripts/runner.js` never do. Deploying with `--runner` makes an immutable role nobody can play | `grep -rn "forced:" bin src scripts` → none; [src/agents.js:182](../src/agents.js:182) | Deploy with `--no-runner` (then all slashes go to the treasury) and keep forced errors as "designed" | S | **Documented.** No code: deploy with `--no-runner` ([docs/deploy-rehearsal.md](deploy-rehearsal.md)) |
| P1-2 | The job board never shows a cancelled job as cancelled: no `Cancelled` topic, and `cancelled` isn't in the `jobs()` struct, so a cancelled v2 job reads "open" forever | [web/board.js:31-44](../web/board.js:31), [web/board.js:288](../web/board.js:288) | Add the `Cancelled` topic (and `TakenOver`) and read `cancelled(jobId)` | S | **Fixed.** The board reads `cancelled(jobId)` and shows "cancelled"; `Cancelled` is in the ticket and the feed. e2e test (EN and 中文) |
| P1-3 | "Run a job" has no cancel button. On mainnet (window 3,600 s) an unclaimed job's fee is stuck for 4 h, then only the CLI or MCP `cancel_job` can get it back | [web/run.js](../web/run.js): no `cancel` anywhere; [contracts/Overclock.sol:312](../contracts/Overclock.sol:312) | Show "Take your fee back" once `openedAt + 4·window` passes | S | **Fixed.** "Run a job" shows "Take your fee back" once `openedAt + 4 × window` has passed, sent through the same wallet path (`cancel`). e2e test |
| P1-4 | The treasury defaults to the deploying hot key, which is also the deployer and the wallet that will hold the runner money | [scripts/deploy.js:34](../scripts/deploy.js:34) `treasury = arg('treasury', wallet.address)` | Pass `--treasury` (a separate address) on mainnet; make it mandatory in `deployProblems` | S | **Fixed.** `deployProblems` refuses chain 196 without `--treasury`. Test |
| P1-5 | Present-tense overclaims: README goal 1 "Overclock runs each of them past what the chain allows … nobody has to ask" (3 of 1,014 have run); goal 2 "settles the result on X Layer as a certificate" (none on X Layer); meta/OG/Twitter descriptions "settles them on X Layer"; README "Any machine on X Layer, run in full" | [README.md:13-14](../README.md:13), [web/index.html](../web/index.html) `<meta name="description">`; `web/runs.json`: 3 runs, 0 certificates | "will run" / "built to run"; certificates "issued on a local chain, settle on X Layer when v2 is live" | S | **Fixed.** Goal 1 and 2 of the README, the meta, OG and Twitter descriptions and the headline say "can be run" / "built to", and certificates "settle on X Layer once v2 is live" |
| P1-6 | The numbers come from two different snapshots: census 27 Oct (11,074 circuits, 397 processors) vs conformance 17 Nov (11,575 circuits, 425 processors). 1,014 / 213 on the Floor and in the film are 34 days old | `docs/conformance.json` `summary.census` vs `summary.circuits` | Re-run `scripts/census.js` (read-only) and update README, film captions, submission | S | **Fixed.** `scripts/census.js` re-run on 30 Nov 2026 at block 77,300,133 (read-only): 12,027 circuits, 463 processors, 1,864 machines, 1,071 held back, 238 holders, 1,036 of them FabX miners. README, PLAN, submission EN/ZH, film plan and script, holders CSV use it. The conformance sweep keeps its own 17 Nov date (11,575 circuits), and the text says so |
| P1-7 | Runtime bytecode is 23,586 bytes, 990 under EIP-170. One more contract fix could make the mainnet deploy revert (and burn ~0.0001 OKB of a 0.0024 budget) | measured on ganache; guard test *Overclock runtime bytecode stays under the EIP-170 limit with a margin* | Keep the guard; run deploy.js against a chain-196 fork (`npm run fork`) before the real one | S | **Fixed.** `npm run rehearse` ([scripts/rehearse-deploy.js](../scripts/rehearse-deploy.js)): the mainnet `deploy.js` command on a local fork of chain 196 with throwaway keys; it refuses a non-local RPC. Ran once: **5,153,880 gas, 0.000103 OKB at 0.02 gwei** ([docs/deploy-rehearsal.md](deploy-rehearsal.md)). The EIP-170 guard stays |
| P1-8 | PLAN.md money and timeline are stale (the 0.0024-OKB plan, "deploy v2 on mainnet 22 Nov") and the plan has no status column, so the owner can't see what's left | [PLAN.md](../PLAN.md) §3, §5 | Add the status table below to PLAN.md | S | **Fixed.** Status table and corrected money, timeline and gas numbers in PLAN.md; the plan now reads "deploy when the owner approves" |

## P2: nice to have

| # | Finding | Evidence | Fix | Size | Fix status |
|---|---|---|---|---|---|
| P2-1 | `web/world.js` (320 lines) is never built into the page; only a test checks its first line | [scripts/build-web.js](../scripts/build-web.js) has no `world`; [test/web.test.js:109](../test/web.test.js:109) | Move it next to `contracts/World.sol` or delete it | S | **Fixed.** Moved to `contracts/world-page.js`; test path updated |
| P2-2 | Every bot and page waits for one confirmation (`tx.wait()`). X Layer makes 1 s blocks (checked: 32,090 blocks in 32,090 s) and rarely reorgs, but the runner writes `runs.json` after one confirmation | [src/runner.js:352](../src/runner.js:352), [src/agents.js:163](../src/agents.js:163) | `wait(2)` before writing runs.json | S | **Fixed.** The runner and its operators wait for 2 confirmations on a real chain (`RUNNER_CONFIRMATIONS`, default 2; 1 on a local chain). Test |
| P2-3 | The board doesn't show `TakenOver`, `Owed` or `Withdrawn`, so a takeover looks like the claimant changed by magic | [web/board.js:31](../web/board.js:31) | Add the three topics | S | **Fixed.** The board shows `TakenOver`, `Owed` and `Withdrawn` (feed rows) and `TakenOver` on the job. e2e test |
| P2-4 | "11,552 of 11,552" leaves out the 23 circuits over 18,000 gates that conformance skipped | `docs/conformance.json` `skipped` | Add "(23 larger ones skipped)" next to the number | S | **Fixed.** "(23 larger ones skipped)" next to the number in README and both submissions |
| P2-5 | `overclock-js` is publish-ready but not on npm, so the submission's 5-line TapeCode example can't be installed | [packages/overclock-js/package.json](../packages/overclock-js/package.json) 0.1.0 | Owner: `npm publish` (or say "from the repo") | S | **Owner.** `npm publish`, or say "from the repo" |
| P2-6 | The forced-error jackpot is paid even when the pool is empty (`jackpot = 0`), so early catchers are paid nothing but their own bond back | [contracts/Overclock.sol:546](../contracts/Overclock.sol:546) | Document; moot with `--no-runner` | S | **Fixed (documented).** README and submission say an empty pool pays no jackpot |
| P2-7 | PLAN's deploy gas (4M) is low: v2 measures 5,153,609 gas to deploy (≈ 0.000103 OKB at 0.02 gwei) | measured on ganache | Update PLAN §3 | S | **Fixed.** PLAN §3 says 5,153,880 gas (about 0.000103 OKB) |

## Money and races (lens 1)

The contract has had four rounds of review and a TLA+ model; I found no new contract bug. Checked by reading
`Overclock.sol` against its accounting: every `_settle` branch pays out exactly the two bonds in play (claimant
wrong: `2b - cut` + `cut`; claimant right: `b - cut` + `cut`, own bond stays staked; forced: `b` refund + `b + jackpot`);
the challenge window (`<`) and finalize (`>=`) never overlap; move deadlines (`<=`) and `timeout` (`>`) never
overlap; stale games refund their own `gameBond`; takeover returns the copier's bond and keeps `forcedUsed`.
The one real money bug is off-chain (P0-1): the bot, not the contract, lets a forced lie finalize.

## Providers and clocks (lens 2)

- X Layer facts, read 30 Nov: gas price 0.020000001 gwei, block gas limit 210,000,000, 1 s blocks. README's
  210M block and PLAN's 0.02 gwei hold.
- Windows are in seconds on the contract and bots read chain time (`chainNow`), so a slow local clock can't
  make a bot finalize early. Good.
- RPC failure, lag and lost responses are covered by `test/chaos.test.js`; I found nothing new.
- P2-2 (one confirmation) is the only clock/reorg gap.

## UI stuck states (lens 3)

Round 2 fixed the no-wallet dead ends. Still open: P1-2 (a cancelled job reads "open" forever) and P1-3 (no cancel
button; on mainnet a fee is stuck for 4 h). Rejected transactions (code 4001) and wrong chains
(`wallet_switchEthereumChain`, then `wallet_addEthereumChain` on 4902) are handled in `web/run.js` and the MCP
approval page ([src/wallet.js:307-310](../src/wallet.js:307)). "Run a job" moves to mainnet only when
`deployments/196.json` has both a v2 address and an `operatorUrl` ([scripts/build-web.js:93](../scripts/build-web.js:93)),
so a mainnet visitor can't post into a void, but a mainnet operator needs P0-2's money.

## Spec honesty (lens 4)

The status boxes (README, submission, film plan) are honest about v1/v2 and local/testnet. Overclaims are in the
headline and taglines: P0-5 (every input) and P1-5 (present tense, "settles on X Layer"). The film plan's rules
already forbid these; the README and site don't follow them yet.

## Restraint and DRY (lens 5)

P2-1 (`web/world.js` dead). World is otherwise cut on purpose (J2) and gated off in MCP (`ctx.world`). The
v1 address appears in 5 places (P0-6), which is the one duplication that will cause a bug.

## PLAN.md status (lens 6)

| # | Item | Status | Note |
|---|---|---|---|
| A1 | Slashing split | Done | audit.test.js PoCs |
| A2 | Bonds scale with fee | Done | `bondFor`, plus strikes (R-3) |
| A3 | 16-way dissection | Done | 5 rounds for 181,840 steps |
| A4 | Forced errors | Partly | In the contract, tested locally; no production bot path (P1-1), salt bug (P0-1) |
| A5 | Gas bound for the one-step check | Done | 74% of bound worst case |
| A6 | Audit update, Slither | Done | security-audit.md |
| — | Deploy v2 testnet | Done | `0x52bD…5742`, TapeOutLocal stand-in |
| — | Deploy v2 mainnet | **Not done** | P0-2, P0-6 |
| B1 | Bots speak 16-way | Done | |
| B2 | Streaming trace, 1B steps | Done | 136.8 s, 776 MB |
| B3 | Runner, 48 h unattended on testnet | Partly | Built and tested; never ran 48 h; runs.json has 3 runs |
| B4 | Mirror | Done (locally) | mirror.test.js reproduces mainnet job 0 |
| B5 | Watcher plays forced errors on testnet | Not done | Local only; testnet `runner` is zero |
| C1 | Conformance on every circuit | Done | 11,552 / 11,552 (P2-4) |
| D-day-1 | FabX research | Done | fabx-research.md |
| D1 | Bench generator | Done | src/bench.js |
| D2 | References | Done | FabX's own references |
| D3 | Certificates on testnet | Partly | 1,317 verdicts; 600 settled on a **local** chain, 717 replayed off-chain, none on testnet |
| D4 | One flagship certificate on mainnet | Not done | Needs v2 mainnet and money (P0-2) |
| D5 | Partner project demo | Not done | Owner |
| E1 | Landing reframed, live counters | Done | |
| E2 | The Floor | Done | Mostly queued |
| E3 | Page per circuit | Done | |
| E4 | Owner lookup | Done | |
| E5 | Run a job on v2 | Partly | Testnet only |
| E6 | 简体中文 | Partly | Done in code; native-reader check not recorded |
| E7 | OG tags, share image, favicon | Done | `web/og.png`, `favicon.svg` |
| E8 | Mobile nav, World tab removed | Done | judge-review-2 checked 390 px |
| F1 | MCP find/run/certify/get_certificate | Done | |
| F2 | Hosted MCP on v2, plugin 0.5.0 | Partly | Plugin 0.5.0; mainnet MCP still v1 (no v2 on mainnet) |
| F3 | TAP-15 manifest in a container | Not done | Needs 0.08 OKB |
| G | TapeOut REF/LATCH/netlists | Done | |
| G | X Layer + OKX Wallet live | Partly | v1 mainnet; wallet flow on testnet |
| G | FabX listing / hosting | Not done | Owner ask drafted (`docs/outreach/fabx-ask.md`) |
| G | DeWEB | Not done | Script ready; needs container fee |
| G | TapeSend | Not done | Needs container |
| G | Containers (ERC-6551) | Partly | Fork rehearsal only |
| G | overclock-js | Partly | Built and packed; not on npm (P2-5) |
| G | TAP draft | Partly | Written; PR to TapeOutProtocol/TAPs not opened (owner) |
| H1–H7 | Users and votes | Unknown / owner | Drafts in `docs/outreach/`; no evidence in repo that any was sent |
| I1 | Film | **Not done** | P0-4 |
| I2 | Submission EN/中文 | Done | Needs P0-5, P1-5 wording |
| I3 | README rewrite | Done | Same |
| I4 | Submit by 5 Dec | Not done | Owner |
| J1 | LICENSE | Done | |
| J2 | Cut World | Done | P2-1 leftover |
| J3 | Mark v1 retired | Not done | After mainnet deploy |
| J4 | Delete stale Render service | Unknown | Owner |
| J5 | Test count in step | Done | 344 (+3 here) |
| J6 | Merge before Render deploys | **Not done** | P0-3 |

## Judge view (lens 7)

| Criterion | Score | Single biggest lift |
|---|---:|---|
| User value and commercial potential | 5 | One outside holder (or FabX) acknowledging a failed "verified" miner. Zero outside users today |
| Innovation | 8 | One certificate settled on X Layer, not a local chain |
| Ecosystem integration (TapeOut + X Layer) | 6 | v2 live on mainnet against the real TapeOut factory (testnet uses a stand-in) |
| Product readiness and UX | 5 | Merge v2 into main so the live link is the reviewed build (P0-3) |
| Demo video (≤ 3 min) | 1 | Record it (P0-4); the shot list is ready |

## Mainnet-deploy checklist (lens 8)

Everything here is immutable once deployed, and the budget is 0.002413 OKB.

1. **Decide the money first (P0-2).** Without about 0.05 OKB, v2 on mainnet can be deployed but never claimed by us.
2. **`--no-runner`** (P0-1, P1-1). `forcedRunner` is immutable; with no working runner it can only hurt.
3. **`--bond 0.01`** (the floor; N-6), **`--window 3600`** (the floor; L-2), `--bond-bps 10000`, `--fee-bps 200`,
   default `--max-leaf-gas 16000000` (under the 2^24 cap).
4. **`--treasury` a separate address** (P1-4).
5. **Rehearse on a fork of chain 196 first** (`npm run fork`, then the same `deploy.js` command against it), free:
   it runs `factoryProblems` against the real TapeOut factory and shows real deploy gas (5.15M on ganache ≈ 0.000103 OKB).
6. **Bytecode under EIP-170** (23,586 / 24,576 bytes today; the guard test checks it) (P1-7).
7. **After the deploy:** update the v1 address in board, tapeout.js, SKILL.md, README and both submissions (P0-6);
   `scripts/snapshot-board.js` for the new contract; set `OVERCLOCK` on the Render mainnet MCP service; rebuild;
   merge to `main` (P0-3); mark v1 retired (J3).
8. **Don't waste OKB on:** a deploy that hasn't been rehearsed on the fork; a `--runner` deploy; runner starts
   below its floor (it refuses, but each `post` before the refusal costs gas); the 0.08 OKB container until DeWEB
   is confirmed to be worth it for the judges.
