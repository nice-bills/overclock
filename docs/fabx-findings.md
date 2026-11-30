# FabX miners on X Layer, certified against FabX's own reference vectors

Read-only, off-chain, reproducible. Chain 196 at block 77244700 (2026-11-30). Nothing here was sent to any chain, and no one was contacted.

## Headline

- **7,027 miners have claimed a challenge** on FabX's miner processor `0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6` (7,154 circuits are registered as miners; the rest named no challenge, so there is no reference to certify them against).
- They fall in **1,317 groups** of byte-identical netlist per challenge. Every miner in a group behaves identically, so one certificate covers the whole group.

| Verdict | Groups | Miners | Share of miners |
|---|---:|---:|---:|
| **certified**: matches the official reference on every published vector and on the sweep | 1204 | 6,341 | 90.2% |
| **fail A**: gives a different output from FabX's expected output on a published vector | 3 | 10 | 0.1% |
| **fail B**: passes every published vector, differs from the official reference circuit on other inputs | 68 | 70 | 1.0% |
| **unsound reference**: the challenge's own reference gives one constant output, so no verdict is possible | 42 | 606 | 8.6% |
| **error**: the run did not finish | 0 | 0 | 0.0% |

600 of 1317 certificates were settled as an Overclock job on a local chain (chain 31337). The rest were replayed off-chain by the TAP-02 evaluator: for sequential miners, settling the official-vector bench is quadratic in the frames and was measured at 100 to 850 seconds per group even for the smallest, with most groups ten times larger. The evaluator itself is checked against TapeOut's live `eval`/`step` (`docs/conformance.json`), every settled certificate was re-run off-chain (`node scripts/certify-all.js validate`) and agreed, and every FAIL is re-checked live below.

Of the 71 failing groups, 71 were re-checked by a second, independent path (below) and the result is recorded in each row.

How each certified group was checked (miners, not groups, so the weight is visible):

| Evidence | Groups | Miners |
|---|---:|---:|
| every possible input, settled as an Overclock job | 567 | 4,556 |
| 4,096 pseudo-random input sequences from reset, replayed off-chain | 619 | 1,413 |
| published vectors settled as an Overclock job + a 1,023 to 32,766-beat free-running LFSR sweep; also replayed on 4,096 reset sequences with the same verdict | 6 | 259 |
| every input sequence of the challenge's length from reset, replayed off-chain | 3 | 78 |
| the first 4,096 inputs of an LFSR order, settled as an Overclock job | 9 | 35 |

A "certified" miner passed everything above and nothing more is claimed: for the groups checked on sampled sequences or a capped sweep, an input outside the sample could still differ.

What "fail" means, precisely: the miner's netlist, replayed on a published vector (A) or swept against the official reference circuit (B), produces a different output from what FabX's own data says it should. It is a claim about the circuit, not about anyone's intent. "Unsound reference": the reference circuit FabX chose for that challenge emits one constant output on every published vector, so passing it proves nothing; we say so rather than certify.

Humility notes: the verdicts rest on the vectors FabX publishes for each challenge (`https://api.fabx.tech/v1/pod/tasks/<id>/vectors`) and on our reading of the TAP-02 packing. Class B is a difference from the reference circuit on inputs FabX did not publish; it does not say FabX's verifier would reject the miner. Sequential miners are compared only over the challenge's own number of cycles from reset, because behaviour past that horizon is not part of the challenge. TapeOut's `eval`/`step` calls are free reads on mainnet and nothing was sent anywhere.

## Failing miners

There are two kinds of failure, and they should not be read as the same claim:

- **A. Fails a published vector** (3 groups, 10 miners): the miner gives a different output from FabX's own expected output on a vector FabX publishes. This is the strong claim.
- **B. Passes every published vector but differs from the official reference circuit** (68 groups, 70 miners): on inputs or input sequences FabX did not publish, the miner's output differs from the reference circuit's output (the reference is what FabX's vectors are generated from). It is a real difference from the reference, found by sweeping inputs; whether FabX's verifier would ever sample it is a separate question. Combinational miners were swept over every input where there are at most 4,096; sequential ones over input sequences of the challenge's own length from reset (exhaustive when small, otherwise 4,096 pseudo-random sequences, so a "certified" there means none of those 4,096 differed).

One row per group of identical netlists. A "group" is every miner with the same challenge and byte-identical netlist; the representative is the one whose id is shown first. "Expected / reference" and "got" are output bits of the failing cycle, bit 0 first. "Live" is TapeOut's own contract, called read-only on mainnet on the same input.

| Class | Challenge | Representative · group ids | Owner(s) | First failing input | Cycle | Expected / reference | Got | Live eval/step | Netlist group |
|---|---|---|---|---|---:|---|---|---|---|
| A | GC-013 | #4890 · 7 miners (4890, 4891, 4892, 4893, 4894, 4895, … (+1)) | 0x72404fd83e6cad26d3a4c56b93a34679e5273ecd<br>0x53a0337521d3547f9481a319a9586ca74af8b926<br>0x2efc27ffd62087c0fe1fd561606e8219be914132<br>+3 more | `0x00` (vector #0) | 0 | `1` | `0` | confirmed: 0 | `0xadb3ef01…` 1 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-4890.json) |
| A | GC-014 | #4897 · 2 miners (4897, 4898) | 0xe934f23af3b9bebb599f8e165bcf8c20198e0ed2 | `0x00` (vector #0) | 0 | `1` | `0` | confirmed: 0 | `0xadb3ef01…` 1 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-4897.json) |
| A | GC-094 | #2346 · 1 miner | 0xf28f28fbac9f00e2fb1c99ae879fba40df183f26 | `0x0302000200` (vector #17) | 4 | `00000000001` | `10000000000` | confirmed: 10000000000 | `0xd25b3900…` 16 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-2346.json) |
| B | GC-041 | #979 · 1 miner | 0x5a30e1a81cedea0fe80dd47b4fbf1ffb5ef0ce13 | `0x0100` | 0 | `000` | `100` | confirmed: miner 100 vs reference 000 | `0xddefab7e…` 51 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-979.json) |
| B | GC-041 | #1271 · 1 miner | 0xff5c331039b57700ee089091b726dc42c24e6dba | `0x4000` | 0 | `000` | `100` | confirmed: miner 100 vs reference 000 | `0x430176d0…` 69 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-1271.json) |
| B | GC-042 | #853 · 1 miner | 0x5a30e1a81cedea0fe80dd47b4fbf1ffb5ef0ce13 | `0x9b00` | 0 | `010110110` | `110010110` | confirmed: miner 110010110 vs reference 010110110 | `0xf621d5fa…` 68 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-853.json) |
| B | GC-042 | #1266 · 1 miner | 0x5a30e1a81cedea0fe80dd47b4fbf1ffb5ef0ce13 | `0x9b00` | 0 | `010110110` | `110010110` | confirmed: miner 110010110 vs reference 010110110 | `0xe1cddfce…` 88 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-1266.json) |
| B | GC-058 | #1613 · 1 miner | 0x5a30e1a81cedea0fe80dd47b4fbf1ffb5ef0ce13 | `0x6a7b0a047c201c1448066a46` | 8 | `00000` | `11100` | confirmed: miner 11100 vs reference 00000 | `0x730952ac…` 59 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-1613.json) |
| B | GC-058 | #3096 · 1 miner | 0x2d2d4e9c5d0cc3bafbc420f927f57d3db3d76c6b | `0x6e36543c647b401133471016` | 5 | `01100` | `11100` | confirmed: miner 11100 vs reference 01100 | `0xe28bcbf4…` 64 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-3096.json) |
| B | GC-059 | #1274 · 1 miner | 0x82df60f57d400549ad45ac92ecd615f1869c125c | `0x1409150c1c1508131e1b080f0e0810160e051f1f` | 17 | `1010` | `1000` | confirmed: miner 1000 vs reference 1010 | `0xee77fd2f…` 42 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-1274.json) |
| B | GC-066 | #823 · 1 miner | 0x61e6baeabaf0d6c06cc5cc4f9c2cd72f734bb343 | `0x010a030c0e020a0002060609` | 5 | `0100` | `1100` | confirmed: miner 1100 vs reference 0100 | `0x38b67cbb…` 45 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-823.json) |
| B | GC-067 | #822 · 1 miner | 0x61e6baeabaf0d6c06cc5cc4f9c2cd72f734bb343 | `0x0101030202020202020002020001` | 12 | `00010` | `00100` | confirmed: miner 00100 vs reference 00010 | `0xa7f68788…` 37 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-822.json) |
| B | GC-068 | #830 · 1 miner | 0x82df60f57d400549ad45ac92ecd615f1869c125c | `0x0202020202000202000002020000000003` | 12 | `10010` | `10000` | confirmed: miner 10000 vs reference 10010 | `0xbb5d34a3…` 44 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-830.json) |
| B | GC-069 | #859 · 1 miner | 0x159fe3ea59e6c8f1a695c7a8d586f4cac52dd7be | `0x00060301000404060404040003` | 12 | `1101` | `1100` | confirmed: miner 1100 vs reference 1101 | `0x758f4aa3…` 129 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-859.json) |
| B | GC-069 | #980 · 1 miner | 0x5a30e1a81cedea0fe80dd47b4fbf1ffb5ef0ce13 | `0x06010400040407040504050701` | 6 | `1011` | `1000` | confirmed: miner 1000 vs reference 1011 | `0x4c9a56bf…` 62 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-980.json) |
| B | GC-069 | #5566 · 1 miner | 0x091fc6539bc72d3a72c2cda75dced9dfc5686468 | `0x06020202020506040002020504` | 5 | `0010` | `0000` | confirmed: miner 0000 vs reference 0010 | `0xe8e65292…` 61 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-5566.json) |
| B | GC-069 | #6956 · 1 miner | 0xaafd54e5549d38edb97ffe70a10d404e41e53967 | `0x07030003060102020202000503` | 11 | `0010` | `0011` | confirmed: miner 0011 vs reference 0010 | `0x452e1825…` 77 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-6956.json) |
| B | GC-069 | #6957 · 1 miner | 0x3840951fa874127deb15971801cf49678ac03a3c | `0x02000202020406050305000201` | 6 | `1100` | `1110` | confirmed: miner 1110 vs reference 1100 | `0x1faf3737…` 66 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-6957.json) |
| B | GC-071 | #1822 · 1 miner | 0x1b9122f922fb77a824d8d253840cc67c38a6e12a | `0x1a1200041e2c14321e2214300c` | 10 | `00110` | `10110` | confirmed: miner 10110 vs reference 00110 | `0x19c64df9…` 41 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-1822.json) |
| B | GC-077 | #746 · 1 miner | 0xd7d170561d259c46fb533aae96e22e4c1945a83a | `0x0d09080a0a00040e0f0e090c07070c040c0a00020a08070f` | 17 | `01` | `10` | confirmed: miner 10 vs reference 01 | `0x35e05232…` 28 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-746.json) |
| B | GC-077 | #848 · 1 miner | 0x61e6baeabaf0d6c06cc5cc4f9c2cd72f734bb343 | `0x0d09080a0a00040e0f0e090c07070c040c0a00020a08070f` | 17 | `01` | `10` | confirmed: miner 10 vs reference 01 | `0x059fed0b…` 28 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-848.json) |
| B | GC-081 | #1267 · 1 miner | 0x82df60f57d400549ad45ac92ecd615f1869c125c | `0x0200` | 0 | `01000000` | `01001000` | confirmed: miner 01001000 vs reference 01000000 | `0x7295aed7…` 150 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-1267.json) |
| B | GC-081 | #3506 · 1 miner | 0x8a8e4b14b4617f2941042020001db60d90ce55c0 | `0x0100` | 0 | `10000000` | `11000000` | confirmed: miner 11000000 vs reference 10000000 | `0xda266f0e…` 296 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-3506.json) |
| B | GC-081 | #3645 · 1 miner | 0x460ae057559c3e792798176fac504ab6cc96ebbf | `0x1700` | 0 | `00010101` | `00000000` | confirmed: miner 00000000 vs reference 00010101 | `0x56e06e70…` 175 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-3645.json) |
| B | GC-081 | #5973 · 1 miner | 0x92ffbccab5c63d8715ef10c52419558ca065d75b | `0x4c00` | 0 | `00001010` | `00000010` | confirmed: miner 00000010 vs reference 00001010 | `0x2786f9b8…` 171 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-5973.json) |
| B | GC-083 | #1263 · 1 miner | 0xff5c331039b57700ee089091b726dc42c24e6dba | `0x3e00e0015f02b802` | 2 | `000111111111` | `000111110001` | confirmed: miner 000111110001 vs reference 000111111111 | `0x88448cbf…` 69 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-1263.json) |
| B | GC-083 | #5573 · 1 miner | 0x83aebacc9ecd0c2c50f4de77e2019820ce4b7ab3 | `0x8600d901b1002b01` | 3 | `000000000000` | `000111110111` | confirmed: miner 000111110111 vs reference 000000000000 | `0x5fd1fc2f…` 45 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-5573.json) |
| B | GC-085 | #827 · 1 miner | 0x5a30e1a81cedea0fe80dd47b4fbf1ffb5ef0ce13 | `0x4200ea006c01ff03` | 3 | `0001000` | `0000000` | confirmed: miner 0000000 vs reference 0001000 | `0x24f3684c…` 87 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-827.json) |
| B | GC-085 | #1327 · 1 miner | 0x312dfd2a50de9837bea3405ac79078b06017f052 | `0x4200ea006c01ff03` | 3 | `0001000` | `0000000` | confirmed: miner 0000000 vs reference 0001000 | `0x38eedeb0…` 110 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-1327.json) |
| B | GC-085 | #2362 · 1 miner | 0xcadd7dc7c4c63e413c4e5b9c20c387c45cad4f7d | `0x4200ea006c01ff03` | 2 | `1011000` | `1011100` | confirmed: miner 1011100 vs reference 1011000 | `0x1ef5d596…` 70 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-2362.json) |
| B | GC-085 | #2377 · 1 miner | 0xcadd7dc7c4c63e413c4e5b9c20c387c45cad4f7d | `0xc20388021c028500` | 2 | `1011111` | `1011011` | confirmed: miner 1011011 vs reference 1011111 | `0xb5772a81…` 85 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-2377.json) |
| B | GC-085 | #5571 · 1 miner | 0x83aebacc9ecd0c2c50f4de77e2019820ce4b7ab3 | `0x8c017a026a009501` | 3 | `0100000` | `0011110` | confirmed: miner 0011110 vs reference 0100000 | `0x321f1efb…` 81 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-5571.json) |
| B | GC-089 | #820 · 1 miner | 0x5a30e1a81cedea0fe80dd47b4fbf1ffb5ef0ce13 | `0x7622016e` | 3 | `00000001010` | `00000101010` | confirmed: miner 00000101010 vs reference 00000001010 | `0x7aa210b5…` 88 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-820.json) |
| B | GC-089 | #1264 · 1 miner | 0x561d0a6ed89231857aac39bac3ec9e0c72d2e711 | `0x7622016e` | 3 | `00000001010` | `00000101010` | confirmed: miner 00000101010 vs reference 00000001010 | `0xda1de7bb…` 79 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-1264.json) |
| B | GC-089 | #3188 · 1 miner | 0xcadd7dc7c4c63e413c4e5b9c20c387c45cad4f7d | `0x7e5a7563` | 3 | `00000001000` | `11011100001` | confirmed: miner 11011100001 vs reference 00000001000 | `0x4f609cab…` 66 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-3188.json) |
| B | GC-089 | #7001 · 1 miner | 0x3840951fa874127deb15971801cf49678ac03a3c | `0x3f7a1638` | 3 | `01001000000` | `11011000000` | confirmed: miner 11011000000 vs reference 01001000000 | `0xb7c7365b…` 65 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-7001.json) |
| B | GC-091 | #850 · 1 miner | 0x548c4cbf537f0d96a017c8928b50e2c6e331b430 | `0x3731042b2028383d` | 6 | `11100011` | `11100111` | confirmed: miner 11100111 vs reference 11100011 | `0x5d9ece4c…` 118 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-850.json) |
| B | GC-093 | #1262 · 1 miner | 0xff5c331039b57700ee089091b726dc42c24e6dba | `0xf602b2036402080028008f02` | 4 | `0101` | `0100` | confirmed: miner 0100 vs reference 0101 | `0xc3eb8718…` 21 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-1262.json) |
| B | GC-093 | #5574 · 1 miner | 0x83aebacc9ecd0c2c50f4de77e2019820ce4b7ab3 | `0x9a0368000c03b602be01ba02` | 5 | `0101` | `0100` | confirmed: miner 0100 vs reference 0101 | `0xa349cd35…` 21 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-5574.json) |
| B | GC-094 | #617 · 2 miners (617, 2180) | 0x79e2a629ad77a45b824cd9c3fd5afde9696601ce<br>0x42b342a13a4e517a3b55bc835dfa913c1bd45c67 | `0x0001020200` | 4 | `00000000000` | `00000000001` | confirmed: miner 00000000001 vs reference 00000000000 | `0x796d2aa1…` 23 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-617.json) |
| B | GC-094 | #2794 · 1 miner | 0x62ae0b5812db2a5bd1bd54428a699ec3f7271317 | `0x0002020200` | 4 | `00000000000` | `00000000001` | confirmed: miner 00000000001 vs reference 00000000000 | `0x271690cf…` 24 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-2794.json) |
| B | GC-094 | #5576 · 1 miner | 0x83aebacc9ecd0c2c50f4de77e2019820ce4b7ab3 | `0x0002000200` | 4 | `00000000001` | `10000000000` | confirmed: miner 10000000000 vs reference 00000000001 | `0x37c8ef52…` 23 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-5576.json) |
| B | GC-094 | #6032 · 1 miner | 0x7b653fe7bc46e8a199a25f2227dbcab1954b4150 | `0x0001020200` | 4 | `00000000000` | `00000000001` | confirmed: miner 00000000001 vs reference 00000000000 | `0x6320b4cc…` 23 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-6032.json) |
| B | GC-094 | #6965 · 1 miner | 0x3840951fa874127deb15971801cf49678ac03a3c | `0x0002000200` | 4 | `00000000001` | `10000000000` | confirmed: miner 10000000000 vs reference 00000000001 | `0x1b784a25…` 24 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-6965.json) |
| B | GC-095 | #2783 · 1 miner | 0x7bbc0a984a26a10e1bb5d4d106c27bc1cd45ee16 | `0x2e2c56147c2a0f` | 5 | `0100000001` | `0100000000` | confirmed: miner 0100000000 vs reference 0100000001 | `0xaf7d057d…` 36 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-2783.json) |
| B | GC-095 | #5575 · 1 miner | 0x83aebacc9ecd0c2c50f4de77e2019820ce4b7ab3 | `0x2e2c56147c2a0f` | 5 | `0100000001` | `0100000000` | confirmed: miner 0100000000 vs reference 0100000001 | `0x4b743578…` 35 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-5575.json) |
| B | GC-096 | #743 · 1 miner | 0xbbdeaebbc93b51d467d523f2458ba0226b91ed46 | `0x2b01ad003a00b0001e012401b8012a00` | 7 | `0010` | `0001` | confirmed: miner 0001 vs reference 0010 | `0x9d98d4b5…` 54 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-743.json) |
| B | GC-096 | #1326 · 1 miner | 0x82df60f57d400549ad45ac92ecd615f1869c125c | `0x2b01ad003a00b0001e012401b8012a00` | 7 | `0010` | `0001` | confirmed: miner 0001 vs reference 0010 | `0x34aa5895…` 41 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-1326.json) |
| B | GC-096 | #2239 · 1 miner | 0x931ea20d38ea9dc81cf1a459ee0db72406b98f80 | `0xa10161018b00410066019c01fe007301` | 7 | `0001` | `1000` | confirmed: miner 1000 vs reference 0001 | `0xcfb0602d…` 62 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-2239.json) |
| B | GC-096 | #5570 · 1 miner | 0x83aebacc9ecd0c2c50f4de77e2019820ce4b7ab3 | `0x98007500aa007800fa01a60112014a01` | 7 | `0001` | `1100` | confirmed: miner 1100 vs reference 0001 | `0x8e44a76f…` 34 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-5570.json) |
| B | GC-097 | #857 · 1 miner | 0xd6b7687f0397c885f71b488fb1ba597f3c468c17 | `0x35030622160e23` | 5 | `0110101` | `0010101` | confirmed: miner 0010101 vs reference 0110101 | `0x1155e3a0…` 179 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-857.json) |
| B | GC-097 | #1275 · 1 miner | 0x82df60f57d400549ad45ac92ecd615f1869c125c | `0x35030622160e23` | 5 | `0110101` | `0010101` | confirmed: miner 0010101 vs reference 0110101 | `0xf8593854…` 166 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-1275.json) |
| B | GC-099 | #2787 · 2 miners (2787, 3187) | 0xcadd7dc7c4c63e413c4e5b9c20c387c45cad4f7d | `0xe6068a17d30c` | 1 | `00000000` | `10001000` | confirmed: miner 10001000 vs reference 00000000 | `0x1ab43897…` 91 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-2787.json) |
| B | GC-099 | #819 · 1 miner | 0x312dfd2a50de9837bea3405ac79078b06017f052 | `0x5f1702022701` | 2 | `10001000` | `00000000` | confirmed: miner 00000000 vs reference 10001000 | `0x286459d3…` 107 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-819.json) |
| B | GC-099 | #2238 · 1 miner | 0x79e2a629ad77a45b824cd9c3fd5afde9696601ce | `0x22034a1a0913` | 2 | `10001000` | `00000000` | confirmed: miner 00000000 vs reference 10001000 | `0xcc35cff5…` 161 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-2238.json) |
| B | GC-099 | #2782 · 1 miner | 0xd74807f97b2e8a6f04f614d37da18c6c07497ba8 | `0x3016f913de02` | 2 | `00000000` | `10000000` | confirmed: miner 10000000 vs reference 00000000 | `0x1835867d…` 71 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-2782.json) |
| B | GC-099 | #2921 · 1 miner | 0x4e9cf52205830405c2f932ec27ee9f80bb49b1b1 | `0x5f1702022701` | 2 | `10001000` | `00000000` | confirmed: miner 00000000 vs reference 10001000 | `0xbb85e602…` 98 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-2921.json) |
| B | GC-099 | #2963 · 1 miner | 0x4bceaec0a2ce0ce6d939c15f96e0119354a83d1a | `0x5f1702022701` | 2 | `10001000` | `00000000` | confirmed: miner 00000000 vs reference 10001000 | `0x23483cfc…` 98 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-2963.json) |
| B | GC-099 | #3191 · 1 miner | 0xcadd7dc7c4c63e413c4e5b9c20c387c45cad4f7d | `0xe6068a17d30c` | 1 | `00000000` | `00011110` | confirmed: miner 00011110 vs reference 00000000 | `0xf862e43a…` 108 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-3191.json) |
| B | GC-099 | #3224 · 1 miner | 0xcadd7dc7c4c63e413c4e5b9c20c387c45cad4f7d | `0xe6068a17d30c` | 1 | `00000000` | `00011110` | confirmed: miner 00011110 vs reference 00000000 | `0x2a5fb9bf…` 116 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-3224.json) |
| B | GC-099 | #3257 · 1 miner | 0xcadd7dc7c4c63e413c4e5b9c20c387c45cad4f7d | `0xe6068a17d30c` | 1 | `00000000` | `00011110` | confirmed: miner 00011110 vs reference 00000000 | `0xe43a4a11…` 122 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-3257.json) |
| B | GC-099 | #3354 · 1 miner | 0xcadd7dc7c4c63e413c4e5b9c20c387c45cad4f7d | `0x5f1702022701` | 2 | `10001000` | `00000000` | confirmed: miner 00000000 vs reference 10001000 | `0xf91b035d…` 68 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-3354.json) |
| B | GC-099 | #3468 · 1 miner | 0xa53553adbb0f200298bd0cffc748c952da8a61df | `0x0e01f20cd907` | 2 | `00000000` | `01000100` | confirmed: miner 01000100 vs reference 00000000 | `0x893df24d…` 68 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-3468.json) |
| B | GC-099 | #3482 · 1 miner | 0x82df60f57d400549ad45ac92ecd615f1869c125c | `0xe6068a17d30c` | 2 | `00000000` | `10000000` | confirmed: miner 10000000 vs reference 00000000 | `0x8eb56680…` 117 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-3482.json) |
| B | GC-099 | #3587 · 1 miner | 0x82df60f57d400549ad45ac92ecd615f1869c125c | `0x0913f61ea613` | 2 | `00000000` | `00101010` | confirmed: miner 00101010 vs reference 00000000 | `0x169e8416…` 97 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-3587.json) |
| B | GC-099 | #5569 · 1 miner | 0x83aebacc9ecd0c2c50f4de77e2019820ce4b7ab3 | `0x5f1702022701` | 2 | `10001000` | `00000000` | confirmed: miner 00000000 vs reference 10001000 | `0x9e717a11…` 73 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-5569.json) |
| B | GC-099 | #6634 · 1 miner | 0x072ac081e13492b25b9567c05b25ebe0e68d2589 | `0x3a05cf13e912` | 2 | `00000000` | `00011110` | confirmed: miner 00011110 vs reference 00000000 | `0x11bc46cd…` 368 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-6634.json) |
| B | GC-099 | #6951 · 1 miner | 0x61e6baeabaf0d6c06cc5cc4f9c2cd72f734bb343 | `0x22034a1a0913` | 2 | `10001000` | `00000000` | confirmed: miner 00000000 vs reference 10001000 | `0xd8bd34f6…` 102 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-6951.json) |
| B | GC-099 | #6952 · 1 miner | 0x561d0a6ed89231857aac39bac3ec9e0c72d2e711 | `0x22034a1a0913` | 2 | `10001000` | `00000000` | confirmed: miner 00000000 vs reference 10001000 | `0xe100cd4d…` 99 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-6952.json) |
| B | GC-099 | #6953 · 1 miner | 0x16b2b69641a510c19b5bd4135eb65afe4acb29cd | `0x02154614b210` | 2 | `00000000` | `10001000` | confirmed: miner 10001000 vs reference 00000000 | `0x704fe297…` 216 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-6953.json) |
| B | GC-099 | #6954 · 1 miner | 0x5d476287f8119e40f139913c62dd0321c3a420e6 | `0x02154614b210` | 2 | `00000000` | `10001000` | confirmed: miner 10001000 vs reference 00000000 | `0xdf65892e…` 216 gates [cert](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-6954.json) |

## Unsound references

The official reference for these challenges outputs a constant, so no miner can fail them and none can be certified by them.

| Challenge | Groups | Miners |
|---|---:|---:|
| GC-030 | 8 | 40 |
| GC-098 | 34 | 566 |

## Second path for every FAIL

For each failing group the first failing official vector was replayed on X Layer mainnet by TapeOut's processor itself (`eval(id, input)` when the miner has no state, `step(id, state, frame)` cycle by cycle from the zero state otherwise), as a plain read-only `eth_call`. A FAIL is only listed as confirmed when the contract's own output differs from the official expected output. The raw results are in `docs/fabx-crosscheck.json`.

- confirmed-fail: 71

On every confirmed group the live contract and our evaluator agree (same output bits for class A, same first differing cycle for class B).

## Largest netlist groups

Miners with the same challenge and byte-identical netlist (`keccak256` of the netlist, shown in full in `docs/fabx-miners.json`):

| Challenge | Miners | Gates | Netlist hash | Verdict |
|---|---:|---:|---|---|
| GC-048 | 1534 | 20 | `0x41ffe37e…` | certified |
| GC-031 | 432 | 66 | `0x404d0f14…` | certified |
| GC-001 | 299 | 3 | `0xada89efb…` | certified |
| GC-098 | 226 | 50 | `0x79ea0600…` | unsound-reference |
| GC-098 | 212 | 463 | `0xaea4d6ce…` | unsound-reference |
| GC-002 | 171 | 3 | `0xc738359c…` | certified |
| GC-027 | 155 | 3 | `0xde036cec…` | certified |
| GC-086 | 140 | 162 | `0x0c9ac1aa…` | certified |
| GC-100 | 136 | 84 | `0x43285d03…` | certified |
| GC-031 | 119 | 72 | `0x93176d06…` | certified |
| GC-081 | 110 | 248 | `0x7befa3ac…` | certified |
| GC-027 | 100 | 1 | `0xb55a4602…` | certified |

Across all 1317 groups the median group has 1 miner and 1075 groups are a single miner.

## Reproduce

Needs Node 20+, `npm ci`, and `node scripts/compile.js` once. Everything reads X Layer through `https://rpc.xlayer.tech` and FabX's public API; nothing is sent.

```sh
# 1. enumerate every miner (PodMining.minerKey -> getMiner for each circuit id, Multicall3 batches); writes docs/fabx-miners.json
node scripts/certify-all.js enumerate
# 2. certify each (challenge, netlist) group off-chain; resumable, caches under cache/fabx/
node scripts/certify-all.js run --workers 3
node scripts/certify-all.js status
# 3. one miner, by hand: its whole group, off-chain, written to docs/certificates/ (add --force to redo it)
node scripts/certify-all.js run --force --only <id>
# the original single-miner CLI settles the bench as an Overclock job on a local chain, which takes hours for a sequential miner
node scripts/certify.js --id <id> --dry-run
# 4. the second path and this report
node scripts/fabx-findings.js
```

Or through the MCP server, with any circuit id above:

```json
{ "tool": "certify", "arguments": { "processor": "0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6", "id": <id> } }
{ "tool": "get_certificate", "arguments": { "processor": "0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6", "id": <id> } }
```

A single FAIL by hand, with no Overclock code at all (replace the id and the input from the table):

```sh
cast call 0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6 "eval(uint256,bytes)(bytes)" <id> <input> --rpc-url https://rpc.xlayer.tech
cast call 0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6 "step(uint256,bytes,bytes)(bytes,bytes)" <id> <state> <frame> --rpc-url https://rpc.xlayer.tech
```

## How the enumeration works

1. FabX's miner processor is `FAB-Genisis` `0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6` (PodMining multiplier 6). The older `0x0058…390A` holds 33 circuits and no claims.
2. For every circuit id below `nextId()`: `PodMining.minerKey(processor, id)`, then `getMiner(key)` (`0x4F6A…8265`). A miner has *claimed* a challenge when `taskId > 0`.
3. Circuits are grouped by `(taskId, keccak256(netlist))`. `docs/fabx-miners.json` lists every group, its ids and its status counts.
4. Per processor: 0x87bfca… 7178 circuits, 7154 registered, 7027 claimed, 1317 groups; 0x00586a… 33 circuits, 0 registered, 0 claimed, 0 groups.
