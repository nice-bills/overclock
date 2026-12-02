# Integration plan: deeper TapeOut and X Layer (1 Dec 2026)

## The one hard fact

**TapeOut has no testnet.** Its client only knows chain 196 (X Layer) and 56 (BNB Chain); see
[tapeout-notes.md](tapeout-notes.md). On testnet 1952 we can only run TapeOut circuits through the
`TapeOutLocal` stand-in, with real mainnet netlists copied byte for byte (`scripts/mirror.js`).

So "test before mainnet" means two free rehearsals:
- **Testnet 1952:** real X Layer transactions, real OKB gas, with real TapeOut netlists mirrored in.
- **A local fork of chain 196:** v2 against the *real* TapeOut contracts, at zero cost (`npm run fork`, `scripts/rehearse-deploy.js`).

## What we use today

| Sponsor surface | How we use it | Depth |
|---|---|---|
| TapeOut TAP-02 netlists (processors, `circuitInfo`, gates) | The contract's one-step proof reads the netlist on-chain | Deep |
| TapeOut `eval` / `step` | Every FabX failure cross-checked with `eth_call` | Deep (read-only) |
| FabX PoD mining + tasks/vectors API | All 7,027 claimed miners checked | Deep (read-only) |
| TapeCode | `overclock-js` library, not on npm | Light |
| DeWEB, TapeSend | Script ready, not used (needs a 0.08 OKB container) | None |
| X Layer mainnet | v1 contract, 3 runs | Light |
| X Layer testnet | v2 contract, honest run plus a caught liar | Medium |
| OKX Wallet | EIP-6963 bridge, deep links, phone flow | Medium |
| OKLink explorer | Links only; contracts **not source-verified** | Light |
| OnchainOS (X Layer Data API, agent skills) | Not used | None |

## Proposed integrations, ranked

| # | Integration | Why a judge cares | Size | Testnet-testable | Cost |
|---|---|---|---|---|---|
| 1 | **Real failing FabX miners proven wrong on X Layer testnet.** Mirror #4890, #4897 and #2346 into the stand-in; a claimant says "it passes"; a watcher proves the failing gate on-chain and takes the bond | TapeOut's own miners, caught on X Layer by a transaction anyone can open | S–M | Yes | ~0.01 testnet OKB |
| 2 | **Full v2 rehearsal against the real TapeOut on a chain-196 fork.** Deploy, run the 8×8 board and a FabX miner, dispute a lie, finalize | Proves v2 works with the real TapeOut before spending a single mainnet OKB | S | Fork (free) | 0 |
| 3 | **Certificates written on X Layer.** Each verdict (miner, netlist hash, vectors root, pass/fail, first failing vector) stored on-chain as an event or a small registry, readable by FabX or any app | Turns a JSON file into an X Layer record TapeOut's ecosystem can build on | M | Yes | ~0.005 testnet OKB |
| 4 | **Source-verified contracts on OKLink** (testnet now, mainnet at deploy) | A judge clicking an address sees readable, verified code | S | Yes | 0 (may need an OKLink API key, or a manual upload) |
| 5 | **X Layer Data API (OnchainOS) for the job board and owner lookup**, falling back to the RPC | Uses X Layer's own data stack, faster pages | M | Yes | 0 (needs an API key) |
| 6 | **DeWEB site and TapeSend results** | Lives inside TapeOut's own web and messaging | M | **No** (mainnet only) | 0.08 OKB container on mainnet |

Item 2 is built: `npm run rehearse:mainnet`, result in [mainnet-rehearsal.md](mainnet-rehearsal.md).

Item 4: every deployed contract is an exact match on Sourcify ([verified-source](verified-source/README.md)); three of four are verified on OKLink too (no key needed); OKLink rejects testnet v2 without a reason.

Item 3 is done on testnet: all 1,317 certificates filed on X Layer testnet and read back (1,317 of 1,317 match), 0.003087 test OKB: [certificates-on-chain.md](certificates-on-chain.md). The site links each certificate to its transaction; `get_certificate` and overclock-js `readCertificate` read the registry.

Not proposed: OnchainOS agentic wallets (no clear testnet support, large), npm publish (owner, 1 command).

## Testnet test plan (after building)

1. Mirror the three failing miners into the stand-in (`scripts/mirror.js`), about 3 transactions per circuit.
2. For each: post a job, a liar claims the FabX-expected output, a watcher challenges, dissection, one-step proof, slash. About 10 transactions per miner, recorded in `docs/testnet-run.md`.
3. Write each certificate on-chain (item 3), then read it back from the site.
4. Verify both contracts on OKLink testnet.
5. Repeat 1–3 on the chain-196 fork against the real TapeOut (free).

Expected testnet spend: under 0.05 testnet OKB (gas is about 0.02 gwei; the bond is 0.001 and comes back).
The testnet key comes only through the private input card; agents never see it.
