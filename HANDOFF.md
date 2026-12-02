# Overclock: handoff

Written 14 Nov 2026 for moving the work from the cloud project into a local Claude Code session.
Everything below was checked against `main` and the live services on that date.

## What Overclock is

Optimistic execution for TapeOut circuits on X Layer. TapeOut runs NAND/LATCH circuits gate by gate
inside one transaction (about 2.5K gas per gate, so nothing much over 80K gates fits in a 210M-gas
block). Overclock lets an operator run a much bigger job off-chain and post the result with a bond.
Anyone can re-run it; a challenger bisects a wrong claim down to one step, the contract re-checks that
single NAND, LATCH or REF wire against the circuit's on-chain netlist, and the liar loses the bond.

It's our entry for **X Layer Build X: TapeOut Accelerate**. Deadline **7 Dec 2026, 23:59 UTC**
(the event page calls it provisional). Submit through the event's
[Google Form](https://forms.gle/EoDNbxQ65dev1wFd9). Judging: user value and commercial potential,
innovation, ecosystem integration, product readiness and UX, and a demo video of 3 minutes or less.

Headline results, all on mainnet with a cheat caught on-chain in each run:

- 8×8 Game of Life, 40 generations: 441M gas directly vs 182K gas through Overclock ([docs/mainnet-run.md](docs/mainnet-run.md)).
- 4-bit CPU for 10,000 beats: 34.3B gas directly vs 816K, **42,003× less** ([docs/headline-demos.md](docs/headline-demos.md)).
- AlephTape's 161K-gate digit net: 388M gas vs 2.24M, 173× less.
- Our TAP-02 evaluator matches TapeOut's live `eval`/`step` on all 11,552 of 11,552 mainnet circuits ([docs/conformance.json](docs/conformance.json), as the README says).

## Architecture and key files

| Path | What it is |
|---|---|
| `contracts/Overclock.sol` | Jobs, bonded claims, parallel bisection games, the one-step check, result disputes, timeouts, protocol fee |
| `contracts/Machine.sol` | A circuit that keeps running on-chain, advanced by Overclock result callbacks |
| `contracts/TapeOutLocal.sol`, `MockProcessor.sol`, `DirectEval.sol`, `GasProbe.sol` | Local stand-ins for TapeOut and gas baselines (testnet playground uses `TapeOutLocal`) |
| `src/tap02.js` | TAP-02 netlist decoder and evaluator (passes TapeOutProtocol/TAPs vectors in `vendor-tap02/`) |
| `src/trace.js`, `src/game.js` | Job trace + Merkle tree; challenger proofs |
| `src/agents.js` | Operator and watcher bots (poll-driven state machines) |
| `src/hdl.js`, `src/life.js`, `src/cpu4.js`, `src/digits.js` | Netlist builder and the machines |
| `src/tapeout.js`, `src/chain.js` | TapeOut client (createCPU, mint, tapeout, circuit accounts); mainnet addresses |
| `src/mcp.js`, `bin/overclock-mcp.js`, `src/wallet.js` | MCP server (stdio + HTTP) with wallet approval pages; no private key needed |
| `bin/overclock.js` | CLI: `operator`, `watch`, `post`, `trace`, `job`, `life` |
| `web/index.html` + `board.js`, `run.js`, `try.js`, `floor.js` | Site sources. `scripts/build-web.js` inlines them into the single-file `web/overclock.html` that is served |
| `scripts/` | `deploy.js` (Overclock), `deploy-stack.js` (testnet playground), `publish-deweb.js`, `demo.js`, `headline.js`, `verify-live.js`, `census.js`, `snapshot-board.js` |
| `.claude-plugin/`, `.mcp.json`, `skills/overclock/` | Claude Code plugin |
| `docs/` | Submission write-up (EN + 中文), film script, launch thread, mainnet tx records, security audit, census |
| `test/` | 308 tests on node:test with local ganache |

## Deployed addresses and URLs

**X Layer mainnet (chain 196)**

| What | Address |
|---|---|
| Overclock (old build, predates audit fixes; holds 0 OKB) | `0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710` |
| Treasury | `0xA9B480C2694aa3F16cd109FCD2C91aCbf3BC689F` |
| TapeOut factory (proxy) | `0x1f09daefa827f02cbb40967cc91b259763760761` |
| TapeOut opener (circuit accounts) | `0x536add8f30f03b69f6fbf29d425a816a0dc50106` |
| Our processor | `0xb00f10bb4b2f32c561bf90e205e543d0a2395971`: #4 Life cell, #5 8×8 board, #6 4-bit CPU |
| AlephTape's processor | `0xb00e17789f905234f1890c22e6c01015c10d2f54`: #11 digit net |

**X Layer testnet (chain 1952)**: v2 playground from `deploy-stack.js`, see [deployments/1952.json](deployments/1952.json)
and the recorded runs in [docs/testnet-run.md](docs/testnet-run.md).
Overclock v2 `0x52bD3f18263c4b05cE7550B5c601780F9A495742` (bond 0.001 OKB + 100% of the fee, window 120 s, 2% fee), TapeOutLocal factory
`0xa348712FBB2C472b2e4685A9b727D29c66D35726`, processor `0x08348aec35f3a7a94fd11814f376b955e335d4e5`
(life #2, cpu #3). It uses the **TapeOutLocal stand-in, not the real TapeOut**, and **no forced-error runner**
(`runner` is zero), so forced errors have only run on a local chain. The older 19 Oct playground predates v2 and is superseded.

**Render (all auto-deploy on every push to `main`)**

| Service | URL | Notes |
|---|---|---|
| overclock-board (static) | https://overclock-board.onrender.com | Serves `web/overclock.html`. Live copy matched the repo byte for byte on 14 Nov |
| overclock-mcp-mainnet | https://overclock-mcp-mainnet.onrender.com/mcp | 23 tools in `src/mcp.js` (21 before `cancel_job` and `withdraw`, review-3 F-5); the live service has them after its next deploy |
| overclock-mcp-testnet | https://overclock-mcp-testnet.onrender.com/mcp | Same, plus a built-in operator that settles jobs in about 2.5 min (120 s window) |
| overclock-mcp | (old) | Stale first server, only returns 308 redirects, paid plan. Safe to delete from its [dashboard page](https://dashboard.render.com/web/srv-dbb36ojbc2fs73dc42b0) |

## Run, test and deploy locally

```sh
npm ci                 # works on Linux and macOS (lockfile fixed 14 Nov)
npm test               # compiles, then 308 tests, about 13 minutes on an idle machine
npm run demo           # 16×16 Life, 100 generations, local EVM; writes web/demo-run.json
npm run cpu            # CPU headline run; npm run digits for the digit net
node scripts/build-web.js     # rebuild web/overclock.html after editing web/ sources
npm run web            # snapshot the mainnet board (needs RPC) then build
npm run mcp            # MCP server over stdio; add --http --port 3333 for HTTP
npm run fork           # hardhat fork of chain 196, then: npm run demo:fork
```

Deploy commands (each needs `RPC_URL` and `PRIVATE_KEY` in the shell):

```sh
node scripts/deploy.js --bond 0.01 --window 3600 --move-time 300 --runner 0x...   # or --no-runner; --move-time = each move in a dispute; writes deployments/<chainId>.json
                                                         # on chain 196 it prints the parameters, then needs a typed "deploy" (or --yes)
node scripts/deploy-stack.js --bond 0.001 --window 120  # testnet playground (RPC_URL=https://testrpc.xlayer.tech)
node scripts/publish-deweb.js --dry-run                  # then --open to pay the 0.08 OKB container fee
```

## Env vars and secrets (names only)

| Name | Used by | What |
|---|---|---|
| `RPC_URL` | everything | Chain RPC (mainnet `https://rpc.xlayer.tech`, testnet `https://testrpc.xlayer.tech`) |
| `PRIVATE_KEY` | `scripts/*`, `bin/overclock.js` | Deployer / CLI signer. The MCP server deliberately ignores it |
| `OVERCLOCK` | CLI, MCP | Overclock address; defaults to `deployments/<chainId>.json` for the RPC's chain, then (mainnet) `src/tapeout.js` |
| `OVERCLOCK_PRIVATE_KEY` | MCP | Opt-in unattended signing (dedicated wallet only) |
| `OVERCLOCK_OPERATOR_KEY` | MCP (testnet Render service) | Runs the built-in operator |
| `FACTORY` | MCP | Non-default TapeOut factory |
| `PUBLIC_URL` | MCP over HTTP | Public base URL for approval pages (set on Render) |
| `MOVED_TO` | MCP over HTTP | Redirect a retired server to its replacement |
| `PORT`, `WALLET_PORT` | MCP | Ports |
| `OVERCLOCK_MAX_FEE` | MCP with `OVERCLOCK_PRIVATE_KEY` | Most OKB one transaction may carry: fee, bond or price (default 0.01) |
| `OVERCLOCK_MAX_PER_DAY` | MCP with `OVERCLOCK_PRIVATE_KEY` | Most OKB all transactions may carry in a UTC day (default 0.1) |
| `OVERCLOCK_HTTP_TOKEN` | MCP over HTTP | Bearer token for `/mcp`; required with `OVERCLOCK_PRIVATE_KEY` |
| `OVERCLOCK_ALLOWED_HOSTS` | MCP over HTTP | Extra `host:port` names `/mcp` answers (DNS-rebinding check) |
| `OVERCLOCK_MAX_SESSIONS`, `OVERCLOCK_MAX_SESSIONS_PER_IP` | MCP over HTTP | Session caps (default 500 and 50) |
| `OVERCLOCK_MAX_LEAVES` | CLI operator/watch, MCP operator | Skip (and log) jobs with more trace leaves (default 2^30) |
| `OVERCLOCK_TRACE_TIMEOUT_MS` | CLI operator/watch | Give up one trace after this long (default 600000) |
| `OVERCLOCK_CACHE_DIR` | agents | Streamed-trace checkpoints (default `~/.cache/overclock/stream`, kept 0700) |

The Render services hold their own copies of these; the testnet operator key lives only there.

## Current status

Done: contracts, v2 on X Layer testnet with two recorded runs, audit fixes with proof-of-concept tests, mainnet Life demo, CPU and digit-net
headline runs, live job board and replay, "your circuit" page with a census of every mainnet circuit,
run-a-job page with OKX Wallet (testnet), MCP server and
Claude Code plugin with wallet approval, hosted connectors, submission write-up in English and
Chinese, film script and launch thread, landing redesign.

Known gaps: the one-step gas bound gap (R-1, then N-1) is fixed: adversarial shapes measure at most 74% of the bound
([docs/review-2.md](docs/review-2.md)). Forced errors are in the contract but no runner is deployed anywhere, so "watchers earn
even when nobody cheats" is a design, not a running feature.

Fixed in this handoff pass: `npm ci` failed on Linux because of an extraneous `fsevents` entry in
the lockfile (bundled under ganache); the lockfile is cleaned and `npm ci` now installs. README test
count updated then. (Now 308 tests; see "Run it" in the README.)

## What's left, and what only Will can do

In rough priority order. Steps 1, 2 and 4 spend real OKB from Will's wallet.
[PLAN.md](PLAN.md) (16 Nov) supersedes this list.

1. **Redeploy the fixed Overclock on mainnet** (needs Will's funded key).
   `node scripts/deploy.js --bond <≥ 0.01> --window <≥ 3600> --move-time <≥ 120, e.g. 300> --runner 0x...` (or `--no-runner`). `deploy.js` defaults to
   3,600 s, and on chain 196 it refuses demo parameters: a window under an hour, no `--move-time` or one under 120 s, a bond under 0.01 OKB or none, no
   `--runner`/`--no-runner`, `--max-leaf-gas` over 2^24, factory 0 or not TapeOut's, treasury 0. It prints the parameters
   and waits for a typed "deploy" (or `--yes`). R-1 to R-12 ([docs/review-opus.md](docs/review-opus.md)), N-1 to N-6
   ([docs/review-2.md](docs/review-2.md)) and F-1 to F-6 ([docs/review-3.md](docs/review-3.md)) are fixed; read review-2 and
   review-3 first. The script rewrites `deployments/196.json` with the mainnet machines (processor `0xb00f…5971`, Life #5,
   CPU #6) and keeps the v1 contract under `retired`. Then point at the new address: `src/tapeout.js:13`, `web/board.js:9`,
   `skills/overclock/SKILL.md`, README and both submission docs; `node scripts/build-web.js`; push. "Run a job" stays on
   testnet until `deployments/196.json` has an `operatorUrl` (a hosted mainnet operator). The board and replay keep showing the
   old run from `docs/mainnet-run.md`, so decide whether the board lists both contracts.
2. **Re-run at least one mainnet job on the new contract** so the README's live claims point at the fixed
   build, and switch `#run` (web/run.js) from testnet to mainnet.
3. **Testnet playground: v2 is deployed** (`deploy-stack.js`, [docs/testnet-run.md](docs/testnet-run.md)); `deployments/1952.json` holds it
   (`src/config.js` reads it; `OVERCLOCK` in the environment overrides). Still to check: the testnet Render service's env points at
   the same operator wallet. Redeploy only if the mainnet contract changes (for example after the R-1 fix).
4. **Publish the site to DeWEB** with `scripts/publish-deweb.js --open` (0.08 OKB container fee plus gas).
   Then add the `tape://` link to the README and submission.
5. **Record the demo film** from `docs/film-script.md` (2:50; read its "Before recording" table first), upload it,
   and fill in "Demo video: to be added" in `docs/submission.md` and `docs/submission.zh.md`.
6. **Outside users**: post the launch thread (`docs/launch-thread.md`), tag @XLayerOfficial, Chinese
   community channels. The X Layer pop-up at DevConnect Buenos Aires is 18 Nov.
7. **Submit the form** before 7 Dec, using `docs/submission.md` field by field.
8. **Delete the stale `overclock-mcp` Render service** (dashboard link above). Optional cleanup.

The shared project folder's `overclock/` copy is a snapshot from mid-October and is out of date; use the
repo.

## Kickoff prompt for the local session

Paste this into Claude Code in your local checkout of `nice-bills/overclock`:

```
You're picking up Overclock, my X Layer "TapeOut Accelerate" hackathon entry (deadline 7 Dec 2026,
23:59 UTC). Read HANDOFF.md first, then README.md, docs/security-audit.md and docs/submission.md.

Rules: push straight to main, no pull requests. Every push redeploys three Render services, so run
`npm test` (308 tests, ~13 min) before pushing anything that touches src/, contracts/ or web/, and run
`node scripts/build-web.js` after editing web/ sources. Never print or commit a private key. Ask me
before any transaction that spends mainnet OKB, and tell me the expected cost first.

First task: redeploy the audited Overclock contract on X Layer mainnet (HANDOFF.md, "What's left",
step 1). Propose bond and window values, show me the exact command, and once I've run it with my key,
update every place that hard-codes the old address, rebuild the site, run the tests and push. Then
walk me through steps 2 to 5 in order.
```
