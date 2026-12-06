# Overclock: submission for X Layer Build X, TapeOut Accelerate

Ready to paste into the form, field by field. Every number links to a transaction or a file in this repo.
简体中文版：[submission.zh.md](submission.zh.md)

## Paste into the form

**Project name:** Overclock

**Short description (264 characters):**

> Overclock runs TapeOut circuits too big for one X Layer block: off-chain, with a bond, and any wrong result is proven by re-checking one gate on-chain. Live on mainnet. We checked all 7,027 FabX miners: 80 that FabX marks verified don't match FabX's own reference.

**Long description:**

> **The problem.** TapeOut runs a circuit gate by gate inside one transaction, so it tops out near 80,000 gates, and a machine that must run for many steps runs out of room far sooner. Past that size nobody can get a result on-chain, so nobody can trust one. Our census of X Layer mainnet (30 Nov 2026) found 1,071 of 1,864 machines that can't run 1,000 steps in a block, held by 238 wallets. FabX has the same gap for checking: it marks a miner verified after a sample of 3 to 32 of 256 test vectors.
>
> **What Overclock does.** An operator runs the circuit off-chain, posts the result with a bond and a Merkle root over every wire value. Anyone re-runs it for free. If the result is wrong, a dispute narrows millions of steps down to the single gate where the two sides disagree, and the contract re-computes that one gate from TapeOut's own on-chain netlist. The liar loses its bond. Honest results cost two transactions: 182K gas where running it directly would need 441M. The same engine checks FabX miners against FabX's official reference and files each verdict in an open on-chain registry.
>
> **Proof.** Overclock v2 and its Certificates registry are live on X Layer mainnet (addresses below). The v1 contract ran three mainnet jobs and caught a cheat on-chain in each. On testnet, v2 caught a liar at step 777,777 of 1.6M and proved 3 FabX miners wrong with a one-gate check. Of 7,027 FabX miners, 10 marked verified fail a vector FabX itself publishes and 70 more differ from FabX's reference; all 1,317 verdicts are filed on mainnet. Our evaluator matches TapeOut's own eval/step bit for bit on 11,552 of 11,552 mainnet circuits.
>
> **Who uses it first.** FabX miner makers (a certificate for their miner, found by pasting their wallet), TapeOut authors whose machines outgrew a block (a "run it" link per circuit from the census), AI agents (an MCP server and Claude Code plugin), and TapeCode apps (the overclock-js library, five lines to a checked result). Revenue: a 2% protocol fee on every finalized job, live in the contract.

**Mainnet addresses (X Layer, chain 196)**

| | |
|---|---|
| Overclock v2 | [`0xDC23dc7FE5C9756d604BFE6A03bCdE69Bd1922b5`](https://www.oklink.com/x-layer/address/0xDC23dc7FE5C9756d604BFE6A03bCdE69Bd1922b5) (deploy [tx](https://www.oklink.com/x-layer/tx/0x91ba84fef3c9f1365d18f4383688addfd77aab404f91cd3b6db18191608fb8fc), block 77,725,119; 1 h window, 5 min per move, 0.01 OKB minimum bond, 2% fee) |
| Certificates registry | [`0x42861bC46Fa0FD28C551f13027B29038267be276`](https://www.oklink.com/x-layer/address/0x42861bC46Fa0FD28C551f13027B29038267be276) (block 77,725,131, netlist guard on; 1,317 FabX verdicts filed) |
| Overclock v1 (retired) | [`0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710`](https://www.oklink.com/x-layer/address/0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710): the three demo runs, still readable |
| Our TapeOut processor | [`0xb00f10bb4b2f32c561bf90e205e543d0a2395971`](https://www.oklink.com/x-layer/address/0xb00f10bb4b2f32c561bf90e205e543d0a2395971): #4 Life cell rule (57 gates), #5 8×8 board (64 REFs to #4), #6 4-bit CPU (1,437 gates, 205 LATCH bits) |
| AlephTape's processor | [`0xb00e17789f905234f1890c22e6c01015c10d2f54`](https://www.oklink.com/x-layer/address/0xb00e17789f905234f1890c22e6c01015c10d2f54): #11, their digit net (161,080 gates), run on v1 |
| FAB-Genisis processor (FabX miners) | [`0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6`](https://www.oklink.com/x-layer/address/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6) |
| FabX reference processor (`id == taskId`) | [`0x265E2580cB9c3FC059f2AA3cf20ad30F3F0A653C`](https://www.oklink.com/x-layer/address/0x265E2580cB9c3FC059f2AA3cf20ad30F3F0A653C) |

Testnet (chain 1952): Overclock v2 [`0x52bD3f18263c4b05cE7550B5c601780F9A495742`](https://www.oklink.com/x-layer-testnet/address/0x52bD3f18263c4b05cE7550B5c601780F9A495742) on the `TapeOutLocal` stand-in, 120 s window ([testnet-run.md](testnet-run.md)); Certificates [`0x6afcE6f48644eECBA68d0b88E45496953720A904`](https://www.oklink.com/x-layer-testnet/address/0x6afcE6f48644eECBA68d0b88E45496953720A904).

**Links**

| | |
|---|---|
| Repository | https://github.com/nice-bills/overclock (MIT) |
| Live site | https://overclock-board.onrender.com ([replay of a cheat caught on mainnet](https://overclock-board.onrender.com/#replay), [run any circuit in your browser](https://overclock-board.onrender.com/#try), [FabX certificates](https://overclock-board.onrender.com/#certs), [run a job](https://overclock-board.onrender.com/#run)) |
| Demo video | picture done, voice not recorded yet: [silent cut](media/overclock-demo-silent.mp4), [script](demo-script.md), [voice-over guide](voiceover-guide.md) |
| AI agents | MCP connector `https://overclock-mcp-mainnet.onrender.com/mcp`; Claude Code: `/plugin install overclock --marketplace nice-bills/overclock` |
| Library for TapeCode apps | [`packages/overclock-js`](../packages/overclock-js) |
| Protocol specification | [tap-optimistic-execution.md](tap-optimistic-execution.md), a TAP draft |

## Evidence so far

Read 5 Dec 2026; every line can be checked on-chain or re-run from the repo.

- **Mainnet v1:** 3 jobs, a cheat caught and slashed on-chain in each, then an honest result finalized ([mainnet-run.md](mainnet-run.md), [headline-demos.md](headline-demos.md)).
- **Mainnet v2:** deployed 5 Dec; 0 jobs so far.
- **Testnet v2:** 10 jobs; a liar caught at step 777,777 and slashed ([testnet-run.md](testnet-run.md)); 3 FabX miners (#4890, #4897, #2346) proven wrong by a one-gate check ([fabx-on-chain.json](fabx-on-chain.json)).
- **FabX:** 7,027 miners checked in 1,317 groups. 10 miners marked verified fail a vector FabX publishes; 70 more differ from FabX's reference on unpublished inputs; 606 miners are on 42 challenges whose reference is a constant, so "verified" proves nothing there ([fabx-findings.md](fabx-findings.md)).
- **Certificates on-chain:** 1,317 on mainnet in 66 transactions ([snapshot](certificates-on-chain.196.json)); 1,317 on testnet, read back 1,317 of 1,317 ([certificates-on-chain.md](certificates-on-chain.md)).
- **Correctness:** our evaluator is bit-exact with TapeOut's live `eval`/`step` on 11,552 of 11,552 circuits ([conformance.json](conformance.json)); 415 tests; a TLA+ model checked over 242,326 states ([verification.md](verification.md)).
- **Outside users:** none yet. Nobody has been contacted; [census.md](census.md) lists who we reach first.

## Who uses it first and how they find it

1. **FabX miner makers.** Hook: every claimed miner already has a verdict. Paste a wallet into the site's owner lookup and each miner shows certified, failed (with the exact failing input) or unsound reference, plus its on-chain record. Reach: the page for each holder's own miner, then FabX's Gate Challenge community. Pay: a fee per certificate before burning transistors (planned).
2. **TapeOut authors whose machines outgrew a block** (AlephTape, LoteGate, Covenant and 13 more processors). Hook: [census.md](census.md) has a "run it" link per processor that runs its biggest circuit in the browser and shows the cost directly vs through Overclock. Reach: by name from the census, then the TapeOut and X Layer builder groups. Pay: the 2% fee, again every time a stateful machine runs its next turn (`continueJob`).
3. **AI agents.** Hook: add the MCP connector and ask "is my FabX miner correct?" (`certify`) or "is job 2 honest?" (`verify_claim`); transactions are approved in the user's own wallet, never with a pasted key. Reach: the Claude Code plugin marketplace and MCP directories.
4. **TapeCode apps.** Hook: `overclock-js` posts a job and reads a checked result in five lines; contracts take an `onOverclockResult` callback (`contracts/Machine.sol`). Reach: the TapeCode track; the package is publish-ready, not on npm yet.

Operators and watchers are paid by the jobs: the fee for an honest result, half a liar's bond for catching one.

## Revenue model

**Live in the contract:** when a result finalizes, `feeBps` of the job fee (2% on the mainnet v2 deployment, capped at 10%) goes to the treasury and the rest to the operator. Half of every slashed bond also goes to the treasury.

**Planned, not tested with customers:** a fee per certificate; hosted watching as a subscription; paid MCP-over-HTTP access to `verify_claim` and result reads. Every price is a hypothesis until the first holders have seen their own certificates.

**Why they pay:** for a machine this size the direct route can't be sent at all. Where there is a baseline, the honest path was 17,453 times cheaper in gas (16×16 Life, v2, local) and 42,003 times cheaper (10,000 beats of the CPU, v1 mainnet). **Why they keep paying:** stateful machines run again every turn, and a miner is re-certified each time its design changes.

## How it works


1. Anyone **posts a job**: a taped-out circuit, inputs, starting state, beats, a fee. `postJob` is designed to refuse a circuit whose worst-case one-step check could exceed a bound; see
   [the audit](security-audit.md) (I-1). R-1 and N-1 are fixed: adversarial shapes measure at most 74% of the bound ([review-2](review-2.md)).
2. An operator **claims** the result with a bond that scales with the fee,
   `bondFor(job) = (minBond + fee × bondBps / 10,000) << min(strikes, 32)`: each claim proven wrong doubles the next one's bond (R-3).
3. A watcher who disagrees **challenges**. The claimant reveals 16 nodes four levels down, the contract
   hashes them up to check the parent, and the challenger picks one of 16: 181,840 steps settle in 5
   rounds instead of 18, and 10 billion in 9 instead of 34. Any number of watchers can dispute the same
   claim in parallel.
4. The contract **checks that one gate** and settles. The loser's bond splits: half to the winner, half to
   the treasury, so a cheat who settles its own claim through an accomplice still loses half a bond.
5. **Forced errors** (Truebit's answer to the verifier's dilemma): the runner posts a deliberate wrong
   claim now and then, committed in advance. The first watcher to catch it earns a jackpot from the
   watchers' pool (half of each slashed amount, never swept), capped at the minimum bond (R-4, R-8). That is the design: **no runner is live on any deployment**, so today watchers earn only a liar's bond.
6. Unchallenged results **finalize**, and any contract can read them or take a callback.

**Why it needs TapeOut.** A fraud proof needs a single step a contract can re-execute. For the EVM that
meant years of work by Arbitrum and Optimism. A TapeOut circuit is NAND gates with byte-exact, published
semantics, stored on-chain and never changed, so one gate *is* the step. Any circuit within the check bound (one that
`postJob` doesn't refuse as "check too costly", with a trace of at most 2^64 steps) can run at any size the moment it exists, with no ceremony or recompiling. REF turns nested circuits into
nested disputes, and LATCH state chains beats together, which is the stateful case the ZK route can't
handle. (For the digit net, AlephTape's ZK check is cheaper, 297K gas, because a setup ceremony was
already run for it. Overclock covers everything else.)

**Why it needs a chain.** The point is that strangers trust a result they didn't compute. Bonds and
slashing on X Layer are what make that safe, and the certificate is only worth anything because it is
public and challengeable.


## Ecosystem features used

- **TapeOut processor factory and transistors.** The demo mints NAND and LATCH transistors and tapes out
  its circuits through TapeOut's own contracts. Overclock only accepts jobs on circuits of registered
  TapeOut processors (`isCPU`), because a dispute relies on TapeOut never changing a netlist.
- **Netlists on-chain.** The one-step check reads gate records straight from the processor's netlist.
- **`REF`.** The board REFs the cell 64 times, and a certificate's bench REFs the miner and its reference;
  disputes reach into the referenced circuit.
- **LATCH and `step`.** Multi-beat jobs carry state; a bench's counter is a LATCH register; LATCH reads and
  writes are disputable steps.
- **ERC-6551 circuit accounts.** In the fork rehearsal the board circuit's own account pays for its next
  run with `continueJob`, so the machine keeps itself running.
- **FabX.** Gate Challenge references, official vectors and miner claims are read from FabX's contracts and
  public API; certificates are checked against FabX's own references.
- **X Layer and OKX Wallet.** v2 and the Certificates registry on mainnet (v1 before it); wallet flow in the browser and in the MCP approval page.
- **DeWEB.** The site is a single self-contained file with no outside fonts or scripts, and
  `scripts/publish-deweb.js` stores it in a circuit's own container (rehearsed on a mainnet fork). Not
  published yet: it needs the container fee.
- **TapeCode: `overclock-js`.** [`packages/overclock-js`](../packages/overclock-js) is the library a TapeCode
  app imports to post a job to Overclock and read a checked result, in five lines:
  ```js
  import { connect } from 'overclock-js';
  const app = connect({ signer, overclock });
  const { jobId } = await app.postJob({ processor, circuitId: 5, beats: 20, inputs: [1, 0, 1, 1] });
  await app.watchJob(jobId); await app.finalize(jobId);
  const { outputs } = await app.getResult(jobId, { verify: true });
  ```
  Publish-ready (`npm pack` is clean and the tarball is tested outside the repository); not on npm yet.
- **MCP and Claude Code.** An MCP server and plugin let an agent read jobs, verify claims and post work.

## What was built during the event

All of it. The first commit is from Oct 17, 2026.

- **Before 16 Nov (v1):** the TAP-02 evaluator (passing every official vector), the trace commitment, the
  dispute contract with its one-gate check, multi-beat LATCH disputes, the operator and watcher bots, the
  CLI, the Game of Life circuits, a 4-bit CPU, the mainnet runs of the CPU and AlephTape's digit net, the
  MCP server and Claude Code plugin, a fork rehearsal against the real TapeOut contracts, the mainnet
  deployment, and a security review with a proof-of-concept test for every finding
  ([docs/security-audit.md](security-audit.md)).
- **From 16 Nov (v2):** the bond split (the fix for a cheat rescuing its bond through an accomplice),
  scaled bonds, 16-way dissection, a gas bound for the one-step check, forced errors, an audit update with
  a Slither re-run; a streaming trace engine (a 1-billion-step job on one machine); the conformance
  sweep over every X Layer circuit; the FabX research ([docs/fabx-research.md](fabx-research.md)); the test
  bench and certificate generator; the runner and mirroring for the Floor; the Floor, circuit pages and
  owner lookup; and the TAP draft ([docs/tap-optimistic-execution.md](tap-optimistic-execution.md)).


## Honest limits

- **v2 is new on mainnet:** deployed 5 Dec 2026, no jobs yet. Every v2 dispute so far ran on testnet (on the `TapeOutLocal` stand-in, not the real TapeOut) or a local chain. v1 ran the mainnet jobs and is retired.
- **Parameters are modest:** a 1 h window and 5 min moves. The audit asks for a window of hours before real value ([L-2](security-audit.md)).
- **Verdicts were computed off-chain or on a local chain,** then filed on X Layer: 600 of the 1,317 were settled as Overclock jobs on a local chain, 717 replayed off-chain. "Every input" holds for 567 groups; the rest are sampled sequences or published vectors plus a capped sweep.
- **The Floor is mostly queued.** The runner that fills it is built and tested but has not run at volume.
- **No outside users yet,** and every price is untested.
- **Forced errors are designed, not running** (no runner on any deployment), so watchers earn only a liar's bond.
- **Overclock trusts TapeOut's factory owner,** who could upgrade `isCPU` to accept a processor whose netlist changes ([review-3.md](review-3.md), I-1).
- **Audited in-house, not independently** ([security-audit.md](security-audit.md)).
- **Results wait for the challenge window:** good for batch jobs, verdicts and certificates, not instant trades.
