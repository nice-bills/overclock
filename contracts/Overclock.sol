// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// TAP-02 processor contract, read-only part.
interface ICircuits {
    function netlist(uint256 id) external view returns (bytes memory);
    function circuitInfo(uint256 id) external view returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount);
}

/// TapeOut factory: only circuits of its registered processors are accepted, because a dispute
/// re-reads the netlist and relies on TapeOut never changing it.
interface ITapeOutFactory {
    function isCPU(address circuits) external view returns (bool);
}

/// Optional: a contract that posts jobs can receive each result as it finalizes.
interface IOverclockReceiver {
    function onOverclockResult(uint256 jobId, bytes calldata outputs, bytes calldata newState) external;
}

/// Optimistic execution of TapeOut circuits.
///
/// An operator runs a job (any number of beats of a circuit) off-chain and claims the last
/// beat's outputs and the final state, committing a Merkle root over the execution-order trace
/// (see src/trace.js for the layout). Anyone who disagrees challenges; the two walk the trace
/// tree, sixteen ways at a time, down to the first leaf they disagree on, and the contract re-checks that one step: a
/// single NAND, LATCH read, LATCH write, REF wire or input.
contract Overclock {
    uint8 internal constant NAND = 0x00;
    uint8 internal constant LATCH = 0x01;
    uint8 internal constant REF = 0x02;

    bytes32 internal constant LEAF0 = keccak256(hex"00");
    bytes32 internal constant LEAF1 = keccak256(hex"01");
    bytes32 internal constant PAD = bytes32(0);

    /// The smallest bond: a job's bond is bond + bondBps of its fee (see bondFor).
    uint256 public immutable bond;
    uint256 public immutable bondBps; // share of a job's fee added to its bond, in basis points
    /// How long after a claim anyone may challenge it, and the unit of the other claim-level waits
    /// (a forced claim waits two, an unclaimed job may be cancelled after CANCEL_WINDOWS). Long, so
    /// a watcher that is offline for a while still catches a lie.
    uint256 public immutable window;
    /// How long a party has to make its move inside a dispute game (a reveal, a pick, the leaf
    /// check) before it loses on timeout. Short, so a liar that stalls a game can't drag it out;
    /// independent of `window`: a game's deadline never opens or closes a claim's window, and
    /// finalize stays blocked for as long as any game on the claim is open.
    uint256 public immutable moveTime;
    ITapeOutFactory public immutable factory; // zero only in tests: then any processor is accepted
    address public immutable treasury;
    uint256 public immutable feeBps; // protocol share of each job fee
    uint256 public constant CALLBACK_GAS = 300_000;
    /// Gas each payout is pushed with, with no return data copied (R-9). A payout that fails (a
    /// contract that rejects it, or needs more gas) is credited to `owed` instead, so no recipient
    /// can block a game, a finalize or a sweep (R-2, R-6); `withdraw` collects it.
    uint256 public constant PAY_GAS = 50_000;
    /// Each claim on a job that is proven wrong doubles the job's bond (R-3), up to 2^MAX_STRIKES times.
    uint256 public constant MAX_STRIKES = 32;
    /// A poster may cancel a job, and get its fee back, once it has been open for a claim this many
    /// windows with nobody claiming it (R-7).
    uint256 public constant CANCEL_WINDOWS = 4;
    /// The most gas the one-step check (resolveLeaf) may need on a circuit this contract accepts,
    /// by the bound in leafGasBound. 0 at deploy means DEFAULT_MAX_LEAF_GAS.
    uint256 public constant DEFAULT_MAX_LEAF_GAS = 30_000_000;
    uint256 public immutable maxLeafGas;
    /// The one address allowed to post forced errors (see commitForced). Zero: none.
    address public immutable forcedRunner;
    // Worst-case gas model of the check, per circuit on the path from the top to the disputed leaf:
    // a fixed cost for the external reads, plus a walk's cost per netlist record (a REF record counts
    // twice) and per byte (the check walks a circuit's netlist up to three times). Calibrated against
    // measured checks in test/audit.test.js and test/review-2.test.js (adversarial shapes, which must
    // stay under 90% of the bound); they fail if a measured check ever exceeds it.
    uint256 internal constant LEAF_LEVEL_GAS = 40_000;
    uint256 internal constant LEAF_RECORD_GAS = 1_500;
    uint256 internal constant LEAF_BYTE_GAS = 30;
    uint256 internal constant LEAF_FIXED_GAS = 300_000; // proofs of the dependencies, result lookup
    // A walk reloads a sub-circuit's memoized sizes whenever the REF target changes (up to three
    // cold storage reads); each change is charged this much.
    uint256 internal constant LEAF_MISS_GAS = 7_000;
    // Memory the check holds per circuit on the path, in bytes, besides two copies of its netlist
    // (the returned bytes and their decoded copy), and once for the whole check (ctx, proofs, events).
    // The check keeps no per-signal memory (R-1): operand positions are found by walking the netlist.
    uint256 internal constant LEAF_LEVEL_MEM = 1_024;
    uint256 internal constant LEAF_BASE_MEM = 8_192;

    struct Job {
        address cpu;
        uint256 id;
        bytes inputs; // packed, TAP-02 §5: one beat's inputs, or every beat's when perBeat
        bytes state; // packed, TAP-02 §5: the state before beat 0
        uint256 fee;
        uint32 beats;
        bool perBeat;
        uint32 nIn;
        uint32 nOut;
        uint64 nState;
        uint64 flat; // leaves per beat before the state bits
        address poster;
        uint256 parent; // jobId + 1 of the job this one continues from, 0 if none
        // claim
        address claimant;
        bytes32 traceRoot;
        bytes outputs;
        bytes newState;
        uint64 claimedAt;
        uint32 openGames; // games still open against the current claim
        bool finalized;
        uint64 claimBlock; // the block the current claim was made in (R-10)
    }

    enum Turn { Claimant, Challenger, Leaf, Done }

    struct Game {
        uint256 jobId;
        address challenger;
        uint8 level; // 0 = leaf
        uint256 index;
        bytes32 node; // claimant's hash at (level, index)
        Turn turn;
        uint64 deadline;
    }

    struct Leaf {
        uint256 pos;
        uint8 bit;
        bytes32[] siblings;
    }

    Job[] public jobs;
    Game[] public games;
    mapping(address => mapping(uint256 => uint256)) internal _flat; // flatSize + 1, 0 = not computed
    mapping(address => mapping(uint256 => uint256)) internal _nStateOf; // nState, set with _flat
    mapping(address => mapping(uint256 => uint256)) internal _leafGas; // gas bound of the check inside this circuit, set with _flat
    mapping(address => mapping(uint256 => uint256)) internal _leafMem; // memory bound (bytes) of the check inside this circuit, set with _flat
    mapping(address => mapping(uint256 => uint256)) internal _io; // nIn << 32 | nOut, set with _flat
    /// Claims ever made on each job. A game belongs to the claim that was current when it opened
    /// (gameClaim); once that claim is overturned, its other games are stale and only refund.
    mapping(uint256 => uint256) public claimCount;
    mapping(uint256 => uint256) public gameClaim;
    /// The bond each game put up (bondFor when it opened): a stale game's refund and its settlement use it.
    mapping(uint256 => uint256) public gameBond;
    /// Claims on each job proven wrong (forced errors aside). Each one doubles the job's bond, so a
    /// liar can't stall a job round after round at a flat price (R-3).
    mapping(uint256 => uint256) public strikes;
    /// When each job last became open for a claim (posted, or its claim overturned or voided), in
    /// the low 64 bits; claimCount above them, so every write changes the slot and costs the same gas
    /// whatever the block's timestamp (a gas estimate made in the same second stays good). See openedAt.
    mapping(uint256 => uint256) internal _opened;
    /// Jobs their poster cancelled (fee refunded). A cancelled job takes no claims.
    mapping(uint256 => bool) public cancelled;
    /// The treasury's part of every losing bond in a settled game (half of it, or all of it when
    /// there is no forced-error runner); `sweep` sends it on. A cheat who settles its own claim
    /// through an accomplice, or stalls it with self-challenges, loses half a bond.
    uint256 public slashed;
    /// The watchers' pool for forced-error jackpots: the other half of every slashed amount when
    /// there is a runner, plus anything sent to fundJackpot. Only jackpots take from it; sweep
    /// cannot (R-8), and one jackpot is at most the minimum bond, whatever the job's fee (R-4).
    uint256 public jackpotPool;
    /// Payouts that could not be pushed, for `withdraw`.
    mapping(address => uint256) public owed;
    /// Forced errors (Truebit's answer to the verifier's dilemma). The forcedRunner commits to a job
    /// before claiming it, keccak256(abi.encode(jobId, salt)), and may then claim a deliberately
    /// wrong result. Whoever proves it wrong first is paid a jackpot out of `jackpotPool`; the forcedRunner
    /// loses nothing. A forced claim nobody catches is revealed by the forcedRunner after the window
    /// and voided with its bond refunded. The forcedRunner may also commit to claims that are right,
    /// so a commitment alone says nothing about the claim.
    mapping(uint256 => bytes32) public forcedCommit;
    /// claimCount of the claim that is under a commitment, 0 if none.
    mapping(uint256 => uint256) public forcedAt;
    /// A job takes at most one forced-error commitment, ever, so the runner can hold a job for at
    /// most one round of commit, claim and reveal (R-5).
    mapping(uint256 => bool) public forcedUsed;
    /// Claim commitments (R-10): the block each was made in. An operator that commits to its claim,
    /// claimCommitment(jobId, itself, traceRoot, outputs, newState), in an earlier block than its
    /// claim takes over the same claim if someone copied it from its transaction and got in first.
    mapping(bytes32 => uint256) public claimCommits;

    event JobPosted(uint256 indexed jobId, address cpu, uint256 id, uint32 beats);
    event Claimed(uint256 indexed jobId, address claimant, bytes32 traceRoot, bytes outputs);
    event Challenged(uint256 indexed jobId, uint256 indexed gameId, address challenger);
    event Revealed16(uint256 indexed gameId, uint8 level, uint256 index, bytes32[] nodes);
    event Picked(uint256 indexed gameId, uint8 level, uint256 index);
    event Resolved(uint256 indexed jobId, uint256 indexed gameId, address winner, string reason);
    event Finalized(uint256 indexed jobId, bytes outputs);
    event ForcedCommitted(uint256 indexed jobId);
    event ForcedCaught(uint256 indexed jobId, uint256 indexed gameId, address catcher, uint256 jackpot);
    event ForcedRevealed(uint256 indexed jobId);
    event Continued(uint256 indexed jobId, uint256 indexed parentJobId);
    event Owed(address indexed to, uint256 amount);
    event Withdrawn(address indexed from, address to, uint256 amount);
    event JackpotFunded(address indexed from, uint256 amount);
    event Cancelled(uint256 indexed jobId);
    event TakenOver(uint256 indexed jobId, address copier, address claimant);

    constructor(uint256 bond_, uint256 window_, uint256 moveTime_, ITapeOutFactory factory_, address treasury_, uint256 feeBps_, uint256 bondBps_, uint256 maxLeafGas_, address runner_) {
        require(feeBps_ <= 1000, "fee");
        require(bondBps_ <= 100_000, "bond bps"); // at most 10x the fee on top of the minimum
        // a zero moveTime would make every game's first deadline the block it opened in; the cap
        // keeps the uint64 deadline from wrapping. No bound against `window`: a move time longer
        // than the window only slows a stalled game down, it can't lengthen or shorten a claim's
        // window (see `moveTime`), and finalize waits for every open game either way.
        require(moveTime_ > 0 && moveTime_ <= 30 days, "move time");
        (bond, window, moveTime, factory, treasury, feeBps, bondBps) = (bond_, window_, moveTime_, factory_, treasury_, feeBps_, bondBps_);
        maxLeafGas = maxLeafGas_ == 0 ? DEFAULT_MAX_LEAF_GAS : maxLeafGas_;
        forcedRunner = runner_;
    }

    /// What claiming, challenging or disputing job `jobId` puts at stake: the minimum bond plus a
    /// share of the job's fee, so a lie on a big job always risks more than the job pays, doubled for
    /// each claim on the job already proven wrong. It only changes when a claim is overturned, so it
    /// is fixed for the life of each claim.
    function bondFor(uint256 jobId) public view returns (uint256) {
        uint256 s = strikes[jobId];
        return (bond + jobs[jobId].fee * bondBps / 10_000) << (s < MAX_STRIKES ? s : MAX_STRIKES);
    }

    // ---------------------------------------------------------------- jobs and claims

    /// Post a job: run circuit (cpu, id) for `beats` beats from `state`. With perBeat, `inputs`
    /// holds beats * nIn bits (beat b's input i is bit b * nIn + i); otherwise one beat's inputs,
    /// applied every beat. msg.value is the fee paid to whoever's claim finalizes.
    function postJob(address cpu, uint256 id, bytes calldata inputs, bytes calldata state, uint32 beats, bool perBeat)
        external
        payable
        returns (uint256 jobId)
    {
        return _post(cpu, id, inputs, state, beats, perBeat, 0);
    }

    /// Run more beats of the same circuit, starting from a finalized job's final state. A chain of
    /// jobs keeps a stateful machine (a CPU, a game world) running for as long as anyone pays.
    function continueJob(uint256 parentJobId, bytes calldata inputs, uint32 beats, bool perBeat) external payable returns (uint256 jobId) {
        Job storage pj = jobs[parentJobId];
        require(pj.finalized, "parent not final");
        jobId = _post(pj.cpu, pj.id, inputs, pj.newState, beats, perBeat, parentJobId + 1);
        emit Continued(jobId, parentJobId);
    }

    function _post(address cpu, uint256 id, bytes calldata inputs, bytes memory state, uint32 beats, bool perBeat, uint256 parent)
        internal
        returns (uint256 jobId)
    {
        require(beats >= 1, "beats");
        require(address(factory) == address(0) || factory.isCPU(cpu), "not a TapeOut processor");
        uint256 f = flatSize(cpu, id); // reverts on a malformed or missing circuit
        require(leafGasBound(cpu, id) <= maxLeafGas, "check too costly");
        (uint32 nIn, uint32 nOut, uint32 nState,) = ICircuits(cpu).circuitInfo(id);
        require(inputs.length == _bytes(perBeat ? uint256(beats) * nIn : nIn), "inputs length");
        require(state.length == _bytes(nState), "state length");
        jobId = jobs.length;
        Job storage j = jobs.push();
        (j.cpu, j.id, j.inputs, j.state, j.fee, j.poster, j.parent) = (cpu, id, inputs, state, msg.value, msg.sender, parent);
        (j.beats, j.perBeat, j.nIn, j.nOut, j.nState, j.flat) = (beats, perBeat, nIn, nOut, nState, uint64(f));
        _reopen(jobId);
        emit JobPosted(jobId, cpu, id, beats);
    }

    /// Leaves in the job's whole trace: one block of flat + nState leaves per beat.
    function traceSize(uint256 jobId) public view returns (uint256) {
        Job storage j = jobs[jobId];
        return uint256(j.beats) * (j.flat + j.nState);
    }

    function claim(uint256 jobId, bytes32 traceRoot, bytes calldata outputs, bytes calldata newState) external payable {
        Job storage j = jobs[jobId];
        require(!j.finalized && !cancelled[jobId], "claimed");
        require(msg.value == bondFor(jobId), "bond");
        if (j.claimant != address(0)) {
            // R-10: a copy of this caller's committed claim got in first. The copy is the same claim,
            // so its games, window and bond carry over; the copier gets its bond back. A forced claim
            // is taken over too, and stops being forced, so the runner can't keep a copied fee (N-2).
            // The earliest commitment wins (F-2): the taker's must also be older than the current
            // claimant's own commitment to this claim, if it has one, so a claim can't change hands
            // back and forth, and each takeover moves it to a strictly earlier commitment.
            require(traceRoot == j.traceRoot && keccak256(outputs) == keccak256(j.outputs) && keccak256(newState) == keccak256(j.newState), "claimed");
            uint256 at = claimCommits[claimCommitment(jobId, msg.sender, traceRoot, outputs, newState)];
            uint256 cur = claimCommits[claimCommitment(jobId, j.claimant, traceRoot, outputs, newState)];
            require(at != 0 && at < j.claimBlock && (cur == 0 || at < cur), "claimed");
            address copier = j.claimant;
            j.claimant = msg.sender;
            (forcedCommit[jobId], forcedAt[jobId]) = (bytes32(0), 0);
            emit TakenOver(jobId, copier, msg.sender);
            _send(copier, msg.value); // the same bond: bondFor only changes once a claim is overturned
            return;
        }
        require(outputs.length == _bytes(j.nOut) && newState.length == _bytes(j.nState), "result length");
        // bits past nOut / nState are out of reach of any dispute, so they must be zero
        require(_padded(outputs, j.nOut) && _padded(newState, j.nState), "result padding");
        (j.claimant, j.traceRoot, j.outputs, j.newState, j.claimedAt, j.claimBlock) = (msg.sender, traceRoot, outputs, newState, uint64(block.timestamp), uint64(block.number));
        claimCount[jobId] += 1;
        if (msg.sender == forcedRunner && forcedCommit[jobId] != 0) forcedAt[jobId] = claimCount[jobId];
        emit Claimed(jobId, msg.sender, traceRoot, outputs);
    }

    function finalize(uint256 jobId) external {
        Job storage j = jobs[jobId];
        require(j.claimant != address(0) && j.openGames == 0 && !j.finalized, "state");
        require(block.timestamp >= j.claimedAt + window, "window");
        // a claim under a forced-error commitment waits a second window, for the forcedRunner to reveal it
        if (forcedAt[jobId] == claimCount[jobId] && msg.sender != forcedRunner) require(block.timestamp >= j.claimedAt + 2 * window, "forced");
        j.finalized = true;
        uint256 cut = j.fee * feeBps / 10_000;
        _send(treasury, cut);
        _send(j.claimant, bondFor(jobId) + j.fee - cut);
        emit Finalized(jobId, j.outputs);
        if (j.poster.code.length > 0) {
            // best effort: a receiver that reverts or runs out of gas does not block finalization,
            // but whoever calls finalize must leave it the full CALLBACK_GAS (63/64 rule)
            require(gasleft() >= CALLBACK_GAS * 64 / 63 + 20_000, "callback gas");
            try IOverclockReceiver(j.poster).onOverclockResult{gas: CALLBACK_GAS}(jobId, j.outputs, j.newState) {} catch {}
        }
    }

    /// R-10: commit to a claim a block ahead of it, so a copy of the claim transaction can't take the job.
    function commitClaim(bytes32 commitment) external {
        require(commitment != 0 && claimCommits[commitment] == 0, "commit");
        claimCommits[commitment] = block.number;
    }

    function claimCommitment(uint256 jobId, address claimant, bytes32 traceRoot, bytes calldata outputs, bytes calldata newState) public pure returns (bytes32) {
        return keccak256(abi.encode(jobId, claimant, traceRoot, outputs, newState));
    }

    /// The poster takes back the fee of a job nobody has claimed for CANCEL_WINDOWS windows.
    function cancel(uint256 jobId) external {
        Job storage j = jobs[jobId];
        require(msg.sender == j.poster && j.claimant == address(0) && !j.finalized && !cancelled[jobId], "state");
        require(block.timestamp >= openedAt(jobId) + CANCEL_WINDOWS * window, "too soon");
        cancelled[jobId] = true;
        emit Cancelled(jobId);
        _send(msg.sender, j.fee);
    }

    /// When job `jobId` last became open for a claim: posted, or its claim overturned or voided.
    function openedAt(uint256 jobId) public view returns (uint256) {
        return uint64(_opened[jobId]);
    }

    function _reopen(uint256 jobId) internal {
        _opened[jobId] = (claimCount[jobId] << 64) | block.timestamp;
    }

    /// Withdraw payouts that could not be pushed (see PAY_GAS), to any address, with all the gas left.
    function withdraw(address to) external {
        uint256 amount = owed[msg.sender];
        require(amount > 0, "nothing owed");
        owed[msg.sender] = 0;
        bool ok;
        assembly ("memory-safe") {
            ok := call(gas(), to, amount, 0, 0, 0, 0)
        }
        require(ok, "pay");
        emit Withdrawn(msg.sender, to, amount);
    }

    /// The final, unchallenged result of a job. Any contract can read it.
    function result(uint256 jobId) external view returns (bytes memory outputs, bytes memory newState) {
        Job storage j = jobs[jobId];
        require(j.finalized, "not final");
        return (j.outputs, j.newState);
    }

    // ---------------------------------------------------------------- disputes over the trace

    /// Any number of challengers can open games against the same claim, each decided on its own,
    /// so a cheat's accomplice who challenges first can't hold off an honest watcher.
    function challenge(uint256 jobId) external payable returns (uint256 gameId) {
        Job storage j = jobs[jobId];
        require(j.claimant != address(0) && !j.finalized, "state");
        require(block.timestamp < j.claimedAt + window, "window");
        require(msg.value == bondFor(jobId), "bond");
        gameId = _open(jobId, Game(jobId, msg.sender, _depth(traceSize(jobId)), 0, j.traceRoot, Turn.Claimant, uint64(block.timestamp + moveTime)));
        emit Challenged(jobId, gameId, msg.sender);
    }

    function _open(uint256 jobId, Game memory g) internal returns (uint256 gameId) {
        jobs[jobId].openGames += 1;
        gameId = games.length;
        games.push(g);
        gameClaim[gameId] = claimCount[jobId];
        gameBond[gameId] = bondFor(jobId);
    }

    /// A move in a live game, on time. A game whose claim was already overturned by another game
    /// takes no moves; its challenger gets the bond back through `timeout`.
    function _move(Game storage g, uint256 gameId) internal view {
        require(gameClaim[gameId] == claimCount[g.jobId], "stale");
        require(block.timestamp <= g.deadline, "late");
    }

    /// Levels a move descends: four, or what is left of the tree near the bottom.
    function _span(uint8 level) internal pure returns (uint8) {
        return level < 4 ? level : 4;
    }

    /// Claimant opens the node under dispute into the 2^s nodes s levels down (s = 4, or the levels
    /// left): the contract hashes them back up and checks they make the node.
    function reveal16(uint256 gameId, bytes32[] calldata nodes) external {
        Game storage g = games[gameId];
        require(g.turn == Turn.Claimant && msg.sender == jobs[g.jobId].claimant, "turn");
        _move(g, gameId);
        uint256 n = nodes.length;
        require(n == uint256(1) << _span(g.level), "nodes");
        bytes32[] memory h = nodes;
        bytes32[16] storage p = _pending[gameId];
        for (uint256 i; i < n; i++) p[i] = nodes[i];
        while (n > 1) {
            n >>= 1;
            for (uint256 i; i < n; i++) h[i] = keccak256(abi.encodePacked(h[2 * i], h[2 * i + 1]));
        }
        require(h[0] == g.node, "hash");
        emit Revealed16(gameId, g.level, g.index, nodes);
        g.turn = Turn.Challenger;
        g.deadline = uint64(block.timestamp + moveTime);
    }

    mapping(uint256 => bytes32[16]) internal _pending;

    /// The nodes the claimant revealed for the node under dispute (2^s of them).
    function pending(uint256 gameId) external view returns (bytes32[] memory nodes) {
        Game storage g = games[gameId];
        nodes = new bytes32[](uint256(1) << _span(g.level));
        for (uint256 i; i < nodes.length; i++) nodes[i] = _pending[gameId][i];
    }

    function jobCount() external view returns (uint256) {
        return jobs.length;
    }

    function gameCount() external view returns (uint256) {
        return games.length;
    }

    /// Challenger picks the revealed node it disagrees with (0 = leftmost).
    function pick16(uint256 gameId, uint8 which) external {
        Game storage g = games[gameId];
        require(g.turn == Turn.Challenger && msg.sender == g.challenger, "turn");
        _move(g, gameId);
        uint8 s = _span(g.level);
        require(which < (1 << s), "which");
        g.node = _pending[gameId][which];
        g.index = (g.index << s) + which;
        g.level -= s;
        g.turn = g.level == 0 ? Turn.Leaf : Turn.Claimant;
        g.deadline = uint64(block.timestamp + moveTime);
        emit Picked(gameId, g.level, g.index);
    }

    /// At the leaf: the challenger supplies the earlier leaves the step depends on (proved against
    /// the claimant's root). The contract recomputes the leaf; if the claimant's leaf differs, the
    /// claimant loses, otherwise the challenger does.
    function resolveLeaf(uint256 gameId, Leaf[] calldata deps) external {
        Game storage g = games[gameId];
        require(g.turn == Turn.Leaf, "turn");
        _move(g, gameId);
        Job storage j = jobs[g.jobId];
        Ctx memory ctx = _ctx(g.jobId, _depth(traceSize(g.jobId)), deps);
        bytes32 expected;
        if (g.index >= traceSize(g.jobId)) {
            expected = PAD;
        } else {
            expected = _expected(ctx, j, g.index) == 1 ? LEAF1 : LEAF0;
        }
        _settle(gameId, g.node != expected, g.node != expected ? "wrong step" : "step was correct");
    }

    /// A claimed result bit that does not match the claimant's own trace. k < nOut is output k of
    /// the last beat; nOut + i is bit i of the final state.
    function disputeOutput(uint256 jobId, uint256 k, Leaf[] calldata deps) external payable {
        Job storage j = jobs[jobId];
        require(j.claimant != address(0) && !j.finalized, "state");
        require(block.timestamp < j.claimedAt + window, "window");
        require(msg.value == bondFor(jobId), "bond");
        require(k < uint256(j.nOut) + j.nState, "k");
        Ctx memory ctx = _ctx(jobId, _depth(traceSize(jobId)), deps);
        uint256 last = uint256(j.beats - 1) * (j.flat + j.nState);
        uint256 pos;
        uint8 claimed;
        if (k < j.nOut) {
            pos = _outPos(j.cpu, j.id, last, k);
            claimed = _bit(j.outputs, k);
        } else {
            pos = last + j.flat + (k - j.nOut);
            claimed = _bit(j.newState, k - j.nOut);
        }
        uint256 gameId = _open(jobId, Game(jobId, msg.sender, 0, pos, bytes32(0), Turn.Leaf, 0));
        bool wrong = _get(ctx, pos) != claimed;
        _settle(gameId, wrong, wrong ? "output does not match trace" : "output matches trace");
    }

    /// Whoever is due to move and misses the deadline (moveTime after the game's last move) loses. A stale game (its claim was
    /// overturned by another game) closes at once and returns the challenger's bond.
    function timeout(uint256 gameId) external {
        Game storage g = games[gameId];
        require(g.deadline != 0, "closed");
        if (gameClaim[gameId] != claimCount[g.jobId]) {
            (g.deadline, g.turn, g.level) = (0, Turn.Done, 255);
            emit Resolved(g.jobId, gameId, g.challenger, "claim already overturned");
            _send(g.challenger, gameBond[gameId]);
            return;
        }
        require(block.timestamp > g.deadline, "not yet");
        bool claimantLate = g.turn == Turn.Claimant;
        _settle(gameId, claimantLate, claimantLate ? "claimant timed out" : "challenger timed out");
    }

    /// Runner only, before it claims: commit to this job's claim being a forced error (or a decoy).
    function commitForced(uint256 jobId, bytes32 commitment) external {
        Job storage j = jobs[jobId];
        require(forcedRunner != address(0) && msg.sender == forcedRunner, "forcedRunner");
        require(j.claimant == address(0) && !j.finalized && commitment != 0 && !forcedUsed[jobId], "state");
        (forcedCommit[jobId], forcedUsed[jobId]) = (commitment, true);
        emit ForcedCommitted(jobId);
    }

    /// The forcedRunner owns up to a forced error nobody caught: after the window, with no game open,
    /// its claim is voided and its bond comes back in full. The job reopens for an honest claim.
    function revealForced(uint256 jobId, bytes32 salt) external {
        Job storage j = jobs[jobId];
        require(msg.sender == forcedRunner && j.claimant == msg.sender && !j.finalized && j.openGames == 0, "state");
        require(forcedAt[jobId] == claimCount[jobId] && forcedCommit[jobId] == keccak256(abi.encode(jobId, salt)), "commit");
        require(block.timestamp >= j.claimedAt + window, "window");
        (j.claimant, j.traceRoot, j.claimedAt) = (address(0), bytes32(0), 0);
        claimCount[jobId] += 1;
        delete j.outputs;
        delete j.newState;
        (forcedCommit[jobId], forcedAt[jobId]) = (bytes32(0), 0);
        _reopen(jobId);
        emit ForcedRevealed(jobId);
        _send(msg.sender, bondFor(jobId));
    }

    function _settle(uint256 gameId, bool claimantWrong, string memory reason) internal {
        Game storage g = games[gameId];
        Job storage j = jobs[g.jobId];
        g.deadline = 0;
        g.turn = Turn.Done; // a settled game takes no more moves
        address winner;
        uint256 prize;
        uint256 refund; // paid to `refundTo` after the game is closed: the forced-error runner's bond
        address refundTo;
        // the loser's bond is split: half to the winner, the rest held for the treasury
        uint256 b = gameBond[gameId]; // the claim's bond too: bondFor only changes once a claim is overturned
        uint256 cut = b - b / 2;
        if (claimantWrong) {
            address loser = j.claimant;
            bool forced = loser == forcedRunner && forcedAt[g.jobId] == claimCount[g.jobId];
            // reopen the job for an honest claim; other games on this claim become stale
            // claimedAt is cleared too, so the next claim's write always changes its slot and costs the
            // same gas whenever it lands (a gas estimate made in the same second stays good)
            (j.claimant, j.traceRoot, j.openGames, j.claimedAt) = (address(0), bytes32(0), 0, 0);
            claimCount[g.jobId] += 1; // the claim is gone, so its other games are stale from now on
            _reopen(g.jobId);
            delete j.outputs;
            delete j.newState;
            if (forced) {
                // the forcedRunner meant to be caught: it gets its bond back and the catcher a jackpot
                // from the watchers' pool, at most the minimum bond however big the job's bond is
                uint256 jackpot = bond < jackpotPool ? bond : jackpotPool;
                jackpotPool -= jackpot;
                (forcedCommit[g.jobId], forcedAt[g.jobId]) = (bytes32(0), 0);
                (winner, prize, refundTo, refund) = (g.challenger, b + jackpot, loser, b);
                emit ForcedCaught(g.jobId, gameId, winner, jackpot);
            } else {
                // the challenger gets its bond back plus half the claimant's, the rest is held for the
                // treasury; the next claim on this job puts up twice the bond
                _slash(cut);
                strikes[g.jobId] += 1;
                (winner, prize) = (g.challenger, 2 * b - cut);
            }
        } else {
            // the claimant gets half the challenger's bond; its own stays staked on the claim until finalize
            _slash(cut);
            (winner, prize) = (j.claimant, b - cut);
            j.openGames -= 1;
            j.claimedAt = uint64(block.timestamp); // a fresh window for other watchers
        }
        g.level = 255; // closed
        emit Resolved(g.jobId, gameId, winner, reason);
        // a refund or prize that cannot be pushed is credited to `owed`, so neither side can keep
        // the game from settling (M-5, R-2)
        _send(refundTo, refund);
        _send(winner, prize);
    }

    /// Half of a slashed amount to the treasury and half to the watchers' pool, or all of it to the
    /// treasury when there is no forced-error runner to pay jackpots.
    function _slash(uint256 amount) internal {
        uint256 toPool = forcedRunner == address(0) ? 0 : amount / 2;
        jackpotPool += toPool;
        slashed += amount - toPool;
    }

    /// Add to the watchers' jackpot pool (only with a forced-error runner, the pool's only use).
    function fundJackpot() external payable {
        require(forcedRunner != address(0), "no runner");
        jackpotPool += msg.value;
        emit JackpotFunded(msg.sender, msg.value);
    }

    // ---------------------------------------------------------------- the one-step check

    struct Ctx {
        uint256 jobId; // inputs and state are read from the job's storage, one bit at a time
        uint256[] pos;
        uint8[] bits;
        uint256 beat; // the beat the leaf under check belongs to
        uint256 flat;
        uint256 block_; // leaves per beat
        uint256 nIn;
        bool perBeat;
    }

    function _ctx(uint256 jobId, uint8 depth, Leaf[] calldata deps) internal view returns (Ctx memory ctx) {
        Job storage j = jobs[jobId];
        ctx.jobId = jobId;
        (ctx.flat, ctx.block_, ctx.nIn, ctx.perBeat) = (j.flat, uint256(j.flat) + j.nState, j.nIn, j.perBeat);
        ctx.pos = new uint256[](deps.length);
        ctx.bits = new uint8[](deps.length);
        for (uint256 i; i < deps.length; i++) {
            require(deps[i].bit <= 1 && deps[i].siblings.length == depth, "leaf");
            bytes32 h = deps[i].bit == 1 ? LEAF1 : LEAF0;
            uint256 idx = deps[i].pos;
            for (uint256 d; d < depth; d++) {
                bytes32 s = deps[i].siblings[d];
                h = idx & 1 == 1 ? keccak256(abi.encodePacked(s, h)) : keccak256(abi.encodePacked(h, s));
                idx >>= 1;
            }
            require(h == j.traceRoot, "proof");
            ctx.pos[i] = deps[i].pos;
            ctx.bits[i] = deps[i].bit;
        }
    }

    function _get(Ctx memory ctx, uint256 pos) internal pure returns (uint8) {
        for (uint256 i; i < ctx.pos.length; i++) if (ctx.pos[i] == pos) return ctx.bits[i];
        revert("missing leaf");
    }

    /// The correct value of leaf q of the job's trace, given the leaves it depends on.
    function _expected(Ctx memory ctx, Job storage j, uint256 q) internal returns (uint8) {
        ctx.beat = q / ctx.block_;
        uint256 p = ctx.beat * ctx.block_;
        if (q < p + ctx.flat) return _bitAt(ctx, j.cpu, j.id, p, true, 0, q);
        // a state leaf: the value its LATCH's input signal had at the end of this beat
        return _get(ctx, _latchD(j.cpu, j.id, p, q - p - ctx.flat));
    }

    /// Input bit i of the top-level circuit in the current beat.
    function _input(Ctx memory ctx, uint256 i) internal view returns (uint8) {
        return _sbit(jobs[ctx.jobId].inputs, ctx.perBeat ? ctx.beat * ctx.nIn + i : i);
    }

    /// State bit i going into the current beat: the job's state, or the previous beat's state leaves.
    function _stateBit(Ctx memory ctx, uint256 i) internal view returns (uint8) {
        if (ctx.beat == 0) return _sbit(jobs[ctx.jobId].state, i);
        return _get(ctx, (ctx.beat - 1) * ctx.block_ + ctx.flat + i);
    }

    /// The correct value of leaf q, inside the invocation of (cpu, id) that starts at position p.
    /// Below the top, the caller has already answered the invocation's constant and input leaves.
    /// The check holds a constant amount of memory per circuit besides its netlist: operand positions
    /// are found by walking the netlist (_sigPosNl), never by keeping one word per signal (R-1).
    struct Walk {
        uint256 pos; // trace position of the next element's first leaf
        uint256 stBase; // state bits used by earlier elements
        uint256 off; // byte offset of the next record
        // big circuits REF the same sub-circuit over and over; keep the last one's sizes
        address lastSub;
        uint256 lastId;
        uint256 fs;
        uint256 subState;
    }

    function _bitAt(Ctx memory ctx, address cpu, uint256 id, uint256 p, bool top, uint256 stateOff, uint256 q)
        internal
        returns (uint8)
    {
        bytes memory nl = ICircuits(cpu).netlist(id);
        (uint32 nIn,,,) = ICircuits(cpu).circuitInfo(id);
        if (top) {
            if (q < p + 2) return uint8(q - p);
            if (q < p + 2 + nIn) return _input(ctx, q - p - 2);
        }
        Walk memory w;
        w.pos = p + 2 + nIn;
        while (w.off < nl.length) {
            uint8 op = _op(nl, w.off);
            if (op == NAND) {
                if (w.pos == q) {
                    uint256 a = _sigPosNl(nl, nIn, p, _u24(nl, w.off + 1));
                    uint256 b = _sigPosNl(nl, nIn, p, _u24(nl, w.off + 4));
                    return 1 - (_get(ctx, a) & _get(ctx, b));
                }
                w.pos++;
                w.off += 7;
            } else if (op == LATCH) {
                if (w.pos == q) return _stateBit(ctx, stateOff + w.stBase);
                w.pos++;
                w.stBase += 1;
                w.off += 4;
            } else if (op == REF) {
                (address sub, uint256 sid, uint8 ni, uint8 no) = _refHeader(nl, w.off);
                if (sub != w.lastSub || sid != w.lastId) {
                    w.fs = flatSize(sub, sid); // memoizes _nStateOf too
                    (w.lastSub, w.lastId, w.subState) = (sub, sid, _nStateOf[sub][sid]);
                }
                if (q < w.pos + w.fs) {
                    // the sub-circuit's block: constants, then copies of its inputs, then its own elements
                    uint256 c = q - w.pos;
                    if (c < 2) return uint8(c);
                    if (c < 2 + uint256(ni)) return _get(ctx, _sigPosNl(nl, nIn, p, _u24(nl, w.off + 31 + 3 * (c - 2))));
                    return _bitAt(ctx, sub, sid, w.pos, false, stateOff + w.stBase, q);
                }
                if (q < w.pos + w.fs + no) return _get(ctx, _outPos(sub, sid, w.pos, q - w.pos - w.fs));
                w.pos += w.fs + no;
                w.stBase += w.subState;
                w.off += 31 + 3 * uint256(ni);
            } else {
                revert("bad opcode");
            }
        }
        revert("position outside invocation");
    }

    /// Trace position of the signal that state bit k of the invocation at p latches.
    function _latchD(address cpu, uint256 id, uint256 p, uint256 k) internal returns (uint256) {
        bytes memory nl = ICircuits(cpu).netlist(id);
        (uint32 nIn,,,) = ICircuits(cpu).circuitInfo(id);
        uint256 pos = p + 2 + nIn;
        uint256 stBase;
        uint256 off;
        // the same last-target cache as _bitAt's: a REF record costs a walk step, not three mapping reads (N-1)
        address lastSub;
        uint256 lastId;
        uint256 fs;
        uint256 subState;
        while (off < nl.length) {
            uint8 op = _op(nl, off);
            if (op == NAND) {
                pos++;
                off += 7;
            } else if (op == LATCH) {
                if (stBase == k) return _sigPosNl(nl, nIn, p, _u24(nl, off + 1));
                pos++;
                stBase++;
                off += 4;
            } else {
                (address sub, uint256 sid, uint8 ni, uint8 no) = _refHeader(nl, off);
                if (sub != lastSub || sid != lastId) {
                    fs = flatSize(sub, sid); // memoizes _nStateOf too
                    (lastSub, lastId, subState) = (sub, sid, _nStateOf[sub][sid]);
                }
                if (k < stBase + subState) return _latchD(sub, sid, pos, k - stBase);
                pos += fs + no;
                stBase += subState;
                off += 31 + 3 * uint256(ni);
            }
        }
        revert("no such state bit");
    }

    /// Trace position of output k of the invocation of (cpu, id) starting at p.
    function _outPos(address cpu, uint256 id, uint256 p, uint256 k) internal returns (uint256) {
        bytes memory nl = ICircuits(cpu).netlist(id);
        (uint32 nIn, uint32 nOut,,) = ICircuits(cpu).circuitInfo(id);
        return _sigPosNl(nl, nIn, p, _countSignals(nl, nIn) - nOut + k);
    }

    /// Trace position of local signal `s` of the invocation starting at p of the circuit whose
    /// netlist is `nl`. One walk; a REF's outputs are found by arithmetic, not one step per signal.
    function _sigPosNl(bytes memory nl, uint256 nIn, uint256 p, uint256 s) internal returns (uint256) {
        if (s < 2 + nIn) return p + s;
        uint256 pos = p + 2 + nIn;
        uint256 sig = 2 + nIn;
        uint256 off;
        address lastSub;
        uint256 lastId;
        uint256 fs;
        while (off < nl.length) {
            uint8 op = _op(nl, off);
            if (op == NAND || op == LATCH) {
                if (sig == s) return pos;
                pos++;
                sig++;
                off += op == NAND ? 7 : 4;
            } else {
                (address sub, uint256 sid, uint8 ni, uint8 no) = _refHeader(nl, off);
                if (sub != lastSub || sid != lastId) (lastSub, lastId, fs) = (sub, sid, flatSize(sub, sid));
                pos += fs;
                if (s < sig + no) return pos + (s - sig);
                pos += no;
                sig += no;
                off += 31 + 3 * uint256(ni);
            }
        }
        revert("no such signal");
    }

    // ---------------------------------------------------------------- netlist helpers

    /// Number of leaves in one beat's trace of (cpu, id), memoized.
    function flatSize(address cpu, uint256 id) public returns (uint256) {
        uint256 m = _flat[cpu][id];
        if (m != 0) return m - 1;
        bytes memory nl = ICircuits(cpu).netlist(id);
        (uint32 nIn, uint32 nOut, uint32 nState,) = ICircuits(cpu).circuitInfo(id);
        (_nStateOf[cpu][id], _io[cpu][id]) = (nState, (uint256(nIn) << 32) | nOut);
        uint256 n = 2 + nIn;
        uint256 off;
        uint256 records;
        uint256 misses; // REF records whose target differs from the previous REF's
        uint256 deepest; // the costliest child: a check goes through one REF per level
        uint256 deepestMem;
        address lastSub;
        uint256 lastId;
        while (off < nl.length) {
            uint8 op = _op(nl, off);
            records++;
            if (op == NAND) {
                n += 1;
                off += 7;
            } else if (op == LATCH) {
                n += 1;
                off += 4;
            } else if (op == REF) {
                // a REF record counts twice: each walk does more per REF (header decode, target check,
                // size arithmetic) than per NAND or LATCH (N-1)
                records++;
                require(off + 31 <= nl.length, "truncated");
                (address sub, uint256 sid, uint8 ni, uint8 no) = _refHeader(nl, off);
                n += flatSize(sub, sid) + no;
                // the check reads a REF's input and output signals by the pins TapeOut checked
                require(_io[sub][sid] == (uint256(ni) << 32) | no, "REF pins");
                if (sub != lastSub || sid != lastId) (lastSub, lastId, misses) = (sub, sid, misses + 1);
                uint256 g = _leafGas[sub][sid];
                if (g > deepest) deepest = g;
                g = _leafMem[sub][sid];
                if (g > deepestMem) deepestMem = g;
                off += 31 + 3 * uint256(ni);
            } else {
                revert("bad opcode");
            }
        }
        require(off == nl.length, "truncated");
        require(n <= type(uint64).max, "too big"); // Job.flat is a uint64
        _flat[cpu][id] = n + 1;
        // per level: the walks, plus the processor's own memory for serving the netlist (its frame
        // holds the netlist and its encoded copy, and starts empty on every call)
        _leafGas[cpu][id] = LEAF_LEVEL_GAS + LEAF_RECORD_GAS * records + LEAF_BYTE_GAS * nl.length + LEAF_MISS_GAS * misses
            + _memGas(2 * nl.length + LEAF_LEVEL_MEM) + deepest;
        // the check's own memory is never freed, so it adds up along the path
        _leafMem[cpu][id] = 2 * nl.length + LEAF_LEVEL_MEM + deepestMem;
        return n;
    }

    /// Worst-case gas of resolveLeaf on any leaf of this circuit's traces, from its netlists
    /// (size of each circuit on the deepest REF path, and the memory the check holds along it).
    /// postJob refuses circuits above maxLeafGas, so a wrong claim can always be proven wrong inside one block.
    function leafGasBound(address cpu, uint256 id) public returns (uint256) {
        flatSize(cpu, id);
        return LEAF_FIXED_GAS + _leafGas[cpu][id] + _memGas(_leafMem[cpu][id] + LEAF_BASE_MEM);
    }

    /// EVM memory cost of `bytes_` bytes: 3 gas a word plus words^2 / 512.
    function _memGas(uint256 bytes_) internal pure returns (uint256) {
        uint256 w = (bytes_ + 31) / 32;
        return 3 * w + w * w / 512;
    }

    function _countSignals(bytes memory nl, uint256 nIn) internal pure returns (uint256 n) {
        n = 2 + nIn;
        uint256 off;
        while (off < nl.length) {
            uint8 op = _op(nl, off);
            if (op == NAND) {
                n++;
                off += 7;
            } else if (op == LATCH) {
                n++;
                off += 4;
            } else {
                (,, uint8 ni, uint8 no) = _refHeader(nl, off);
                n += no;
                off += 31 + 3 * uint256(ni);
            }
        }
    }

    // Netlist reads use mload: the walks over large netlists dominate the one-step check's gas.
    // Callers stay inside the netlist; the bytes read past a record's end are masked off.

    function _op(bytes memory nl, uint256 off) internal pure returns (uint8 r) {
        assembly ("memory-safe") {
            r := byte(0, mload(add(add(nl, 32), off)))
        }
    }

    function _refHeader(bytes memory nl, uint256 off) internal pure returns (address sub, uint256 sid, uint8 ni, uint8 no) {
        uint256 w1;
        uint256 w2;
        assembly ("memory-safe") {
            w1 := mload(add(add(nl, 33), off)) // cpu (20) | id (8) | nIn | nOut | ...
            w2 := mload(add(add(nl, 53), off))
        }
        sub = address(uint160(w1 >> 96));
        sid = w2 >> 192;
        ni = uint8(w2 >> 184);
        no = uint8(w2 >> 176);
    }

    function _u24(bytes memory nl, uint256 off) internal pure returns (uint256 r) {
        assembly ("memory-safe") {
            r := shr(232, mload(add(add(nl, 32), off)))
        }
    }

    /// Bit i of a packed vector, read as the deployed evaluator reads it (TAP-02 §5).
    function _bit(bytes memory v, uint256 i) internal pure returns (uint8) {
        if (i >> 3 >= v.length) return 0;
        return (uint8(v[i >> 3]) >> (i & 7)) & 1;
    }

    /// Bit i of a packed vector in storage: one slot read, however long the vector.
    function _sbit(bytes storage v, uint256 i) internal view returns (uint8) {
        if (i >> 3 >= v.length) return 0;
        return (uint8(v[i >> 3]) >> (i & 7)) & 1;
    }

    /// True if every bit of v from bit n on is zero.
    function _padded(bytes calldata v, uint256 n) internal pure returns (bool) {
        if (n & 7 == 0) return true;
        return uint8(v[n >> 3]) >> (n & 7) == 0;
    }

    function _bytes(uint256 bits) internal pure returns (uint256) {
        return (bits + 7) >> 3;
    }

    function _depth(uint256 n) internal pure returns (uint8 d) {
        uint256 size = 1;
        while (size < n) {
            size <<= 1;
            d++;
        }
    }

    /// Sends the treasury's share of slashed bonds to the treasury. Pull-based, so a treasury that
    /// rejects payment can never block a dispute. The watchers' jackpot pool is kept apart and never swept.
    function sweep() external {
        uint256 amount = slashed;
        slashed = 0;
        _send(treasury, amount);
    }

    /// Push a payout with PAY_GAS gas and no return data copied; if the recipient rejects it (or
    /// runs out of gas), credit it to `owed` for `withdraw`. A push that fails without its full
    /// PAY_GAS reverts instead, so nobody can make a payout fail on purpose by sending too little
    /// gas. (Checked after the push, so a push that succeeds, as to any plain account, needs no margin.)
    function _send(address to, uint256 amount) internal {
        if (amount == 0) return;
        uint256 g = gasleft();
        bool ok;
        assembly ("memory-safe") {
            ok := call(PAY_GAS, to, amount, 0, 0, 0, 0)
        }
        if (!ok) {
            require(g >= PAY_GAS * 64 / 63 + 15_000, "pay gas");
            owed[to] += amount;
            emit Owed(to, amount);
        }
    }
}
