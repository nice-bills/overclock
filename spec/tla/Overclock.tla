------------------------------ MODULE Overclock ------------------------------
(***************************************************************************)
(* The money and race layer of contracts/Overclock.sol, for one job.        *)
(*                                                                         *)
(* Modelled: postJob (Init), commitClaim, claim (fresh claim and the R-10   *)
(* takeover with the F-2 "earliest commitment wins" rule), finalize        *)
(* (incl. the second window for a forced claim), cancel, challenge,        *)
(* reveal16 / pick16 / resolveLeaf as an abstract bisection of Depth       *)
(* rounds, disputeOutput, timeout (incl. stale games), commitForced,       *)
(* revealForced, _settle, _slash, sweep, withdraw and _send (push with a    *)
(* fallback to the owed ledger, R-2).                                       *)
(*                                                                         *)
(* Abstracted: the trace and its Merkle proofs. A claim's content is "R"   *)
(* (right), "WT" (wrong trace: only a bisection game exposes it) or "WO"   *)
(* (right trace, wrong result bits: disputeOutput exposes it). An honest   *)
(* challenger of a WT claim reaches a wrong leaf; a dishonest one may      *)
(* reach either kind of leaf; a right leaf can never be proven wrong.      *)
(* Time is a set of saturating ages, block numbers are bounded.            *)
(*                                                                         *)
(* Actors: Op (honest operator: commits, claims "R", answers its games,     *)
(* takes over copies), Wt (honest watcher and the job's poster), X (the    *)
(* adversary: copier, liar, griefer, the forced-error runner, and the       *)
(* recipient that rejects payments). X's disruptive moves are bounded by   *)
(* Budget so the state space is finite; its game moves are not.            *)
(*                                                                         *)
(* Bug selects a known, fixed bug to put back (for the *_Buggy configs).    *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets, OverclockConstants

CONSTANTS
    Op, X, Wt,          \* honest operator, adversary, honest watcher (and poster)
    Treasury,
    Runner,             \* the forced-error runner: X, or NoRunner
    NoRunner,
    Rejecters,          \* recipients whose pushed payments fail (contracts that reject ETH)
    W,                  \* the challenge window, in ticks
    Depth,              \* reveal/pick rounds before a game reaches its leaf
    MaxBlock,
    Budget,             \* X's commits, claims, takeovers and challenges
    BaseBond, Fee, FeeBps, BondBps,
    Bug                 \* "none", "F2" (takeover ping-pong), "R2" (payout hostage), "STALE" (stale games play on)

ASSUME Bug \in {"none", "F2", "R2", "STALE"}
ASSUME W >= 1 /\ Depth >= 1 /\ MaxBlock >= 1 /\ FeeBps <= FEE_BPS_MAX /\ BondBps <= BOND_BPS_MAX

None == "none"
Agents == {Op, X, Wt}
Poster == Wt
Recipients == Agents \cup {Treasury}
Contents == {"R", "WT", "WO"}
Wrong == {"WT", "WO"}
HasRunner == Runner # NoRunner
Min(a, b) == IF a < b THEN a ELSE b

\* Overclock.bondFor and the protocol's cut of the fee
BondFor(s) == (BaseBond + (Fee * BondBps) \div 10000) * 2 ^ Min(s, MAX_STRIKES)
FeeCut == (Fee * FeeBps) \div 10000

VARIABLES
    blk,            \* current block number (1..MaxBlock)
    claimant, content, claimAge, claimBlock, claimDeposit,
    claimCount, strikes, openGames, finalized, cancelled, openedAge,
    forcedCommit, forcedUsed, forcedAt,
    commits,        \* commits[a][c]: block of a's claim commitment to content c, 0 if none
    games,          \* sequence of [cc, ch, turn, lvl, age, bond]
    owed, slashed, pool, balance,
    budget,
    feePaid         \* history: how many times the fee went out (finalize or cancel)

vars == <<blk, claimant, content, claimAge, claimBlock, claimDeposit, claimCount, strikes,
          openGames, finalized, cancelled, openedAge, forcedCommit, forcedUsed, forcedAt,
          commits, games, owed, slashed, pool, balance, budget, feePaid>>

-----------------------------------------------------------------------------
\* Sums

RECURSIVE SumOwed(_, _)
SumOwed(o, S) == IF S = {} THEN 0 ELSE LET r == CHOOSE r \in S : TRUE IN o[r] + SumOwed(o, S \ {r})

RECURSIVE SumLiveBonds(_)
SumLiveBonds(gs) == IF gs = <<>> THEN 0
                    ELSE (IF Head(gs).turn # "Done" THEN Head(gs).bond ELSE 0) + SumLiveBonds(Tail(gs))

\* What the contract owes for this job: every wei it holds belongs to exactly one of these.
Obligations ==
    SumOwed(owed, Recipients) + slashed + pool
    + (IF finalized \/ cancelled THEN 0 ELSE Fee)
    + (IF claimant # None /\ ~finalized THEN claimDeposit ELSE 0)
    + SumLiveBonds(games)

-----------------------------------------------------------------------------
\* _send: a list of <<to, amount>> pushes. A push to a rejecter is credited to owed (R-2);
\* with Bug = "R2" it reverts the whole transaction instead (the pre-R-2 contract).

RECURSIVE OwedAfter(_, _)
OwedAfter(o, ps) ==
    IF ps = <<>> THEN o
    ELSE LET p == Head(ps) IN
         OwedAfter(IF p[1] \in Rejecters /\ p[2] > 0 THEN [o EXCEPT ![p[1]] = @ + p[2]] ELSE o, Tail(ps))

RECURSIVE Pushed(_)
Pushed(ps) == IF ps = <<>> THEN 0
              ELSE (IF Head(ps)[1] \in Rejecters THEN 0 ELSE Head(ps)[2]) + Pushed(Tail(ps))

CanPay(ps) == Bug = "R2" => \A i \in DOMAIN ps : ps[i][1] \notin Rejecters \/ ps[i][2] = 0

\* deposit msg.value `dep` and make the pushes `ps`
Pay(dep, ps) ==
    /\ CanPay(ps)
    /\ owed' = OwedAfter(owed, ps)
    /\ balance' = balance + dep - Pushed(ps)

-----------------------------------------------------------------------------
Stale(g) == games[g].cc # claimCount
Live(g) == games[g].turn # "Done" /\ ~Stale(g)
WatcherEngaged == \E g \in DOMAIN games : Live(g) /\ games[g].ch = Wt
Open == ~finalized /\ ~cancelled

\* The honest parties are timely: time cannot pass their last chance to act. (Without this
\* assumption no optimistic protocol is safe: a watcher that never acts catches nothing.)
Urgent ==
    \/ /\ claimant # None /\ ~finalized /\ content \in Wrong /\ claimAge = W - 1
       /\ ~(content = "WT" /\ WatcherEngaged)
    \/ \E g \in DOMAIN games :
         /\ Live(g) /\ games[g].age = W
         /\ \/ games[g].turn = "C" /\ claimant = Op
            \/ games[g].turn \in {"Ch", "Leaf"} /\ games[g].ch = Wt

Init ==
    /\ blk = 1
    /\ claimant = None /\ content = None /\ claimAge = 0 /\ claimBlock = 0 /\ claimDeposit = 0
    /\ claimCount = 0 /\ strikes = 0 /\ openGames = 0
    /\ finalized = FALSE /\ cancelled = FALSE /\ openedAge = 0
    /\ forcedCommit = FALSE /\ forcedUsed = FALSE /\ forcedAt = 0
    /\ commits = [a \in Agents |-> [c \in Contents |-> 0]]
    /\ games = <<>>
    /\ owed = [r \in Recipients |-> 0] /\ slashed = 0 /\ pool = 0
    /\ balance = Fee                    \* postJob: msg.value is the fee
    /\ budget = Budget
    /\ feePaid = 0

Spend(a) == IF a = X THEN budget > 0 /\ budget' = budget - 1 ELSE budget' = budget

-----------------------------------------------------------------------------
\* Time and blocks

NewBlock == blk < MaxBlock /\ blk' = blk + 1 /\ UNCHANGED <<claimant, content, claimAge, claimBlock, claimDeposit, claimCount, strikes, openGames, finalized, cancelled, openedAge, forcedCommit, forcedUsed, forcedAt, commits, games, owed, slashed, pool, balance, budget, feePaid>>

Tick ==
    /\ ~Urgent
    /\ claimAge' = IF claimant # None THEN Min(claimAge + 1, 2 * W) ELSE 0
    /\ openedAge' = Min(openedAge + 1, CANCEL_WINDOWS * W)
    /\ games' = [g \in DOMAIN games |-> IF games[g].turn # "Done"
                                         THEN [games[g] EXCEPT !.age = Min(@ + 1, W + 1)] ELSE games[g]]
    /\ <<claimAge', openedAge', games'>> # <<claimAge, openedAge, games>>
    /\ UNCHANGED <<blk, claimant, content, claimBlock, claimDeposit, claimCount, strikes, openGames, finalized, cancelled, forcedCommit, forcedUsed, forcedAt, commits, owed, slashed, pool, balance, budget, feePaid>>

-----------------------------------------------------------------------------
\* Claims

\* commitClaim(claimCommitment(jobId, a, root, outputs, newState))
Commit(a, c) ==
    /\ a \in {Op, X} /\ (a = Op => c = "R")
    /\ commits[a][c] = 0
    /\ Spend(a)
    /\ commits' = [commits EXCEPT ![a][c] = blk]
    /\ UNCHANGED <<blk, claimant, content, claimAge, claimBlock, claimDeposit, claimCount, strikes, openGames, finalized, cancelled, openedAge, forcedCommit, forcedUsed, forcedAt, games, owed, slashed, pool, balance, feePaid>>

\* claim on an unclaimed job. The honest operator commits first (src/agents.js, N-3).
ClaimFresh(a, c) ==
    /\ a \in {Op, X} /\ (a = Op => c = "R" /\ commits[Op]["R"] # 0)
    /\ Open /\ claimant = None
    /\ Spend(a)
    /\ LET b == BondFor(strikes) IN
       /\ claimant' = a /\ content' = c /\ claimAge' = 0 /\ claimBlock' = blk /\ claimDeposit' = b
       /\ claimCount' = claimCount + 1
       /\ forcedAt' = IF a = Runner /\ forcedCommit THEN claimCount + 1 ELSE forcedAt
       /\ balance' = balance + b
    /\ UNCHANGED <<blk, strikes, openGames, finalized, cancelled, openedAge, forcedCommit, forcedUsed, commits, games, owed, slashed, pool, feePaid>>

\* claim on a claimed job: the R-10 takeover of an identical claim, earliest commitment wins (F-2)
Takeover(a) ==
    /\ a \in {Op, X} /\ Open /\ claimant \notin {None, a}
    /\ LET at == commits[a][content]
           cur == commits[claimant][content]
           b == BondFor(strikes) IN
       /\ at # 0 /\ at < claimBlock
       /\ Bug = "F2" \/ cur = 0 \/ at < cur
       /\ Spend(a)
       /\ claimant' = a
       /\ forcedCommit' = FALSE /\ forcedAt' = 0
       /\ Pay(b, << <<claimant, b>> >>)          \* the copier gets the same bond back
    /\ UNCHANGED <<blk, content, claimAge, claimBlock, claimDeposit, claimCount, strikes, openGames, finalized, cancelled, openedAge, forcedUsed, commits, games, slashed, pool, feePaid>>

\* finalize, called by anyone; a forced claim waits a second window unless the runner calls
Finalize(caller) ==
    /\ claimant # None /\ openGames = 0 /\ ~finalized
    /\ claimAge >= W
    /\ (forcedAt = claimCount /\ caller # Runner) => claimAge >= 2 * W
    /\ finalized' = TRUE
    /\ feePaid' = feePaid + 1
    /\ Pay(0, << <<Treasury, FeeCut>>, <<claimant, BondFor(strikes) + Fee - FeeCut>> >>)
    /\ UNCHANGED <<blk, claimant, content, claimAge, claimBlock, claimDeposit, claimCount, strikes, openGames, cancelled, openedAge, forcedCommit, forcedUsed, forcedAt, commits, games, slashed, pool, budget>>

Cancel ==
    /\ claimant = None /\ Open
    /\ openedAge >= CANCEL_WINDOWS * W
    /\ cancelled' = TRUE
    /\ feePaid' = feePaid + 1
    /\ Pay(0, << <<Poster, Fee>> >>)
    /\ UNCHANGED <<blk, claimant, content, claimAge, claimBlock, claimDeposit, claimCount, strikes, openGames, finalized, openedAge, forcedCommit, forcedUsed, forcedAt, commits, games, slashed, pool, budget>>

Withdraw(r) ==
    /\ owed[r] > 0
    /\ balance' = balance - owed[r]
    /\ owed' = [owed EXCEPT ![r] = 0]
    /\ UNCHANGED <<blk, claimant, content, claimAge, claimBlock, claimDeposit, claimCount, strikes, openGames, finalized, cancelled, openedAge, forcedCommit, forcedUsed, forcedAt, commits, games, slashed, pool, budget, feePaid>>

Sweep ==
    /\ slashed > 0
    /\ slashed' = 0
    /\ Pay(0, << <<Treasury, slashed>> >>)
    /\ UNCHANGED <<blk, claimant, content, claimAge, claimBlock, claimDeposit, claimCount, strikes, openGames, finalized, cancelled, openedAge, forcedCommit, forcedUsed, forcedAt, commits, games, pool, budget, feePaid>>

-----------------------------------------------------------------------------
\* Forced errors

CommitForced ==
    /\ HasRunner /\ claimant = None /\ ~finalized /\ ~forcedUsed
    /\ forcedCommit' = TRUE /\ forcedUsed' = TRUE
    /\ UNCHANGED <<blk, claimant, content, claimAge, claimBlock, claimDeposit, claimCount, strikes, openGames, finalized, cancelled, openedAge, forcedAt, commits, games, owed, slashed, pool, balance, budget, feePaid>>

RevealForced ==
    /\ HasRunner /\ claimant = Runner /\ ~finalized /\ openGames = 0
    /\ forcedAt = claimCount /\ forcedCommit
    /\ claimAge >= W
    /\ claimant' = None /\ content' = None /\ claimAge' = 0 /\ claimDeposit' = 0
    /\ claimCount' = claimCount + 1
    /\ forcedCommit' = FALSE /\ forcedAt' = 0
    /\ openedAge' = 0
    /\ Pay(0, << <<Runner, BondFor(strikes)>> >>)
    /\ UNCHANGED <<blk, claimBlock, strikes, openGames, finalized, cancelled, forcedUsed, commits, games, slashed, pool, budget, feePaid>>

-----------------------------------------------------------------------------
\* Disputes

\* _settle(g): game g (in gs, already counted in og) is decided; `dep` is this call's msg.value
Settle(g, gs, og, dep, cw) ==
    LET b == gs[g].bond
        cut == b - b \div 2
        toPool == IF HasRunner THEN cut \div 2 ELSE 0
        forced == claimant = Runner /\ forcedAt = claimCount
        jp == Min(BaseBond, pool)
        closed == [gs EXCEPT ![g].turn = "Done", ![g].age = 0]
        ch == gs[g].ch
    IN
    /\ games' = closed
    /\ IF cw
       THEN /\ claimant' = None /\ content' = None /\ claimAge' = 0 /\ claimDeposit' = 0
            /\ openGames' = 0 /\ claimCount' = claimCount + 1 /\ openedAge' = 0
            /\ IF forced
               THEN /\ pool' = pool - jp /\ slashed' = slashed /\ strikes' = strikes
                    /\ forcedCommit' = FALSE /\ forcedAt' = 0
                    /\ Pay(dep, << <<claimant, b>>, <<ch, b + jp>> >>)
               ELSE /\ pool' = pool + toPool /\ slashed' = slashed + cut - toPool
                    /\ strikes' = strikes + 1
                    /\ UNCHANGED <<forcedCommit, forcedAt>>
                    /\ Pay(dep, << <<ch, 2 * b - cut>> >>)
       ELSE /\ og > 0                               \* openGames -= 1 (checked arithmetic)
            /\ openGames' = og - 1 /\ claimAge' = 0
            /\ pool' = pool + toPool /\ slashed' = slashed + cut - toPool
            /\ Pay(dep, << <<claimant, b - cut>> >>)
            /\ UNCHANGED <<claimant, content, claimDeposit, claimCount, openedAge, strikes, forcedCommit, forcedAt>>

Challenge(a) ==
    /\ a \in {X, Wt} /\ (a = Wt => content = "WT" /\ ~WatcherEngaged)
    /\ claimant # None /\ ~finalized /\ claimAge < W
    /\ Spend(a)
    /\ LET b == BondFor(strikes) IN
       /\ games' = Append(games, [cc |-> claimCount, ch |-> a, turn |-> "C", lvl |-> Depth, age |-> 0, bond |-> b])
       /\ openGames' = openGames + 1
       /\ balance' = balance + b
    /\ UNCHANGED <<blk, claimant, content, claimAge, claimBlock, claimDeposit, claimCount, strikes, finalized, cancelled, openedAge, forcedCommit, forcedUsed, forcedAt, commits, owed, slashed, pool, feePaid>>

\* disputeOutput: opens a game and settles it in the same call; only a WO claim's bits disagree with its trace
DisputeOutput(a) ==
    /\ a \in {X, Wt} /\ (a = Wt => content = "WO")
    /\ claimant # None /\ ~finalized /\ claimAge < W
    /\ Spend(a)
    /\ LET b == BondFor(strikes)
           gs == Append(games, [cc |-> claimCount, ch |-> a, turn |-> "Leaf", lvl |-> 0, age |-> 0, bond |-> b])
       IN Settle(Len(gs), gs, openGames + 1, b, content = "WO")
    /\ UNCHANGED <<blk, claimBlock, finalized, cancelled, forcedUsed, commits, feePaid>>

Moveable(g, t) == games[g].turn = t /\ games[g].age <= W /\ (Bug = "STALE" \/ ~Stale(g))

\* reveal16: only the claimant can open the node
Reveal(g) ==
    /\ Moveable(g, "C") /\ claimant # None
    /\ games' = [games EXCEPT ![g].turn = "Ch", ![g].age = 0]
    /\ UNCHANGED <<blk, claimant, content, claimAge, claimBlock, claimDeposit, claimCount, strikes, openGames, finalized, cancelled, openedAge, forcedCommit, forcedUsed, forcedAt, commits, owed, slashed, pool, balance, budget, feePaid>>

\* pick16, by the challenger
Pick(g) ==
    /\ Moveable(g, "Ch")
    /\ games' = [games EXCEPT ![g].turn = IF games[g].lvl = 1 THEN "Leaf" ELSE "C",
                              ![g].lvl = @ - 1, ![g].age = 0]
    /\ UNCHANGED <<blk, claimant, content, claimAge, claimBlock, claimDeposit, claimCount, strikes, openGames, finalized, cancelled, openedAge, forcedCommit, forcedUsed, forcedAt, commits, owed, slashed, pool, balance, budget, feePaid>>

\* resolveLeaf (anyone may call it): the leaf's verdict depends only on the leaf reached
LeafVerdicts(g) ==
    IF content = "WT" THEN (IF games[g].ch = Wt THEN {TRUE} ELSE BOOLEAN) ELSE {FALSE}

ResolveLeaf(g) ==
    /\ Moveable(g, "Leaf") /\ claimant # None
    /\ \E cw \in LeafVerdicts(g) : Settle(g, games, openGames, 0, cw)
    /\ UNCHANGED <<blk, claimBlock, finalized, cancelled, forcedUsed, commits, budget, feePaid>>

Timeout(g) ==
    /\ games[g].turn # "Done"
    /\ IF Stale(g) /\ Bug # "STALE"
       THEN /\ games' = [games EXCEPT ![g].turn = "Done", ![g].age = 0]
            /\ Pay(0, << <<games[g].ch, games[g].bond>> >>)
            /\ UNCHANGED <<claimant, content, claimAge, claimDeposit, claimCount, strikes, openGames, openedAge, forcedCommit, forcedAt, slashed, pool>>
       ELSE /\ games[g].age > W
            /\ Settle(g, games, openGames, 0, games[g].turn = "C")
    /\ UNCHANGED <<blk, claimBlock, finalized, cancelled, forcedUsed, commits, budget, feePaid>>

-----------------------------------------------------------------------------
\* The honest parties' moves (each also allowed to anyone, since they are permissionless or theirs)

OpMove ==
    \/ Commit(Op, "R")
    \/ ClaimFresh(Op, "R")
    \/ Takeover(Op)
    \/ \E g \in DOMAIN games : claimant = Op /\ Reveal(g)

WatcherMove ==
    \/ Challenge(Wt)
    \/ DisputeOutput(Wt)
    \/ \E g \in DOMAIN games : games[g].ch = Wt /\ Pick(g)

Anyone ==
    \/ \E g \in DOMAIN games : ResolveLeaf(g) \/ Timeout(g)
    \/ Finalize(Wt)
    \/ Sweep
    \/ \E r \in Recipients : Withdraw(r)

Adversary ==
    \/ \E c \in Contents : Commit(X, c) \/ ClaimFresh(X, c)
    \/ Takeover(X)
    \/ Challenge(X) \/ DisputeOutput(X)
    \/ \E g \in DOMAIN games : (claimant = X /\ Reveal(g)) \/ (games[g].ch = X /\ Pick(g))
    \/ Finalize(X)
    \/ CommitForced \/ RevealForced

Next == NewBlock \/ Tick \/ OpMove \/ WatcherMove \/ Anyone \/ Cancel \/ Adversary

Fairness ==
    /\ WF_vars(NewBlock) /\ WF_vars(Tick)
    /\ WF_vars(Commit(Op, "R")) /\ WF_vars(ClaimFresh(Op, "R"))
    /\ WF_vars(\E g \in DOMAIN games : claimant = Op /\ Reveal(g))
    /\ WF_vars(Challenge(Wt)) /\ WF_vars(DisputeOutput(Wt))
    /\ WF_vars(\E g \in DOMAIN games : games[g].ch = Wt /\ Pick(g))
    /\ WF_vars(\E g \in DOMAIN games : ResolveLeaf(g))
    /\ WF_vars(\E g \in DOMAIN games : Timeout(g))
    /\ WF_vars(Finalize(Wt)) /\ WF_vars(Sweep)
    /\ \A r \in Recipients : WF_vars(Withdraw(r))

Spec == Init /\ [][Next]_vars /\ Fairness

-----------------------------------------------------------------------------
\* Properties

TypeOK ==
    /\ blk \in 1..MaxBlock
    /\ claimant \in Agents \cup {None} /\ content \in Contents \cup {None}
    /\ claimAge \in 0..(2 * W) /\ openedAge \in 0..(CANCEL_WINDOWS * W)
    /\ openGames \in Nat /\ claimCount \in Nat /\ strikes \in Nat
    /\ \A r \in Recipients : owed[r] \in Nat
    /\ slashed \in Nat /\ pool \in Nat /\ balance \in Nat

\* The contract always holds at least what it owes ...
Solvency == balance >= Obligations
\* ... and exactly that: no wei is created, lost or locked for good.
ExactAccounting == balance = Obligations

\* The fee leaves at most once, by finalize or by cancel, never both.
NoDoublePayout == feePaid <= 1 /\ ~(finalized /\ cancelled)

\* A provably wrong claim (WT or WO) never finalizes, given a timely honest watcher.
WrongNeverFinal == finalized => content = "R"

\* openGames counts exactly the live games of the current claim.
GamesCounted == claimant # None => openGames = Cardinality({g \in DOMAIN games : Live(g)})

\* R-10 / F-2: a takeover moves the claim to a strictly earlier commitment.
TakeoverOrder ==
    [][ (claimant # None /\ claimant' \notin {None, claimant} /\ claimCount' = claimCount) =>
          /\ commits[claimant'][content] # 0
          /\ (commits[claimant][content] = 0 \/ commits[claimant'][content] < commits[claimant][content]) ]_vars

\* No stuck job: it is finalized or cancelled in the end (liveness under the fairness above).
NoStuckJob == <>(finalized \/ cancelled)
\* No lost bond: every game closes, and every owed payout is collected.
GamesClose == <>[](\A g \in DOMAIN games : games[g].turn = "Done")
OwedDrains == \A r \in Recipients : (owed[r] > 0) ~> (owed[r] = 0)
=============================================================================
