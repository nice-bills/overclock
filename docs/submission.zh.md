# Overclock：X Layer Build X · TapeOut Accelerate 参赛说明

可按字段直接粘贴进报名表。每个数字都链接到交易或本仓库中的文件。英文原版见 [submission.md](submission.md)。

## 粘贴到报名表

**项目名称：** Overclock

**简短介绍（142 字）：**

> Overclock 在链下运行一个 X Layer 区块装不下的 TapeOut 电路，附上保证金；谁的结果有错，只需在链上重算一个门就能证明。已上线主网。我们检查了全部 7,027 台 FabX 矿机：有 80 台被 FabX 标为"已验证"，却与 FabX 自己的参考电路不一致。

**详细介绍：**

> **问题。** TapeOut 在一笔交易里逐门运行电路，所以上限大约是 80,000 个门；需要跑很多步的机器，远没到这个规模就放不下了。超过这个规模，链上拿不到结果，也就没人能信任这个结果。我们对 X Layer 主网的普查（2026 年 11 月 30 日）发现：1,864 台机器中有 1,071 台在一个区块内跑不满 1,000 步，由 238 个钱包持有。FabX 在检查上也有同样的缺口：矿机只要通过 256 个测试向量中 3 到 32 个的抽样，就被标为"已验证"。
>
> **Overclock 做什么。** 运营者在链下运行电路，附上保证金提交结果，以及覆盖每根导线取值的 Merkle 根。任何人都可以免费重跑。如果结果有错，争议会把几百万步缩小到双方分歧的那一个门，合约只根据 TapeOut 链上网表重算这一个门。作假者输掉保证金。诚实的结果只需两笔交易：直接运行要 4.41 亿 gas 的任务，只花 18.2 万 gas。同一套引擎还把 FabX 矿机与 FabX 官方参考电路对照检查，并把每个结论记录在链上的公开登记合约里。
>
> **证据。** Overclock v2 和证书登记合约已部署在 X Layer 主网（地址见下）。v1 合约在主网跑过三个任务，每个任务里都在链上抓住了作假者。在测试网上，v2 在 164 万步中的第 777,777 步抓住了作假者，并用单门检查证明 3 台 FabX 矿机有错。7,027 台 FabX 矿机中，有 10 台"已验证"矿机在 FabX 自己公布的向量上出错，另有 70 台与 FabX 的参考电路不一致；全部 1,317 个结论已记录在主网上。<!-- VERIFY count --> 我们的求值器与 TapeOut 自己的 eval/step 在主网 11,552 个电路上逐位一致，11,552 比 11,552。
>
> **首批用户。** FabX 矿机作者（粘贴钱包地址即可看到自己矿机的证书）、机器已经超出一个区块的 TapeOut 电路作者（普查里每个电路都有"运行"链接）、AI 智能体（MCP 服务器和 Claude Code 插件）、TapeCode 应用（overclock-js 库，五行代码拿到经过检查的结果）。收入：每个最终确认的任务收取 2% 协议费，已写在合约里。

**主网地址（X Layer，链 ID 196）**

| | |
|---|---|
| Overclock v2 | [`0xDC23dc7FE5C9756d604BFE6A03bCdE69Bd1922b5`](https://www.oklink.com/x-layer/address/0xDC23dc7FE5C9756d604BFE6A03bCdE69Bd1922b5)（部署[交易](https://www.oklink.com/x-layer/tx/0x91ba84fef3c9f1365d18f4383688addfd77aab404f91cd3b6db18191608fb8fc)，区块 77,725,119；挑战期 1 小时，每步争议 5 分钟，最低保证金 0.01 OKB，费率 2%） |
| 证书登记合约 | [`0x42861bC46Fa0FD28C551f13027B29038267be276`](https://www.oklink.com/x-layer/address/0x42861bC46Fa0FD28C551f13027B29038267be276)（区块 77,725,131，开启网表校验；已记录 1,317 个 FabX 结论 <!-- VERIFY count -->） |
| Overclock v1（已停用） | [`0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710`](https://www.oklink.com/x-layer/address/0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710)：三次演示运行，仍可查看 |
| 我们的 TapeOut 处理器 | [`0xb00f10bb4b2f32c561bf90e205e543d0a2395971`](https://www.oklink.com/x-layer/address/0xb00f10bb4b2f32c561bf90e205e543d0a2395971)：#4 生命游戏细胞规则（57 个门），#5 8×8 棋盘（64 个 REF 指向 #4），#6 4 位 CPU（1,437 个门，205 个 LATCH 位） |
| AlephTape 的处理器 | [`0xb00e17789f905234f1890c22e6c01015c10d2f54`](https://www.oklink.com/x-layer/address/0xb00e17789f905234f1890c22e6c01015c10d2f54)：#11，他们的手写数字识别网络（161,080 个门），在 v1 上运行 |
| FAB-Genisis 处理器（FabX 矿机） | [`0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6`](https://www.oklink.com/x-layer/address/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6) |
| FabX 参考电路处理器（`id == taskId`） | [`0x265E2580cB9c3FC059f2AA3cf20ad30F3F0A653C`](https://www.oklink.com/x-layer/address/0x265E2580cB9c3FC059f2AA3cf20ad30F3F0A653C) |

测试网（链 ID 1952）：Overclock v2 [`0x52bD3f18263c4b05cE7550B5c601780F9A495742`](https://www.oklink.com/x-layer-testnet/address/0x52bD3f18263c4b05cE7550B5c601780F9A495742)，使用 `TapeOutLocal` 替身合约，挑战期 120 秒（[testnet-run.md](testnet-run.md)）；证书登记合约 [`0x6afcE6f48644eECBA68d0b88E45496953720A904`](https://www.oklink.com/x-layer-testnet/address/0x6afcE6f48644eECBA68d0b88E45496953720A904)。

**链接**

| | |
|---|---|
| 代码仓库 | https://github.com/nice-bills/overclock（MIT 许可） |
| 网站 | https://overclock-board.onrender.com（[主网作假被抓的回放](https://overclock-board.onrender.com/#replay)、[在浏览器里运行任意电路](https://overclock-board.onrender.com/#try)、[FabX 证书](https://overclock-board.onrender.com/#certs)、[发布任务](https://overclock-board.onrender.com/#run)） |
| 演示视频 | 尚未录制（[脚本](demo-script.md)） |
| AI 智能体 | MCP 连接器 `https://overclock-mcp-mainnet.onrender.com/mcp`；Claude Code：`/plugin install overclock --marketplace nice-bills/overclock` |
| TapeCode 应用的库 | [`packages/overclock-js`](../packages/overclock-js) |
| 协议规范 | [tap-optimistic-execution.md](tap-optimistic-execution.md)，TAP 草案 |

## 目前的证据

2026 年 12 月 5 日读取；每一条都可以在链上核对，或在本仓库中复现。

- **主网 v1：** 3 个任务，每个任务里作假者都在链上被抓住并罚没，随后诚实结果被确认（[mainnet-run.md](mainnet-run.md)、[headline-demos.md](headline-demos.md)）。
- **主网 v2：** 12 月 5 日部署，目前 0 个任务。
- **测试网 v2：** 10 个任务；作假者在第 777,777 步被抓住并罚没（[testnet-run.md](testnet-run.md)）；3 台 FabX 矿机（#4890、#4897、#2346）被单门检查证明有错（[fabx-on-chain.json](fabx-on-chain.json)）。
- **FabX：** 检查了 7,027 台矿机，分为 1,317 组。10 台"已验证"矿机在 FabX 公布的向量上出错；另有 70 台在未公布的输入上与 FabX 参考电路不一致；606 台矿机所在的 42 个挑战，参考电路输出恒定，"已验证"在那里说明不了任何问题（[fabx-findings.md](fabx-findings.md)）。
- **链上证书：** 主网 1,317 个 <!-- VERIFY count -->；测试网 1,317 个，读回核对 1,317 比 1,317（[certificates-on-chain.md](certificates-on-chain.md)）。
- **正确性：** 我们的求值器与 TapeOut 线上的 `eval`/`step` 在 11,552 个电路上逐位一致（[conformance.json](conformance.json)）；415 个测试；TLA+ 模型检查了 242,326 个状态（[verification.md](verification.md)）。
- **外部用户：** 还没有。我们还没联系任何人；[census.md](census.md) 列出了首先要联系的人。

## 首批用户，以及他们如何找到我们

1. **FabX 矿机作者。** 切入点：每台已认领的矿机都已经有了结论。在网站的持有者查询里粘贴钱包地址，每台矿机显示"通过认证""未通过"（附具体出错的输入）或"参考电路不可靠"，以及它的链上记录。触达：把每位持有者自己矿机的页面发给他们，再到 FabX 的 Gate Challenge 社区。付费：烧晶体管之前按证书收费（计划中）。
2. **机器已经超出一个区块的 TapeOut 电路作者**（AlephTape、LoteGate、Covenant 等 16 个处理器）。切入点：[census.md](census.md) 为每个处理器提供"运行"链接，在浏览器里运行它最大的电路，并对比直接上链与通过 Overclock 的成本。触达：按普查名单逐一联系，再到 TapeOut 和 X Layer 开发者群。付费：2% 协议费；有状态的机器每推进一回合（`continueJob`）都会再付一次。
3. **AI 智能体。** 切入点：添加 MCP 连接器，然后问"我的 FabX 矿机对吗？"（`certify`）或"任务 2 诚实吗？"（`verify_claim`）；交易在用户自己的钱包里批准，从不需要粘贴私钥。触达：Claude Code 插件市场和 MCP 目录。
4. **TapeCode 应用。** 切入点：`overclock-js` 五行代码发布任务并读取经过检查的结果；合约可以接收 `onOverclockResult` 回调（`contracts/Machine.sol`）。触达：TapeCode 赛道；这个包已可发布，尚未上 npm。

运营者和监督者靠任务本身赚钱：诚实结果拿任务费，抓到作假者拿它一半的保证金。

## 收入模式

**合约中已实现：** 结果最终确认时，任务费的 `feeBps`（主网 v2 部署为 2%，上限 10%）进入金库，其余归运营者。被罚没的保证金也有一半进入金库。

**计划中，尚未经过客户验证：** 按证书收费；托管监督服务的订阅；通过 MCP-over-HTTP 付费使用 `verify_claim` 和结果读取。在首批持有者看到自己的证书之前，所有价格都只是假设。

**用户为什么付费：** 对这种规模的机器，直接上链根本发不出去。有基准可比的地方，诚实路径省了 17,453 倍 gas（16×16 生命游戏，v2，本地）和 42,003 倍（CPU 跑 10,000 拍，v1 主网）。**为什么持续付费：** 有状态的机器每回合都要再跑；矿机设计一改，就要重新认证。

## 工作原理


1. 任何人都可以**发布任务**：指定一个已流片的电路、输入、初始状态、运行拍数和费用。`postJob` 的设计是拒绝最坏情况下单步检查可能超出上限的电路，详见[审计报告](security-audit.md)（I-1）。R-1 和 N-1 已修复：对抗性电路形状实测最多只用到上限的 74%（[review-2](review-2.md)）。
2. 运营者附上**保证金**声明结果，保证金随费用增长：`bondFor(job) = (minBond + fee × bondBps / 10,000) << min(strikes, 32)`：每个被证明错误的声明都让下一个声明的保证金翻倍（R-3）。
3. 有异议的监督者发起**挑战**。声明方展示往下四层的 16 个节点，合约把它们逐层哈希上去核对父节点，挑战方从 16 个里选出一个：181,840 步只需 5 轮，而不是 18 轮；100 亿步只需 9 轮，而不是 34 轮。任意数量的监督者可以并行挑战同一个声明。
4. 合约**只检查那一个门**，然后结算。输家的保证金对半分：一半归赢家，一半归金库，所以作假者即使通过同伙自己结算自己的声明，每次也要损失半份保证金。
5. **强制错误**（Truebit 对"验证者困境"的解法）：运营者时不时故意提交一个错误声明，并事先做出承诺。第一个抓到它的监督者从监督者奖池里领取奖金（每笔罚没金额的一半，永远不会被 sweep 清走），上限为最低保证金（R-4、R-8）。这是设计目标：**目前没有任何部署运行着这个运营者**，所以现在监督者只能赚到作假者的保证金。
6. 无人挑战的结果会**最终确认**，任何合约都可以读取结果或接收回调。

**为什么必须是 TapeOut。** 欺诈证明需要一个合约能重新执行的"单步"。对 EVM 来说，这花了 Arbitrum 和 Optimism 多年时间。TapeOut 电路由 NAND 门构成，语义逐字节公开、存储在链上且永不改变，所以一个门*就是*那一步。只要在检查上限之内的电路（发布时没有因"检查成本过高"被拒绝，且轨迹不超过 2^64 步），一出现就能以任意规模运行，不需要仪式或重新编译。REF 让嵌套电路变成嵌套争议，LATCH 状态把一拍拍串起来，这正是零知识路线处理不了的有状态场景。（对数字识别网络，AlephTape 的零知识验证更便宜，297K gas，因为他们已经为它做过可信设置仪式。Overclock 覆盖的是其他所有电路。）

**为什么必须上链。** 核心是让陌生人信任一个不是自己算出来的结果。X Layer 上的保证金和罚没机制让这件事变得安全，而证书之所以有分量，正因为它是公开的、任何人都可以挑战。

## 使用的生态功能

- **TapeOut 的 processor 工厂与晶体管。** 演示通过 TapeOut 自己的合约铸造 NAND 和 LATCH 晶体管并流片电路。Overclock 只接受已注册 TapeOut processor（`isCPU`）上的电路任务，因为争议依赖于 TapeOut 永远不会更改网表。
- **链上网表。** 单步检查直接从 processor 的网表读取门记录。
- **`REF`。** 棋盘 64 次 REF 单元电路，证书的测试台则 REF 矿机和它的参考电路；争议可以深入到被引用的电路内部。
- **LATCH 与 `step`。** 多拍任务携带状态；测试台的计数器是一个 LATCH 寄存器；LATCH 的读和写都是可争议的单步。
- **ERC-6551 电路账户。** 在主网分叉演练中，棋盘电路自己的账户用 `continueJob` 为下一次运行付费，让机器自己持续运行。
- **FabX。** Gate Challenge 的参考电路、官方向量和矿机的认领记录，都从 FabX 的合约和公开接口读取；证书对照的是 FabX 自己的参考电路。
- **X Layer 与 OKX Wallet。** v2 和证书登记合约在主网（之前是 v1）；浏览器里和 MCP 批准页面里都有钱包流程。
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

- **v2 刚上主网：** 2026 年 12 月 5 日部署，还没有任务。目前所有 v2 争议都跑在测试网（使用 `TapeOutLocal` 替身合约，而非真正的 TapeOut）或本地链上。主网上的任务是 v1 跑的，v1 已停用。
- **参数偏保守：** 挑战期 1 小时，每步争议 5 分钟。审计建议在承载真实价值之前把挑战期设为数小时（[L-2](security-audit.md)）。
- **结论是在链下或本地链上算出来的，** 再记录到 X Layer：1,317 个中 600 个在本地链上作为 Overclock 任务结算，717 个由链下重放。"遍历全部输入"只适用于 567 组；其余是抽样序列，或已公布向量加有上限的遍历。
- **Floor 大部分仍在排队。** 填满它的运行器已经做好并测试过，但还没有大规模运行。
- **还没有外部用户，** 所有价格都未经验证。
- **强制错误只是设计，尚未运行**（任何部署都没有设置运营者），所以监督者目前只能赚作假者的保证金。
- **Overclock 信任 TapeOut 工厂合约的所有者，** 对方可以升级 `isCPU`，接受网表会变化的处理器（[review-3.md](review-3.md)，I-1）。
- **只做了内部审计，没有独立审计**（[security-audit.md](security-audit.md)）。
- **结果要等挑战期结束：** 适合批处理任务、结论和证书，不适合即时交易。
