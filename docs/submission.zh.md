# Overclock：X Layer Build X · TapeOut Accelerate 参赛说明

英文原版见 [submission.md](submission.md)。本文按报名表的字段顺序作答，每个数字都链接到交易或本仓库中的文件。

**现状，一段话说清。** Overclock v1 已部署在 X Layer 主网，跑过三个任务，每个任务里都有一次作假在链上被抓住。v2（即本仓库：16 路争议、随费用增长的保证金、保证金对半分配、强制错误、证书）已通过全部测试，并在本地链上运行，另外已部署在 **X Layer 测试网**：`0x52bD3f18263c4b05cE7550B5c601780F9A495742`（[docs/testnet-run.md](testnet-run.md)：一个诚实任务，以及在修复后的合约上被链上抓住的作假者）。测试网使用 `TapeOutLocal` 替身合约而非真正的 TapeOut，挑战期为 120 秒。**v2 目前尚未部署到主网**，上线后将停用 v1 合约。下文凡涉及合约，都会注明说的是 v1 还是 v2。

## 项目

**名称：** Overclock

**一句话介绍：** X Layer 上的任何机器都可以完整运行，任何一个错误的门都可以被证明。Overclock 的目标是运行一个区块装不下的 TapeOut 电路，并把 FabX 矿机与 FabX 自己的参考电路对照检查，远超 FabX 只抽 3 到 32 个向量的做法（567 组组合电路、4,556 台矿机，遍历全部可能的输入；619 组时序电路、1,413 台矿机，用 4,096 条伪随机输入序列）；谁在结果上作假，都会被 X Layer 上的单门检查抓住。

**链接**

| | |
|---|---|
| 代码仓库 | https://github.com/nice-bills/overclock（MIT 许可） |
| 访问链接 | https://overclock-board.onrender.com |
| 演示视频 | 尚未录制，待补充（[脚本与分镜](film-script.md)） |
| 参赛说明（本文、英文版） | [submission.zh.md](submission.zh.md)，[submission.md](submission.md) |
| 协议规范 | [docs/tap-optimistic-execution.md](tap-optimistic-execution.md)，以 TAP 草案的形式撰写 |

## 产品

TapeOut 的 `eval` 和 `step` 在一笔交易内逐门运行电路。每个门约 2.5K gas，一个区块上限 2.1 亿 gas，所以链上能直接运行的电路大约不超过 80,000 个门；需要运行很多拍的机器，远没到这个规模就已经放不下了。我们做了一次普查（[docs/census.md](census.md)，2026 年 11 月 30 日，区块 77,300,133）：X Layer 上共有 463 个处理器上的 12,027 个电路，其中 7 个大到一个区块连一次都跑不完，1,864 台状态机里有 1,071 台在一个区块内跑不满 1,000 拍。这些电路由 238 个钱包持有，其中 1,036 台是两个 FAB-Genisis 处理器上的 FabX 矿机。

Overclock 在同一套协议上做两件事。

**一、让这些机器能够跑起来：Floor（地板）。** Overclock 的设计是运行卡住的机器，方式和 Optimistic Rollup 运行交易一样：运营者用逐位精确的 TAP-02 求值器在链下运行，附上保证金声明结果，同时提交一个覆盖本次运行中每根导线取值的 Merkle 根。任何人都可以免费重跑。如果声明有误，合约把分歧缩小到第一根出错的导线，只对照电路链上网表重新检查那一个 NAND、LATCH 或 REF。Floor 是一张实时网格，列出每台卡住的机器和每种矿机形态，按排队 / 运行中 / 已确认 / 已认证着色，每个电路有自己的页面（`#c/<processor>/<id>`），显示它是什么、归谁所有、直接上链与通过 Overclock 各要花多少、全部交易，以及分享链接。持有者查询（`#owner`）可输入任意地址。

**二、证明一个设计确实做到了它声称的事：证书。** FabX 矿机是一个解答 Gate Challenge（门挑战）的电路。FabX 只要矿机通过该挑战 256 个官方测试向量中的 3 到 32 个**抽样**，就把它标记为"已验证"。我们的测试台电路（`src/bench.js`）同时 REF 这台矿机和 FabX 官方的参考电路，遍历无状态设计的每一种输入，并锁存一个"出现过不一致"的标志和第一个出错的输入。对无状态的设计，这次遍历作为一个 Overclock 任务运行，输入空间之大没有任何区块装得下；以这种方式结算的，最终确认的任务就是证书。对有状态的设计，测试台重放 FabX 官方的逐周期向量，再加上抽样或有上限的序列遍历。最先做出 8 份证书（[docs/certificates/](certificates/)），都是在本地链上签发的（`scripts/certify.js`，不用密钥、不联网），不在 X Layer 上。此后每台已认领的 FabX 矿机都有了结论：**共 1,317 组（7,027 台矿机，同组网表完全相同），其中 600 组在本地链上作为 Overclock 任务结算，717 组由链下求值器重放、没有对应的 Overclock 任务；目前没有一份在 X Layer 上。** 检查方式：567 组（4,556 台矿机）遍历全部可能的输入；619 组（1,413 台矿机）用 4,096 条伪随机输入序列；其余为已公布的向量加上有上限的遍历（结果、注意事项和复现方法见 [docs/fabx-findings.md](fabx-findings.md)）。最先的 8 份：

- #54、#1648、#325（GC-001、GC-048、GC-031）：**通过认证**，在全部 2、16、512 种输入上零不一致。
- #2346（GC-094）、#4890（GC-013）、#4897（GC-014）：**未通过**。这三台都被 FabX 在链上标记为已验证。#2346 在官方向量 17、第 4 周期出错；#4890 和 #4897 是只有一个门、恒输出 0 的占位电路，GC-013 上 FabX 的 3 次抽样检查约有 0.82 的概率放过它。
- GC-098（#310、#4832）：**参考电路不可靠**。我们遍历了 262,655 种输入，但 FabX 的官方参考电路和它的全部 256 个向量输出都是 0，通过它们说明不了任何问题；证书如实写明这一点，而不是宣称通过。

**成本：数字。** 在 v2 合约上的本地演示（`npm run demo`）：16×16 棋盘的生命游戏，100 代，1,817,800 个轨迹步，作假者篡改一个 NAND。

| 路径 | Gas |
|---|---:|
| 直接在链上运行（我们的 TAP-02 求值器） | 4,340,285,500 |
| Overclock，无人作假：声明 + 确认 | 248,678（**少 17,453 倍**） |
| Overclock，作假者篡改一个 NAND：整场争议，14 笔交易，6 轮 | 2,344,771 |
| 证明作假的单步检查 | 676,952（合约对它设定的上限：2,125,429） |

此外：一个**10 亿步的任务**（4 位 CPU，所有参与方都以流式处理轨迹）在一台机器上跑完，用时 136.8 秒、占用内存 776 MB，作假者被抓住。我们的 TAP-02 求值器与 TapeOut 线上的 `eval`/`step` 在 X Layer 上全部 11,552 个可一次调用的电路上**逐位一致，11,552 比 11,552**（另有 23 个超过 18,000 个门的更大电路被跳过；这是 11 月 17 日对 11,575 个电路的快照；[docs/conformance.json](conformance.json)）。

**主网现状（v1）。** 三个任务，每个任务里作假者都在单个 NAND 上被抓住，并有一个诚实结果被确认（[docs/mainnet-run.md](mainnet-run.md)，[docs/headline-demos.md](headline-demos.md)）：

| | 直接通过 TapeOut | Overclock v1，诚实路径 |
|---|---:|---:|
| 8×8 生命游戏，40 代（181,840 步） | 441,085,640 gas，无法发送 | 182,011 gas：[声明](https://www.oklink.com/x-layer/tx/0x75779e7f684c3fbe11cd3b68142e726149da990d283c438fb528e784abcd66c9) + [确认](https://www.oklink.com/x-layer/tx/0x2c45bc0c13bf1a3c2234c98d1fa1665482c6ece5cb55e8b2bc57e50035a863c6) |
| 4 位 CPU 运行斐波那契程序 10,000 拍 | 343 亿 gas，163 个区块 | [816,083 gas](https://www.oklink.com/x-layer/tx/0xf9e3738e5cc9ce905197526b755579d2da0d416b6ba07d5cdbe0a717bfd2ea6d)，少 42,003 倍 |
| AlephTape 的 16.1 万门手写数字识别网络，按他们流片的样子原样运行 | 3.88 亿 gas，1.85 个区块 | [2,244,073 gas](https://www.oklink.com/x-layer/tx/0xcf992d6a5af2c575b2efa5c205bcae232413121a6e1ecc02230025a2d4021848)，少 173 倍 |

**协议如何运作（v2）。**

1. 任何人都可以**发布任务**：指定一个已流片的电路、输入、初始状态、运行拍数和费用。`postJob` 的设计是拒绝最坏情况下单步检查可能超出上限的电路，详见[审计报告](security-audit.md)（I-1）。R-1 和 N-1 已修复：对抗性电路形状实测最多只用到上限的 74%（[review-2](review-2.md)）。
2. 运营者附上**保证金**声明结果，保证金随费用增长：`bondFor(job) = (minBond + fee × bondBps / 10,000) << min(strikes, 32)`：每个被证明错误的声明都让下一个声明的保证金翻倍（R-3）。
3. 有异议的监督者发起**挑战**。声明方展示往下四层的 16 个节点，合约把它们逐层哈希上去核对父节点，挑战方从 16 个里选出一个：181,840 步只需 5 轮，而不是 18 轮；100 亿步只需 9 轮，而不是 34 轮。任意数量的监督者可以并行挑战同一个声明。
4. 合约**只检查那一个门**，然后结算。输家的保证金对半分：一半归赢家，一半归金库，所以作假者即使通过同伙自己结算自己的声明，每次也要损失半份保证金。
5. **强制错误**（Truebit 对"验证者困境"的解法）：运营者时不时故意提交一个错误声明，并事先做出承诺。第一个抓到它的监督者从监督者奖池里领取奖金（每笔罚没金额的一半，永远不会被 sweep 清走），上限为最低保证金（R-4、R-8）。这是设计目标：**目前没有任何部署运行着这个运营者**，所以现在监督者只能赚到作假者的保证金。
6. 无人挑战的结果会**最终确认**，任何合约都可以读取结果或接收回调。

**为什么必须是 TapeOut。** 欺诈证明需要一个合约能重新执行的"单步"。对 EVM 来说，这花了 Arbitrum 和 Optimism 多年时间。TapeOut 电路由 NAND 门构成，语义逐字节公开、存储在链上且永不改变，所以一个门*就是*那一步。只要在检查上限之内的电路（发布时没有因"检查成本过高"被拒绝，且轨迹不超过 2^64 步），一出现就能以任意规模运行，不需要仪式或重新编译。REF 让嵌套电路变成嵌套争议，LATCH 状态把一拍拍串起来，这正是零知识路线处理不了的有状态场景。（对数字识别网络，AlephTape 的零知识验证更便宜，297K gas，因为他们已经为它做过可信设置仪式。Overclock 覆盖的是其他所有电路。）

**为什么必须上链。** 核心是让陌生人信任一个不是自己算出来的结果。X Layer 上的保证金和罚没机制让这件事变得安全，而证书之所以有分量，正因为它是公开的、任何人都可以挑战。

## 目标用户与触达方式

1. **电路持有者，首先是 FabX 矿机。** 他们想在烧晶体管之前确认设计是对的，也想看到自己的机器以链上放不下的规模跑起来。他们得到每个电路的专属页面，以及一份证书；如果有错，证书会指出具体出错的输入。
2. **机器构建者**：链上 CPU、带内存的游戏、有状态的电路 AI。用已经流片的电路，两笔交易就能运行任意拍数。
3. **使用电路结果的合约和应用**读取 `result(jobId)` 或接收 `onOverclockResult` 回调（`contracts/Machine.sol` 是一个可运行的示例）。
4. **运营者和监督者**：手上有闲置机器的矿工和节点运营者，赚任务费和抓到作假者的保证金（强制错误奖金只是设计，尚未运行）。两个机器人都内置在命令行工具里。
5. **AI 智能体**，通过 MCP 服务器和 Claude Code 插件：在依赖某个结果之前先验证它、购买算力，或作为有保证金的运营者或监督者运行。

**有多少这样的用户。** [docs/census.md](census.md) 列出了每个处理器、它的持有者，以及一个运行其最大电路的链接：238 个钱包持有那 1,071 台在一个区块内跑不满 1,000 拍的机器。FabX 自己的接口显示它有 6,978 台矿机（11 月 17 日）。

**如何触达。** 普查列出了持有者，所以我们一个一个点名联系：每人收到一条中英文消息，附上自己那个电路的页面链接（电路跑完之后）。先从有卡住机器的七个非 FabX 处理器开始（AlephTape、LoteGate、Covenant、My hero、TAPELIQUID、Nandverse、GateX），然后是 FAB-Genisis 上最大的持有者，再到 FabX 的 Gate Challenge 社区，以及 TapeOut 和 X Layer 的开发者 Telegram 群。只有在持有者看到自己的证书之后，我们才请他们投票。之后是 Demo Day，以及面向智能体用户的 Claude Code 插件市场。我们为每个电路跑的每个任务，都是给下一位持有者看的公开案例。

## 收入模式

**合约中已实现：** 每个任务收取协议费。结果最终确认时，任务费的 `feeBps` 部分进入金库，其余归运营者。v1 部署收取 2%，合约上限为 10%。没有最终确认的任务不收费。在 v2 中，被罚没的保证金也有一部分归金库：设置了强制错误运营者时，一半进入金库，一半进入单独的监督者奖池；没有运营者时，全部进入金库。

**计划中，尚未经过客户验证：**

- **证书：** 按每次证书收费，按检查的十亿步数定价。矿机持有者在烧晶体管之前先验证，认证过的矿机在电路市场上可能更好卖。
- **托管监督：** 为想让任务被认领、被监督并有正常运行时间保证的团队提供订阅服务。
- **面向智能体的验证结果 API：** 通过 MCP over HTTP 付费使用 `verify_claim` 和结果读取。

"认证过的矿机更好卖"这一说法和所有价格都只是假设。在其他地方陈述之前，我们会先用头五位持有者验证。

**用户为什么付费。** 对这种规模的机器来说，没有可比较的替代方案：直接上链根本发不出去。有基准可比的地方：在 v2 演示中，生命游戏棋盘的诚实路径比直接运行省 17,453 倍 gas；主网上 CPU 跑 10,000 拍省 42,003 倍。费用只需覆盖运营者的两笔交易、挑战期内锁定的保证金，外加一点利润。对证书来说，替代方案只是抽样。

**用户为什么持续付费。** 有状态的机器不会只跑一次：游戏每回合推进一次，CPU 每个程序跑一次，`continueJob` 从上一次的最终状态开始下一个任务。矿机设计一改，持有者就要重新认证。监督者持续监督，是为了赚作假者的保证金；强制错误即使没人作假也付钱，但目前只是设计，尚未运行。

## Processor 与电路 ID

| | |
|---|---|
| Overclock v1（X Layer，链 ID 196；v2 上线后停用） | [`0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710`](https://www.oklink.com/x-layer/address/0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710) |
| 我们的 processor | [`0xb00f10bb4b2f32c561bf90e205e543d0a2395971`](https://www.oklink.com/x-layer/address/0xb00f10bb4b2f32c561bf90e205e543d0a2395971)：#4，生命游戏单元规则（57 个门）· #5，8×8 棋盘（64 个指向 #4 的 REF，每代 3,712 个门）· #6，4 位 CPU（1,437 个门，205 个 LATCH 位） |
| AlephTape 的 processor | [`0xb00e17789f905234f1890c22e6c01015c10d2f54`](https://www.oklink.com/x-layer/address/0xb00e17789f905234f1890c22e6c01015c10d2f54)：#11，他们的手写数字识别网络（161,080 个门） |
| FAB-Genisis processor（FabX 矿机） | [`0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6`](https://www.oklink.com/x-layer/address/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6)：#54、#1648、#325、#2346、#4890、#4897、#310、#4832 已有证书 |
| FabX 参考 processor（官方 Gate Challenge 参考电路，`id == taskId`） | [`0x265E2580cB9c3FC059f2AA3cf20ad30F3F0A653C`](https://www.oklink.com/x-layer/address/0x265E2580cB9c3FC059f2AA3cf20ad30F3F0A653C) |
| X Layer 测试网（链 ID 1952）：Overclock v2 | [`0x52bD3f18263c4b05cE7550B5c601780F9A495742`](https://www.oklink.com/x-layer-testnet/address/0x52bD3f18263c4b05cE7550B5c601780F9A495742)，使用 `TapeOutLocal` 替身合约（processor `0x08348aec35f3a7a94fd11814f376b955e335d4e5`：生命游戏 #2、4 位 CPU #3），挑战期 120 秒，没有强制错误运营者（[deployments/1952.json](../deployments/1952.json)，[docs/testnet-run.md](testnet-run.md)） |
| 全部主网交易 | [docs/mainnet-run.md](mainnet-run.md)（生命游戏），[docs/headline-demos.md](headline-demos.md)（CPU 与数字识别网络） |

## 访问链接

https://overclock-board.onrender.com。目前线上网站是 v1 版本：首页、[任务看板](https://overclock-board.onrender.com/#board)（直接从合约读取主网上的每个任务、声明和争议）、[主网回放](https://overclock-board.onrender.com/#replay)（逐步回放 0 号任务，从作假一直到证明它的那一个门）、[`#try`](https://overclock-board.onrender.com/#try)（载入主网上任意一个电路，在浏览器里运行，用 TapeOut 自己的 `eval`/`step` 核对第 1 拍，并对比成本；无需钱包）和 [`#run`](https://overclock-board.onrender.com/#run)（在 OKX Wallet 里批准一笔 X Layer 测试网交易，看着任务被认领并最终确认）。Floor、每个电路的页面和持有者查询已经在本仓库的 v2 版网站里，随 v2 一起上线。AI 智能体接入：`/plugin install overclock --marketplace nice-bills/overclock`（Claude Code），或通过 stdio / HTTP 使用 MCP 服务器（`https://overclock-mcp-mainnet.onrender.com/mcp`）。

## 使用的生态功能

- **TapeOut 的 processor 工厂与晶体管。** 演示通过 TapeOut 自己的合约铸造 NAND 和 LATCH 晶体管并流片电路。Overclock 只接受已注册 TapeOut processor（`isCPU`）上的电路任务，因为争议依赖于 TapeOut 永远不会更改网表。
- **链上网表。** 单步检查直接从 processor 的网表读取门记录。
- **`REF`。** 棋盘 64 次 REF 单元电路，证书的测试台则 REF 矿机和它的参考电路；争议可以深入到被引用的电路内部。
- **LATCH 与 `step`。** 多拍任务携带状态；测试台的计数器是一个 LATCH 寄存器；LATCH 的读和写都是可争议的单步。
- **ERC-6551 电路账户。** 在主网分叉演练中，棋盘电路自己的账户用 `continueJob` 为下一次运行付费，让机器自己持续运行。
- **FabX。** Gate Challenge 的参考电路、官方向量和矿机的认领记录，都从 FabX 的合约和公开接口读取；证书对照的是 FabX 自己的参考电路。
- **X Layer 与 OKX Wallet。** v1 在主网；浏览器里和 MCP 批准页面里都有钱包流程。
- **DeWEB。** 网站是一个不依赖外部字体或脚本的独立文件，`scripts/publish-deweb.js` 会把它存进某个电路自己的容器（已在主网分叉上演练）。尚未发布：需要支付容器费用。
- **TapeCode：`overclock-js`。** [`packages/overclock-js`](../packages/overclock-js) 是 TapeCode 应用接入 Overclock 的库：发布任务、读取经过验证的结果，五行代码：
  ```js
  import { connect } from 'overclock-js';
  const app = connect({ signer, overclock });
  const { jobId } = await app.postJob({ processor, circuitId: 5, beats: 20, inputs: [1, 0, 1, 1] });
  await app.watchJob(jobId); await app.finalize(jobId);
  const { outputs } = await app.getResult(jobId, { verify: true });
  ```
  已达到可发布状态（`npm pack` 干净，压缩包已在仓库之外安装并测试）；尚未发布到 npm。
- **MCP 与 Claude Code。** MCP 服务器和插件让智能体可以读取任务、验证声明、发布任务。

## 活动期间完成的工作

全部。第一次提交是 2026 年 10 月 17 日。

- **11 月 16 日之前（v1）：** TAP-02 求值器（通过所有官方测试向量）、执行轨迹承诺、带单门检查的争议合约、多拍 LATCH 争议、运营者和监督者机器人、命令行工具、生命游戏电路、4 位 CPU、CPU 和 AlephTape 数字识别网络的主网运行、MCP 服务器和 Claude Code 插件、针对真实 TapeOut 合约的分叉演练、主网部署，以及一份为每个发现都附带概念验证测试的安全审查（[docs/security-audit.md](security-audit.md)）。
- **11 月 16 日起（v2）：** 保证金对半分配（修复作假者通过同伙拿回保证金的漏洞）、随费用增长的保证金、16 路争议、单步检查的 gas 上限、强制错误、附带 Slither 复查的审计更新；流式轨迹引擎（一台机器跑 10 亿步的任务）；覆盖 X Layer 全部电路的一致性检验；FabX 研究（[docs/fabx-research.md](fabx-research.md)）；测试台与证书生成器；用于 Floor 的运行器和电路镜像；Floor、电路页面和持有者查询；以及 TAP 草案（[docs/tap-optimistic-execution.md](tap-optimistic-execution.md)）。

## 坦诚说明的局限

- **v2 在测试网上，不在主网。** 测试网部署使用 `TapeOutLocal` 替身合约和 120 秒挑战期（[docs/testnet-run.md](testnet-run.md)）。主网上的合约是 v1：它早于我们自己审计中的修复，没有所有者，也无法升级，检查时余额为 0 OKB。保证金（0.001 OKB）和挑战期（10 分钟）是演示参数，测试网的 120 秒也是。`deploy.js` 默认 3,600 秒，在主网上拒绝更短的挑战期。v2 主网部署的挑战期还没有确定；审计建议用几个小时（[L-2](security-audit.md)）。
- **证书目前是在本地链上签发的，** 还不在 X Layer 上（链上证书登记合约 [`contracts/Certificates.sol`](../contracts/Certificates.sol) 和一次写入 1,317 份结论的脚本已经写好，在本地链和主网分叉上（对照真实 TapeOut）测过，但尚未向 X Layer 发送任何交易：[certificates-on-chain.md](certificates-on-chain.md)）：1,317 个结论中，600 个在本地链上作为 Overclock 任务结算，717 个由链下重放、没有任务。"遍历全部输入"只对 567 组组合电路成立；其余是抽样序列，或已公布向量加有上限的遍历。主网部署钱包余额很小，所以批量运行先在测试网上对照主网电路的镜像进行，等有资金再上主网。
- **Floor 目前大部分还是"排队中"。** 填充它的运行器已经写好并通过测试，但还没有大规模运行；运行索引里目前只有三个主网任务。
- **仅经内部审计，未经独立审计。**
- **强制错误是设计，尚未运行。** 没有任何部署设置了运营者（测试网的 `runner` 是零地址），所以强制错误只在本地链上跑过。奖池为空时，被抓住的强制错误不发任何奖金（抓到的人只拿回自己的保证金）；奖池只靠被罚没的保证金充值。这个角色将是受信任的：只有一个地址，已承诺的声明不会被罚没。它的最坏情况是每个任务一次奖金，最多一份最低保证金，来自 `sweep()` 动不了的监督者奖池（R-4、R-8 已修复，见 [docs/review-opus.md](review-opus.md)）。
- **单步 gas 上限** 自 R-1 和 N-1 修复后覆盖宽 REF 和高内存电路（[docs/review-2.md](review-2.md)），同一任务上每个错误声明都让下一个声明的保证金翻倍（R-3）。
- **Overclock 信任 TapeOut 工厂合约的所有者。** 工厂是 UUPS 代理，所有者可以把 `isCPU` 升级成接受网表会变的合约，这种合约上的任务无法被正确争议（[docs/review-3.md](review-3.md)，I-1）。
- **结果需要等挑战期结束，** 适合批量任务、裁决和证书，不适合即时交易。
- **收入模式是假设。** 2% 的费用已写入合约；证书定价和托管监督还没有经过客户验证。
