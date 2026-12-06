# Launch posts and YouTube copy

> **DRAFTS ONLY. Nothing here has been posted or uploaded.** You post them, after the video is on YouTube. Swap `<VIDEO>` for the YouTube link.

Every claim here is checkable: addresses in [deployments/196.json](../deployments/196.json), FabX numbers in [fabx-findings.md](fabx-findings.md), the 1,317 verdicts in [certificates-on-chain.196.json](certificates-on-chain.196.json) (and on-chain as `Attested` events), gas in [mainnet-run.md](mainnet-run.md), the 777,777 catch in [testnet-run.md](testnet-run.md).

## YouTube

**Title (58 characters):**

```
80 "verified" chips on X Layer are wrong. We caught them.
```

Backup (55): `Don't trust a big on-chain result. Check one gate.`

**Thumbnail:** [docs/media/thumbnail.png](media/thumbnail.png) (1280×720).

**Description:**

```
FabX marks a miner chip "verified" after a few test vectors. We checked all 7,027 FabX miners on X Layer against FabX's own reference: 80 marked verified don't match it. Miner #4890 answers 0 to every input.

Nobody caught them because the chain can't run big machines: 1,071 of the 1,864 machines on X Layer can't run 1,000 beats in one block. So people just trust whoever posts the answer.

Overclock fixes that. Anyone runs the machine off-chain and posts the answer with a bond. Honest answers cost two transactions (182,000 gas, where running it directly would need 441,000,000). If someone lies, anyone can narrow the dispute down to one gate, the contract re-checks that gate, and the liar loses its bond.

Proof, on chain:
• Overclock v2 on X Layer mainnet: https://www.oklink.com/x-layer/address/0xDC23dc7FE5C9756d604BFE6A03bCdE69Bd1922b5
• Certificates registry, 1,317 FabX verdicts filed: https://www.oklink.com/x-layer/address/0x42861bC46Fa0FD28C551f13027B29038267be276
• v1 ran 3 jobs on mainnet and caught a cheat in each
• On testnet, a liar hid one wrong step in 1,644,000 and was caught at step 777,777

0:00 A "verified" chip that's wrong
0:07 Why nobody caught it
0:19 Overclock: run it off-chain, with a bond
0:28 A job from a phone (X Layer testnet)
0:50 Catch a liar, down to one gate (X Layer testnet)
1:23 Proof on X Layer mainnet
2:07 Check your miner, try it

Try it: https://overclock-board.onrender.com
For AI agents (MCP server): https://overclock-mcp-mainnet.onrender.com/mcp
Code (MIT): https://github.com/nice-bills/overclock

Built for X Layer × TapeOut.
```

**Tags:** X Layer, TapeOut, FabX, OKX, fraud proof, optimistic execution, MCP, onchain circuits

## One standalone post

```
80 chips on X Layer are marked "verified".

They're wrong. Miner #4890 answers 0 to every input.

We checked all 7,027 FabX miners and filed every verdict on X Layer mainnet: 1,317 of them.

Check yours: https://overclock-board.onrender.com

<VIDEO>
```

## Thread (6 posts)

**1 · Hook**
```
80 chips on X Layer are stamped "verified".

They're wrong.

Here's how we caught them, and how anyone can catch the next one by checking a single gate 🧵

<VIDEO>
```

**2 · Problem**
```
Why nobody noticed: the chain can't run big machines.

1,071 of the 1,864 machines on X Layer can't run 1,000 beats in one block.

So when someone posts a result, you just trust them.
```

**3 · Payoff**
```
Overclock fixes that.

Anyone runs the machine off-chain and posts the answer with a bond. Honest: 2 transactions, 182K gas (running it directly: 441M, over two blocks).

Lie, and anyone can narrow millions of steps to 1 gate. The contract checks it. The liar loses its bond.
```

**4 · Proof**
```
It's live on X Layer mainnet:
Overclock v2: 0xDC23dc7FE5C9756d604BFE6A03bCdE69Bd1922b5

v1 ran 3 mainnet jobs and caught a cheat in every one.

On testnet a liar hid one wrong step in 1,644,000. Caught at step 777,777, and slashed.
```

**5 · Proof**
```
We checked all 7,027 FabX miners against FabX's own reference.

80 marked verified don't match. 10 fail a test vector FabX itself publishes.

All 1,317 verdicts are filed in an open registry on X Layer mainnet. Any wallet or contract can read one in a single call.
```

**6 · Call to action**
```
Own a FabX miner? Paste your wallet and see its verdict:
https://overclock-board.onrender.com

Use AI? Add the MCP server and ask "is my miner correct?":
https://overclock-mcp-mainnet.onrender.com/mcp

Code: https://github.com/nice-bills/overclock
```

## Lengths

<!-- lengths:start (node scripts/film/post-lengths.mjs) -->
| Post | Characters as X counts them | Fits 280 |
|---|---|---|
| Standalone | 252 | ok |
| Thread 1 (Hook) | 179 | ok |
| Thread 2 (Problem) | 183 | ok |
| Thread 3 (Payoff) | 275 | ok |
| Thread 4 (Proof) | 231 | ok |
| Thread 5 (Proof) | 264 | ok |
| Thread 6 (Call to action) | 195 | ok |
<!-- lengths:end -->
