// Certificates on X Layer (contracts/Certificates.sol): turn a certificate JSON (docs/certificates/*.json, made by
// src/certify.js) into an attestation, and read a record back. Shared by scripts/attest-certificates.js, the MCP
// server's get_certificate and overclock-js's readCertificate.

import { Contract, Interface, keccak256, getAddress } from 'ethers';
import { readFileSync } from 'node:fs';

export const NONE = 0xffffffff; // failVector / failCycle "none"
export const VERDICTS = Object.freeze({ certified: 1, failed: 2, 'unsound-reference': 3 });
export const VERDICT_NAMES = Object.freeze({ 1: 'certified', 2: 'failed', 3: 'unsound-reference' });
export const FLAG_EVERY_INPUT = 1;
export const FLAG_NETLIST_CHECKED = 2;
const ZERO = '0x0000000000000000000000000000000000000000';

const RECORD = 'tuple(bytes32 netlistHash, bytes32 vectorsRoot, bytes32 certHash, uint32 challenge, uint8 verdict, uint8 flags, uint16 passed, uint16 total, uint32 failVector, uint16 failCycle, uint40 timestamp, address overclock, uint64 jobChainId, uint32 jobId)';
const ATTESTATION = 'tuple(address processor, uint256 circuitId, bytes32 netlistHash, uint32 challenge, uint8 verdict, bool everyInput, bytes32 vectorsRoot, uint16 passed, uint16 total, uint32 failVector, uint16 failCycle, address overclock, uint64 jobChainId, uint32 jobId, bytes32 certHash, string uri, bytes failInput)';
/// The registry's ABI (contracts/Certificates.sol; test/certificates.test.js checks it against the compiled contract).
export const CERTIFICATES_ABI = [
  `function attest(${ATTESTATION} a)`,
  `function attestMany(${ATTESTATION}[] list)`,
  `function latest(address attester, address processor, uint256 circuitId) view returns (${RECORD})`,
  'function checkNetlist() view returns (bool)',
  'error BadVerdict(uint8 verdict)',
  'error BadCounts()',
  'error BadJob()',
  'error NoNetlist(address processor, uint256 circuitId)',
  'error NetlistMismatch(address processor, uint256 circuitId, bytes32 onChain, bytes32 claimed)',
  `event Attested(address indexed attester, address indexed processor, uint256 indexed circuitId, ${RECORD} record, string uri, bytes failInput)`,
];
export const certificatesInterface = new Interface(CERTIFICATES_ABI);

/// A certificate's bytes (as the file holds them) → the attestation that files it. `uri` says where the full JSON is.
export function attestationOf(certBytes, { uri = '' } = {}) {
  const raw = typeof certBytes === 'string' ? Buffer.from(certBytes) : Buffer.from(certBytes);
  const c = JSON.parse(raw.toString('utf8'));
  const verdict = VERDICTS[c.verdict];
  if (!verdict) throw new Error(`certificate ${c.id}: unknown verdict ${c.verdict}`);
  const d = c.design, ov = c.officialVectors ?? {}, f = ov.firstFailure ?? null;
  const sweeps = c.sweeps ?? [];
  // "every input": the official vectors, or a sweep, covered every possible input (not a sample)
  const everyInput = !!ov.exhaustive || sweeps.some((s) => s.exhaustive === true) || /^all \d+ inputs/.test(String(c.coverage ?? c.inputsCovered ?? ''));
  // the first failure: a published vector (index + cycle), else a sweep's first mismatch (cycle only)
  const sweepFail = sweeps.find((s) => s.mismatches > 0 && s.firstCycle !== undefined);
  const failVector = f ? f.index : NONE;
  const failCycle = f ? f.cycle : sweepFail ? sweepFail.firstCycle : 0;
  const failInput = c.firstFailingInput ?? f?.input ?? '0x';
  const job = c.job ?? null;
  return {
    processor: getAddress(d.processor), circuitId: BigInt(d.id), netlistHash: d.netlistHash, challenge: c.challenge.taskId,
    verdict, everyInput, vectorsRoot: c.challenge.vectorsRoot, passed: ov.passed ?? 0, total: ov.total ?? 0,
    failVector, failCycle,
    overclock: job ? getAddress(job.overclock) : ZERO, jobChainId: job ? BigInt(job.chainId) : 0n, jobId: job ? BigInt(job.jobId) : 0n,
    certHash: keccak256(raw), uri, failInput,
  };
}

export function attestationOfFile(file, opts) { return attestationOf(readFileSync(file), opts); }

/// A record as the registry returns it → plain JSON a person or an app can read.
export function describeRecord(attester, processor, circuitId, r) {
  const flags = Number(r.flags);
  const verdict = VERDICT_NAMES[Number(r.verdict)];
  if (!verdict) return null; // verdict 0: nothing filed
  return {
    attester: getAddress(attester), processor: getAddress(processor), circuitId: Number(circuitId),
    verdict, challenge: Number(r.challenge),
    checked: flags & FLAG_EVERY_INPUT ? 'every input' : 'sampled sequences',
    netlistHash: r.netlistHash, netlistCheckedOnChain: !!(flags & FLAG_NETLIST_CHECKED), vectorsRoot: r.vectorsRoot,
    official: { passed: Number(r.passed), total: Number(r.total) },
    ...(Number(r.verdict) === VERDICTS.failed ? { firstFailure: { vector: Number(r.failVector) === NONE ? null : Number(r.failVector), cycle: Number(r.failCycle) } } : {}),
    ...(r.overclock !== ZERO ? { job: { overclock: getAddress(r.overclock), chainId: Number(r.jobChainId), jobId: Number(r.jobId) } } : {}),
    certHash: r.certHash, filedAt: new Date(Number(r.timestamp) * 1000).toISOString(),
  };
}

/// Read the latest record `attester` filed for a circuit. Resolves null when none is filed.
export async function readRecord(provider, registry, attester, processor, circuitId) {
  const c = new Contract(registry, CERTIFICATES_ABI, provider);
  const r = await c.latest(attester, processor, circuitId);
  return describeRecord(attester, processor, circuitId, r);
}
