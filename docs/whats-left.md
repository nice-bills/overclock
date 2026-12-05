# What's left before the deadline (7 Dec 2026, 23:59 UTC)

## Must do
1. ~~Agents answer disputes within 5 min~~ done (two Opus rounds, merged).
2. **Phone test of everything new**: the catch-a-cheat demo, decluttered pages, faster MetaMask prompt. The user tests and I read the logs.
3. ~~Push v2 to main~~ done 5 Dec (d116839, tag pre-mainnet-v2-site-*).: updates the live site (3 Render services). Needs the user's OK. Tag a snapshot first.
4. ~~Mainnet v2 deploy~~ done: 0xDC23…22b5, Certificates 0x4286…e276, 1,317 filed.: 1 h window, 5 min moves. Needs the user's OK and a cost quote first (~0.0001 OKB deploy, ~0.0037 OKB certificates, 0.01 OKB claim bond). User approved 5 Dec. Wallet 0xA9B4…689F now holds 0.0158 OKB (bridged 0.000718 ETH from Optimism via Relay, tx 0x48af7b4e…, 5 Dec): enough for deploy, certificates and the bond.
5. **Demo video**: the user records it.
6. **Google Form submission**.

## Should do
7. **Get test OKB on the live site**: today it only works on the laptop. A live faucet needs a testnet key on a server. The user decides.
8. **Catch-a-cheat on the live site**: needs a lying-demo operator running somewhere online (the Render testnet service), not just the laptop.
9. ~~Fix the old failing test (review-4)~~ done (9973c6c).
10. ~~README refresh~~ done (value first, evidence, adoption path).: new screenshots of the cleaner pages, the catch-a-cheat demo and the wallet button.
11. **Regenerate the rehearsal docs** (docs/mainnet-rehearsal.md, docs/deploy-rehearsal.md) with the new deploy command.

## Nice to have
12. **npm publish** of overclock-js.
13. **OKLink source verification of testnet v2** (Sourcify already has an exact match).
14. **Remove the debug "log" button** from the live build (it only appears with ?debug=1 anyway).
