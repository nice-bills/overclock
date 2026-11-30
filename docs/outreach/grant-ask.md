# Grant ask: XLayer Builder Grants / TapeOut ecosystem fund (draft)

Draft only, nothing has been sent. Updated 29 Nov 2026 (first written 17 Nov). Target: the TapeOut community ecosystem fund's XLayer Builder Grants (co-run with TapeOutX). The ask: **about 0.15 OKB** (about 0.07 if FabX hosts the site). The same text is item 5 of [READY-TO-SEND.md](READY-TO-SEND.md), with the arithmetic. English first, 简体中文 below.

---

## English

**Project.** Overclock runs TapeOut circuits that are too big or too long for one block. In plain words: we run your circuit off-chain and post the answer with a deposit that anyone can challenge. If the answer is wrong, the dispute narrows to one gate, the chain re-checks that gate, and the cheater loses the deposit. An honest answer finalizes and any contract can read it.

**What is true today** (every line has a file or a transaction in the repo)
- **v2 is built and reviewed.** 16-way disputes (5 rounds instead of 18), deposits that scale with the job, results other contracts can read. It has been through three rounds of security review, ours and AI-assisted, not an outside audit ([docs/review-opus.md](https://github.com/nice-bills/overclock/blob/main/docs/review-opus.md), [review-2](https://github.com/nice-bills/overclock/blob/main/docs/review-2.md), [review-3](https://github.com/nice-bills/overclock/blob/main/docs/review-3.md)). Every finding is fixed. 308 tests.
- **v2 is live on X Layer testnet** at `0x52bD3f18263c4b05cE7550B5c601780F9A495742`: an honest job and a lying operator caught on-chain, every transaction listed in [docs/testnet-run.md](https://github.com/nice-bills/overclock/blob/main/docs/testnet-run.md). Testnet uses a stand-in for TapeOut, not the real one.
- **Mainnet has v1** at `0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710` (retired once v2 is live): 3 jobs, a planted cheat caught in each. A 4-bit CPU ran 10,000 beats for 816K gas against 34.3B directly (42,003x less); AlephTape's 161K-gate digit net ran 173x cheaper ([docs/headline-demos.md](https://github.com/nice-bills/overclock/blob/main/docs/headline-demos.md)).
- **Our evaluator matches TapeOut's own `eval`/`step` on 11,552 of 11,552 mainnet circuits** ([docs/conformance.json](https://github.com/nice-bills/overclock/blob/main/docs/conformance.json)).
- **FabX miner certificates.** 8 checked off-chain against FabX's official reference (every input where the design has no memory) ([docs/certificates/](https://github.com/nice-bills/overclock/blob/main/docs/certificates)): 3 certified, 3 fail FabX's own official vectors (all 3 marked verified on-chain), 2 can't be judged because FabX's GC-098 reference outputs all zeros ([docs/fabx-research.md](https://github.com/nice-bills/overclock/blob/main/docs/fabx-research.md)).
- **The census** ([docs/census.md](https://github.com/nice-bills/overclock/blob/main/docs/census.md)): 12,027 circuits on 463 processors (30 Nov); 1,071 machines can't run 1,000 beats in a block, held by 238 wallets; 7 AlephTape nets can't run even once.

**What the grant pays for** (X Layer gas is about 0.02 gwei, so transactions are cheap; the money is mostly deposits and one fee)

| Item | OKB | Comes back? |
|---|---:|---|
| DeWEB container (ERC-6551 fee), to publish the site | 0.08 | No. Skip it if FabX hosts us |
| Deploy v2 on mainnet (about 4M gas) | ~0.0001 | No |
| Deposits for running the 10 biggest community circuits: 0.0101 each (0.01 minimum + the job fee), up to 5 locked at once | 0.0505 | Yes, after each 1-hour challenge window |
| Job fees for those 10 runs (0.0001 each; we are also the operator that collects them) | 0.001 | Mostly (98% to us as operator, 2% to our own treasury) |
| Gas for those 10 runs (up to about 3M gas each) | ~0.0006 | No |
| One flagship FabX certificate settled on X Layer (tape out one test bench) | ~0.005 | No |
| Margin for retries | ~0.013 | |
| **Total** | **0.15** | about 0.086 is spent for good; about 0.051 comes back |

Without the container (if FabX hosts us), the ask is about 0.07 OKB. Our wallet holds about 0.0024 OKB. That pays for the v2 deploy but not for a single claim, because a mainnet deposit is at least 0.01 OKB. So without this grant nothing runs on mainnet.

**What we do with it.** Deploy v2 on mainnet, run each of the 10 biggest non-FabX circuits (LoteGate, Covenant, AlephTape, My hero, TAPELIQUID, Nandverse, GateX, Agent Standard Cells), message each owner their page, issue one FabX certificate on X Layer, and publish the site.

Open source: https://github.com/nice-bills/overclock. Site: https://overclock-board.onrender.com.

## 简体中文

**项目。** Overclock 运行那些对一个区块来说太大或太长的 TapeOut 电路。简单说：我们在链下运行你的电路，带着一笔任何人都能挑战的押金把答案发到链上。答案有误时，争议会缩小到唯一一个门，链上重新核验那个门，作弊者输掉押金。诚实的答案最终确认后，任何合约都能读取。

**今天已经成立的事实**（每一条在仓库里都有文件或交易可查）
- **v2 已完成并审查过。** 16 路切分争议（5 轮而不是 18 轮）、随任务增长的押金、可被其他合约读取的结果。已经过三轮安全审查，是我们自己做的、AI 辅助的，不是外部审计（[review-opus](https://github.com/nice-bills/overclock/blob/main/docs/review-opus.md)、[review-2](https://github.com/nice-bills/overclock/blob/main/docs/review-2.md)、[review-3](https://github.com/nice-bills/overclock/blob/main/docs/review-3.md)），所有发现均已修复，308 项测试。
- **v2 已在 X Layer 测试网上线**，地址 `0x52bD3f18263c4b05cE7550B5c601780F9A495742`：一个诚实任务，外加一个撒谎的 operator 在链上被抓，每笔交易见 [docs/testnet-run.md](https://github.com/nice-bills/overclock/blob/main/docs/testnet-run.md)。测试网用的是 TapeOut 的替身，不是真正的 TapeOut。
- **主网目前是 v1**，地址 `0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710`（v2 上线后退役）：3 个任务，每个都抓到了植入的作弊。一台 4 位 CPU 跑 10,000 拍只用 816K gas，直接跑要 34.3B（便宜 42,003 倍）；AlephTape 161K 门的数字识别网络便宜 173 倍（[docs/headline-demos.md](https://github.com/nice-bills/overclock/blob/main/docs/headline-demos.md)）。
- **我们的求值器与 TapeOut 自己的 `eval`/`step` 在 11,552 个主网电路中全部一致（11,552/11,552）**（[docs/conformance.json](https://github.com/nice-bills/overclock/blob/main/docs/conformance.json)）。
- **FabX 矿机证书。** 已在链下对照 FabX 官方参考电路检查 8 台（无记忆的设计覆盖全部输入）（[docs/certificates/](https://github.com/nice-bills/overclock/blob/main/docs/certificates)）：3 台通过，3 台没通过 FabX 自己的官方向量（链上都标为已验证），2 台无法判定，因为 FabX 的 GC-098 参考电路输出全为 0（[docs/fabx-research.md](https://github.com/nice-bills/overclock/blob/main/docs/fabx-research.md)）。
- **普查**（[docs/census.md](https://github.com/nice-bills/overclock/blob/main/docs/census.md)）：463 台处理器上共 12,027 个电路（11 月 30 日）；1,071 台机器在一个区块里跑不完 1,000 拍，属于 238 个钱包；7 个 AlephTape 网络连一次都跑不完。

**资助用于什么**（X Layer 的 gas 约 0.02 gwei，交易很便宜；主要开销是押金和一笔费用）

| 项目 | OKB | 会退回吗 |
|---|---:|---|
| DeWEB 容器（ERC-6551 费用），用于发布网站 | 0.08 | 不退。如果 FabX 托管我们就不需要 |
| 在主网部署 v2（约 4M gas） | ~0.0001 | 不退 |
| 运行社区最大的 10 个电路的押金：每次 0.0101（最低 0.01 + 任务费），同时最多锁 5 笔 | 0.0505 | 会，每个 1 小时挑战窗口结束后退回 |
| 这 10 次运行的任务费（每次 0.0001；我们同时是收取它的 operator） | 0.001 | 大部分（98% 回到我们，2% 进我们自己的金库） |
| 这 10 次运行的 gas（每次最多约 3M gas） | ~0.0006 | 不退 |
| 在 X Layer 上结算一份旗舰 FabX 证书（tape out 一个测试台） | ~0.005 | 不退 |
| 重试余量 | ~0.013 | |
| **合计** | **0.15** | 约 0.086 是真正花掉的，约 0.051 会退回 |

如果不需要容器（FabX 托管我们），请求约 0.07 OKB。我们钱包里只有约 0.0024 OKB，够部署 v2，但一次认领都做不了，因为主网押金至少 0.01 OKB。所以没有这笔资助，主网上什么都跑不起来。

**拿到后做什么。** 在主网部署 v2，把 10 个最大的非 FabX 电路各跑一遍（LoteGate、Covenant、AlephTape、My hero、TAPELIQUID、Nandverse、GateX、Agent Standard Cells），把各自的页面发给持有者，在 X Layer 上签发一份 FabX 证书，并发布网站。

开源：https://github.com/nice-bills/overclock。网站：https://overclock-board.onrender.com。
