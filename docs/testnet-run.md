# X Layer testnet run of Overclock v2 (22 Nov 2026)

Overclock v2: `0xc17cdBae182E768e580b3A6DF243A75D601ad521` (chain 1952), deployed with `scripts/deploy-stack.js` for 0.0134 test OKB.
Machines: processor `0x85a7fab28006af952f95333507c5542a8a8a8bff` (TapeOutLocal stand-in), Life board #2, 4-bit CPU #3. Bond 0.001 OKB + 100% of the fee, window 120 s, fee 2% to the treasury.

## Job 0: honest
4-bit CPU, 1,000 beats (1,644,000 leaves), fee 0.0001 OKB.
- claims the result: 167963 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x49cc706913e94c0addf1608be4e6afc721e10607cca5d675f2925e11a92624be)
- finalizes: 59032 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x3831e8da42375ac67e48abeae4c1626d92e91380a3c2968e2ed783cd02c4c50c)

## Job 1: a lying operator, caught four times
A second wallet (`0x09cE…867f`) ran `overclock operator --lie-at 777777`. Each time it claimed a wrong result, the watcher re-ran the job, challenged, and narrowed the dispute 16 ways at a time to leaf 777,777. Three times it proved the wrong step on-chain; the fourth time the liar stopped answering and lost on timeout. A loser's claim is cleared, so the job reopened each time. An honest operator then claimed and finalized it.

Each loss cost the liar its 0.0011 OKB bond: half to the challenger, half to the treasury pool (`slashed` = 0.0022 OKB after four losses).

Watcher:
- challenges: 181389 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xd925e7d0a8dd636a133ddc765b55b8ae940958e85152a1d8b374fa357e473585)
- proves the wrong step: 578801 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x81fbadc28a46c1d5192915fb057e672dff1cbed57ab32039ce504f9b26f33414)
- challenges: 164289 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xa97ce377ad9184ecbcf2a3002ca241b7de7322e91825bec24896de2cf246a97c)
- proves the wrong step: 561713 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x535b11ff94b226070a7a096b184660d49d25caf512b48cfa186925f99c39594f)
- challenges: 164289 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x23d8c13bcd4b1ecfd55035d8197089c0ed6a233458fa4747cfa30ce134c313f2)
- proves the wrong step: 561713 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xa70070325e48d27baf3bb59446572b3302de9f7d41d7e68873c681cc56a3f912)
- challenges: 164289 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xc5a0428fad7bff60da4fe91296651959241c3687e691d931b304e4e8045ddc9f)
- claims a timeout: 72034 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xa087699de4eb346c56c5abed4e0a92c9dfa985a8565d64794b81c5f76410d5c9)

Liar's claims:
- claims a wrong result: 167975 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x70187b09439c3b4be7693ba59bb983af2949cfcb009aa96f75666ddc3496c081)
- claims a wrong result: 133775 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xab7e4f73b8c55433691965467338df1846dbb83432967e91ea1f085c69dca25b)
- claims a wrong result: 133775 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xe429903d51b229b4d7f29bc0a8a37d70f719c38421cd61a861cfec5c9d679eb6)
- claims a wrong result: 133775 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x8f83ef13c49210bd59167a2887ef8b36a344f2f278f514f93bb5cb12190fecca)

Honest operator on job 1:
- claims the result: 133775 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x82a87c693aa5dc3c93e882c0ce146a183fe57085960f30d846a679151bc2f07f)
- finalizes: 59044 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xc3ff4a2ddec04544301c59b3677ca72910312cd85db728ce6d2aba3c1345e7ee)
