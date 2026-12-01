// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// The one read of a TapeOut processor this contract makes (the same call Overclock makes).
interface ICircuitNetlists {
    function netlist(uint256 id) external view returns (bytes memory);
}

/// Certificates: an open registry of verdicts about TapeOut circuits (FabX miners, say), readable by any
/// app, wallet or contract. Anyone may attest. A record is filed under (attester, processor, circuitId),
/// so a reader picks whom to trust: an attestation is a claim by its attester, not a fact. There is no
/// owner, no upgrade path, no fee and no money: the contract has no payable function and holds nothing.
///
/// What a record says: this netlist (keccak256 of the TAP-02 bytes as read from the processor) was
/// checked against a challenge's official vectors (vectorsRoot) and the verdict was `certified`
/// (matches), `failed` (gave a different output; the first failing vector and clock cycle are recorded)
/// or `unsound-reference` (the challenge's own reference is constant, so a pass would prove nothing).
/// The `everyInput` flag separates "checked on every possible input" from "checked on a sample". A
/// verdict settled as an Overclock job names the job, so anyone can replay the proof on its chain.
/// certHash and the event's uri point at the full certificate JSON (its keccak256 is certHash).
///
/// The netlist guard (immutable, chosen at deploy): when `checkNetlist` is true the contract reads the
/// circuit's netlist from the processor and requires its keccak256 to equal the record's netlistHash,
/// so a record can only describe the circuit TapeOut holds right now (TapeOut never changes a netlist).
/// Every stored record carries FLAG_NETLIST_CHECKED when the guard was on. A registry deployed with the
/// guard off (X Layer testnet, which has no TapeOut) stores records about mainnet circuits unchecked,
/// and says so in every record.
contract Certificates {
    uint8 public constant CERTIFIED = 1;
    uint8 public constant FAILED = 2;
    uint8 public constant UNSOUND_REFERENCE = 3;

    uint8 public constant FLAG_EVERY_INPUT = 1; // checked on every possible input, not a sample
    uint8 public constant FLAG_NETLIST_CHECKED = 2; // set by the contract: the netlist guard was on

    /// failVector / failCycle value for "none" (a certified record, or a failure found outside the official vectors)
    uint32 public constant NONE = type(uint32).max;

    /// Whether this registry compares each record's netlistHash with the processor's netlist.
    bool public immutable checkNetlist;

    /// What an attester sends.
    struct Attestation {
        address processor; // the TapeOut processor that holds the circuit
        uint256 circuitId;
        bytes32 netlistHash; // keccak256 of the netlist bytes, as read from the processor
        uint32 challenge; // the FabX task id (0 if none)
        uint8 verdict; // CERTIFIED, FAILED or UNSOUND_REFERENCE
        bool everyInput; // checked on every possible input, not a sample
        bytes32 vectorsRoot; // Merkle root (or hash) of the official vectors used
        uint16 passed; // official vectors passed
        uint16 total; // official vectors in all
        uint32 failVector; // index of the first failing official vector, NONE if none
        uint16 failCycle; // clock cycle of the first failure (sequential circuits), else 0
        address overclock; // the Overclock contract that settled this as a job, else 0
        uint64 jobChainId; // the chain that contract is on (0 with no job)
        uint32 jobId; // the job on it
        bytes32 certHash; // keccak256 of the full certificate JSON
        string uri; // where that JSON lives (event only)
        bytes failInput; // the first failing input, TAP-02 packed (event only)
    }

    /// What is stored: five words.
    struct Record {
        bytes32 netlistHash;
        bytes32 vectorsRoot;
        bytes32 certHash;
        uint32 challenge;
        uint8 verdict;
        uint8 flags;
        uint16 passed;
        uint16 total;
        uint32 failVector;
        uint16 failCycle;
        uint40 timestamp;
        address overclock;
        uint64 jobChainId;
        uint32 jobId;
    }

    mapping(address attester => mapping(address processor => mapping(uint256 circuitId => Record))) private _latest;

    event Attested(address indexed attester, address indexed processor, uint256 indexed circuitId, Record record, string uri, bytes failInput);

    error BadVerdict(uint8 verdict);
    error BadCounts();
    error BadJob();
    error NoNetlist(address processor, uint256 circuitId);
    error NetlistMismatch(address processor, uint256 circuitId, bytes32 onChain, bytes32 claimed);

    constructor(bool checkNetlist_) {
        checkNetlist = checkNetlist_;
    }

    /// File one record under (msg.sender, processor, circuitId), replacing that attester's earlier one
    /// (the Attested events keep the history).
    function attest(Attestation calldata a) external {
        _attest(a);
    }

    /// File many records in one transaction.
    function attestMany(Attestation[] calldata list) external {
        for (uint256 i = 0; i < list.length; i++) _attest(list[i]);
    }

    /// The latest record `attester` filed for a circuit; verdict is 0 when there is none.
    function latest(address attester, address processor, uint256 circuitId) external view returns (Record memory) {
        return _latest[attester][processor][circuitId];
    }

    function _attest(Attestation calldata a) internal {
        if (a.verdict < CERTIFIED || a.verdict > UNSOUND_REFERENCE) revert BadVerdict(a.verdict);
        if (a.passed > a.total || (a.verdict == CERTIFIED && a.failVector != NONE)) revert BadCounts();
        if (a.overclock == address(0) ? (a.jobId != 0 || a.jobChainId != 0) : a.jobChainId == 0) revert BadJob();
        uint8 flags = a.everyInput ? FLAG_EVERY_INPUT : 0;
        if (checkNetlist) {
            // (a call to an address with no code would revert outside the try, with no reason)
            if (a.processor.code.length == 0) revert NoNetlist(a.processor, a.circuitId);
            bytes32 have;
            try ICircuitNetlists(a.processor).netlist(a.circuitId) returns (bytes memory nl) {
                have = keccak256(nl);
            } catch {
                revert NoNetlist(a.processor, a.circuitId);
            }
            if (have != a.netlistHash) revert NetlistMismatch(a.processor, a.circuitId, have, a.netlistHash);
            flags |= FLAG_NETLIST_CHECKED;
        }
        Record memory r = Record({
            netlistHash: a.netlistHash,
            vectorsRoot: a.vectorsRoot,
            certHash: a.certHash,
            challenge: a.challenge,
            verdict: a.verdict,
            flags: flags,
            passed: a.passed,
            total: a.total,
            failVector: a.failVector,
            failCycle: a.failCycle,
            timestamp: uint40(block.timestamp),
            overclock: a.overclock,
            jobChainId: a.jobChainId,
            jobId: a.jobId
        });
        _latest[msg.sender][a.processor][a.circuitId] = r;
        emit Attested(msg.sender, a.processor, a.circuitId, r, a.uri, a.failInput);
    }
}
