# Overclock demo video: script and shot list

**Length: 2:45** (15 s spare under the 3-minute limit). About 340 spoken words at a calm pace. The first 20 seconds give the problem and the payoff; the rest proves it, live.

Replaces the earlier v1 film script. [film-script.md](film-script.md) and [film-plan.md](film-plan.md) are older drafts; use this one.

## Rules for recording

- **Say only what is true on the day.** Overclock v2 is on X Layer mainnet; jobs posted from the phone and "Catch a cheat" run on X Layer **testnet** (free test OKB, a 2-minute window). Mainnet's window is 1 hour, too long for a video. Say "testnet" out loud whenever it is on screen.
- Before recording, check the mainnet certificate count on OKLink and replace the number in shot 9 if it differs. <!-- VERIFY count -->
- Burn a caption onto every number; many judges watch muted. English captions, with a 简体中文 subtitle track.
- Phone shots: screen recording at 1080×2340, notifications off. Desktop shots: 1920×1080, browser zoom 125%.

## Script

| # | Time | On screen | Spoken line |
|---|---|---|---|
| 1 | 0:00–0:07 | The Floor (`/#floor`): a grid of hundreds of cells. Caption: **1,071 machines on X Layer a block can't run** | "These machines on X Layer are too big for the chain to run. A thousand and seventy-one of them." |
| 2 | 0:07–0:14 | Caption over the 8×8 Life board: **441,000,000 gas. A block holds 210,000,000.** | "Running one directly takes two blocks of gas, so nobody can trust a big result on-chain." |
| 3 | 0:14–0:20 | Caption: **Overclock: 182,000 gas. One wrong gate is enough to prove a lie.** | "Overclock runs it off-chain in two transactions. If anyone lies, one gate on-chain proves it." |
| 4 | 0:20–0:45 | **Phone.** `overclock-board.onrender.com/#run`. Tap Connect, choose MetaMask, pick the Game of Life with a glider, tap Post. MetaMask opens with the fee; approve. Back in the browser. | "Here it is on a phone. I pick a machine, a Game of Life board, and post it as a job. MetaMask shows the fee, a ten-thousandth of an OKB. One tap. This is X Layer testnet, so the window is short." |
| 5 | 0:45–1:05 | **Phone.** The job tracker: *posted → claimed → challenge window counting down → final*. The page re-runs the result itself and shows a green check. Speed the wait up 8×, with a clock in the corner. | "An operator picks it up and claims the result with a bond. For the challenge window, anyone can re-run it and object. Nobody does, so it's final. My phone re-ran it too, and the board matches." |
| 6 | 1:05–1:35 | **Desktop.** `/#run`, "Catch a cheat" (testnet). Tap "Post it with a lying operator". The page shows the claimed board next to the correct one, one cell red. Tap Challenge. The dispute ladder narrows, 16 options a round, down to one NAND gate. The card turns to **Caught** ("Liar's bond slashed: half to you, half to treasury"). | "Now the case that matters. This operator lies about a single cell. My browser spots it and challenges. Each round, the liar reveals sixteen pieces of its work and I pick the one that's wrong. A few rounds take the whole run down to one gate. The contract checks that gate. The liar loses its bond; half of it is mine." |
| 7 | 1:35–1:50 | OKLink: the Overclock v2 contract on **X Layer mainnet**, `0xDC23…22b5`. Hover on the contract creation tx and its block. Then `deployments/196.json` in the repo: 1 h window, 5 min moves, 0.01 OKB bond. | "The same contract is live on X Layer mainnet. On mainnet the challenge window is an hour and every dispute move has a five-minute deadline. Its source is in the repository." |
| 8 | 1:50–2:00 | OKLink: v1 mainnet job 0's `resolveLeaf` transaction, gas 347,509, and the bond transfer. Caption: **v1, mainnet: 3 jobs, 3 cheats caught** | "And it has worked on mainnet before: the first version ran three jobs there and caught a cheat in every one." |
| 9 | 2:00–2:20 | `/#certs`, then miner **#4890**'s certificate: GC-013, *verified by FabX*, verdict **failed**, failing input `0x00`, expected 1, got 0. Tap "On-chain record": OKLink shows the record in the mainnet registry `0x4286…e276`. Caption: **7,027 miners checked · 80 marked verified don't match FabX's reference · 1,317 verdicts on mainnet** | "The same engine checks FabX miners. FabX calls a miner verified after a few test vectors. We checked all seven thousand: eighty verified miners don't match FabX's own reference. This one always outputs zero. Every verdict is filed on X Layer mainnet." |
| 10 | 2:20–2:35 | Claude (claude.ai, Overclock connector `overclock-mcp-mainnet.onrender.com/mcp`). Type: *"Is FabX miner 2346 correct?"* The agent calls `certify` and answers: fails official vector 17 at cycle 4. | "Agents can use it too. I ask Claude if a miner is correct. It calls Overclock and gets the exact vector that fails. No keys: to spend, it sends me a wallet link." |
| 11 | 2:35–2:45 | End card: **Overclock**. *Run what the chain can't. Prove any wrong gate.* `overclock-board.onrender.com` · `github.com/nice-bills/overclock` · v2 on X Layer mainnet `0xDC23…22b5`. Logos: X Layer, TapeOut, FabX. | "Overclock. Run what the chain can't, and trust the result. Live on X Layer." |

## Shot checklist

| Shot | Where | Notes |
|---|---|---|
| 1 | `/#floor`, desktop | Let the grid settle before recording; slow zoom in |
| 2–3 | `/#replay`, desktop | Board animation behind the captions |
| 4–5 | `/#run`, phone with MetaMask and a little test OKB | Faucet: https://www.okx.com/xlayer/faucet. Check the page says X Layer Testnet before tapping Post |
| 6 | `/#run` "Catch a cheat", desktop | Needs the lying-demo operator running (today only on the laptop: [whats-left.md](whats-left.md) item 8). Hold the red cell for 2 s; no music under the one-gate moment |
| 7 | https://www.oklink.com/x-layer/address/0xDC23dc7FE5C9756d604BFE6A03bCdE69Bd1922b5 | Show "Contract creation" and the block number 77,725,119 |
| 8 | https://www.oklink.com/x-layer/tx/0xa4fbe532791e6220310618304ce7f4f908a80411a887986984e0c7819a2a0bff | Circle 347,509 and the internal transfer |
| 9 | `/#certs` then the #4890 card | Needs the site built with the mainnet registry; otherwise the record link opens testnet, so say "testnet" |
| 10 | claude.ai with the Overclock connector | Read-only, no wallet. Record one real prompt and answer, no edits |
| 11 | Static card | Sponsor logos from each sponsor's official brand files |

## YouTube

**Title (61 characters):** Overclock: run TapeOut circuits too big for X Layer, and trust them

**Description:**

```
Some TapeOut circuits are too big to run in one X Layer block, so nobody can trust a big result on-chain. Overclock runs them off-chain with a bond, and if anyone lies, one gate checked on-chain proves it and the liar loses its bond.

Live on X Layer mainnet:
Overclock v2: https://www.oklink.com/x-layer/address/0xDC23dc7FE5C9756d604BFE6A03bCdE69Bd1922b5
Certificates registry: https://www.oklink.com/x-layer/address/0x42861bC46Fa0FD28C551f13027B29038267be276

0:00 The problem: machines the chain can't run
0:20 Running a job from a phone (X Layer testnet)
0:45 The job tracker
1:05 Catch a cheat: the liar slashed (testnet)
1:35 The contract on X Layer mainnet
2:00 FabX miners marked verified that fail
2:20 An AI agent asks Overclock
2:35 Links

Try it: https://overclock-board.onrender.com
Code (MIT): https://github.com/nice-bills/overclock
Built for X Layer × TapeOut "TapeOut Accelerate".
```

**Tags:** X Layer, TapeOut, FabX, optimistic execution, fraud proof, OKX, MCP, onchain circuits

**Thumbnail idea (1280×720):** left half, the 8×8 Life board with one cell glowing red; right half, in large white type on near-black, **"1 wrong gate. Caught."**, with a small line underneath, *Live on X Layer mainnet*. Overclock wordmark top left. Readable at phone size: no more than 6 words of large type.
