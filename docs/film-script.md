# Overclock film: voiceover and subtitles

Target **2:55**, under the 3-minute limit; about 330 words of voiceover. This is the words. What to put on
screen, and the exact command or page for each shot, is in **[film-plan.md](film-plan.md)** (same shot
numbers and times). Four blocks, one per judging question: the problem (shots 1–3), the product working
(4–9), users and business model (10–11), TapeOut and the ecosystem (12–14). There is no game in this film.

## Rules

- **Say only what exists.** v2 is live on X Layer *testnet* on the `TapeOutLocal` stand-in (120 s window,
  [testnet-run.md](testnet-run.md)); v1 is on mainnet. Label every number: *local EVM, v2*, *X Layer
  testnet, v2* or *X Layer mainnet, v1*. Never say v2 is on mainnet.
- The 8 certificates were issued on a local chain. The `certify` check in shot 9 is live against X Layer
  and FabX's API; say which you are showing.
- Forced errors are built into the contract and not running. No prices, no "certified miners sell more
  easily": hypotheses. No outside user yet.
- Muted-friendly: a caption on every number; English above, 简体中文 below, burned in.

## Script

| # | Time | Voiceover | 中文字幕 |
|---|---|---|---|
| 1 | 0:00–0:08 | "Each square is a machine on X Layer too big for the chain to run. One thousand and seventy-one of them, held by two hundred and thirty-eight wallets." | 每个方块都是 X Layer 上链跑不动的机器：共 1,071 台，由 238 个钱包持有。 |
| 2 | 0:08–0:18 | "TapeOut runs a circuit gate by gate in one transaction. This board costs over four billion gas. A block holds two hundred and ten million." | TapeOut 在一笔交易里逐门运行电路。这块棋盘要 40 多亿 gas，而一个区块只有 2.1 亿。 |
| 3 | 0:18–0:28 | "And checking is thin. FabX calls a miner verified after three to thirty-two of two hundred and fifty-six test vectors." | 检查也很薄弱：FabX 只用 256 个测试向量中的 3 到 32 个，就把一台矿机标为"已验证"。 |
| 4 | 0:28–0:36 | "Overclock runs them anyway. Off-chain, with a bond. If anyone lies, one gate on X Layer proves it." | Overclock 照样能跑：在链下运行，附上保证金。谁作假，X Layer 上的一个门就能证明。 |
| 5 | 0:36–1:06 | "Here a cheating operator corrupts one step. A watcher re-runs the job for free and challenges. Five rounds take a hundred and sixty-four thousand steps down to one gate. The contract checks that gate, and the cheat loses its bond." | 作假的运营者篡改了一步。监督者免费重跑并发起挑战。5 轮就把 16 万多步缩小到一个门；合约只检查这个门，作假者输掉保证金。 |
| 6 | 1:06–1:14 | "An honest result costs a quarter of a million gas. Seventeen thousand four hundred and fifty-three times less." | 诚实路径只需约 24.9 万 gas，比直接运行少 17,453 倍。 |
| 7 | 1:14–1:26 | "It runs on a real chain. On X Layer testnet, a liar was caught at step seven hundred and seventy-seven thousand and slashed; an honest job finalized." | 它跑在真实的链上：在 X Layer 测试网，作假者在第 777,777 步被抓住并罚没，诚实的任务最终确认。 |
| 8 | 1:26–1:34 | "On mainnet, version one ran a CPU for ten thousand beats. Directly, a hundred and sixty-three blocks. Through Overclock, forty-two thousand times less." | 在主网上，v1 让一颗 CPU 运行了一万拍。直接运行需要 163 个区块；通过 Overclock，少 42,003 倍。 |
| 9 | 1:34–2:00 | "Now the same check on a real miner. FabX marks number forty-eight ninety verified. We ask our agent: is it correct? One sentence. It fails on the very first input, zero. FabX checks a sample; we checked all 256 inputs, and the certificate says so." | 现在用同样的检查来看一台真实的矿机。FabX 把 4890 号标为已验证。我们问智能体：它对吗？一句话。它在第一个输入 0 上就出错了：FabX 只抽样检查；我们检查了全部 256 种输入，证书如实写明。 |
| 10 | 2:00–2:14 | "Paste any wallet and see its circuits, its runs and its verdicts, in a couple of seconds." | 粘贴任意钱包地址，几秒内看到它的电路、运行记录和结论。 |
| 11 | 2:14–2:26 | "Owners, miner builders, apps, watchers and agents. The protocol takes two percent of every job that finalizes, and half of a slashed bond. Certificates and hosted watching are planned; no prices yet." | 持有者、矿机构建者、应用、监督者和智能体。协议对每个最终确认的任务收取 2%，并拿走被罚没保证金的一半。证书和托管监督在计划中，尚无定价。 |
| 12 | 2:26–2:36 | "Built on TapeOut's netlists, REF and LATCH, on X Layer, against FabX's own references, with OKX Wallet." | 基于 TapeOut 的网表、REF 和 LATCH，运行在 X Layer 上，对照 FabX 自己的参考电路，使用 OKX Wallet。 |
| 13 | 2:36–2:48 | "For TapeCode apps, overclock-js: five lines to post a job and read a checked result." | 面向 TapeCode 应用：overclock-js，五行代码发布任务、读取经过验证的结果。 |
| 14 | 2:48–2:55 | "Written up as a TAP, so anyone can implement it. Overclock." | 已写成 TAP 草案，人人都能实现。Overclock。 |

## Captions

The on-screen captions for each shot (English and 中文) are in the shot tables of [film-plan.md](film-plan.md),
next to the capture instructions, so a number and its source are always together.

## Edit notes

- No music under shots 5 and 9, so the catch and the first failing input land.
- Export 1080p H.264, under 100 MB. Upload unlisted to YouTube and link it in the README and the form.
- Before export, check every number against [README.md](../README.md), "The numbers": 248,678 · 4,340,285,500
  · 17,453× · 42,003× · 816,083 · 11,552 of 11,552 (not shown) · 1,071 machines · 238 wallets. Shot 5's
  numbers come from the run itself.
- Recorded voiceover must fit the cut; trim words, not speed up.
