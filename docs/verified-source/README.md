# Verified source

Every Overclock contract on X Layer is rebuilt from this repository and checked against its deploy transaction:
`node scripts/verify-source.js` compiles the commit each contract was deployed from (solc 0.8.28, optimizer 200 runs,
via-IR, EVM shanghai) and checks that the compiled creation code is byte for byte the start of the deploy transaction's
input. The rest of the input is the constructor arguments.

| Chain | Contract | Address | Source commit | Matches its deploy tx | Sourcify | OKLink |
|---|---|---|---|---|---|---|
| X Layer mainnet (196) | Overclock v1 | [`0xe29F…E710`](https://www.oklink.com/x-layer/address/0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710) | `5063b87` | yes | [exact match](https://repo.sourcify.dev/196/0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710) | [verified](https://www.oklink.com/x-layer/address/0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710#code) |
| X Layer testnet (1952) | Overclock v2 | [`0x52bD…5742`](https://www.oklink.com/x-layer-testnet/address/0x52bD3f18263c4b05cE7550B5c601780F9A495742) | `3a81575` | yes | [exact match](https://repo.sourcify.dev/1952/0x52bD3f18263c4b05cE7550B5c601780F9A495742) | rejected, see below |
| X Layer testnet (1952) | TapeOut stand-in factory | [`0xa348…5726`](https://www.oklink.com/x-layer-testnet/address/0xa348712FBB2C472b2e4685A9b727D29c66D35726) | `3a81575` | yes | [exact match](https://repo.sourcify.dev/1952/0xa348712FBB2C472b2e4685A9b727D29c66D35726) | [verified](https://www.oklink.com/x-layer-testnet/address/0xa348712FBB2C472b2e4685A9b727D29c66D35726#code) |
| X Layer testnet (1952) | Certificates registry | [`0x6afc…A904`](https://www.oklink.com/x-layer-testnet/address/0x6afcE6f48644eECBA68d0b88E45496953720A904) | `ff40798` | yes | [exact match](https://repo.sourcify.dev/1952/0x6afcE6f48644eECBA68d0b88E45496953720A904) | [verified](https://www.oklink.com/x-layer-testnet/address/0x6afcE6f48644eECBA68d0b88E45496953720A904#code) |

The `<chain>-<Name>.json` files here are the exact compiler inputs, ready for OKLink's "Solidity (Standard JSON Input)"
form (each trimmed to the files that contract uses). `node scripts/verify-source.js --oklink` submits them through OKLink's API and
records the result in `status.json`.

**Sourcify (2 Dec 2026): all four are an exact match**, the strongest level (the metadata hash matches too), via `node scripts/verify-source.js --sourcify`. Sourcify supports X Layer mainnet and testnet and needs no API key.

**OKLink (2 Dec 2026): three of four verified** with `node scripts/verify-source.js --oklink`, which needs no API key (OKLink's API-key page is gone). OKLink's verifier fails on an input that also holds unrelated contracts, so the script trims each input to the files that contract is built from (the bytecode, metadata hash included, is unchanged, and the script checks that).

OKLink rejects the **testnet v2 Overclock** (`0x52bD…5742`) with a bare "Fail" in about 5 seconds, with standard JSON, with explicit constructor arguments and as a single file. The same input is an exact match on Sourcify and reproduces the deploy transaction byte for byte here, so the source is proven; OKLink gives no reason. Mainnet v2 will be verified at deploy time; if OKLink rejects that too, the manual form is the fallback ([testnet](https://www.oklink.com/x-layer-testnet/verify-contract-preliminary), [mainnet](https://www.oklink.com/x-layer/evm/verify-contract-preliminary): Solidity (Standard-Json-Input), v0.8.28+commit.7893614a, upload the matching JSON file here).
