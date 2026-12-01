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

<!-- fabx-on-chain:start -->
# FabX miners proved wrong on X Layer testnet (2026-12-01)

Overclock v2: `0x52bD3f18263c4b05cE7550B5c601780F9A495742` (chain 1952). The miners' real mainnet netlists, byte for byte, in the TapeOutLocal stand-in `0x08348aec35f3a7a94fd11814f376b955e335d4e5` (TapeOut has no testnet). Script: `scripts/fabx-on-chain.js`. Overclock shows what each miner's own gates output on FabX's own published vector; it says nothing about FabX's verifier, and nothing of FabX's was touched. Throwaway accounts: poster `0x135dc2D70A3cB80AB07ddAeC12F1Ab05AA78F961`, liar `0x8b6FD9087c6730c9C51CAaD3599C97e3F553c1B4`, watcher `0x3faF47BDBd5cdA34B0Bd5bd79088D08F24827ba0`, funded from and refunded to `0xA9B480C2694aa3F16cd109FCD2C91aCbf3BC689F`.

Net cost of the whole run: 0.009155 test OKB, 41 transactions, 5,748,501 gas.

## #4890 GC-013: job 2

FabX's own vector #0 (`0x00`), clock cycle 0: FabX expects `1`, the miner gives `0`. The liar claims `1` by changing one gate of the trace (first wrong leaf 10). Mirror: stand-in circuit #4 (already there).

- main mints 1 nand transistors: 53657 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x4bdc5efc835cd6df9841d270883db9186bfe2cc29969f7bf95f8a5ef926742e8)
- main tapes out 0x87bfca…#4890: 187224 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x70c4160dd826500fb1202fa8f2cda96e7382d4b34c5fafb25433fb68b56e1b44)
- poster posts job 2: #4890, 1 beat, vector #0: 313468 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xca25052f41cce6f3c7d32600baf410a95cc694b5dcddbe0efcec89138b3efc9b)
- liar claims 1, what FabX expects, for #4890: 152321 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xdbe029609cf5080bf7b3b18872d1f45f8d7145fed83d6845ac1332d8d069e5e8)
- watcher challenges: 187870 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xa317347b323a58c1e5fc70810e897135720291ec2aca709a94d3921fd54b6606)
- liar reveals level 4: 329907 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xf6d7f488fd6d4baa6bc68a020d50e3f5500ce4c2836f2cfbdb487590fc5eeb4c)
- watcher picks node 10 at level 4: 73439 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x9ecfba09e3002a814b3336c24f7d8c0e22b4fc1a72331404fb778d9d161e7dd2)
- watcher proves the wrong step: 151427 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xd47fc700b6fc3ee94f63b2f47f42942fa552e49073c75c4cbe217f4c4221a592)
- operator operator 0x5C88…746f claims the true output: 118109 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x630b99a576ece352dabf8fa6ada7104e61bb943e33702db4a25f6285f4517b06)
- operator operator 0x5C88…746f finalizes: 66164 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x581b088cce48394eacf2d0ccd507b2272891277e1d3fcfafd9eff77a383322f8)

Result: the watcher won the game (`wrong step`), the liar's bond was slashed, and the true output `0` finalized.

## #4897 GC-014: job 3

FabX's own vector #0 (`0x00`), clock cycle 0: FabX expects `1`, the miner gives `0`. The liar claims `1` by changing one gate of the trace (first wrong leaf 6). Mirror: stand-in circuit #5.

- main mints 1 nand transistors: 53657 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x2fc38eca8bd8942563ff063908dbbd22e16c2f2d4bcd0f71b36ceb1af1a13033)
- main tapes out 0x87bfca…#4897: 187224 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x99698b320f1b7247dcf7536dae10e6a2bae50ee1f70399a1335b01eacebb40cb)
- poster posts job 3: #4897, 1 beat, vector #0: 313468 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x29fb2ab5457a542505d05296262e0e0784e6f360e3d53f66b9685e8166518f90)
- liar claims 1, what FabX expects, for #4897: 152321 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x48e7d7ce440f3289633b502737c42d55295dee3e9fa3705651e76fc21051e873)
- watcher challenges: 187774 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xf26c4cf1e991bbeff7356c5f1d8d42c4885fd08fb35c91d560299dde3e3115f8)
- liar reveals level 3: 220726 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xacb50c994e4e63283285d7e8c01fa9d7b7707d646ae57237c15360b51e62f641)
- watcher picks node 6 at level 3: 73433 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xfdf102f9c3c9b6d052e3d7be49b7f01d12e726504f73d49116a00c5cf282888b)
- watcher proves the wrong step: 148858 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xc1849169ad0bb1622bd9d39056fbb5d7fd6ae50feb4283b8fbc4bde1a7a7f7bf)
- operator operator 0x5C88…746f claims the true output: 118109 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x95216495ff41961186c4dc4c1cf3f500c1c77cb9920ad2115f161c551bd441e0)
- operator operator 0x5C88…746f finalizes: 66164 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x17cd2b6b5bbb85991d7e4718ee1bc63ca5976ae1ea285adb46f1187b57b19816)

Result: the watcher won the game (`wrong step`), the liar's bond was slashed, and the true output `0` finalized.

## #2346 GC-094: job 4

FabX's own vector #17 (`0x0302000200`), clock cycle 4: FabX expects `00000000001`, the miner gives `10000000000`. The liar claims `00000000001` by changing 2 gates of the trace (first wrong leaf 92). Mirror: stand-in circuit #6.

- main mints 14 nand transistors: 53657 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x2d0d9cd740d3553ce8e76022e7cd70f748214e46bbbf88aaa8c08ba6c8c758a9)
- main mints 2 latch transistors: 53669 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x1c7ff35b52172ec91b8d9a7a3fbee1f361cb67b81cd765ed704cd3bff3336361)
- main tapes out 0x87bfca…#2346: 231866 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xdf41b6ef3f6607def71b9bf4857ed81d5cd46f21079bf119e44491baeb4630cb)
- poster posts job 4: #2346, 5 beats, vector #17: 358160 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xd934f81516dab3906f17439deb1c07ed86dc405de0ec3d93610c0b9cee61dab2)
- liar claims 00000000001, what FabX expects, for #2346: 172439 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x893d3cac3a009fed64e53e231037600ce0a0dd6dcf552d225fac151c152bbd4c)
- watcher challenges: 188158 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xf4899f103e7a49c601fa6e9065e91bd35cd8ef06f2453f7716566cef8a86c6dd)
- liar reveals level 7: 431303 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x25afcda69460ba1dd5f22654afe91e984b7e987e2a1d386659ebc55888c735cc)
- watcher picks node 11 at level 7: 73451 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x76350693cf00057504dc144117000ff6c363a154b68715c5cdda328fb31cf28f)
- liar reveals level 3: 104210 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xb39a0df8f4589440d5266ee43ed2c1e0e2373d9adf5bc0868b17b85eb2a45cea)
- watcher picks node 4 at level 3: 56333 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x7b9b8b80f499c7125b60dd09f6122b78576c81ea6d1f461cd8adfd06499f4f3f)
- liar wins game 3 on time: the challenger stopped playing: 70629 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xf21bc2e330475786be5f3d0371ff2cd8568527bdefebb946b70a9afd19996d48)
- watcher challenges: 188158 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x8250d5f7fedc62fbece05cf70c0117dd612eac348b6c7cc2178b8cb8e95b1016)
- liar reveals level 7: 431303 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x47a7377b40fbaf6fe7eb9b289c0a9bb1a6b1b0cf0499712862b9c16015b32464)
- watcher picks node 11 at level 7: 73451 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xae67d6241759d32c35e3a8c73048c34b6f38c2bae6a12e5f080f4a82741792e8)
- liar reveals level 3: 104210 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x8e9fe6c4eded3a8a7c716b61e9254253aaac655aefa5e6beec6c3c13287b5777)
- watcher picks node 4 at level 3: 56333 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xd4c6dfa7f11790442913c030dc2905070e05e9e24e6b9dcd6a6b853455e6091a)
- watcher proves the wrong step: 146397 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x607167ff545d6acd9b3cbcb4746097019741ec829871fe7e2bfcdcd6d3242b4e)
- operator operator 0x5C88…746f claims the true output: 138251 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xacafefdf6aaa3aa2f2192418d76cfbe916da90cfb548654eb1ab73144fd5dd16)
- operator operator 0x5C88…746f finalizes: 66164 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xdd6a685a5150e944a8e1353ddd73a4445507a9508f01527f65588c6e685df8f8)

Result: the watcher won the game (`wrong step`), the liar's bond was slashed, and the true output `10000000000` finalized.

## Funding and refunds

- main funds the poster with 0.000640 OKB: 21000 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x5f1c269dfd8d74166f7cd2882660e6f0e8eba73ab01f039c00f4467b2beece3e)
- main funds the liar with 0.003479 OKB: 21000 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x8cfffeac213c2604b82b1410d88e091e58b48ca35e5b7c6256a36e33e953f342)
- main funds the watcher with 0.010017 OKB: 21000 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x9bbb788a03f25401ad780742d395914cbbe3ea88c75de4604dbdbe3f7fbb769f)
- main funds the poster with 0.000107 OKB: 21000 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xf25e3abd8ee58881e027c780693e40abaf39c8feedc85fcdb25f961d224416a9)
- main funds the liar with 0.002171 OKB: 21000 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xff185990eb6299b26642cb29e29c898a0d2de96866c0f07531ce41b49a72a510)
- poster sends 0.000424 OKB back to the main address: 21000 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0xdf13df08abd92fbfed10c1685894a276d5352bdadc9caebc6c2e90c7967f6bd6)
- liar sends 0.002855 OKB back to the main address: 21000 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x387b983ca009b47ca0dd53a09d7b85ba2e50f1c5f9c0f4812073ff1a31dda7cf)
- watcher sends 0.010532 OKB back to the main address: 21000 gas, [tx](https://www.oklink.com/x-layer-testnet/tx/0x21b6bb5cfd19a6dd362f6a5a86bc756ba26452f943237eecb848bffbb657bc12)

<!-- fabx-on-chain:end -->

**What went wrong first in the FabX run, and the fix.** The first game on job 4 (#2346, game 3) was lost: the watcher process restarted mid-dispute and looked for its open game with one `eth_getLogs` over the whole chain. X Layer's public RPC answers at most 100 blocks per call, so the watcher never found the game, stopped playing, and the liar won it on time and kept that bond. The watcher then challenged the same claim again (game 4) and proved the wrong step. Fixed in `src/chain.js` (`queryLogs` walks a refused range in 100-block chunks; the watcher looks back only as far as a game can last), with `test/logs.test.js`. The final honest claims and finalizes came from another operator watching the contract (`0x5C88…746f`), and are recorded under its address.
