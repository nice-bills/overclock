# Overclock

**Any machine on X Layer can be run in full. Any wrong gate is provable.**

Overclock is optimistic execution for TapeOut circuits. TapeOut runs a circuit gate by gate inside one transaction, so anything much past 80,000 gates, or anything that needs many beats, can't run on-chain at all. Overclock runs it off-chain, posts the result with a bond, and lets anyone catch a lie with a one-gate check on X Layer.

**Try it, no wallet needed:** [live site](https://overclock-board.onrender.com) · [watch a cheat get caught](https://overclock-board.onrender.com/#replay) · [FabX certificates](https://overclock-board.onrender.com/#certs) · [run any circuit in your browser](https://overclock-board.onrender.com/#try)

![Overclock home page: "Any machine on X Layer can be run in full. Any wrong gate is provable."](docs/img/hero.png)

## In pictures

### 1. A cheat gets caught on X Layer mainnet

The first Overclock job on mainnet: 40 generations of Game of Life on a TapeOut 8×8 board, 181,840 gate steps, far too many for one block. A cheating operator flipped one gate in generation 25 and claimed the wrong board. A watcher challenged, the two sides narrowed 181,840 steps down to one, and the contract recomputed that one gate on-chain: the cheat lost its bond. Every step below is a real transaction ([replay it](https://overclock-board.onrender.com/#replay)).

![The seven steps of the mainnet run, each linked to its transaction](docs/img/replay-steps.png)

| The lie: one wrong cell in generation 25 | Narrowing 181,840 steps to one gate |
|---|---|
| ![Correct board next to the cheat's board, one cell wrong](docs/img/lie.png) | ![Each dispute round halves the range until one NAND gate is left](docs/img/narrowing.png) |

What the chain actually runs, in gas: running it directly would need 441M gas; Overclock settles it for 182K when nobody cheats, and proves a lie for 348K.

![Gas comparison on a log scale](docs/img/gas.png)

### 2. FabX miners that FabX marks "verified" but fail FabX's own tests

FabX checks a miner on a small sample of test vectors. We checked all 7,027 claimed miners against FabX's own reference: **80 verified miners fail** (71 different designs), each with the exact failing input. Three of them were also proven wrong on X Layer testnet, where a liar claimed the expected answer and a watcher proved the wrong gate on-chain.

![The Certificates page: 80 miners FabX marks verified fail FabX's own test vectors](docs/img/certificates.png)

![A miner's certificate: the failing input, the on-chain proof and the on-chain record](docs/img/miner-certificate.png)

### 3. Every verdict recorded on X Layer

All 1,317 verdicts are filed in an open Certificates registry on X Layer testnet, so FabX, TapeOut, a wallet or another contract can read any of them with one call. All 1,317 were read back from the chain and match.

![The registry card: 1,317 of 1,317 certificates, 66 transactions](docs/img/onchain-registry.png)

### 4. The Floor: every machine and miner on one page

Every TapeOut machine a block can't run, and every FabX miner, one cell each, coloured by status. Each cell opens a page for that circuit.

![The Floor: machines and FabX miners by shape, coloured by status](docs/img/floor.png)

> **Status.** The contract on X Layer mainnet, [`0xe29F…E710`](https://www.oklink.com/x-layer/address/0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710), is **v1, to be retired when v2 is live**. It predates our audit fixes, holds nothing, and carries the three mainnet runs recorded below. Everything described in this README as v2 is in this repository and passes its tests; **v2 is not deployed on mainnet yet.** v2 is live on X Layer *testnet* at [`0x52bD…5742`](https://www.oklink.com/x-layer-testnet/address/0x52bD3f18263c4b05cE7550B5c601780F9A495742), on the `TapeOutLocal` stand-in (not the real TapeOut) with a 120 s window; its on-chain runs are in [docs/testnet-run.md](docs/testnet-run.md).

## The goal

Stop being a tool that waits for someone to post a job. Become the place where TapeOut's machines actually run, and the place that proves a circuit does what it claims.

1. **Every stuck machine on X Layer, able to run.** [We counted](docs/census.md) (30 Nov 2026, block 77,300,133): 12,027 circuits on 463 processors; 7 too big to run even once in a block; 1,071 of the 1,864 machines can't run 1,000 beats in a block, held by 238 wallets. Overclock is built to run each of them past what the chain allows, with a page per circuit, and nobody has to ask. So far it has run three jobs on mainnet (v1); the runner that would run the rest has not run at volume yet.
2. **FabX miners checked against FabX's own reference.** A FabX miner is a design that solves a Gate Challenge. FabX verifies a miner by a *sample* of three to 32 test vectors. Overclock checks it against the challenge's official reference: on **every possible input** for 567 combinational groups (4,556 miners), on 4,096 pseudo-random input sequences for 619 sequential groups (1,413 miners), and on the published vectors plus a capped sweep for the rest ([docs/fabx-findings.md](docs/fabx-findings.md)). The results are 1,317 verdicts, 600 of them settled as Overclock jobs on a local chain and 717 replayed off-chain; all 1,317 are also recorded on X Layer testnet ([docs/certificates-on-chain.md](docs/certificates-on-chain.md)).
3. **A protocol people can build on.** Disputes in a handful of rounds, bonds that scale with the job, watchers paid for catching liars (forced-error pay for when nobody cheats is built in the contract but not running; see protocol step 7), an evaluator checked against TapeOut on every circuit it can, and the whole design written up as a TAP draft ([docs/tap-optimistic-execution.md](docs/tap-optimistic-execution.md)).

## The Floor

The Floor is a live grid of every stuck machine and FabX miner shape, coloured by status: queued, running, final, certified. Each cell links to a page for that circuit (`#c/<processor>/<id>`): what it is, who owns it, how many beats it has run, what that costs directly and through Overclock, every transaction, and a share link. The owner lookup (`#owner`) takes any address and lists that wallet's circuits.

Built and in the site sources ([`web/floor.js`](web/floor.js), [`web/index.html`](web/index.html)), fed by [`docs/census.json`](docs/census.json) and a runs index ([`web/runs.json`](web/runs.json), schema in [docs/runs-schema.md](docs/runs-schema.md)). Today the index holds the three mainnet runs below; a circuit with no run is shown as queued. The **runner** that fills it (`scripts/runner.js`: mirror a circuit, post a job, claim, wait out the window, finalize, record) is built, resumable and tested, and has not yet run at volume: that needs a funded wallet.

**Try any circuit now: [overclock-board.onrender.com/#try](https://overclock-board.onrender.com/#try).** Paste a processor and circuit ID. The page reads the netlist from mainnet, runs it in the browser with the same TAP-02 evaluator our operators use, checks beat 1 against TapeOut's own `eval`/`step` when it fits a call, and shows what the run costs directly and through Overclock. No wallet needed.

## Certificates

A **certificate** says: *this design matched its reference on the inputs listed in it*, and the document names exactly which (every input, a sample of input sequences, or the published vectors plus a sweep). Where it was settled as an Overclock job, it can be challenged like any other job; so far that is 600 of the 1,317, all on a local chain.

- `src/bench.js` builds a **test bench** circuit that REFs the design and a reference and steps a counter through every input (for designs with state, it replays FabX's official per-cycle vectors and an LFSR sequence from reset). It compares outputs and latches a sticky mismatch flag plus the first failing input. The job needs no inputs: one bench, 2^n beats.
- The reference is FabX's own: every Gate Challenge has an official reference circuit on-chain and 256 official vectors ([docs/fabx-research.md](docs/fabx-research.md)). For the 46 challenges with 8 or fewer inputs the 256 vectors are already every input, so the sweep is a truth-table certificate. For the other 53 sound ones, the certificate is equivalence to the official reference.
- A certificate document records the verdict (`certified`, `failed`, or `unsound-reference`), the inputs covered, the exact failing input if there is one, and the job's transactions. Every claimed FabX miner on X Layer (7,027 miners in 1,317 groups of identical netlist) has a verdict in [`docs/certificates/`](docs/certificates/), 600 of the groups settled as jobs and 717 replayed off-chain with no Overclock job; the results and how to re-run them are in [`docs/fabx-findings.md`](docs/fabx-findings.md).
- **On-chain records (on X Layer testnet).** [`contracts/Certificates.sol`](contracts/Certificates.sol) is an open registry (no owner, no money) where anyone can file a verdict, keyed by attester, processor and circuit id, so FabX, TapeOut or a wallet can read it with one call; `scripts/attest-certificates.js` files the 1,317 verdicts in batches. All 1,317 are filed on X Layer testnet at [`0x6afc…A904`](https://www.oklink.com/x-layer-testnet/address/0x6afcE6f48644eECBA68d0b88E45496953720A904) (66 transactions, 0.003 test OKB) and read back 1,317 of 1,317; the site links each certificate to its transaction. With the netlist guard on it is also tested against the real TapeOut on a fork of mainnet. Mainnet filing waits for the v2 mainnet deploy ([docs/certificates-on-chain.md](docs/certificates-on-chain.md)).

So far these are **issued on a local chain** (`scripts/certify.js` uses a throwaway in-process node, no keys, no network), not yet on X Layer. They show what the product says:

| Miner | Challenge | Verdict | What the sweep found |
|---|---|---|---|
| #54, #1648, #325 | GC-001, GC-048, GC-031 | certified | 0 mismatches over all 2, 16 and 512 inputs |
| #2346 | GC-094 UART receiver | **failed** | official vector 17, cycle 4 |
| #4890 | GC-013 4-bit comparator | **failed** | input `0x00` expects 1; the design is a one-gate constant-zero stub |
| #4897 | GC-014 all-zero detector | **failed** | the same stub |
| #310, #4832 | GC-098 sorting network | **unsound reference** | swept 262,655 inputs, but the official reference and all 256 official vectors are constant zero, so passing proves nothing |

All three failing miners are marked *verified* by FabX's own on-chain check. See [docs/fabx-research.md](docs/fabx-research.md) for how that happens and how to reproduce it from mainnet reads (`node scripts/miner-shapes.js --verify`).

## The protocol

1. **Post a job.** `postJob(cpu, id, inputs, state, beats, perBeat)` names a taped-out circuit, its starting state and inputs, how many beats to run, and a fee. `postJob` is designed to refuse a circuit whose worst-case one-step check would cost more than a block can hold (`leafGasBound`); see [the audit](docs/security-audit.md), I-1. The bound covers memory cost and REF-heavy shapes since R-1 and N-1 were fixed: adversarial shapes measure at most 74% of it ([docs/review-2.md](docs/review-2.md)).
2. **Claim.** An operator runs the job with a bit-exact TAP-02 evaluator and calls `claim(jobId, traceRoot, outputs, newState)` with a bond.
   - `traceRoot` is a Merkle root over every wire value in execution order: one leaf per signal, REF sub-calls inlined, the new state after each beat.
   - In this order every leaf depends only on earlier leaves, so the first leaf where two traces differ is a single checkable step.
3. **Challenge.** Anyone re-runs the job for free. Any number of watchers can open a game against the same claim; each is decided on its own.
   - **Bisection.** The claimant reveals the two children of the disputed node and the challenger picks the one that disagrees, down to a single leaf.
   - **16-way dissection (v2).** A move covers four levels of the tree: the claimant reveals 16 nodes (`reveal16`), the contract hashes them up and checks the parent, and the challenger picks one of 16 (`pick16`). Same tree, a quarter of the rounds: 181,840 steps settle in 5 rounds instead of 18, and 10 billion steps in 9 instead of 34.
   - **A right root with a wrong result** is disproved in one call, `disputeOutput`.
4. **Check one step.** `resolveLeaf` reads the gate's record from the circuit's on-chain netlist, takes the leaves it depends on (with Merkle proofs against the claimant's root) and recomputes it: NAND, LATCH read or write, constant, input, REF wire. The challenger builds every proof from its own trace plus the nodes the claimant revealed, so nobody has to publish the trace.
5. **Settle, and the bond split.** Whoever loses a game loses half its bond to the winner; the other half goes to the protocol treasury. A watcher who proves a claim wrong gets its own bond back plus half the claimant's, and the job reopens. A cheat who settles its own claim through a second account used to net zero; now the pair loses half a bond every time. A false challenge loses half its bond to the claimant and half to the treasury and restarts the window, so other watchers still get their chance. A party that stops responding for `moveTime` (the per-move deadline, set apart from the challenge `window` so a long window can come with short moves) loses on `timeout`. Unchallenged claims `finalize`, and then any contract can read the result.
6. **Scaled bonds.** A job's bond is `bondFor(job) = minBond + fee × bondBps / 10,000`. Small jobs stay cheap; big jobs carry big security, so with `bondBps >= 10,000` (a deploy argument; the testnet deployment uses 10,000) a lie on a job with a large fee risks more than the job pays. Each claim proven wrong doubles that job's bond, so a liar who keeps re-claiming pays more every round ([docs/review-opus.md](docs/review-opus.md), R-3).
7. **Forced errors (Truebit's fix for the verifier's dilemma). Built in the contract and tested locally; no runner is live on any deployment yet.** If nobody ever cheats, nobody is paid to watch, and then someone cheats. So a runner deliberately posts a wrong claim now and then, committed in advance. The first watcher to catch it earns a jackpot (at most the minimum bond) from the watchers' pool, which gets half of every slashed bond, and the runner gets its bond back. Each job takes at most one forced error. An uncaught forced error is revealed after the window, voided and refunded. Watchers would earn even when nobody cheats. If the watchers' pool is empty, the jackpot is zero: an early catcher is paid nothing beyond its own bond back (the pool fills only from slashed bonds), so forced errors pay for watching only once the pool has something in it.

**Why this needs TapeOut.** A fraud proof needs a "one step" a contract can re-execute. For EVM rollups that meant years of work building an EVM inside the EVM. TapeOut circuits are NAND gates with exact, published semantics (TAP-02), stored on-chain and never changed. So a single gate is the step, and any circuit within the check bound can run at any size up to 2^64 steps with no ceremony, recompiling or per-circuit setup. A circuit whose one-step check is too costly ("check too costly") or whose trace exceeds 2^64 steps is refused at `postJob`. **REF** gives nested calls for free: a dispute walks down into the sub-circuit where the mismatch is. **LATCH** state chains beats together, so stateful, multi-beat machines work too. That is the case ZK proving can't handle today.

The full specification is a TAP draft: [docs/tap-optimistic-execution.md](docs/tap-optimistic-execution.md). The audit, with a proof-of-concept test for every finding, is [docs/security-audit.md](docs/security-audit.md).

## The numbers

Measured on the v2 contract in the local demo (`npm run demo`): Conway's Game of Life on a 16×16 board built from TapeOut circuits, 100 generations, 1,817,800 trace steps. A cheat corrupts one NAND; a watcher proves it; an honest result finalizes and matches an independent simulation.

| Path | Gas |
|---|---:|
| Running it directly on-chain (our TAP-02 evaluator, `DirectEval`) | 4,340,285,500 |
| Overclock, nobody cheats: claim + finalize | 248,678 |
| Overclock, a cheat corrupts one NAND: the whole dispute, 14 transactions | 2,344,771 |
| The one-step check that proves the lie | 676,952 (the contract's bound for this circuit: 2,125,429) |

The honest path is **17,453× cheaper** than running it directly. The dispute narrows 1.8M steps to one gate in 6 rounds.

| Proof | Result |
|---|---|
| **A 1-billion-step job on one machine** (`scripts/bigjob.js`: a 4-bit CPU, every party streaming the trace) | 136.8 s at 776 MB, with the cheat caught (reference run; timing varies with the machine: a re-run of `--scenario lie` on a busy 12-core box took 133.2 s at 728 MB) |
| **Conformance** ([docs/conformance.json](docs/conformance.json)): our TAP-02 evaluator vs TapeOut's live `eval`/`step`, every X Layer circuit that fits a call | bit-exact on **11,552 of 11,552** circuits (46,208 samples); 23 larger ones (over 18,000 gates) skipped. Snapshot of 17 Nov: 11,575 circuits on 425 processors, older than the 30 Nov census above |
| **FabX miners** ([docs/fabx-research.md](docs/fabx-research.md)) | 3 miners listed as verified fail FabX's own official vectors: #2346 (GC-094, vector 17 cycle 4), #4890 (GC-013) and #4897 (GC-014). The GC-098 reference is unsound: it outputs zero on all 256 vectors |

### On testnet today (v2)

v2 is live on X Layer testnet at [`0x52bD…5742`](https://www.oklink.com/x-layer-testnet/address/0x52bD3f18263c4b05cE7550B5c601780F9A495742) (deployed with `scripts/deploy-stack.js`, bond 0.001 OKB plus the job's fee, window 120 s, 2% fee). The testnet uses the `TapeOutLocal` stand-in processor, not the real TapeOut, and no forced-error runner. The latest run, on the contract with every review fix, is recorded with every transaction in [docs/testnet-run.md](docs/testnet-run.md): an honest 4-bit CPU job of 1,000 beats (commit, claim, finalize), and a lying operator caught by a one-gate proof on-chain, after which an honest operator finalized the job. An earlier run on the pre-fix contract caught a liar four times. This is the on-chain proof that v2 works; it is not mainnet and not the real TapeOut.

### On mainnet today (v1)

The first contract ran three jobs on X Layer, a cheat caught on-chain in each. Every transaction is in [docs/mainnet-run.md](docs/mainnet-run.md) and [docs/headline-demos.md](docs/headline-demos.md).

| Job on X Layer mainnet | Running it directly through TapeOut | Overclock v1, honest path |
|---|---:|---:|
| 8×8 Game of Life, 40 generations (181,840 steps) | 441,085,640 gas, more than two full blocks (can't be sent) | 182,011 gas: [claim](https://www.oklink.com/x-layer/tx/0x75779e7f684c3fbe11cd3b68142e726149da990d283c438fb528e784abcd66c9) + [finalize](https://www.oklink.com/x-layer/tx/0x2c45bc0c13bf1a3c2234c98d1fa1665482c6ece5cb55e8b2bc57e50035a863c6) |
| A 4-bit CPU running a program for 10,000 beats (circuit #6, 1,437 gates, 205 LATCH bits) | 34.3B gas, 163 blocks of `step()` | [816,083 gas](https://www.oklink.com/x-layer/tx/0xf9e3738e5cc9ce905197526b755579d2da0d416b6ba07d5cdbe0a717bfd2ea6d), **42,003× less** |
| AlephTape's 161K-gate digit net, run as is (circuit #11 on their processor) | 388M gas, 1.85 blocks of `eval()` | [2,244,073 gas](https://www.oklink.com/x-layer/tx/0xcf992d6a5af2c575b2efa5c205bcae232413121a6e1ecc02230025a2d4021848), 173× less |

For the digit net, AlephTape's own ZK check is cheaper still (297K gas), because someone already ran a setup ceremony for that circuit. Overclock's case is everything else: any circuit the moment it's taped out, with no ceremony, and stateful machines like the CPU, which the ZK route can't handle.

| Submission at a glance | |
|---|---|
| Overclock contract (v1, X Layer chain 196; to be retired when v2 is live) | [`0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710`](https://www.oklink.com/x-layer/address/0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710) |
| TapeOut processor | [`0xb00f10bb4b2f32c561bf90e205e543d0a2395971`](https://www.oklink.com/x-layer/address/0xb00f10bb4b2f32c561bf90e205e543d0a2395971) |
| Circuit IDs | On the processor above: #4, the Life cell rule (57 gates); #5, the 8×8 board (64 REFs to #4); #6, the 4-bit CPU (1,437 gates). On AlephTape's processor [`0xb00e17789f905234f1890c22e6c01015c10d2f54`](https://www.oklink.com/x-layer/address/0xb00e17789f905234f1890c22e6c01015c10d2f54): #11, the digit net (161,080 gates) |
| TapeOut features used | Processor factory, NAND and LATCH transistors, tapeout, `REF`, `step`, netlist reads, ERC-6551 circuit accounts |
| Overclock v2 (X Layer testnet, chain 1952; `TapeOutLocal` stand-in, 120 s window) | [`0x52bD3f18263c4b05cE7550B5c601780F9A495742`](https://www.oklink.com/x-layer-testnet/address/0x52bD3f18263c4b05cE7550B5c601780F9A495742): runs in [docs/testnet-run.md](docs/testnet-run.md) |
| Live site | [overclock-board.onrender.com](https://overclock-board.onrender.com): landing, [job board](https://overclock-board.onrender.com/#board), [replay](https://overclock-board.onrender.com/#replay), [your circuit](https://overclock-board.onrender.com/#try), [run a job](https://overclock-board.onrender.com/#run) |
| Write-up (English, 中文), film script and plan | [docs/submission.md](docs/submission.md), [docs/submission.zh.md](docs/submission.zh.md), [docs/film-script.md](docs/film-script.md), [docs/film-plan.md](docs/film-plan.md) |

## Who it's for

TapeOut's own limit is the market: `step()` costs about 2.5K gas per flattened gate and a block holds 210M, so one call tops out near 80,000 gates. Anything bigger, or anything that has to run for many beats, can't be run on-chain today. ZK coprocessors (AlephTape) cover big *stateless* circuits, but their compiler rejects LATCH and each circuit needs its own setup ceremony. Overclock is the route for everything else.

The census ([`scripts/census.js`](scripts/census.js), [docs/census.md](docs/census.md)) names the holders: 1,036 of the stuck machines are FAB-Genisis miners on two processors, plus LoteGate (4,863 gates, 17 beats per block), Covenant (44 per block) and others. Each has a link that runs its biggest circuit.

**Run a job from the browser: [overclock-board.onrender.com/#run](https://overclock-board.onrender.com/#run).** Pick the Game of Life or the 4-bit CPU, connect OKX Wallet (or any injected wallet) and approve one `postJob`. The page follows the job as the operator claims it, the challenge window runs out and the result finalizes, and checks the final state with its own TAP-02 run. It posts to the X Layer testnet playground for now, paid with free test OKB.

| Who | What they need | What Overclock gives them |
|---|---|---|
| **Circuit owners**, FabX miners among them | To know their design is correct before burning transistors on it, and to see their machine run at a size the chain can't hold | A certificate with the exact failing input if there is one; a page per circuit with its runs |
| **Machine builders**: on-chain CPUs, games with memory, circuit-AI with state | Their circuit runs, but not at the size or number of beats that makes it worth using | Any number of beats at the cost of two transactions, with no ceremony or recompiling |
| **Contracts and apps that consume circuit results** | A result they can trust without running a 400M-gas computation | `result(jobId)` or an `onOverclockResult` callback, backed by a bond and a public challenge window (`contracts/Machine.sol`) |
| **Operators and watchers**: miners and node runners with idle machines | A way to earn from running circuits | Job fees for honest claims and a liar's bond for catching one. A forced-error jackpot is designed but not running. Both bots ship in the CLI |
| **AI agents** | Exact, checkable computation they can buy and verify | The MCP server and Claude Code plugin: `verify_claim` before trusting a result, `post_job` to buy one |

**How we reach them.** The census names every holder, so the first users are reachable by name: each gets the page for their own circuit once it has run. Then FabX's Gate Challenge community, the teams whose designs outgrew a block (AlephTape, LoteGate, Covenant), and the TapeOut and X Layer builder Telegram groups.

## Business model

**Live in the contract: a protocol fee on every job.** The poster pays a job fee, and when the result finalizes, `feeBps` of it goes to the protocol treasury and the rest to the operator. The mainnet v1 deployment takes 2%, and the contract caps it at 10%. It's taken only on results that finalize. Half of every slashed bond is also kept: with a forced-error runner, half of that goes to the treasury and half to the watchers' forced-error jackpot pool, which `sweep` never touches; with no runner, all of it goes to the treasury.

**Planned, untested with customers:**
- **Certificates:** a fee per certificate, priced per billion steps checked. Miners verify before burning transistors, and a certified miner may be easier to sell. Both the claim and the price are hypotheses.
- **Hosted watching:** a subscription for teams that want their jobs claimed and watched with uptime guarantees.
- **Verified-result API for agents:** paid MCP-over-HTTP access to `verify_claim` and result reads.

**Why users pay.** For a 3,712-gate board running 40 beats, the alternative was 441M gas over more than two blocks, which can't be sent at all. For 10,000 beats of the 4-bit CPU, Overclock was 42,000 times cheaper. The fee only has to cover an operator's two transactions, the bond it locks for the challenge window, and a margin. **Why they keep paying:** stateful machines don't run once. `continueJob` starts the next job from the last final state, so usage repeats for as long as the machine is in use.

## On TapeOut

The demo goes through TapeOut's own flow end to end:

1. It creates a processor through the factory.
2. It mints transistors, then tapes out the 57-gate cell rule and the board, which REFs the cell once per cell. Tapeout burns the transistors.
3. Overclock reads both netlists from TapeOut's circuits contract. It accepts jobs only on circuits of registered TapeOut processors, because a dispute relies on TapeOut never changing a netlist.
4. After the first job finalizes, the board circuit's own ERC-6551 account calls `continueJob`. That second job runs 50 more generations from the final board, and its result matches.

`contracts/Machine.sol` shows how other contracts build on this. It is a stateful circuit that anyone can pay to advance, one job at a time, through `onOverclockResult` callbacks.

A contract that posts jobs is the job's poster, so only it can `cancel` a job nobody claims and take the fee back. Give it a way to call `cancel` and a `receive()` for the refund, as `Machine.cancel` does for the user who paid; otherwise an unclaimed job's fee is locked for good.

**Testing against the real contracts.** TapeOut has no testnet, so the rehearsal is a local fork of X Layer mainnet with the real TapeOut contracts at their real addresses. The mainnet run then used an existing processor and skipped the circuit-account step to keep costs down. See [docs/tapeout-notes.md](docs/tapeout-notes.md).

```sh
npm run fork                                  # Hardhat fork of X Layer mainnet, chain 196
npm run demo:fork                             # same demo, real factory, transistors, circuits and opener
RPC_URL=https://rpc.xlayer.tech node scripts/verify-live.js   # our evaluator vs live eval/step
```

Without network access to X Layer, `npm run demo` runs the identical flow against `contracts/TapeOutLocal.sol`, a stand-in that follows TapeOut's documented interface and rules.

## For TapeCode apps: `overclock-js`

[`packages/overclock-js`](packages/overclock-js) is the TapeCode integration: a small library for any app that needs a result from a TapeOut circuit too big for a block. It is a library, not a game. Five lines post a job, wait for it to settle and read a result that has been checked:

```js
import { connect } from 'overclock-js';
const app = connect({ signer, overclock });            // an ethers signer on X Layer, and the Overclock contract
const { jobId } = await app.postJob({ processor, circuitId: 5, beats: 20, inputs: [1, 0, 1, 1] });
await app.watchJob(jobId); await app.finalize(jobId);  // wait out the challenge window, then settle
const { outputs } = await app.getResult(jobId, { verify: true }); // bits, re-computed locally
```

`verifyClaim(jobId)` tells you whether an operator's claim is honest, and `runLocally` runs any circuit on your machine. It is publish-ready (`npm pack` is clean, 80 kB, and tested by installing the tarball outside the repository) but not on npm yet: until it is, run `npm pack` in `packages/overclock-js` and install the tarball. See its [README](packages/overclock-js/README.md).

## Repository

| Path | What it is |
|---|---|
| `contracts/Overclock.sol` | Jobs, scaled bonds, bonded claims, bisection and 16-way dissection, the one-step check, the bond split, forced errors, timeouts |
| `contracts/TapeOutLocal.sol` | Local stand-in for TapeOut's factory, transistors, circuits and circuit accounts |
| `contracts/Machine.sol` | A circuit that keeps running on-chain, advanced by Overclock results |
| `contracts/MockProcessor.sol`, `contracts/DirectEval.sol` | A stand-in processor that stores netlists in SSTORE2 chunks like the deployed factory; the baseline on-chain evaluator for the gas comparison |
| `src/tap02.js` | TAP-02 decoder, well-formedness checks and evaluator. It passes every vector in TapeOutProtocol/TAPs `assets/tap-02` |
| `src/trace.js`, `src/stream-trace.js` | Job trace (multi-beat, with optional fault injection) and Merkle tree; the streaming version for billion-step jobs |
| `src/game.js` | Challenger side: which leaves a step depends on, and proofs against the claimant's tree |
| `src/agents.js` | Operator and watcher bots, written as poll-driven state machines |
| `src/bench.js`, `src/certify.js`, `scripts/bench.js`, `scripts/certify.js` | Test-bench generator and certificates for FabX miners |
| `src/runner.js`, `src/mirror.js`, `scripts/runner.js`, `scripts/mirror.js` | The runner that works through the census; mirroring a mainnet circuit into a TapeOut stand-in |
| `scripts/census.js`, `scripts/conformance.js`, `scripts/miner-shapes.js`, `scripts/bigjob.js` | The census, the conformance sweep, the FabX miner scan, the billion-step job |
| `src/hdl.js`, `src/life.js`, `src/cpu4.js`, `src/digits.js` | A small netlist builder; the Game of Life cell (57 gates) and board; the 4-bit CPU with its reference emulator; the digit net drawings |
| `src/tapeout.js` | Client for TapeOut: createCPU, mint, tapeout, circuit accounts |
| `bin/overclock.js` | CLI: `operator`, `watch`, `post`, `trace`, `job`, `life` |
| `src/mcp.js`, `bin/overclock-mcp.js` | MCP server (stdio and HTTP) for AI agents |
| `dist/`, `build/`, `scripts/bundle.js` | The MCP server bundled with its dependencies, and the compiled contracts, both committed so the plugin starts with no install or compile (`node scripts/bundle.js` rebuilds `dist/`; a test fails when it is stale) |
| `packages/overclock-js/` | TapeCode integration: a library to post a job and read a verified result |
| `src/wallet.js` | Wallet approval page and signer: transactions approved in OKX Wallet or MetaMask, no private key |
| `.claude-plugin/`, `.mcp.json`, `skills/overclock/` | Claude Code plugin: the MCP server plus a usage skill |
| `scripts/demo.js`, `scripts/headline.js` | The end-to-end demo (writes `web/demo-run.json`); the CPU and digit-net runs |
| `web/` | The site: landing, Floor, circuit pages, job board, replay, run-a-job |

## Run it

```sh
npm ci --include=dev
npm test             # 388 tests: spec vectors, Life circuits, every-leaf dispute sweeps, TapeOut flow, MCP server, certificates, streaming trace
npm run demo         # 16x16 board, 100 generations, local EVM; --w --h --beats to change
node scripts/build-web.js   # inline the run into web/overclock.html
node scripts/bigjob.js      # the billion-step job (minutes, about 800 MB)
```

To use the CLI against a chain (local ganache or X Layer):

```sh
export RPC_URL=https://testrpc.xlayer.tech PRIVATE_KEY=0x...   # X Layer testnet: free OKB from the faucet
# the CLI uses deployments/<chainId>.json for the RPC's chain (testnet: the v2 playground); OVERCLOCK overrides it.
# To deploy your own playground (TapeOut stand-in, the ready-made machines, Overclock):
node scripts/deploy-stack.js --bond 0.001 --window 120 --move-time 120  # writes deployments/<chainId>.json (--move-time defaults to the window)
# A mainnet deploy (chain 196) refuses demo values and asks you to confirm the printed parameters:
#   RPC_URL=https://rpc.xlayer.tech node scripts/deploy.js --bond 0.01 --window 3600 --move-time 300 --no-runner   (or --runner 0x...)
node bin/overclock.js post --cpu <processor> --id <circuit> --beats 1000 --state 0x... --fee 0.01
node bin/overclock.js operator           # claims jobs and defends claims
node bin/overclock.js watch              # re-runs every claim and challenges wrong ones
node bin/overclock.js operator --lie-at 91716   # demo: a cheat that corrupts one leaf on every claim
```

`node scripts/local-setup.js` deploys a mock processor and stores the Life circuits on a local chain. On X Layer, `node bin/overclock.js life --cpu <processor> --cell-id <id>` prints the netlists to tape out.

## For AI agents (MCP server and Claude Code plugin)

Most people will hand this to an agent, so Overclock ships as an MCP server. Claude, ChatGPT, Cursor or any other MCP client can use it to:

- read jobs and check claims;
- post work;
- run as a bonded operator or watcher;
- create a TapeOut processor and tape out netlists.

**Claude Code plugin** (the MCP server plus a skill that teaches the workflows and asks before spending):

```
/plugin install overclock --marketplace nice-bills/overclock
```

**Any MCP client over stdio:**

```json
{ "mcpServers": { "overclock": {
  "command": "node", "args": ["/path/to/overclock/bin/overclock-mcp.js"],
  "env": { "RPC_URL": "https://rpc.xlayer.tech" } } } }
```

**claude.ai connector (web, desktop and mobile, nothing to install):** in Claude, open Settings → Connectors → Add custom connector, name it Overclock and paste `https://overclock-mcp-mainnet.onrender.com/mcp`. When the agent needs to send a transaction it gives you a link to your own approval page; open it in a browser with OKX Wallet or MetaMask. Each chat gets its own page and wallet connection.

**Try it free on X Layer testnet:** add `https://overclock-mcp-testnet.onrender.com/mcp` as a second connector. It runs against a full playground on testnet: Overclock v2 at `0x52bD3f18263c4b05cE7550B5c601780F9A495742`, the `TapeOutLocal` stand-in (a copy of TapeOut's interface, not the real TapeOut), the Life board and the CPU ([deployments/1952.json](deployments/1952.json); real runs in [docs/testnet-run.md](docs/testnet-run.md)). It has an operator built in and a 120 s challenge window, so every job you post is claimed and finalized within about two and a half minutes. Pay with free test OKB from the [X Layer faucet](https://www.okx.com/xlayer/faucet); the approval page adds X Layer Testnet to your wallet. `node scripts/deploy-stack.js` builds the same playground on any chain.

**Remote agents and ChatGPT connectors over HTTP:** `RPC_URL=... node bin/overclock-mcp.js --http --port 3333` serves Streamable HTTP at `/mcp`, and the wallet approval pages on the same server: one per MCP session, so people sharing a hosted server never see each other's transactions. Set `PUBLIC_URL` when the server sits behind a proxy that hides its address. Add `--read-only` to serve only the read-only tools.

### Connect your wallet, never paste a key

The agent never sees a private key. Transactions are approved in your own wallet:

1. When the agent needs to send something, the tool comes back within seconds with a link to your approval page (and, in a local setup, opens it in your browser). On a phone, a second link opens the page inside the OKX Wallet app.
2. On that page you connect **OKX Wallet** or **MetaMask**. The page switches the wallet to X Layer, adding the network if it is missing.
3. The transaction opens in your wallet with its amount and target. Approve it and go back to the chat: the agent picks up the result with `transaction_status`. Reject it and nothing is sent.

Ready-made machines need no addresses or hex: ask for "a glider for 10 generations" (`machine: "life"`) or "the Fibonacci CPU for 160 beats" (`machine: "cpu"`). `run_locally` shows the result for free; `post_job` runs it on-chain for a 0.0001 OKB fee by default.

The server checks on-chain that the transaction your wallet sent is exactly the one it asked for, and the page only answers same-origin requests that carry its random token. Read-only tools need no wallet at all.

**Unattended agents.** A bonded operator or watcher has to answer dispute moves before a deadline, possibly while you sleep. For that, `OVERCLOCK_PRIVATE_KEY=0x...` makes the server sign without asking. Use a dedicated wallet that holds only the bond and gas. The server ignores a plain `PRIVATE_KEY` so a key in your shell is never picked up by accident.

The key has spending limits, because text the model reads (on-chain names, revert reasons) can be written by strangers. `OVERCLOCK_MAX_FEE` (default 0.01 OKB) is the most one transaction may carry, whether a fee, a bond or a price; `OVERCLOCK_MAX_PER_DAY` (default 0.1 OKB) caps all of them in a UTC day. Raise `OVERCLOCK_MAX_FEE` to cover the bonds you mean to lock. Over HTTP, a key also needs `OVERCLOCK_HTTP_TOKEN`: every `/mcp` request must send `Authorization: Bearer <token>`. The HTTP server answers `/mcp` only for its own host names (`127.0.0.1`, `localhost`, `--host`, the `PUBLIC_URL` host, plus `OVERCLOCK_ALLOWED_HOSTS`), which stops DNS rebinding.

**Operators and watchers** (`overclock operator`, `overclock watch`) skip any job over `OVERCLOCK_MAX_LEAVES` trace leaves (default 2^30, about a billion steps) and log it, give up a trace after `OVERCLOCK_TRACE_TIMEOUT_MS`, play open disputes before (and while) tracing, and retry a failed check with backoff. Streamed traces are checkpointed in `OVERCLOCK_CACHE_DIR` (default `~/.cache/overclock/stream`, kept private) and checked before reuse.

What the server offers depends on its configuration:

- **Without `OVERCLOCK`:** only the TapeOut tools.
- **With `--read-only`:** only the read-only tools.

| Tool | What it does |
|---|---|
| `overclock_info`, `list_jobs`, `get_job` | Deployment parameters and wallet status; jobs with their status (open, claimed, disputed, ready to finalize, final) |
| `connect_wallet`, `transaction_status` | The approval page link and wallet status; the result of a transaction that waited for your approval |
| `describe_circuit` | Pins, state, flattened gates, REFs and estimated `step` gas for any TapeOut circuit |
| `run_locally` | Runs beats off-chain for free: outputs, final state and the trace root an honest claim commits to |
| `find_my_circuits` | The circuits (FabX miners included) an address owns, with their runs and saved certificate verdicts |
| `run_circuit` | Runs any circuit (processor + id) for free; `post=true` also posts it on-chain exactly as `post_job` does, approved in your wallet |
| `certify` | Checks a FabX miner against FabX's official vectors, live: `pass`, `fail` (first failing vector and cycle) or `unsound-reference` |
| `get_certificate` | The saved certificate for a circuit (`docs/certificates/`): verdict, vector counts, the job that settled it; plus the on-chain record when a Certificates registry is configured |
| `verify_claim` | Re-runs a claimed job and says whether to trust it |
| `post_job`, `continue_job` | Posts a job, or more beats from a finalized job's final state |
| `claim_job`, `challenge_claim`, `advance_disputes`, `finalize_job` | Operator and watcher: claim with a bond, dispute a wrong claim down to one gate and prove it, settle |
| `cancel_job`, `withdraw` | Take back the fee of your job nobody claimed for four windows; collect payouts the contract could not push to you (`owed`) |
| `create_processor`, `tapeout_circuit`, `life_circuits` | TapeOut's own flow: new processor, mint transistors, tape out a netlist; example netlists |

`test/mcp.test.js` drives the server through the official MCP client over both stdio and HTTP, with no private key: a stand-in for the approval page approves each transaction from an unlocked test account. In the test, the agent:

1. is told to connect a wallet before its first transaction, gets the link, and waits for the connection;
2. has a rejected transaction and a swapped one refused;
3. creates a processor and tapes out circuits;
4. posts, claims and finalizes a job;
5. catches a cheating operator by disputing it down to the corrupted gate and takes its bond.

## Status and limits

- **Source verified.** Every contract we deployed on X Layer (mainnet v1, and v2, the TapeOut stand-in and the Certificates registry on testnet) is an [exact match on Sourcify](docs/verified-source/README.md), rebuilt from this repository and checked byte for byte against its deploy transaction. Three of the four also show verified source on OKLink; OKLink rejects testnet v2 without a reason.

- **v2 is on testnet, not mainnet.** It is live on X Layer testnet at `0x52bD3f18263c4b05cE7550B5c601780F9A495742` (the `TapeOutLocal` stand-in, 120 s window; [docs/testnet-run.md](docs/testnet-run.md)). The mainnet contract at `0xe29F…E710` is v1: pre-audit, binary disputes, one flat bond, no owner or upgrade path. It held 0 OKB when checked, so nothing is at risk, and v2 will replace it. Certificates are recorded on X Layer testnet, not yet on mainnet.
- **Mainnet parameters will be small at first.** The v1 deployment's 0.001 OKB bond and 10-minute window suit a demo, and so does the testnet's 120 s window; `deploy.js` now defaults to 3,600 s and refuses less on mainnet. A deployment for real value needs a bigger minimum bond and a longer window: the audit says hours ([L-2](docs/security-audit.md)), and the window for the v2 mainnet deployment is not fixed yet (the plan is a long window with short moves: `--window` for the challenge window, `--move-time` for each move inside a dispute, mainnet needs it chosen and at least 120 s). The only value in the docs is a 3,600 s example command in [HANDOFF.md](HANDOFF.md).
- **Gas of the one-step check** grows with the number of records in the netlist before the disputed step. Big designs are built from REFs, which keeps each netlist small. v2 is designed to refuse, at `postJob`, a circuit whose worst-case check could exceed a bound (`maxLeafGas`: the contract's default is 30M, but `deploy.js` deploys 16,000,000 and mainnet refuses more than 2^24, review-2 N-5); in the demo above the real check cost 676,952 gas against a bound of 2,125,429. The bound counts memory cost too ([docs/review-opus.md](docs/review-opus.md), R-1; review-2 N-1).
- **Challenges run in parallel.** Any number of watchers can open games against the same claim, each decided on its own; the first to prove a wrong step overturns the claim and the rest get their bonds back. A false challenge restarts the window, so a griefer can delay finalization but loses half a bond each time.
- **Forced errors are designed, not running.** No deployment has a runner yet (testnet `runner` is zero). The role is trusted: one address, and a committed claim is never slashed. With an empty pool a caught forced error pays no jackpot at all (the catcher gets its own bond back, nothing more). Its worst case is one minimum bond per job out of the watchers' jackpot pool ([docs/security-audit.md](docs/security-audit.md), I-4; [docs/review-opus.md](docs/review-opus.md), R-4 and R-5).
- **Overclock trusts TapeOut's factory owner.** A job's processor must pass the factory's `isCPU`, and the dispute game assumes a processor's netlists never change. TapeOut's processors are beacon proxies whose beacon has no owner, so their code is fixed; but the factory itself is a UUPS proxy, and its owner (a contract, probably a Safe) could upgrade `isCPU` to accept a contract whose netlist changes. Jobs on such a contract could not be disputed correctly ([docs/review-3.md](docs/review-3.md), I-1).
- **Audited in-house, not independently.** [docs/security-audit.md](docs/security-audit.md) lists every finding with a proof-of-concept test and a Slither re-run.
- **Model-checked within small bounds, not proven.** A TLA+ model of the job, claim and dispute lifecycle (`spec/tla/`) is checked with TLC by `npm run verify`. Solvency, exact accounting, no double payout, no wrong claim finalizing, the takeover order and no stuck job hold across 242,326 states. Three configs that put fixed bugs back (F-2, R-2, stale games) each produce a counterexample. The model's constants come from the contract, and `npm test` fails if the two drift apart. Chaos tests run the agents through 502 pages, lost responses, lag and restarts. [docs/verification.md](docs/verification.md) lists what is covered and what is not.
- **Results wait for the challenge window,** which suits batch jobs, verdicts and certificates, not instant trades.

## License

[MIT](LICENSE)
