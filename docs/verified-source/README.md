# Verified source

Every Overclock contract on X Layer is rebuilt from this repository and checked against its deploy transaction:
`node scripts/verify-source.js` compiles the commit each contract was deployed from (solc 0.8.28, optimizer 200 runs,
via-IR, EVM shanghai) and checks that the compiled creation code is byte for byte the start of the deploy transaction's
input. The rest of the input is the constructor arguments.

| Chain | Contract | Address | Source commit | Matches its deploy tx | Sourcify |
|---|---|---|---|---|---|
| X Layer mainnet (196) | Overclock v1 | [`0xe29F…E710`](https://www.oklink.com/x-layer/address/0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710) | `5063b87` | yes | [exact match](https://repo.sourcify.dev/196/0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710) |
| X Layer testnet (1952) | Overclock v2 | [`0x52bD…5742`](https://www.oklink.com/x-layer-testnet/address/0x52bD3f18263c4b05cE7550B5c601780F9A495742) | `3a81575` | yes | [exact match](https://repo.sourcify.dev/1952/0x52bD3f18263c4b05cE7550B5c601780F9A495742) |
| X Layer testnet (1952) | TapeOut stand-in factory | [`0xa348…5726`](https://www.oklink.com/x-layer-testnet/address/0xa348712FBB2C472b2e4685A9b727D29c66D35726) | `3a81575` | yes | [exact match](https://repo.sourcify.dev/1952/0xa348712FBB2C472b2e4685A9b727D29c66D35726) |
| X Layer testnet (1952) | Certificates registry | [`0x6afc…A904`](https://www.oklink.com/x-layer-testnet/address/0x6afcE6f48644eECBA68d0b88E45496953720A904) | `ff40798` | yes | [exact match](https://repo.sourcify.dev/1952/0x6afcE6f48644eECBA68d0b88E45496953720A904) |

The `<chain>-<Name>.json` files here are the exact compiler inputs, ready for OKLink's "Solidity (Standard JSON Input)"
form. `node scripts/verify-source.js --key-file <file with an OKLink API key>` submits them through OKLink's API and
records the result in `status.json`.

**Sourcify (2 Dec 2026): all four are an exact match**, the strongest level (the metadata hash matches too), via `node scripts/verify-source.js --sourcify`. Sourcify supports X Layer mainnet and testnet and needs no API key.

**OKLink:** not done yet. OKLink's API-key page (`oklink.com/account/my-api`) now returns 404, so the script's `--key-file` path cannot be used until OKLink shows where keys live now. The manual form works and needs no key. Do it on a laptop (it needs a file upload), once per contract:

1. Open the form: [testnet](https://www.oklink.com/x-layer-testnet/verify-contract-preliminary) or [mainnet](https://www.oklink.com/x-layer/evm/verify-contract-preliminary).
2. Contract address: from the table above.
3. Compiler type: **Solidity (Standard-Json-Input)**. Compiler version: **v0.8.28+commit.7893614a**. Licence: MIT.
4. Upload the matching file from this folder: `1952-Overclock.json`, `1952-TapeOutFactoryLocal.json`, `1952-Certificates.json` (testnet) or `196-Overclock.json` (mainnet).
5. If the form asks for constructor arguments, leave it blank (OKLink reads them from the deploy transaction); if it insists, `node scripts/verify-source.js` prints their length and they are the tail of the deploy transaction's input.
