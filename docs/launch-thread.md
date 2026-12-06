# Launch posts and YouTube copy

> **DRAFTS ONLY. Nothing here has been posted or uploaded.** You post them, after the video is on YouTube. Swap `<VIDEO>` for the YouTube link.

Every claim here is checkable: addresses in [deployments/196.json](../deployments/196.json), FabX numbers in [fabx-findings.md](fabx-findings.md), the 1,317 verdicts in [certificates-on-chain.196.json](certificates-on-chain.196.json) (and on-chain as `Attested` events), gas in [mainnet-run.md](mainnet-run.md), the 777,777 catch in [testnet-run.md](testnet-run.md).

## YouTube

**Title (48 characters):**

```
Your AI agent can now run any circuit on X Layer
```

Backup (57): `80 "verified" chips on X Layer are wrong. We caught them.`

**Thumbnail:** [docs/media/thumbnail.png](media/thumbnail.png) (1280×720).

**Description:**

```
Your AI agent (Claude, Claude Code, Cursor, ChatGPT, Codex, any MCP client) can now run TapeOut circuits on X Layer that are far too big for one block: post jobs, catch cheats, and check chips. Connect with one URL: https://overclock-mcp-mainnet.onrender.com/mcp (free testnet: https://overclock-mcp-testnet.onrender.com/mcp).

Why it matters: FabX marks a miner chip "verified" after a few test vectors. We checked all 7,027 FabX miners on X Layer against FabX's own reference: 80 marked verified don't match it. Miner #4890 answers 0 to every input.

Nobody caught them because the chain can't run big machines: 1,071 of the 1,864 machines on X Layer can't run 1,000 beats in one block. So people just trust whoever posts the answer.

Overclock fixes that. Anyone runs the machine off-chain and posts the answer with a bond. Honest answers cost two transactions (182,000 gas, where running it directly would need 441,000,000). If someone lies, anyone can narrow the dispute down to one gate, the contract re-checks that gate, and the liar loses its bond.

Proof, on chain:
• Overclock v2 on X Layer mainnet: https://www.oklink.com/x-layer/address/0xDC23dc7FE5C9756d604BFE6A03bCdE69Bd1922b5
• Certificates registry, 1,317 FabX verdicts filed: https://www.oklink.com/x-layer/address/0x42861bC46Fa0FD28C551f13027B29038267be276
• v1 ran 3 jobs on mainnet and caught a cheat in each
• On testnet, a liar hid one wrong step in 1,644,000 and was caught at step 777,777

0:00 Connect your AI agent
0:13 A "verified" chip that's wrong
0:24 Why nobody caught it
0:29 Overclock: run it off-chain, with a bond
0:38 A job from a phone (X Layer testnet)
1:00 Catch a liar, down to one gate (X Layer testnet)
1:33 Proof on X Layer mainnet
2:11 Check your miner, connect your agent

Try it: https://overclock-board.onrender.com
Connect your agent (MCP): https://overclock-mcp-mainnet.onrender.com/mcp
Code (MIT): https://github.com/nice-bills/overclock

Built for X Layer × TapeOut.
```

**Tags:** X Layer, TapeOut, FabX, OKX, fraud proof, optimistic execution, MCP, onchain circuits

## One standalone post

```
Your AI agent can now run any circuit on X Layer.

Claude, Claude Code, Cursor, Codex: paste one URL and it posts jobs, catches cheats and checks chips.

First catch: 80 FabX miners marked "verified" are wrong.

https://overclock-board.onrender.com

<VIDEO>
```

## Thread (6 posts)

**1 · Hook**
```
Your AI agent can now run any circuit on X Layer. Even ones too big for a block.

Claude, Claude Code, Cursor, Codex: one URL and it can post jobs, catch cheats and check chips.

Here's what it found first 🧵

<VIDEO>
```

**2 · Problem**
```
First catch: 80 FabX chips on X Layer stamped "verified" are wrong.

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
Connect your agent (free on testnet):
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
| Standalone | 260 | ok |
| Thread 1 (Hook) | 233 | ok |
| Thread 2 (Problem) | 252 | ok |
| Thread 3 (Payoff) | 275 | ok |
| Thread 4 (Proof) | 231 | ok |
| Thread 5 (Proof) | 264 | ok |
| Thread 6 (Call to action) | 180 | ok |
<!-- lengths:end -->
