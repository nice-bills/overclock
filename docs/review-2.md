# Pre-mainnet security re-review (27 Nov 2026)

**Verdict: not ready yet. Fix N-1 first (a small, local change to `_latchD` or to one constant, plus a
calibration test), and choose the N-5 and N-6 deploy parameters. Then it is ready for a small mainnet
deploy.** N-1 breaks the R-1 guarantee. A circuit `postJob` accepts can need more gas for a one-step
check than its bound and more than 30M gas: the PoC's check costs 32,906,248 gas against a bound of 29,053,350.
On X Layer today the block gas limit is 210M and there is no per-transaction cap, so a watcher can
still prove such a lie by sending more gas. No funds are at risk on X Layer as of today, but the
contract is immutable and its central safety claim is false. Nothing else found lets anyone take
funds owed to someone else, or finalize a wrong result a watcher could have proven. The other earlier
fixes (R-2 to R-12, H-1 to L-6) hold.

Scope: `contracts/Overclock.sol` at `b338d08` (diff against tag `pre-testnet-v2-2026-11-22`), the
off-chain fixes (`src/`, `bin/`, `web/`, the MCP server, the wallet bridge), and `scripts/deploy*.js`.
This review fixes nothing. PoCs are in [`test/review-2.test.js`](../test/review-2.test.js); each
states what should hold, so it **fails while the finding is open**.

| ID | Severity | Finding | PoC |
|---|---|---|---|
| N-1 | **Medium** | The R-1 gas bound under-counts the state-leaf path (`_latchD`): an accepted circuit's check costs 32.9M gas, 113 % of its 29.05M bound, so it cannot be proven inside 30M | `N-1: every circuit postJob accepts can be proven wrong…` |
| N-2 | Low (privileged) | The forced-error runner can copy a committed operator's claim and keep the fee: the R-10 takeover is refused for forced claims | `N-2: the forced-error runner cannot copy…` |
| N-3 | Low | The shipped operator never calls `commitClaim`, so the R-10 fix protects nobody in practice | `N-3: the shipped operator commits to its claim…` |
| N-4 | Low | `Machine.advance` jobs that nobody claims lock the user's fee forever: only the poster (the Machine contract) can `cancel`, and Machine can't | `N-4: the fee of a Machine.advance job…` |
| N-5 | Low (deploy) | `maxLeafGas` defaults to 30M and is immutable; a per-transaction gas cap such as EIP-7825 (2^24 = 16.8M) on X Layer would reopen R-1 | argument + live RPC read |
| N-6 | Low (deploy) | The mainnet default minimum bond (0.001 OKB) prices an R-11 stall at 0.001 OKB an hour and can leave a watcher out of pocket on a fee-0 job; `deployProblems` does not look at the bond | argument |
| I-1 | Info | Contract size: 23,455 of 24,576 bytes (1,121 bytes, 4.6 %, of headroom) | measured |
| I-2 | Info | `commitClaim` reverts on an existing commitment, so a mempool copy of an operator's `commitClaim` makes its transaction revert (harmlessly, same block) | argument |

## Fix status

Fixed on branch `t3/n1-n6-review-2-fixes`, one commit per finding. Each PoC in
[`test/review-2.test.js`](../test/review-2.test.js) now asserts the fixed behaviour.

| ID | Status | Fix | Commit |
|---|---|---|---|
| N-1 | Fixed | `_latchD` keeps `_bitAt`'s last-target cache, and a REF record counts twice in `leafGasBound` (2 × 1,500 + 30 a byte). Measuring found the NAND path over its bound too (a NAND of the last of 3,000 REFs: 118 %), not only `_latchD`. The PoC circuit's bound is now 45.6M, so `postJob` refuses it; the largest accepted circuit of its shape (7,000 REFs) costs 48 % of its bound on the state leaf and 76 % on a NAND of the last REF, both proven within 30M gas. A new test runs adversarial shapes (REF runs, a target miss on every record, distinct targets, LATCH and NAND runs, nesting) and requires each under 90 % of the bound; the worst is 74 %. Runtime 23,533 bytes (1,043 of headroom). | `9086870` |
| N-2 | Fixed | The R-10 takeover also applies to a forced claim, and clears `forcedCommit` and `forcedAt`. The claim becomes the operator's, the runner gets its bond back and can't reveal, and the claim finalizes after one window. | `671b209` |
| N-3, I-2 | Fixed | `Operator` sends `commitClaim` before each honest claim (the claim follows the commit's receipt, so it is in a later block). A commitment that already exists counts, so a copied `commitClaim` is harmless. If a copy of the claim got in first, the operator claims again, which takes it over (one try). On a contract without `commitClaim` (v1) it claims as before. Forced and deliberately wrong claims are not committed. | `ba77066` |
| N-4 | Fixed | `Machine` records who paid for each advance. `Machine.cancel(jobId)`, by that payer only, cancels the job in Overclock after `CANCEL_WINDOWS` and forwards the refund. `receive()` accepts only Overclock. The README tells contract posters they need both. | `3a81575` |
| N-5 | Fixed (deploy) | `deploy.js` and `deploy-stack.js` take `--max-leaf-gas`, default 16,000,000, and pass it to the constructor. On chain 196, `deployProblems` refuses more than 2^24. | `164963b` |
| N-6 | Fixed (deploy) | On chain 196, `--bond` must be given and be at least 0.01 OKB (`MIN_MAINNET_BOND`). At that bond, catching a lie on a fee-0 job pays a watcher 0.005 OKB, about 8 times the gas of a full game at today's price. Both scripts print every parameter before deploying. Choose the real bond before the deploy: it is immutable. | `164963b` |
| I-1 | Noted | Measured after the fixes: 23,533 bytes. | — |

## How the earlier fixes were checked

**R-1 (gas bound, memory term).** I walked every path of the one-step check and matched it to a term of
`leafGasBound`:

- Per circuit on the path, the check loads the netlist once (`_bitAt`, `_latchD`, or `_outPos` for a REF
  output, which is a child's netlist and counted in the child's own term). Overclock's frame holds about
  2·len + 160 bytes per load (the return data and its decoded copy) plus a 224-byte `Walk`; the bound
  charges 2·len + 1,024 per level and adds the levels before squaring, which is right because the
  memory is never freed. The processor's frame is charged separately per level.
- Children: the bound takes the most expensive child's gas and, separately, its memory. `_memGas` is
  convex, so taking the two maxima separately is an over-estimate.
- Walks: at most three per level (`_bitAt` and two `_sigPosNl` for a NAND; `_latchD` and one `_sigPosNl`
  for a state leaf). For `_bitAt`'s three walks, the 1,500 gas per record plus 30 per byte stays inside the bound: the
  wide-REF and depth-40 calibration tests measure it, and a nested `_latchD`-only shape measured 89 %. Changing REF targets costs at most three cold reads per distinct target, and
  each change is charged 7,000.
- `_latchD` has no last-target cache: it reads `_flat` twice and `_nStateOf` once on every REF record.
  Together with the `_sigPosNl` walk at the same level, that costs about 2,900 gas a REF record against
  2,430 charged. No calibration test ran this path, and the bound does not cover it: see **N-1**.
- Proofs: `_ctx` allocates 96 bytes per proof step (`abi.encodePacked`). With 2 dependencies at depth 96,
  that is 18 KB, beyond `LEAF_BASE_MEM` (8 KB). At the largest memory a 30M bound allows (about 122K
  words), the extra 320 words add at most about 155K gas of quadratic cost, which `LEAF_FIXED_GAS` (300K)
  covers.
- Real netlists are SSTORE2 code (EXTCODECOPY), as `MockProcessor` and `TapeOutLocal` model, so the per-byte
  read cost is 3 gas a word plus 2,600 gas per 24 KB chunk.
- X Layer's block gas limit is 210M today (read from `rpc.xlayer.tech`, block 77,018,366), so a 30M check
  fits. See N-5 for the per-transaction cap.

Apart from N-1, no bypass found.

**R-2 (owed ledger).** Every outflow goes through `_send` (50K gas, no return data) or `withdraw`, and
each one updates state before it pays: `owed` is zeroed before the call in `withdraw`; `_settle`, `finalize`,
`timeout`, `cancel`, `revealForced` and the R-10 takeover all close the game or job first. With 50K gas a
re-entrant recipient can only start new actions (claim a reopened job, commit), which it could do in its
own transaction. Solvency: the contract holds Σ unfinalized fees + live claim bonds + open game bonds
(`gameBond`) + `slashed` + `jackpotPool` + Σ `owed`. Each transition was checked against that sum: a
wrong claim moves 2b to the winner (2b − cut) and `_slash(cut)`; a right claim moves b to the claimant
(b − cut) and the slash; a forced catch moves b to the runner and b + jackpot (out of `jackpotPool`) to the
catcher; stale games refund `gameBond`; finalize pays `bondFor` (unchanged while a claim lives) plus the
fee. The randomized invariant in `test/audit.test.js` (which counts `owed`) agrees. The `pay gas` guard
lets a payout be credited only when the push really had its 50K gas, so a caller can't force payouts
into `owed` by under-funding the transaction (and doing so would cost nobody anything). One deploy
note: a treasury contract that rejects OKB gets its share in `owed` and must be able to call `withdraw`.

**R-3 (bond doubling).** `bondFor` shifts by `min(strikes, 32)`: `(bond + fee·bondBps/10⁴) << 32` fits
easily in 256 bits for any real fee. `strikes` changes only in `_settle` when a claim is overturned, which
also clears the claim, so every bond in flight (the claim's, each game's `gameBond`) is the one that was
paid; finalize, `revealForced` and the takeover refund all read the same value. A liar can't avoid a
strike: an accomplice's win, a takeover and a timeout all go through the same branch. Side effect (by
design): a third party can price a job out by striking it, at about half of 2^s bonds in all; the poster
then cancels.

**R-4 / R-5 / R-8 (forced errors, jackpot pool).** A jackpot is `min(bond, jackpotPool)`, one commitment
per job ever (`forcedUsed`), and `sweep` takes only `slashed`. The runner can still empty the pool one
minimum bond per self-posted job; `security-audit.md` I-4 already states that its worst case is the pool.

**R-7 (cancel).** `openedAt` resets on post, overturn and reveal; cancel needs no live claim. Correct for
EOA posters; see N-4 for contract posters.

**R-10 (commitClaim).** The commitment binds job, claimant, root, outputs and new state, and must be from
an earlier block than the copy's claim. A copier can't pre-commit without knowing the root, and anyone
who computes the result honestly and commits first has priority, which is fair. The takeover keeps
`claimedAt`, games and `claimCount`, and refunds the copier its own bond. Gaps: N-2, N-3, I-2.

**Off-chain.**
- H-3: `/mcp` checks `Host` against `127.0.0.1`, `localhost`, `[::1]`, `--host` and `PUBLIC_URL` before the
  token, and the SDK transport checks again. A key in `--http` mode refuses to start without
  `OVERCLOCK_HTTP_TOKEN`, which is compared in constant time.
- M-2: `spendGuard` wraps `sendTransaction` on the signer and on everything it `connect`s, including the
  operator and watcher agents started from MCP tools. The per-day reservation is shared across HTTP
  sessions, because `ctx.spend` is the same object in every session. It is in memory, so a restart resets
  the day.
- M-3: `/picked` is a claim keyed by a random per-page id. A second page gets 409 and shows "open in
  another window".
- H-4: `?contract=` must match `^0x[0-9a-f]{40}$`. `#c/…` and `#owner?addr=` go through `ADDR.test` and
  `esc`.
- L-3 / L-4: `chainId` is sent, and the bridge requires `nonce >= pending count` and a matching chain.

No bypass found.

## N-1 (Medium): the gas bound misses the state-leaf path, so R-1 is open again

`_expected` checks a state leaf with `_latchD`, which walks the netlist down to the LATCH that owns the
state bit, and then with `_sigPosNl`, which finds that LATCH's input signal. Both walks cover the circuit
that holds the LATCH. Unlike `_bitAt` and `_sigPosNl`, `_latchD` keeps no last-REF-target cache. On
**every** REF record it calls `_nState(sub, sid)` (`flatSize`: two keccaks and an SLOAD; then `_nStateOf`:
two more keccaks and an SLOAD), and then `flatSize` again. Measured costs per REF record:

- `_latchD`: about 2,300 gas.
- `_sigPosNl`: about 600 gas more.
- Total: about 2,900 gas.

The bound charges `LEAF_RECORD_GAS + 31 · LEAF_BYTE_GAS` = 2,430 gas per record, plus 7,000 only when the
target changes. So a circuit made of thousands of REFs to one sub-circuit, followed by a LATCH whose input
is a late signal, has a state-leaf check that is 11 to 13 % over its bound. (Levels above the LATCH's
circuit run only `_latchD`, at about 95 % of their share, so nesting the shape doesn't help the
attacker: four nested levels of 2,850 REFs measured 26.4M against a 29.6M bound.)

- One level, 3,000 REFs then a LATCH: 8,759,923 gas against a bound of 7,856,582 (111 %).
- PoC `N-1`: one circuit of 11,000 REFs to a one-NAND sub-circuit (a 341 KB netlist), then a LATCH of the
  last REF's output. `postJob` accepts it with `leafGasBound` = **29,053,350** (`maxLeafGas` 30M). A liar
  flips the state leaf. The honest watcher bisects to it. `resolveLeaf` really costs **32,906,248** gas
  (113 % of the bound), and the same call with a 30M gas limit fails.
- The attack is cheap in TapeOut: REFs are free and the sub-circuit is one NAND. Taping out a 341 KB
  netlist is a big transaction (about 70M gas of SSTORE2 code deposit), but it fits X Layer's 210M blocks.
- Impact today on X Layer: the block limit is 210M and there is no per-transaction cap (a 21M
  `eth_estimateGas` was accepted; larger values were not tried). The watcher's agent sends `resolveLeaf`
  with ethers' default `estimateGas`, so it should get the 33M it needs, and the lie is still caught.
  The lie stands, and a wrong result finalizes, on a chain or RPC that caps a transaction at 30M or below
  (see N-5), or for a watcher that caps its gas at the bound. The contract's stated guarantee ("a wrong
  claim can always be proven wrong inside one block" of `maxLeafGas`) is false either way.

Fix: give `_latchD` the same last-target cache as `_bitAt` (keep `lastSub`, `lastId`, the flat size and
the state size across REF records). Then add this shape (a state leaf behind many REFs to one target, with
a late LATCH input) to the calibration tests in `test/audit.test.js`, and assert the measured cost against
the bound. If the code must not change, raising `LEAF_RECORD_GAS` to 2,100 (so a REF record costs
2,100 + 930 = 3,030 against a measured 2,900) covers this shape, at the cost of refusing somewhat bigger
circuits. Re-measure after either change.

## N-2 (Low, privileged): the runner can copy a committed claim and keep the fee

`claim()` takes a copied claim over only if `forcedAt[jobId] != claimCount[jobId]`. A copy that the runner
makes is a forced claim as soon as the runner has a commitment on the job. So the runner, seeing an
honest operator's claim in the mempool (with the operator's commitment already mined), sends
`commitForced(job, any)` and a copy of the claim first. The operator's claim then reverts with "claimed".
The copy is correct, so no watcher can win against it, and the runner may `finalize` its own forced
claim after one window (others wait two). The runner keeps the fee. R-10 says a copier "gets no fee"; the
runner is the exception. One job, once (`forcedUsed`), but on every job it chooses.

PoC `N-2`: an operator commits, the runner commits a forced error and copies the claim, and the
operator's takeover is refused. The runner finalizes after one window and keeps the 5 OKB fee.

Fix: refuse the forced flag for a claim that matches a commitment from an earlier block by someone else,
or let the takeover go through for forced claims too (clear `forcedAt` and `forcedCommit` when it does).
Simplest: in `claim`, set `forcedAt` only when the runner's own claim is not a copy, by having the runner
`commitClaim` like everyone else and checking `claimCommits[claimCommitment(job, runner, …)] < block.number`.
At least, document that the runner can take any one job's fee.

## N-3 (Low): the shipped operator never commits, so R-10 protects nobody

`src/agents.js` `Operator.job` sends `claim` directly. Nothing in `src/`, `bin/`, `web/` or
`packages/` calls `commitClaim`, so a mempool copier still takes the fee from every claim made by the operator
bot (which the MCP `claim_job` tool also uses). The fix exists on-chain but the bots don't use it.

PoC `N-3`: `Operator.tick` claims a job, and no commitment exists for its claim.

Fix: in `Operator.job`, send `commitClaim(claimCommitment(job, me, root, outputs, newState))`, wait one
block (`settle`), then claim. On "claimed" with the same root, retry the claim (it is a takeover). Also
play games on a claim it took over: `mine` is keyed by job, so that already works once the claim
succeeds.

## N-4 (Low): an unclaimed `Machine.advance` fee is locked forever

`Machine.advance` posts through `continueJob`, so the job's poster is the Machine contract. `cancel` is
poster-only, and Machine has no `cancel`, no `withdraw` and no `receive`. If no operator claims the job
(a circuit too big for every operator's `maxLeaves`, or no operator running), the user's fee stays in
Overclock with no way out. R-7 only helps EOA posters. `Machine.sol` is the README's example of building
on Overclock, so integrators will copy it.

PoC `N-4`: a user pays 2 OKB to advance a Machine. After `CANCEL_WINDOWS` windows with no claim, no
account can cancel.

Fix: give Machine a `cancel(jobId)` that calls `overclock.cancel` and refunds the requester (record
`msg.sender` in `pending`), plus `receive()`. In the README, tell contract posters they need both.

## N-5 (Low, deploy): `maxLeafGas` = 30M assumes no per-transaction gas cap

`scripts/deploy.js` passes `maxLeafGas = 0`, which means 30M, and the value is immutable. The R-1
guarantee is that any lie can be proven in one transaction within `maxLeafGas`. Today X Layer
(`reth … xlayer/v0.0.7`) has a 210M block limit and accepted an `eth_estimateGas` of 21.0M (read-only
calls to `rpc.xlayer.tech` on 27 Nov 2026). Ethereum's Fusaka fork added EIP-7825, a 2^24 = 16,777,216
gas cap per transaction. If X Layer adopts it, every accepted circuit whose check needs 16.8M to 30M gas
can be lied about with impunity, and the contract can't be changed. Until N-1 is fixed, real checks run up to about 1.13 times the bound, so the margin matters twice over.

Fix: deploy with `maxLeafGas` = 16,000,000 (pass it as the 7th constructor argument in `deploy.js`, and add
it to `deployProblems` for chain 196). The largest measured check in the demos is under 2M, so nothing
real is lost.

## N-6 (Low, deploy): the default minimum bond is too small for mainnet

`deploy.js` defaults to `--bond 0.001` and `deployProblems` checks only the window and the runner. With
bond b:
- **R-11 stall price.** Each failed `disputeOutput` against an honest claim restarts its window, and costs
  the staller b (half to the claimant, half slashed). With b = 0.001 OKB and a 1-hour window, holding a
  claim (and the poster's fee and result) for a day costs 0.024 OKB.
- **Watcher economics.** At today's base fee (0.02 gwei), a full game on a big circuit costs a watcher
  about 30M + 24 × 60K ≈ 31.5M gas ≈ 0.00063 OKB, and wins b/2 = 0.0005 OKB on a fee-0 job. Catching
  that lie loses money. The liar risks 0.001 OKB.

Fix: add a minimum bond to `deployProblems` for chain 196 (for example 0.05 OKB, or 100× the gas of a
30M check at a conservative gas price), and state the chosen bond in the deploy notes.

## I-1 (Info): contract size

`Overclock` runtime is 23,455 bytes (solc 0.8.28, viaIR, 200 runs) against EIP-170's 24,576, leaving
1,121 bytes. Any further fix must fit there. Pin the compiler (`package-lock` does today) and check the
size in CI.

## I-2 (Info): `commitClaim` is not idempotent

`commitClaim` reverts if the commitment exists. Anyone can copy an operator's `commitClaim` from the
mempool. The copy lands in the same block and stores the same block number, so nothing is lost, but the
operator's transaction reverts. Once N-3 is fixed, the operator must treat "commit" as success when
`claimCommits(c)` is non-zero. Or make `commitClaim` a no-op when the commitment exists.

## Mainnet checklist

1. Fix N-1 and re-run the calibration tests with its shape. Decide N-5 and N-6 before deploying: both are constructor arguments and immutable.
2. `--runner` must be a dedicated key holding only bonds (N-2, I-4), or deploy with `--no-runner`.
3. Treasury: an EOA, or a contract that can call `withdraw`.
4. After the deploy, `deployments/196.json` is rewritten with `bondBps`, so the MCP server and site switch
   to v2. `web/board.js` still hard-codes the v1 address as its default (read-only, but users will see the
   old contract).
5. Ship N-3 in the operator before advertising the R-10 protection.
