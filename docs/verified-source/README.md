# Verified source

Every Overclock contract on X Layer is rebuilt from this repository and checked against its deploy transaction:
`node scripts/verify-source.js` compiles the commit each contract was deployed from (solc 0.8.28, optimizer 200 runs,
via-IR, EVM shanghai) and checks that the compiled creation code is byte for byte the start of the deploy transaction's
input. The rest of the input is the constructor arguments.

| Chain | Contract | Address | Source commit | Matches its deploy tx |
|---|---|---|---|---|
| X Layer mainnet (196) | Overclock v1 | [`0xe29F…E710`](https://www.oklink.com/x-layer/address/0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710) | `5063b87` | yes |
| X Layer testnet (1952) | Overclock v2 | [`0x52bD…5742`](https://www.oklink.com/x-layer-testnet/address/0x52bD3f18263c4b05cE7550B5c601780F9A495742) | `3a81575` | yes |
| X Layer testnet (1952) | TapeOut stand-in factory | [`0xa348…5726`](https://www.oklink.com/x-layer-testnet/address/0xa348712FBB2C472b2e4685A9b727D29c66D35726) | `3a81575` | yes |
| X Layer testnet (1952) | Certificates registry | [`0x6afc…A904`](https://www.oklink.com/x-layer-testnet/address/0x6afcE6f48644eECBA68d0b88E45496953720A904) | `ff40798` | yes |

The `<chain>-<Name>.json` files here are the exact compiler inputs, ready for OKLink's "Solidity (Standard JSON Input)"
form. `node scripts/verify-source.js --key-file <file with an OKLink API key>` submits them through OKLink's API and
records the result in `status.json`.

**OKLink status:** not submitted yet.
