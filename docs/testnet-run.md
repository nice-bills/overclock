# X Layer testnet run of Overclock v2 (27 Nov 2026)

This run uses the contract with every fix from the two Opus reviews ([review-opus.md](review-opus.md), [review-2.md](review-2.md)).

Overclock v2: `0x52bD3f18263c4b05cE7550B5c601780F9A495742` (chain 1952), deployed with `scripts/deploy-stack.js` for 0.0135 test OKB.
Machines: processor `0x08348aec35f3a7a94fd11814f376b955e335d4e5` (TapeOutLocal stand-in), Life board #2, 4-bit CPU #3. Bond 0.001 OKB + 100% of the fee, window 120 s, fee 2% to the treasury, maxLeafGas 16M, no forced-error runner.

## Job 0: honest
4-bit CPU, 1,000 beats (1,644,000 leaves), fee 0.0001 OKB. The operator commits to its claim one block early (R-10), then claims.
- commits to its claim: 45128 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x298fc9ade5cb2099d88976aa35c0ddf4c5c32fa6450b0b9cc33e455a7287c458)
- claims the result: 172679 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x8cddccc24f7f7cd52e03f3ee22c81172531df46c41fe3544fb3660abb29e4600)
- finalizes: 61152 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xdcd9b2394f247d74bb2af0196cd1c1e65b12fe57c92afbe66fa975d2bfc33370)

## Job 1: a lying operator, caught, then an honest finish
A fresh wallet (`0xb848…De2C`) ran `overclock operator --lie-at 777777` and claimed a wrong result first. The watcher re-ran the job, challenged, narrowed the dispute 16 ways at a time to leaf 777,777 and proved the wrong step on-chain. The liar lost its 0.0011 OKB bond (half to the watcher, half to the treasury pool: `slashed` = 0.00055 OKB) and the job reopened; the job's bond doubled for the next claim (R-3). The honest operator then claimed and finalized it.

Liar:
- claims a wrong result: 172691 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x5402ba888bb7f0cecef9093edf8619837e526a3e8927fa6599093e276126e483)
- reveals level 21: 431279 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x63a38209053c71762660556d98040243c0e119b53b5811ac1e1fe02a59643b79)
- reveals level 17: 157703 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x8551dbfa3220a4ca4a3816f5d8d1cb5b50ebfb3113d6358d89b8973e91412533)
- reveals level 13: 157691 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x72796a3269dcd24cd4e15fdda6952066c20a3bfedcc72b6cd91c3a5568df673b)
- reveals level 9: 157691 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x1454e0a805c03fbd47eab2e1aa911b965beac622ac823a216651f0e04a285ded)
- reveals level 5: 157595 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xaba8136f834529ff737b7cf1518b375a3b1c4d026f16d3af0350f48baf41f8bd)
- reveals level 1: 63982 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x2400f6146924bb2c2c77680f8a7ed49ea50a4718361def964e1507b4273f6fb0)

Watcher:
- challenges: 206602 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xce82ad30cf62bd2ec0b0901b255d38775394ad21be4918d715a516b1adf0e3b6)
- picks node 5 at level 21: 73439 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x6b68203282af3bd11462b4f95e7dcf0d2d579cc145ddd9b95fe23541add18a6b)
- picks node 14 at level 17: 56339 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x57db3faa78fc1e793270234dda33d275a64f75def78947772fa3f933d7cd547c)
- picks node 15 at level 13: 56339 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x35fb3b6b6b2cb76e3772689120ace0990ba67dc9705958f4f448f2815f784807)
- picks node 1 at level 9: 56339 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x4b24c0352485bbe01188e4a1fdbad62b03967c71a22a250c2105d3d2c8845aa9)
- picks node 8 at level 5: 56339 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x70797f1ab04ef42be0b18968e83aa78d91c01677dc33f543bd56ddb73fe4792e)
- picks node 1 at level 1: 56321 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x1b4723ff3c34824258baef500beee47e23c7df3faaa8bd4a3fd83f9e8a92c381)
- proves the wrong step: 293275 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xf6ae8766fb1e2de06216944a6489ff5be9f11777337d4e009fa79e0699ddf14c)

Honest operator:
- commits to its claim: 45128 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x230c2e819c7d64e71c3e583df0fc55333b93b7ba8ab8c4e164de9f33b486bd86)
- claims the result: 138491 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x81de3db322b63e32ec8ae57bd01ce3c88bd8fc05662128eecb15bd11a8abe054)
- finalizes: 61164 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x0a8b17ec8484e42d598617a903419697645d10da393bc4d3e651456a1094701f)

# Earlier run, before the R-1..R-12 and N-1..N-6 fixes (22 Nov 2026)

Overclock v2: `0xc17cdBae182E768e580b3A6DF243A75D601ad521` (chain 1952), deployed with `scripts/deploy-stack.js` for 0.0134 test OKB.
Machines: processor `0x85a7fab28006af952f95333507c5542a8a8a8bff` (TapeOutLocal stand-in), Life board #2, 4-bit CPU #3. Bond 0.001 OKB + 100% of the fee, window 120 s, fee 2% to the treasury.

### Job 0: honest
4-bit CPU, 1,000 beats (1,644,000 leaves), fee 0.0001 OKB.
- claims the result: 167963 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x49cc706913e94c0addf1608be4e6afc721e10607cca5d675f2925e11a92624be)
- finalizes: 59032 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x3831e8da42375ac67e48abeae4c1626d92e91380a3c2968e2ed783cd02c4c50c)

### Job 1: a lying operator, caught four times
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
