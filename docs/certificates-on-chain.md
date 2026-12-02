# Certificates on X Layer

**Status (2 Dec 2026): all 1,317 certificates are filed on X Layer testnet.** Registry [`0x6afcE6f48644eECBA68d0b88E45496953720A904`](https://www.oklink.com/x-layer-testnet/address/0x6afcE6f48644eECBA68d0b88E45496953720A904), attester `0xA9B4…689F`, 66 transactions, 156,337,339 gas, **0.003087 test OKB** spent. Every record was then read back from the chain and compared with its JSON file: **1,317 of 1,317 match** (1,204 certified, 71 failed, 42 unsound-reference). The transactions are listed in [certificates-on-chain.json](certificates-on-chain.json); the site links each certificate to the batch that filed it. Mainnet: not filed (needs the owner's OK; projected about 0.0037 OKB). The guard-on path is tested against the **real TapeOut** on a local fork of X Layer mainnet ([mainnet-rehearsal.md](mainnet-rehearsal.md)).

## What it is

[`contracts/Certificates.sol`](../contracts/Certificates.sol): an open registry of verdicts about TapeOut circuits. Anyone may file a record; there is no owner, no upgrade path, no fee and no money in it (no payable function, no `receive`, no `fallback`). It is 3,045 bytes of runtime code.

A record is **a claim by its attester, not a fact**. It is keyed by `(attester, processor, circuitId)`, so a reader chooses whom to trust: FabX can read the records Overclock filed, TapeOut can read FabX's own, a wallet can show a badge only for attesters its user picked.

| Field | Meaning |
|---|---|
| `netlistHash` | keccak256 of the TAP-02 netlist bytes, as read from the processor |
| `challenge` | the FabX task id (e.g. 94 for GC-094) |
| `verdict` | 1 certified, 2 failed, 3 unsound-reference (the challenge's own reference is constant, so a pass would prove nothing) |
| `flags` | bit 0: checked on **every input** (else sampled sequences, or published vectors plus a sweep); bit 1: the contract compared `netlistHash` with the processor's netlist when it stored the record |
| `vectorsRoot` | the official vectors' Merkle root, as in the certificate JSON |
| `passed`, `total` | official vectors passed / published |
| `failVector`, `failCycle` | first failing official vector and clock cycle (`failVector` is `0xffffffff` when a failure was found by a sweep, not a published vector, and for non-failures) |
| `overclock`, `jobChainId`, `jobId` | the Overclock job that settled the verdict, or zero. **All 600 such jobs ran on a local chain (31337)**: the reference is recorded honestly, but no one can replay it on X Layer |
| `certHash` | keccak256 of the full certificate JSON file |
| `timestamp` | block time of the filing |

Five storage words per record. The event `Attested(attester, processor, circuitId, record, uri, failInput)` also carries the URI of the full JSON and the first failing input (TAP-02 packed), which are not stored. A filing again by the same attester replaces its latest record; the events keep the history.

```solidity
Certificates.Record memory r = certs.latest(attester, processor, circuitId); // r.verdict == 0: nothing filed
bool ok = r.verdict == certs.CERTIFIED() && r.flags & certs.FLAG_EVERY_INPUT() != 0;
```

`attestMany(Attestation[])` files a batch in one transaction.

## The netlist guard

The contract can check that a record describes the circuit TapeOut holds: TapeOut exposes `netlist(id)` as a plain view, the same call Overclock makes before every one-step proof. With `checkNetlist` on (an immutable constructor argument) the registry reads the netlist from the processor, hashes it and reverts unless the hash equals the record's `netlistHash`; TapeOut never changes a netlist, so "currently" is forever. Cost: reading and hashing the netlist, a few tens of thousands of gas (more for the big ones; the largest of our 1,317 is 28 KB). The refusals are `NetlistMismatch` (wrong hash) and `NoNetlist` (no such circuit, or an address with no processor).

- **Mainnet: the guard is on**, and `scripts/deploy-certificates.js` refuses chain 196 with it off. The fork rehearsal files certificates against the real TapeOut and shows a tampered hash, an unknown circuit id and a non-processor address all refused.
- **Testnet: the guard is off**, because TapeOut has no testnet: the records describe **mainnet** circuits at the real processor `0x87BF…F9a6`, which has no code on testnet, so the guard could never pass. The registry there stores them unchecked **and each record says so** (`FLAG_NETLIST_CHECKED` clear; the site says it too). Instead `scripts/attest-certificates.js` checks, read-only against mainnet, that every certificate's `netlistHash` is what TapeOut holds, and refuses to file one that is not. On 1 Dec 2026 **all 1,317 match**.
- The contract does not check that `processor` is TapeOut's: a fake "processor" can return any bytes, but a record keyed by a fake address is a record about that address. Readers choose the processor (TapeOut's factory `isCPU` tells them which are real) as well as the attester.

## Reading it

- **Solidity**: `latest(attester, processor, circuitId)` as above.
- **MCP**: `get_certificate(processor, id, attester?)` returns the saved certificate and, when the server knows a registry (`CERTIFICATES`, or `deployments/<chainId>.json` `certificates`), the on-chain record under `onChain`. The attesters it reads come from `CERTIFICATE_ATTESTERS`, else the attester in `docs/certificates-on-chain.json`. A miner that shares a netlist and challenge with the one that was certified gets that record, marked `sameNetlistAs`.
- **overclock-js**: `connect({ provider, overclock, certificates: { registry, attesters } }).readCertificate(processor, id)` resolves the first attester's record, or `null`.
- **The site**: the Certificates page shows **Recorded on X Layer (testnet)** with the registry, the attester and an explorer link per certificate (the transaction of the batch that filed it), read from a build-time snapshot, `docs/certificates-on-chain.json`, which `attest-certificates.js` writes from the chain's own events. Without that file the page shows nothing about it.

## What the owner runs (testnet, about 0.004 test OKB)

```sh
# 1. deploy the registry (guard off: testnet has no TapeOut); writes deployments/1952.json "certificates"
node scripts/deploy-certificates.js --rpc https://testrpc.xlayer.tech --key-file ~/.xlayer-testnet.key

# 2. check the cost first (read-only; no key needed)
node scripts/attest-certificates.js --dry-run

# 3. file all 1,317 verdicts in batches of 20 (resumable: rerun the same command if it stops)
node scripts/attest-certificates.js --rpc https://testrpc.xlayer.tech --key-file ~/.xlayer-testnet.key --unchecked-netlist

# 4. rebuild the site with the "Recorded on X Layer (testnet)" links
node scripts/build-web.js
```

The key comes from `--key-file` or `$PRIVATE_KEY`, never from the command line; only addresses are printed. `--covered` also files a record for every other miner a certificate covers (7,027 records instead of 1,317), so a miner can be looked up by its own id.

## What it costs

Gas is measured on the fork of X Layer mainnet (same EVM rules, real TapeOut netlist reads); the price is the read-only `eth_gasPrice` on 1 Dec 2026, about **0.02 gwei** on both networks. Full table: [mainnet-rehearsal.md](mainnet-rehearsal.md) section 5.

| | Gas | OKB at 0.02 gwei |
|---|---:|---:|
| Deploy the registry (once) | 712,189 | 0.0000142 |
| One record (measured, guard on, mean of 60) | 169,293 | 0.0000034 |
| One record, filed alone | 171,180 | 0.0000034 |
| A batch of 20 (the largest measured) | 4,606,002 | 0.000092 |
| **All 1,317 on mainnet, guard on** (projected: 131,864 gas a record + 11.9 gas per netlist byte, 943,951 bytes) | 184.9M | **0.0037** |
| **All 1,317 on testnet, guard off** (`--dry-run`, read-only estimate) | 156.3M | **0.0031** |
| **All 1,317 on testnet, guard off, actually filed (1–2 Dec 2026)** | 156.3M | **0.003087** |
| `--covered`, one record per covered miner (7,027), mainnet | 974.8M | 0.0195 |

- A guarded record costs more with a bigger netlist (11.9 gas a byte read and hashed); the fit is within 2.2% on every measured batch.
- Storage is five 32-byte words a record (about 110k of the gas); the URI and failing input are in the event only.
- Not included: any L1 data fee X Layer may add for calldata. The v1 receipts showed none, but the 1,317 filings are calldata-heavy, so measure with the first batch (it prints gas and OKB spent) before sending the rest.

## What this does not do

- It is not a proof. A record is as good as its attester and as far as `flags` says it was checked; "certified" with `everyInput` clear means 4,096 sampled sequences or the published vectors plus a capped sweep, not all inputs (570 of the 1,204 certified groups are every-input).
- The 600 job references point at a local chain, not at X Layer.
- Nothing here makes FabX's verifier or TapeOut read it. It makes a verdict readable by anything that wants to.
- On testnet the netlist check is off-chain and done by our script, not by the contract.

## Tests

`test/certificates.test.js` (the contract on ganache with the TapeOut stand-in: guard on and off, keys, replacement, batches, errors, no money; every one of the 1,317 certificates becomes a well-formed attestation; overclock-js), `test/attest-certificates.test.js` (the scripts as the owner runs them: guard, resume, dry run, every chain-196 refusal), `test/mcp-circuits.test.js` (`get_certificate`), `test/web.test.js` (the page), and the fork rehearsal (`npm run rehearse:mainnet`).
