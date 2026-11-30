# Launch thread v2 (draft)

Draft only, nothing has been posted. Updated 29 Nov 2026 (first written 17 Nov). Eight posts, each at most 280 characters by X's count (links 23, each Chinese character 2). The same text is item 6 of [READY-TO-SEND.md](READY-TO-SEND.md). Attach the film to post 1 and the `resolveLeaf` OKLink screenshot to post 4. Tag @XLayerOfficial @TapeOutWorld @Fabx_global in the last post only.

**Before posting:** posts 1 to 6 are true once this work is on `main` and the site is redeployed (the links need it). **Post 7 is [AFTER MAINNET]**: it says v2 is live on mainnet, so post it only after the deploy and replace `<V2 ADDRESS>`. Nothing here claims forced errors are running (they are designed, no runner is live), certificates on X Layer (they are computed off-chain so far), or an outside audit (none).

---

**1/** (217/280 EN, 182/280 中文)

> There are 1,071 TapeOut machines on X Layer that a block can't run for 1,000 beats. 1,036 are FabX miners. 7 AlephTape nets are too big to run even once.
>
> We built a way to run them, and to prove the answer is right. 🧵

> X Layer 上有 1,071 台 TapeOut 机器，一个区块跑不完 1,000 拍；其中 1,036 台是 FabX 矿机。另有 7 个 AlephTape 网络大到连一次都跑不完。
>
> 我们做了一个办法：把它们跑起来，并证明结果没错。🧵

**2/** (257/280 EN, 164/280 中文)

> How it works, in plain words: we run your circuit off-chain and post the answer with a deposit. Anyone can re-run it for free. If the answer is wrong, a challenge narrows it to one gate, the chain re-checks just that gate, and the cheater loses the deposit.

> 简单说：我们在链下运行你的电路，带着一笔押金把答案发到链上。任何人都能免费复算。答案不对就发起挑战，争议会缩小到唯一一个门，链上只重新核验那一个门，作弊者输掉押金。

**3/** (226/280 EN, 184/280 中文)

> Real numbers, X Layer mainnet (v1): a 4-bit CPU ran a program for 10,000 beats for 816K gas. Directly through TapeOut: 34.3B gas, 163 blocks. 42,003x less.
>
> A 161K-gate digit net ran as taped out: 173x less. No setup ceremony.

> X Layer 主网实测（v1）：一台 4 位 CPU 跑 10,000 拍只花 816K gas；直接用 TapeOut 要 34.3B gas、163 个区块。便宜 42,003 倍。
>
> 161K 门的数字识别网络按原样运行：便宜 173 倍。无需任何仪式。

**4/** (218/280 EN, 164/280 中文)

> We planted a cheat in every run. A watcher found it, the chain re-checked one gate (347,509 gas) and the cheater lost its deposit. The honest answer then finalized.
>
> Every transaction is public: https://overclock-board.onrender.com/#board

> 每次运行我们都放入一个作弊者。watcher 找到了它，链上只重新核验一个门（347,509 gas），作弊者输掉押金，诚实结果随后最终确认。
>
> 每笔交易都公开：https://overclock-board.onrender.com/#board

**5/** (266/280 EN, 192/280 中文)

> v2 is built and live on X Layer testnet: disputes in 5 rounds instead of 18, deposits that scale with the job, three rounds of security review with every finding fixed (our own review, not an outside audit). A liar was caught on-chain there.
>
> github.com/nice-bills/overclock/blob/main/docs/testnet-run.md

> v2 已在 X Layer 测试网上线：争议 5 轮而不是 18 轮，押金随任务规模增长，三轮安全审查、所有发现均已修复（我们自己的审查，不是外部审计）。测试网上已在链上抓到一个撒谎者。
>
> github.com/nice-bills/overclock/blob/main/docs/testnet-run.md

**6/** (255/280 EN, 202/280 中文)

> FabX miners get a certificate: we check a design against FabX's own reference, on every input where it has no memory, not just a sample. 8 checked so far, off-chain: 3 certified, 3 fail FabX's own test vectors (all 3 are marked "verified" on-chain), 2 can't be judged because FabX's GC-098 reference is all zeros.

> FabX 矿机可以拿到证书：我们把设计与 FabX 自己的参考电路比对，无记忆的设计覆盖全部输入，而不只是抽样。目前已在链下检查 8 台：3 台通过，3 台过不了 FabX 自己的测试向量（链上都标为"已验证"），2 台无法判定，因为 FabX 的 GC-098 参考电路输出全为 0。

**7/** [AFTER MAINNET] (227/280 EN, 191/280 中文)

> v2 is live on X Layer mainnet: <V2 ADDRESS>. We ran the biggest circuits from the TapeOut community through it, each with a public page: https://overclock-board.onrender.com/#floor
>
> Try yours free in the browser, no wallet: https://overclock-board.onrender.com/#try

> v2 已在 X Layer 主网上线：<V2 ADDRESS>。我们把 TapeOut 社区里最大的几个电路跑了一遍，每个都有公开页面：https://overclock-board.onrender.com/#floor
>
> 在浏览器里免费试你自己的电路，无需钱包：https://overclock-board.onrender.com/#try

**8/** (233/280 EN, 215/280 中文)

> Open source. Agents can use it too (MCP server + Claude Code plugin). Free to try on testnet.
>
> Code: github.com/nice-bills/overclock
> Site: https://overclock-board.onrender.com
>
> Any machine on X Layer can be run in full. @XLayerOfficial @TapeOutWorld @Fabx_global

> 全部开源。AI agent 也能用（MCP 服务器 + Claude Code 插件）。测试网免费试用。
>
> 代码：github.com/nice-bills/overclock
> 网站：https://overclock-board.onrender.com
>
> X Layer 上的每一台机器，都跑起来。@XLayerOfficial @TapeOutWorld @Fabx_global
