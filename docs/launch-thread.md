# Launch posts and YouTube copy

> **DRAFTS ONLY. Nothing here has been posted or uploaded.** You post them, after the video is on YouTube. Swap `<VIDEO>` for the YouTube link.

Every claim here is checkable: addresses in [deployments/196.json](../deployments/196.json), FabX numbers in [fabx-findings.md](fabx-findings.md), the 1,317 verdicts in [certificates-on-chain.196.json](certificates-on-chain.196.json) (and on-chain as `Attested` events), gas in [mainnet-run.md](mainnet-run.md), the 777,777 catch in [testnet-run.md](testnet-run.md).

## YouTube

**Title (57 characters):**

```
80 "verified" chips on X Layer are wrong. We caught them.
```

Backup (48): `Your AI agent can now run any circuit on X Layer`

Why the chip title leads: Tuan Le's rule 2, don't lead with the product, or people file it as an ad. The agent is the payoff, not the hook.

**Thumbnail:** [docs/media/thumbnail.png](media/thumbnail.png) (1280×720).

**Description:**

```
FabX marks a miner chip "verified" after a few test vectors. We checked all 7,027 FabX miners on X Layer against FabX's own reference: 80 marked verified don't match it. Miner #4890 answers 0 to every input.

Nobody caught them because the chain can't run big machines: 1,071 of the 1,864 machines on X Layer can't run 1,000 beats in one block. So people just trust whoever posts the answer.

Overclock fixes that. Anyone runs the machine off-chain and posts the answer with a bond. Honest answers cost two transactions (182,000 gas, where running it directly would need 441,000,000). If someone lies, anyone can narrow the dispute down to one gate, the contract re-checks that gate, and the liar loses its bond.

And your AI agent (Claude, Claude Code, Cursor, ChatGPT, Codex, any MCP client) can do all of it: connect with one URL, https://overclock-mcp-mainnet.onrender.com/mcp (free testnet: https://overclock-mcp-testnet.onrender.com/mcp).

Proof, on chain:
• Overclock v2 on X Layer mainnet: https://www.oklink.com/x-layer/address/0xDC23dc7FE5C9756d604BFE6A03bCdE69Bd1922b5
• Certificates registry, 1,317 FabX verdicts filed: https://www.oklink.com/x-layer/address/0x42861bC46Fa0FD28C551f13027B29038267be276
• v1 ran 3 jobs on mainnet and caught a cheat in each
• On testnet, a liar hid one wrong step in 1,644,000 and was caught at step 777,777

0:00 A "verified" chip that's wrong, and why nobody caught it
0:16 Overclock: run it off-chain with a bond, from a phone
0:47 Catch a liar, down to one gate (X Layer testnet)
1:20 Proof on X Layer mainnet
1:58 How it's different, and what's next
2:18 Check your miner, connect your AI agent

Try it: https://overclock-board.onrender.com
Connect your agent (MCP): https://overclock-mcp-mainnet.onrender.com/mcp
Code (MIT): https://github.com/nice-bills/overclock

Built for X Layer × TapeOut.
```

**Short description (if you want less):**

```
80 FabX miner chips on X Layer are marked "verified" but are wrong. Nobody caught them because the chain can't run machines that big.

Overclock runs any TapeOut circuit off-chain with a bond. If someone lies, anyone can narrow it to one gate and the chain checks just that gate. Your AI agent can do it all over MCP.

Try it: https://overclock-board.onrender.com
Connect your agent: https://overclock-mcp-mainnet.onrender.com/mcp
Code: https://github.com/nice-bills/overclock

Built for X Layer × TapeOut.
```

**Tags:** X Layer, TapeOut, FabX, OKX, fraud proof, optimistic execution, MCP, onchain circuits

## One standalone post

```
80 chips on X Layer are stamped "verified".

They're wrong. Miner #4890 answers 0 to every input.

We checked all 7,027 FabX miners. Now your AI agent can check yours: paste one URL into Claude, Cursor or Codex.

https://overclock-board.onrender.com

<VIDEO>
```

## Thread (6 posts)

**1 · Stop**
```
80 chips on X Layer are stamped "verified".

They're wrong.

Here's how we caught them, and how your AI agent can catch the next one 🧵

<VIDEO>
```

**2 · Stay**
```
Why nobody noticed: the chain can't run big machines.

1,071 of the 1,864 machines on X Layer can't run 1,000 beats in one block.

So when someone posts a result, you just trust them.
```

**3 · Feel**
```
Overclock fixes that.

Anyone runs the machine off-chain and posts the answer with a bond. Honest: 2 transactions, 182K gas (running it directly: 441M, over two blocks).

Lie, and anyone can narrow millions of steps to 1 gate. The contract checks it. The liar loses its bond.
```

**4 · Finish**
```
It's live on X Layer mainnet:
Overclock v2: 0xDC23dc7FE5C9756d604BFE6A03bCdE69Bd1922b5

v1 ran 3 mainnet jobs and caught a cheat in every one.

On testnet a liar hid one wrong step in 1,644,000. Caught at step 777,777, and slashed.
```

**5 · Finish**
```
We checked all 7,027 FabX miners against FabX's own reference.

80 marked verified don't match. 10 fail a test vector FabX itself publishes.

All 1,317 verdicts are filed in an open registry on X Layer mainnet. Any wallet or contract can read one in a single call.
```

**6 · Send**
```
Your AI agent can do all of this. Claude, Cursor, Codex: paste one URL (free on testnet):
https://overclock-mcp-testnet.onrender.com/mcp

Then ask it "is my miner correct?"

Or paste your wallet here:
https://overclock-board.onrender.com

Code: https://github.com/nice-bills/overclock
```

## Lengths

<!-- lengths:start (node scripts/film/post-lengths.mjs) -->
| Post | Characters as X counts them | Fits 280 |
|---|---|---|
| Standalone | 261 | ok |
| Thread 1 (Stop) | 160 | ok |
| Thread 2 (Stay) | 183 | ok |
| Thread 3 (Feel) | 275 | ok |
| Thread 4 (Finish) | 231 | ok |
| Thread 5 (Finish) | 264 | ok |
| Thread 6 (Send) | 232 | ok |
<!-- lengths:end -->
