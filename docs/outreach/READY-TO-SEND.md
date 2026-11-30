# Ready to send

Written 29 Nov 2026. **Nothing here has been sent.** Work through it top to bottom. Each block is copy-paste ready, English then 简体中文. Items marked **[AFTER MAINNET]** become true only after the v2 contract is live on X Layer mainnet; do not send those earlier.

## Do this first (two gates)

**Gate A: get this work onto `main` and let Render redeploy.** (`main` is 109 commits behind this branch; the v2 work, the review fixes and the certificates are not on it.) I checked the live site on 29 Nov. It still has the old build: #try, #run, #board and #replay work, but there are **no circuit pages** (`#c/<processor>/<id>`), no owner lookup, and it doesn't know the v2 address. The certificate files and docs the messages link to are not on `main` yet. Until you merge, links in items 3 and 4 land on the landing page, and the GitHub links 404. After the deploy, open [this page](https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/54): it should show a circuit page. Also check HANDOFF.md item 3: the testnet connector must point at the v2 contract `0x52bD…5742`.

**Gate B: v2 on mainnet** ([AFTER MAINNET]). Item 4 and post 7 of the thread need it. Deploy command: HANDOFF.md, "What's left", step 1. Your wallet holds about 0.0024 OKB: enough to deploy (about 0.0001 OKB), not enough to run a single job, because a mainnet deposit is at least 0.01 OKB. So item 4 needs the grant (or a top-up of about 0.02 OKB for one run at a time).

| # | What | Gate | Messages |
|---|---|---|---:|
| 1 | Telegram post to the hackathon group | A | 1 |
| 2 | DM to FabX | A | 1 |
| 3 | One message per FabX miner owner with a certificate | A | 8 |
| 4 | One message per top non-FabX holder | B, and after their run | 10 |
| 5 | Grant ask | now (links need A) | 1 |
| 6 | X launch thread | posts 1-6 after A, post 7 after B | 8 posts |

Send order that works: 1 and 5 together, then 2, then 3 (a few a day, starting with the three certified ones), then 6 posts 1-6, then 4 and post 7 once mainnet runs exist. Deadline for the hackathon form: 7 Dec 2026, 23:59 UTC.

**Reading the certificates honestly.** The 8 certificates were computed on a throwaway local chain with our own contract. No transaction touched X Layer. Every message says so. The site's circuit page does not show a verdict yet: it lists only certificates recorded in `web/runs.json`, and local ones are left out on purpose ([docs/runs-schema.md](https://github.com/nice-bills/overclock/blob/main/docs/runs-schema.md)). So item 3 messages link the circuit page (owner, size, cost) **and** the certificate file on GitHub. Owners can also ask Claude "is my miner correct?" through the connector (`get_certificate` / `certify`). If you settle one certificate on X Layer first (the flagship in item 5's budget), say so in the message and link its transaction.

**Owner addresses.** Miner owners were read from X Layer mainnet (`ownerOf`, read-only) on 29 Nov; #310's owner also matches [docs/census.json](https://github.com/nice-bills/overclock/blob/main/docs/census.json). Ownership can change: re-check on OKLink before sending. We only have wallet addresses, no handles. That is why item 2 asks FabX to forward.

---

## 1. Telegram: hackathon group

Gate A. One message. Post English, then the Chinese version in the same group or its 中文 room.

English:

> Hi all, Overclock here (X Layer x TapeOut). A quick status and one ask.
>
> **What it does, in plain words.** Some TapeOut circuits are too big, or need too many beats, to run in one block. We run them off-chain and post the answer with a deposit. Anyone can re-run it for free. If the answer is wrong, a challenge narrows it down to one gate, the chain re-checks just that gate, and the cheater loses the deposit.
>
> **Where we are (29 Nov)**
> - v2 has been through three rounds of security review (our own, AI-assisted, not an outside audit). Every finding is fixed. 308 tests pass.
> - v2 is live on X Layer testnet: an honest job, and a lying operator caught on-chain. Every transaction is listed: https://github.com/nice-bills/overclock/blob/main/docs/testnet-run.md
> - Mainnet still has the older v1 (3 jobs, a planted cheat caught in each). v2 on mainnet is next.
> - FabX miners: 8 checked so far, off-chain, against FabX's official reference (every input where the design has no memory). 3 certified, 3 fail FabX's own test vectors, 2 can't be judged because FabX's GC-098 reference outputs all zeros.
>
> **Try it free right now (no real money)**
> 1. Paste any circuit (processor + ID) and it runs in your browser: https://overclock-board.onrender.com/#try
> 2. Testnet: add https://overclock-mcp-testnet.onrender.com/mcp as a connector in Claude, take free OKB from the X Layer faucet, post a job and watch it settle in about 2.5 minutes.
> 3. Add https://overclock-mcp-mainnet.onrender.com/mcp as a connector (reading is free) and ask Claude "is my FabX miner correct?". It checks the miner against FabX's official tests.
>
> **The ask: about 0.15 OKB.** 0.08 for the DeWEB container (not needed if FabX hosts us), about 0.0001 to deploy v2 on mainnet, and bonds of about 0.0101 each to run the 10 biggest community circuits on mainnet (bonds come back). Details: https://github.com/nice-bills/overclock/blob/main/docs/outreach/grant-ask.md
>
> Code: https://github.com/nice-bills/overclock

简体中文:

> 大家好，我们是 Overclock（X Layer x TapeOut）。简单说一下进展，再提一个请求。
>
> **它是做什么的（说人话）。** 有些 TapeOut 电路太大，或者需要的拍数太多，一个区块跑不完。我们在链下运行，带着一笔押金把答案发到链上。任何人都能免费复算。答案不对就发起挑战，争议会缩小到唯一一个门，链上只重新核验那一个门，作弊者输掉押金。
>
> **目前进展（11 月 29 日）**
> - v2 已经过三轮安全审查（我们自己做的，AI 辅助，不是外部审计），所有发现均已修复，308 项测试通过。
> - v2 已在 X Layer 测试网上线：一个诚实任务，外加一个撒谎的 operator 在链上被抓。每笔交易都有记录：https://github.com/nice-bills/overclock/blob/main/docs/testnet-run.md
> - 主网上目前还是旧的 v1（3 个任务，每个都抓到了植入的作弊）。下一步是把 v2 部署到主网。
> - FabX 矿机：目前已在链下对照 FabX 官方参考电路检查了 8 台（无记忆的设计覆盖全部输入）。3 台通过，3 台没通过 FabX 自己的测试向量，2 台无法判定，因为 FabX 的 GC-098 参考电路输出全是 0。
>
> **现在就能免费试（不花真钱）**
> 1. 粘贴任意电路（处理器 + ID），直接在浏览器里运行：https://overclock-board.onrender.com/#try
> 2. 测试网：在 Claude 里添加连接器 https://overclock-mcp-testnet.onrender.com/mcp ，从 X Layer 水龙头领免费 OKB，发一个任务，约 2.5 分钟就能看到它结算。
> 3. 添加连接器 https://overclock-mcp-mainnet.onrender.com/mcp （读取免费），然后问 Claude"我的 FabX 矿机对吗？"，它会用 FabX 官方测试来检查矿机。
>
> **请求：约 0.15 OKB。** 0.08 用于 DeWEB 容器（如果 FabX 托管我们就不需要），约 0.0001 用于在主网部署 v2，每次运行约 0.0101 的押金用于在主网上跑社区里最大的 10 个电路（押金会退回）。详情：https://github.com/nice-bills/overclock/blob/main/docs/outreach/grant-ask.md
>
> 代码：https://github.com/nice-bills/overclock

**[AFTER MAINNET]** follow-up, one line: "v2 is now live on X Layer mainnet at <V2 ADDRESS>. First runs: <JOB LINKS>."

---

## 2. FabX: DM

Gate A. Send to the FabX team (X: @Fabx_global, or their Telegram). Wait for a reply before item 3 if you want their blessing; the certificates are free and public data, so you don't have to.

English:

> Hi FabX team, we're Overclock (https://overclock-board.onrender.com), an entry in the X Layer x TapeOut hackathon. In plain words: we run big circuits off-chain, post the answer with a deposit, and anyone can challenge it. If someone does, the chain re-checks just one gate.
>
> We used your public Gate Challenge data (the official references and the 256 vectors per challenge) to check FAB-Genisis miners against the official reference, on every input where the design has no memory, not just a sample. 8 checked so far: 3 certified, 3 fail your own official vectors (#2346 GC-094, #4890 GC-013, #4897 GC-014, all three marked verified on-chain today), 2 can't be judged because the GC-098 reference outputs zero on all 256 vectors. Details and how to reproduce: https://github.com/nice-bills/overclock/blob/main/docs/fabx-research.md
>
> Three asks:
> 1. **List our site in your DeWEB directory.** It's one self-contained page: https://overclock-board.onrender.com
> 2. **Could one of your miner containers host it?** FabX offers hosting on a miner's container. If you host our page and MCP server, we skip opening our own container (0.08 OKB) and the site lives inside your ecosystem. What would you need from us?
> 3. **Free certificates for every FabX miner.** Checking is done off-chain and costs the owner nothing. We'll go shape by shape, biggest groups first. We only know wallet addresses, so could you forward our message to owners, or tell us how they like to be reached?
>
> One question: is the GC-098 reference meant to output all zeros? If it's a bug, we'd rather help you fix it than publish around it.
>
> Thanks for the open data. It made this possible.

简体中文:

> FabX 团队你好，我们是 Overclock（https://overclock-board.onrender.com），参加 X Layer x TapeOut 黑客松。简单说：我们在链下运行大电路，带着押金把答案发到链上，任何人都可以挑战；一旦有人挑战，链上只重新核验一个门。
>
> 我们用了你们公开的 Gate Challenge 数据（每道挑战的官方参考电路和 256 个测试向量），对照官方参考电路检查 FAB-Genisis 矿机：无记忆的设计覆盖**全部输入**，而不只是抽样。目前检查了 8 台：3 台通过，3 台没通过你们自己的官方向量（#2346 GC-094、#4890 GC-013、#4897 GC-014，目前链上都标为已验证），2 台无法判定，因为 GC-098 的参考电路在 256 个向量上输出全是 0。细节和复现方法：https://github.com/nice-bills/overclock/blob/main/docs/fabx-research.md
>
> 三个请求：
> 1. **把我们的网站列入你们的 DeWEB 目录。** 它是一个自包含的单页：https://overclock-board.onrender.com
> 2. **能否用你们的矿机容器托管？** FabX 提供矿机容器托管。如果由你们托管我们的页面和 MCP 服务器，我们就不用自己开容器（0.08 OKB），网站也直接放在你们的生态里。需要我们提供什么？
> 3. **给每一台 FabX 矿机免费出证书。** 检查在链下完成，持有者不用花钱。我们会按形态一类一类做，先从最大的组开始。我们只知道钱包地址，能否请你们帮忙转发我们的消息，或告诉我们持有者喜欢怎样被联系？
>
> 一个问题：GC-098 的参考电路输出全为 0，这是有意的吗？如果是 bug，我们更愿意帮你们修，而不是绕开它发布。
>
> 感谢你们开放数据，这一切才成为可能。

---

## 3. FabX miner owners (8 personal messages)

Gate A. These can go out now: certificates are computed off-chain and cost nothing. One message per wallet. Certified owners first, then failed, then unsound. Be kind to the owners of the failed ones: the message says what we found, not that anyone did anything wrong. All 8 owners are different wallets. Miners: #54, #1648, #325, #2346, #4890, #4897, #310, #4832.

### 3.1 Miner #54: certified

| | |
|---|---|
| Send to wallet | `0x99bfE0dD4DFA1bde22b2D2b918F974834CAA729E` ([OKLink](https://www.oklink.com/x-layer/address/0x99bfE0dD4DFA1bde22b2D2b918F974834CAA729E)) |
| Processor | FAB-Genisis `0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6` |
| Circuit | #54, GC-001, 3 gates |
| Verdict | **certified** (`docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-54.json`) |
| Links in the message | [circuit page](https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/54), [certificate file](https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-54.json) |

English:

> Hi! Your FabX miner #54 (FAB-Genisis, 0x87BF…F9a6) solves GC-001, the single-bit inverter. We checked it against FabX's official reference on every possible input (2 of 2): 0 mismatches. Verdict: certified.
>
> Certificate: https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-54.json
> Your miner's page: https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/54
>
> We worked this out on our own test chain, so it cost you nothing, and it is not on X Layer yet. If you'd like it posted on X Layer for anyone to read, tell us. Questions welcome.

简体中文:

> 你好！你的 FabX 矿机 #54（FAB-Genisis，0x87BF…F9a6）求解的是 GC-001，单比特反相器。我们把它与 FabX 官方参考电路在每一种可能的输入上对比（2/2）：0 处不一致。结论：通过（certified）。
>
> 证书：https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-54.json
> 你的矿机页面：https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/54
>
> 这是在我们自己的测试链上算出来的，你不用花钱，目前还没有放到 X Layer 上。如果你希望把它发布到 X Layer 上供任何人查看，告诉我们就行。欢迎提问。

### 3.2 Miner #1648: certified

| | |
|---|---|
| Send to wallet | `0x7b653Fe7Bc46E8a199a25F2227dBcAB1954B4150` ([OKLink](https://www.oklink.com/x-layer/address/0x7b653Fe7Bc46E8a199a25F2227dBcAB1954B4150)) |
| Processor | FAB-Genisis `0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6` |
| Circuit | #1648, GC-048, 20 gates |
| Verdict | **certified** (`docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-1648.json`) |
| Links in the message | [circuit page](https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/1648), [certificate file](https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-1648.json) |

English:

> Hi! Your FabX miner #1648 (FAB-Genisis, 0x87BF…F9a6) solves GC-048, the 4-bit binary-to-Gray-code converter. We checked it against FabX's official reference on every possible input (16 of 16): 0 mismatches. Verdict: certified.
>
> Certificate: https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-1648.json
> Your miner's page: https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/1648
>
> We worked this out on our own test chain, so it cost you nothing, and it is not on X Layer yet. If you'd like it posted on X Layer for anyone to read, tell us. Questions welcome.

简体中文:

> 你好！你的 FabX 矿机 #1648（FAB-Genisis，0x87BF…F9a6）求解的是 GC-048，四位二进制转格雷码转换器。我们把它与 FabX 官方参考电路在每一种可能的输入上对比（16/16）：0 处不一致。结论：通过（certified）。
>
> 证书：https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-1648.json
> 你的矿机页面：https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/1648
>
> 这是在我们自己的测试链上算出来的，你不用花钱，目前还没有放到 X Layer 上。如果你希望把它发布到 X Layer 上供任何人查看，告诉我们就行。欢迎提问。

### 3.3 Miner #325: certified

| | |
|---|---|
| Send to wallet | `0xFF5c331039b57700ee089091b726dC42C24e6dBA` ([OKLink](https://www.oklink.com/x-layer/address/0xFF5c331039b57700ee089091b726dC42C24e6dBA)) |
| Processor | FAB-Genisis `0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6` |
| Circuit | #325, GC-031, 66 gates |
| Verdict | **certified** (`docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-325.json`) |
| Links in the message | [circuit page](https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/325), [certificate file](https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-325.json) |

English:

> Hi! Your FabX miner #325 (FAB-Genisis, 0x87BF…F9a6) solves GC-031, the 4-bit adder with carry-in. We checked it against FabX's official reference on every possible input (512 of 512): 0 mismatches. Verdict: certified.
>
> Certificate: https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-325.json
> Your miner's page: https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/325
>
> We worked this out on our own test chain, so it cost you nothing, and it is not on X Layer yet. If you'd like it posted on X Layer for anyone to read, tell us. Questions welcome.

简体中文:

> 你好！你的 FabX 矿机 #325（FAB-Genisis，0x87BF…F9a6）求解的是 GC-031，带进位输入的四位加法器。我们把它与 FabX 官方参考电路在每一种可能的输入上对比（512/512）：0 处不一致。结论：通过（certified）。
>
> 证书：https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-325.json
> 你的矿机页面：https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/325
>
> 这是在我们自己的测试链上算出来的，你不用花钱，目前还没有放到 X Layer 上。如果你希望把它发布到 X Layer 上供任何人查看，告诉我们就行。欢迎提问。

### 3.4 Miner #2346: FAILED

| | |
|---|---|
| Send to wallet | `0xF28f28FbAC9f00E2fB1c99ae879FbA40DF183F26` ([OKLink](https://www.oklink.com/x-layer/address/0xF28f28FbAC9f00E2fB1c99ae879FbA40DF183F26)) |
| Processor | FAB-Genisis `0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6` |
| Circuit | #2346, GC-094, 16 gates |
| Verdict | **FAILED** (`docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-2346.json`) |
| Links in the message | [circuit page](https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/2346), [certificate file](https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-2346.json) |

English:

> Hi! We checked your FabX miner #2346 (FAB-Genisis, 0x87BF…F9a6). It solves GC-094, the 8-bit UART receiver, and it fails 35 of FabX's 256 official test vectors. The first miss is test 17, clock cycle 4: the official answer has one output bit set, your miner leaves it 0. Verdict: failed.
>
> FabX's on-chain check still lists it as verified, because that check only samples a few vectors. Ours covers all of them. You may want to know before you rely on it.
>
> Certificate (every number is reproducible): https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-2346.json
> Your miner's page: https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/2346
>
> We worked this out on our own test chain, so it cost you nothing. Happy to re-check a fixed version, free. If we got something wrong, tell us.

简体中文:

> 你好！我们检查了你的 FabX 矿机 #2346（FAB-Genisis，0x87BF…F9a6）。它求解的是 GC-094，8 位同步 UART 接收器，它没通过 FabX 官方 256 个测试向量中的 35 个。第一个错误出现在第 17 个测试的第 4 个时钟周期：官方答案有一位输出为 1，你的矿机输出 0。 结论：不合格（failed）。
>
> FabX 链上的检查目前仍把它标为已验证，因为那个检查只抽样几个向量，而我们覆盖了全部。你也许想在依赖它之前了解这一点。
>
> 证书（所有数字都可以复现）：https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-2346.json
> 你的矿机页面：https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/2346
>
> 这是在我们自己的测试链上算出来的，你不用花钱。如果你修好了新版本，我们很乐意免费再检查一次。如果我们哪里算错了，请告诉我们。

### 3.5 Miner #4890: FAILED

| | |
|---|---|
| Send to wallet | `0x72404Fd83e6CAD26d3a4c56B93a34679E5273Ecd` ([OKLink](https://www.oklink.com/x-layer/address/0x72404Fd83e6CAD26d3a4c56B93a34679E5273Ecd)) |
| Processor | FAB-Genisis `0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6` |
| Circuit | #4890, GC-013, 1 gate |
| Verdict | **FAILED** (`docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-4890.json`) |
| Links in the message | [circuit page](https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/4890), [certificate file](https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-4890.json) |

English:

> Hi! We checked your FabX miner #4890 (FAB-Genisis, 0x87BF…F9a6). It solves GC-013, the 4-bit equality comparator, and it is a single gate that always outputs 0, so it is wrong on the 16 inputs (out of 256) where the two numbers are equal. The first miss is input 0x00: the official answer is 1, the miner says 0. Verdict: failed.
>
> FabX's on-chain check still lists it as verified, because that check only samples a few vectors. Ours covers all of them. You may want to know before you rely on it.
>
> Certificate (every number is reproducible): https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-4890.json
> Your miner's page: https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/4890
>
> We worked this out on our own test chain, so it cost you nothing. Happy to re-check a fixed version, free. If we got something wrong, tell us.

简体中文:

> 你好！我们检查了你的 FabX 矿机 #4890（FAB-Genisis，0x87BF…F9a6）。它求解的是 GC-013，四位相等比较器，它只有一个门，输出永远是 0，所以在两数相等的 16 种输入（共 256 种）上都是错的。第一个错误是输入 0x00：官方答案是 1，矿机输出 0。 结论：不合格（failed）。
>
> FabX 链上的检查目前仍把它标为已验证，因为那个检查只抽样几个向量，而我们覆盖了全部。你也许想在依赖它之前了解这一点。
>
> 证书（所有数字都可以复现）：https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-4890.json
> 你的矿机页面：https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/4890
>
> 这是在我们自己的测试链上算出来的，你不用花钱。如果你修好了新版本，我们很乐意免费再检查一次。如果我们哪里算错了，请告诉我们。

### 3.6 Miner #4897: FAILED

| | |
|---|---|
| Send to wallet | `0xE934F23aF3B9beBB599f8e165bcF8C20198E0Ed2` ([OKLink](https://www.oklink.com/x-layer/address/0xE934F23aF3B9beBB599f8e165bcF8C20198E0Ed2)) |
| Processor | FAB-Genisis `0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6` |
| Circuit | #4897, GC-014, 1 gate |
| Verdict | **FAILED** (`docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-4897.json`) |
| Links in the message | [circuit page](https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/4897), [certificate file](https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-4897.json) |

English:

> Hi! We checked your FabX miner #4897 (FAB-Genisis, 0x87BF…F9a6). It solves GC-014, the 4-bit all-zero detector, and it is a single gate that always outputs 0, so it is wrong on 1 of the 16 possible inputs: all zeros should give 1, the miner says 0. (That input repeats in FabX's test list, so it fails 16 of the 256 official vectors.) Verdict: failed.
>
> FabX's on-chain check still lists it as verified, because that check only samples a few vectors. Ours covers all of them. You may want to know before you rely on it.
>
> Certificate (every number is reproducible): https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-4897.json
> Your miner's page: https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/4897
>
> We worked this out on our own test chain, so it cost you nothing. Happy to re-check a fixed version, free. If we got something wrong, tell us.

简体中文:

> 你好！我们检查了你的 FabX 矿机 #4897（FAB-Genisis，0x87BF…F9a6）。它求解的是 GC-014，四位全零检测器，它只有一个门，输出永远是 0，所以在 16 种可能输入中有 1 种是错的：全零输入应该输出 1，矿机输出 0。（这个输入在 FabX 的测试列表里重复出现，所以官方 256 个向量里有 16 个没通过。） 结论：不合格（failed）。
>
> FabX 链上的检查目前仍把它标为已验证，因为那个检查只抽样几个向量，而我们覆盖了全部。你也许想在依赖它之前了解这一点。
>
> 证书（所有数字都可以复现）：https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-4897.json
> 你的矿机页面：https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/4897
>
> 这是在我们自己的测试链上算出来的，你不用花钱。如果你修好了新版本，我们很乐意免费再检查一次。如果我们哪里算错了，请告诉我们。

### 3.7 Miner #310: unsound reference

| | |
|---|---|
| Send to wallet | `0x3FaEa08c18Dc8A922AB748eC20cf294391557bAc` ([OKLink](https://www.oklink.com/x-layer/address/0x3FaEa08c18Dc8A922AB748eC20cf294391557bAc)) |
| Processor | FAB-Genisis `0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6` |
| Circuit | #310, GC-098, 463 gates |
| Verdict | **unsound reference** (`docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-310.json`) |
| Links in the message | [circuit page](https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/310), [certificate file](https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-310.json) |

English:

> Hi! We checked your FabX miner #310 (FAB-Genisis, 0x87BF…F9a6), which targets GC-098, the four-input, 4-bit, 3-stage sorting network. We can't give you a pass or a fail. FabX's official reference for GC-098 outputs zero on all 256 official test vectors, so matching it would prove nothing. Verdict: unsound reference (not a judgement of your design).
>
> Certificate with the details: https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-310.json
> Your miner's page: https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/310
>
> We worked this out on our own test chain, so it cost you nothing. We are asking FabX about the reference. If it gets fixed, we'll re-check yours for free.

简体中文:

> 你好！我们检查了你的 FabX 矿机 #310（FAB-Genisis，0x87BF…F9a6），它面向 GC-098，四路 4 位数三段流水排序网络。我们既不能给出通过，也不能给出不合格：FabX 官方的 GC-098 参考电路在全部 256 个官方测试向量上输出都是 0，与它一致说明不了任何事。结论：参考电路不可靠（unsound reference），这不是对你设计的评判。
>
> 带细节的证书：https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-310.json
> 你的矿机页面：https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/310
>
> 这是在我们自己的测试链上算出来的，你不用花钱。我们正在向 FabX 询问这个参考电路；如果修复了，我们会免费重新检查你的矿机。

### 3.8 Miner #4832: unsound reference

| | |
|---|---|
| Send to wallet | `0x0de086898e61E84194ca5d363157DF88E1ae1776` ([OKLink](https://www.oklink.com/x-layer/address/0x0de086898e61E84194ca5d363157DF88E1ae1776)) |
| Processor | FAB-Genisis `0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6` |
| Circuit | #4832, GC-098, 50 gates |
| Verdict | **unsound reference** (`docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-4832.json`) |
| Links in the message | [circuit page](https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/4832), [certificate file](https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-4832.json) |

English:

> Hi! We checked your FabX miner #4832 (FAB-Genisis, 0x87BF…F9a6), which targets GC-098, the four-input, 4-bit, 3-stage sorting network. We can't give you a pass or a fail. FabX's official reference for GC-098 outputs zero on all 256 official test vectors, so matching it would prove nothing. Verdict: unsound reference (not a judgement of your design). Separately, our sweep found your design differs from that reference on 32,766 of the 262,655 inputs we tried. We list that as a finding, not as a failure, because the reference itself is broken.
>
> Certificate with the details: https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-4832.json
> Your miner's page: https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/4832
>
> We worked this out on our own test chain, so it cost you nothing. We are asking FabX about the reference. If it gets fixed, we'll re-check yours for free.

简体中文:

> 你好！我们检查了你的 FabX 矿机 #4832（FAB-Genisis，0x87BF…F9a6），它面向 GC-098，四路 4 位数三段流水排序网络。我们既不能给出通过，也不能给出不合格：FabX 官方的 GC-098 参考电路在全部 256 个官方测试向量上输出都是 0，与它一致说明不了任何事。结论：参考电路不可靠（unsound reference），这不是对你设计的评判。 另外，我们扫描的 262,655 种输入里，你的设计与该参考电路在 32,766 种上不同。我们把它记为"发现"而不是"不合格"，因为参考电路本身就有问题。
>
> 带细节的证书：https://github.com/nice-bills/overclock/blob/main/docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-4832.json
> 你的矿机页面：https://overclock-board.onrender.com/#c/0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6/4832
>
> 这是在我们自己的测试链上算出来的，你不用花钱。我们正在向 FabX 询问这个参考电路；如果修复了，我们会免费重新检查你的矿机。

---

## 4. Top 10 non-FabX holders (10 personal messages)

**[AFTER MAINNET]. Send each message only after that circuit's job has finalized** (the 1-hour challenge window has to pass). One message per wallet. Order: LoteGate, Covenant (two wallets), AlephTape, My hero, TAPELIQUID, Nandverse, GateX (two wallets), Agent Standard Cells. Our own wallet (OKspace) is not in the list.

**How to run each one.** Same two steps for every holder. You run them, with your key, in your shell. I never touch a key.

```
export RPC_URL=https://rpc.xlayer.tech
export PRIVATE_KEY=0x...        # yours; never paste it anywhere else
# once, in a second terminal, and leave it running: it claims jobs and finalizes them after the window
node bin/overclock.js operator
# per holder: post the job (the exact command is in each block below)
node bin/overclock.js post --cpu <processor> --id <id> --beats <n> --fee 0.0001
```

`bin/overclock.js` uses `deployments/196.json` for the address, so run it **after** the v2 deploy has updated that file (HANDOFF.md step 1). Stateful circuits start from an all-zero state and zero inputs unless you pass `--state` / `--inputs`. If `post` says "check too costly", that circuit is bigger than v2's one-gate bound: skip it and tell the owner honestly (AlephTape's nets are built from REFs, so they should pass; LoteGate #3 measures about 8.6M of the 16M bound by my estimate from the contract's constants).

**What each run costs.** X Layer gas is about 0.02 gwei, so 1M gas is 0.00002 OKB.
- Gas for post, claim and finalize: roughly 0.5M to 3M gas per run, so **0.00001 to 0.00006 OKB**. For all 10 runs: under 0.0006 OKB.
- Job fee: 0.0001 OKB per job. You pay it as the poster and collect it as the operator (98% to you, 2% to your own treasury address), so it comes back.
- Deposit (bond): **0.0101 OKB per job** (0.01 minimum plus the fee), locked during the 1-hour window, then **refunded**.
- If you run them one at a time you need about 0.0101 OKB plus gas at once. All 10 at once need about 0.1 OKB locked; the budget in item 5 assumes up to 5 at once.

"Directly on-chain" in each block is gates x beats x 2,400 gas (the lowest per-gate figure we measured, [docs/census.md](https://github.com/nice-bills/overclock/blob/main/docs/census.md)) against a 210M-gas block.

Replace `<CLAIM TX>` in each message with the link to the claim transaction the operator printed. If you want a job link, the board shows it too: https://overclock-board.onrender.com/#board.

### 4.1 LoteGate, circuit #3

| | |
|---|---|
| Send to wallet | `0x92809f2837f708163d375960063C8A3156fCeACb` ([OKLink](https://www.oklink.com/x-layer/address/0x92809f2837f708163d375960063C8A3156fCeACb)) |
| Circuit | processor `0xAa13ae45b0B2D52f210Ad7Ef12997113a0ebAF21` #3, 4,863 gates, 243 state bits |
| Beats | 1,000 |
| Directly on-chain | about 11,671M gas (55.6 blocks of 210M) |
| Run it | `node bin/overclock.js post --cpu 0xAa13ae45b0B2D52f210Ad7Ef12997113a0ebAF21 --id 3 --beats 1000 --fee 0.0001` |
| Or in an MCP client | `run_circuit` with processor `0xAa13ae45b0B2D52f210Ad7Ef12997113a0ebAF21`, id `3`, beats `1000`, post `true`, fee `0.0001` |

English:

> Hi! We're Overclock. We run TapeOut circuits that are too big for a block. In plain words: we run the circuit off-chain and post the answer on X Layer with a deposit, and anyone can challenge it.
>
> On mainnet, TapeOut can only run about 17 beats of your circuit LoteGate #3 (4,863 gates) in one block. We ran 1,000 beats of it.
>
> Your circuit's page: https://overclock-board.onrender.com/#c/0xAa13ae45b0B2D52f210Ad7Ef12997113a0ebAF21/3
> The run: https://www.oklink.com/x-layer/tx/<CLAIM TX>
> For scale: running it directly would take about 56 blocks for 1,000 beats, so it can't be sent as one transaction. Our gas for it was under 0.0001 OKB.
>
> It's yours to share. If you want more beats or your own inputs, tell us. If anything on the page looks wrong, tell us too: that's what the challenge window is for.

简体中文:

> 你好！我们是 Overclock，专门运行那些大到一个区块跑不动的 TapeOut 电路。简单说：我们在链下运行电路，带着押金把答案发到 X Layer 上，任何人都可以挑战。
>
> 在主网上，TapeOut 在一个区块里只能跑你的电路 LoteGate #3（4,863 门）约 17 拍。我们跑了 1,000 拍。
>
> 你的电路页面：https://overclock-board.onrender.com/#c/0xAa13ae45b0B2D52f210Ad7Ef12997113a0ebAF21/3
> 本次运行：https://www.oklink.com/x-layer/tx/<CLAIM TX>
> 对比一下：直接在链上运行跑 1,000 拍约要 56 个区块，根本没法作为一笔交易发送。我们这次的 gas 不到 0.0001 OKB。
>
> 页面可以随意分享。想要更多拍数或你自己的输入，告诉我们。页面上有任何看起来不对的地方也请告诉我们：这正是挑战窗口存在的意义。

### 4.2 Covenant, circuit #2

| | |
|---|---|
| Send to wallet | `0xB722a4bDE4EfEe08Be938E2103d7a44C498dd356` ([OKLink](https://www.oklink.com/x-layer/address/0xB722a4bDE4EfEe08Be938E2103d7a44C498dd356)) |
| Circuit | processor `0xaC90A95bd11eb67A2dD83Ab7ecc0Ea9B521dEF0b` #2, 1,952 gates, 64 state bits |
| Beats | 1,000 |
| Directly on-chain | about 4,685M gas (22.3 blocks of 210M) |
| Run it | `node bin/overclock.js post --cpu 0xaC90A95bd11eb67A2dD83Ab7ecc0Ea9B521dEF0b --id 2 --beats 1000 --fee 0.0001` |
| Or in an MCP client | `run_circuit` with processor `0xaC90A95bd11eb67A2dD83Ab7ecc0Ea9B521dEF0b`, id `2`, beats `1000`, post `true`, fee `0.0001` |

English:

> Hi! We're Overclock. We run TapeOut circuits that are too big for a block. In plain words: we run the circuit off-chain and post the answer on X Layer with a deposit, and anyone can challenge it.
>
> On mainnet, TapeOut can only run about 44 beats of your circuit Covenant #2 (1,952 gates) in one block. We ran 1,000 beats of it.
>
> Your circuit's page: https://overclock-board.onrender.com/#c/0xaC90A95bd11eb67A2dD83Ab7ecc0Ea9B521dEF0b/2
> The run: https://www.oklink.com/x-layer/tx/<CLAIM TX>
> For scale: running it directly would take about 22 blocks for 1,000 beats, so it can't be sent as one transaction. Our gas for it was under 0.0001 OKB.
>
> It's yours to share. If you want more beats or your own inputs, tell us. If anything on the page looks wrong, tell us too: that's what the challenge window is for.

简体中文:

> 你好！我们是 Overclock，专门运行那些大到一个区块跑不动的 TapeOut 电路。简单说：我们在链下运行电路，带着押金把答案发到 X Layer 上，任何人都可以挑战。
>
> 在主网上，TapeOut 在一个区块里只能跑你的电路 Covenant #2（1,952 门）约 44 拍。我们跑了 1,000 拍。
>
> 你的电路页面：https://overclock-board.onrender.com/#c/0xaC90A95bd11eb67A2dD83Ab7ecc0Ea9B521dEF0b/2
> 本次运行：https://www.oklink.com/x-layer/tx/<CLAIM TX>
> 对比一下：直接在链上运行跑 1,000 拍约要 22 个区块，根本没法作为一笔交易发送。我们这次的 gas 不到 0.0001 OKB。
>
> 页面可以随意分享。想要更多拍数或你自己的输入，告诉我们。页面上有任何看起来不对的地方也请告诉我们：这正是挑战窗口存在的意义。

### 4.3 Covenant, circuit #1

| | |
|---|---|
| Send to wallet | `0x84cE7bAe1b788C7aD985D57721cA428b401aE34D` ([OKLink](https://www.oklink.com/x-layer/address/0x84cE7bAe1b788C7aD985D57721cA428b401aE34D)) |
| Circuit | processor `0xaC90A95bd11eb67A2dD83Ab7ecc0Ea9B521dEF0b` #1, 118 gates, 9 state bits |
| Beats | 1,000 |
| Directly on-chain | about 283M gas (1.3 blocks of 210M) |
| Run it | `node bin/overclock.js post --cpu 0xaC90A95bd11eb67A2dD83Ab7ecc0Ea9B521dEF0b --id 1 --beats 1000 --fee 0.0001` |
| Or in an MCP client | `run_circuit` with processor `0xaC90A95bd11eb67A2dD83Ab7ecc0Ea9B521dEF0b`, id `1`, beats `1000`, post `true`, fee `0.0001` |

English:

> Hi! We're Overclock. We run TapeOut circuits that are too big for a block. In plain words: we run the circuit off-chain and post the answer on X Layer with a deposit, and anyone can challenge it.
>
> On mainnet, TapeOut can only run about 741 beats of your circuit Covenant #1 (118 gates) in one block. We ran 1,000 beats of it.
>
> Your circuit's page: https://overclock-board.onrender.com/#c/0xaC90A95bd11eb67A2dD83Ab7ecc0Ea9B521dEF0b/1
> The run: https://www.oklink.com/x-layer/tx/<CLAIM TX>
> For scale: running it directly would take about 1.3 blocks for 1,000 beats, so it can't be sent as one transaction. Our gas for it was under 0.0001 OKB.
>
> It's yours to share. If you want more beats or your own inputs, tell us. If anything on the page looks wrong, tell us too: that's what the challenge window is for.

简体中文:

> 你好！我们是 Overclock，专门运行那些大到一个区块跑不动的 TapeOut 电路。简单说：我们在链下运行电路，带着押金把答案发到 X Layer 上，任何人都可以挑战。
>
> 在主网上，TapeOut 在一个区块里只能跑你的电路 Covenant #1（118 门）约 741 拍。我们跑了 1,000 拍。
>
> 你的电路页面：https://overclock-board.onrender.com/#c/0xaC90A95bd11eb67A2dD83Ab7ecc0Ea9B521dEF0b/1
> 本次运行：https://www.oklink.com/x-layer/tx/<CLAIM TX>
> 对比一下：直接在链上运行跑 1,000 拍约要 1.3 个区块，根本没法作为一笔交易发送。我们这次的 gas 不到 0.0001 OKB。
>
> 页面可以随意分享。想要更多拍数或你自己的输入，告诉我们。页面上有任何看起来不对的地方也请告诉我们：这正是挑战窗口存在的意义。

### 4.4 AlephTape, circuit #21 (too big for a block even once)

| | |
|---|---|
| Send to wallet | `0x65E9483960015EBDDC9EE37b184211E2802d9bcd` ([OKLink](https://www.oklink.com/x-layer/address/0x65E9483960015EBDDC9EE37b184211E2802d9bcd)) |
| Circuit | processor `0xb00E17789f905234F1890C22E6C01015c10d2f54` #21, 174,984 gates, 0 state bits |
| Beats | 1 (stateless: one evaluation) |
| Directly on-chain | about 420M gas (2.0 blocks of 210M) |
| Run it | `node bin/overclock.js post --cpu 0xb00E17789f905234F1890C22E6C01015c10d2f54 --id 21 --beats 1 --fee 0.0001` |
| Or in an MCP client | `run_circuit` with processor `0xb00E17789f905234F1890C22E6C01015c10d2f54`, id `21`, beats `1`, post `true`, fee `0.0001` |

English:

> Hi! We're Overclock. We run TapeOut circuits that are too big for a block. In plain words: we run the circuit off-chain and post the answer on X Layer with a deposit, and anyone can challenge it.
>
> On mainnet, your circuit AlephTape #21 (174,984 gates) is too big for TapeOut to run even once in a block (about 2 blocks). We ran it once, end to end.
>
> Your circuit's page: https://overclock-board.onrender.com/#c/0xb00E17789f905234F1890C22E6C01015c10d2f54/21
> The run: https://www.oklink.com/x-layer/tx/<CLAIM TX>
> For scale: running it directly would take 2.0 blocks for one run, so it can't be sent as one transaction. Our gas for it was under 0.0001 OKB.
>
> It's yours to share. If you want more beats or your own inputs, tell us. If anything on the page looks wrong, tell us too: that's what the challenge window is for.

简体中文:

> 你好！我们是 Overclock，专门运行那些大到一个区块跑不动的 TapeOut 电路。简单说：我们在链下运行电路，带着押金把答案发到 X Layer 上，任何人都可以挑战。
>
> 在主网上，你的电路 AlephTape #21（174,984 门）太大，TapeOut 在一个区块里连一次都跑不完（约需 2 个区块）。我们完整地跑了一次。
>
> 你的电路页面：https://overclock-board.onrender.com/#c/0xb00E17789f905234F1890C22E6C01015c10d2f54/21
> 本次运行：https://www.oklink.com/x-layer/tx/<CLAIM TX>
> 对比一下：直接在链上运行跑一次要 2.0 个区块，根本没法作为一笔交易发送。我们这次的 gas 不到 0.0001 OKB。
>
> 页面可以随意分享。想要更多拍数或你自己的输入，告诉我们。页面上有任何看起来不对的地方也请告诉我们：这正是挑战窗口存在的意义。

### 4.5 My hero, circuit #3

| | |
|---|---|
| Send to wallet | `0xAd50Ee6E2F125F2F3296DA12F1c8d8ab90CBAdC2` ([OKLink](https://www.oklink.com/x-layer/address/0xAd50Ee6E2F125F2F3296DA12F1c8d8ab90CBAdC2)) |
| Circuit | processor `0x3eF052277Ce24838A0cdDFAC915039B89cbcc783` #3, 683 gates, 631 state bits |
| Beats | 1,000 |
| Directly on-chain | about 1,639M gas (7.8 blocks of 210M) |
| Run it | `node bin/overclock.js post --cpu 0x3eF052277Ce24838A0cdDFAC915039B89cbcc783 --id 3 --beats 1000 --fee 0.0001` |
| Or in an MCP client | `run_circuit` with processor `0x3eF052277Ce24838A0cdDFAC915039B89cbcc783`, id `3`, beats `1000`, post `true`, fee `0.0001` |

English:

> Hi! We're Overclock. We run TapeOut circuits that are too big for a block. In plain words: we run the circuit off-chain and post the answer on X Layer with a deposit, and anyone can challenge it.
>
> On mainnet, TapeOut can only run about 128 beats of your circuit My hero #3 (683 gates) in one block. We ran 1,000 beats of it.
>
> Your circuit's page: https://overclock-board.onrender.com/#c/0x3eF052277Ce24838A0cdDFAC915039B89cbcc783/3
> The run: https://www.oklink.com/x-layer/tx/<CLAIM TX>
> For scale: running it directly would take about 7.8 blocks for 1,000 beats, so it can't be sent as one transaction. Our gas for it was under 0.0001 OKB.
>
> It's yours to share. If you want more beats or your own inputs, tell us. If anything on the page looks wrong, tell us too: that's what the challenge window is for.

简体中文:

> 你好！我们是 Overclock，专门运行那些大到一个区块跑不动的 TapeOut 电路。简单说：我们在链下运行电路，带着押金把答案发到 X Layer 上，任何人都可以挑战。
>
> 在主网上，TapeOut 在一个区块里只能跑你的电路 My hero #3（683 门）约 128 拍。我们跑了 1,000 拍。
>
> 你的电路页面：https://overclock-board.onrender.com/#c/0x3eF052277Ce24838A0cdDFAC915039B89cbcc783/3
> 本次运行：https://www.oklink.com/x-layer/tx/<CLAIM TX>
> 对比一下：直接在链上运行跑 1,000 拍约要 7.8 个区块，根本没法作为一笔交易发送。我们这次的 gas 不到 0.0001 OKB。
>
> 页面可以随意分享。想要更多拍数或你自己的输入，告诉我们。页面上有任何看起来不对的地方也请告诉我们：这正是挑战窗口存在的意义。

### 4.6 TAPELIQUID, circuit #657

| | |
|---|---|
| Send to wallet | `0x62Ae0B5812db2a5bd1BD54428a699Ec3F7271317` ([OKLink](https://www.oklink.com/x-layer/address/0x62Ae0B5812db2a5bd1BD54428a699Ec3F7271317)) |
| Circuit | processor `0x69F663931209096037474d7C20402232E5C762cA` #657, 450 gates, 50 state bits |
| Beats | 1,000 |
| Directly on-chain | about 1,080M gas (5.1 blocks of 210M) |
| Run it | `node bin/overclock.js post --cpu 0x69F663931209096037474d7C20402232E5C762cA --id 657 --beats 1000 --fee 0.0001` |
| Or in an MCP client | `run_circuit` with processor `0x69F663931209096037474d7C20402232E5C762cA`, id `657`, beats `1000`, post `true`, fee `0.0001` |

English:

> Hi! We're Overclock. We run TapeOut circuits that are too big for a block. In plain words: we run the circuit off-chain and post the answer on X Layer with a deposit, and anyone can challenge it.
>
> On mainnet, TapeOut can only run about 194 beats of your circuit TAPELIQUID #657 (450 gates) in one block. We ran 1,000 beats of it.
>
> Your circuit's page: https://overclock-board.onrender.com/#c/0x69F663931209096037474d7C20402232E5C762cA/657
> The run: https://www.oklink.com/x-layer/tx/<CLAIM TX>
> For scale: running it directly would take about 5.1 blocks for 1,000 beats, so it can't be sent as one transaction. Our gas for it was under 0.0001 OKB.
>
> It's yours to share. If you want more beats or your own inputs, tell us. If anything on the page looks wrong, tell us too: that's what the challenge window is for.

简体中文:

> 你好！我们是 Overclock，专门运行那些大到一个区块跑不动的 TapeOut 电路。简单说：我们在链下运行电路，带着押金把答案发到 X Layer 上，任何人都可以挑战。
>
> 在主网上，TapeOut 在一个区块里只能跑你的电路 TAPELIQUID #657（450 门）约 194 拍。我们跑了 1,000 拍。
>
> 你的电路页面：https://overclock-board.onrender.com/#c/0x69F663931209096037474d7C20402232E5C762cA/657
> 本次运行：https://www.oklink.com/x-layer/tx/<CLAIM TX>
> 对比一下：直接在链上运行跑 1,000 拍约要 5.1 个区块，根本没法作为一笔交易发送。我们这次的 gas 不到 0.0001 OKB。
>
> 页面可以随意分享。想要更多拍数或你自己的输入，告诉我们。页面上有任何看起来不对的地方也请告诉我们：这正是挑战窗口存在的意义。

### 4.7 Nandverse Foundry, circuit #1

| | |
|---|---|
| Send to wallet | `0xB5c09B3322e21D459570c9C882d56f5b0769559E` ([OKLink](https://www.oklink.com/x-layer/address/0xB5c09B3322e21D459570c9C882d56f5b0769559E)) |
| Circuit | processor `0x57E9e1111f42F448126A9F12b2b3f99a79dd1A44` #1, 119 gates, 1 state bits |
| Beats | 1,000 |
| Directly on-chain | about 286M gas (1.4 blocks of 210M) |
| Run it | `node bin/overclock.js post --cpu 0x57E9e1111f42F448126A9F12b2b3f99a79dd1A44 --id 1 --beats 1000 --fee 0.0001` |
| Or in an MCP client | `run_circuit` with processor `0x57E9e1111f42F448126A9F12b2b3f99a79dd1A44`, id `1`, beats `1000`, post `true`, fee `0.0001` |

English:

> Hi! We're Overclock. We run TapeOut circuits that are too big for a block. In plain words: we run the circuit off-chain and post the answer on X Layer with a deposit, and anyone can challenge it.
>
> On mainnet, TapeOut can only run about 735 beats of your circuit Nandverse Foundry #1 (119 gates) in one block. We ran 1,000 beats of it.
>
> Your circuit's page: https://overclock-board.onrender.com/#c/0x57E9e1111f42F448126A9F12b2b3f99a79dd1A44/1
> The run: https://www.oklink.com/x-layer/tx/<CLAIM TX>
> For scale: running it directly would take about 1.4 blocks for 1,000 beats, so it can't be sent as one transaction. Our gas for it was under 0.0001 OKB.
>
> It's yours to share. If you want more beats or your own inputs, tell us. If anything on the page looks wrong, tell us too: that's what the challenge window is for.

简体中文:

> 你好！我们是 Overclock，专门运行那些大到一个区块跑不动的 TapeOut 电路。简单说：我们在链下运行电路，带着押金把答案发到 X Layer 上，任何人都可以挑战。
>
> 在主网上，TapeOut 在一个区块里只能跑你的电路 Nandverse Foundry #1（119 门）约 735 拍。我们跑了 1,000 拍。
>
> 你的电路页面：https://overclock-board.onrender.com/#c/0x57E9e1111f42F448126A9F12b2b3f99a79dd1A44/1
> 本次运行：https://www.oklink.com/x-layer/tx/<CLAIM TX>
> 对比一下：直接在链上运行跑 1,000 拍约要 1.4 个区块，根本没法作为一笔交易发送。我们这次的 gas 不到 0.0001 OKB。
>
> 页面可以随意分享。想要更多拍数或你自己的输入，告诉我们。页面上有任何看起来不对的地方也请告诉我们：这正是挑战窗口存在的意义。

### 4.8 GateX, circuit #3

| | |
|---|---|
| Send to wallet | `0x845d8071A14f869caf6B12De9426f27D419aDc3f` ([OKLink](https://www.oklink.com/x-layer/address/0x845d8071A14f869caf6B12De9426f27D419aDc3f)) |
| Circuit | processor `0x95AaacaA8aAECF6d215706d3E7FFF255a35c59Ed` #3, 100 gates, 2 state bits |
| Beats | 1,000 |
| Directly on-chain | about 240M gas (1.1 blocks of 210M) |
| Run it | `node bin/overclock.js post --cpu 0x95AaacaA8aAECF6d215706d3E7FFF255a35c59Ed --id 3 --beats 1000 --fee 0.0001` |
| Or in an MCP client | `run_circuit` with processor `0x95AaacaA8aAECF6d215706d3E7FFF255a35c59Ed`, id `3`, beats `1000`, post `true`, fee `0.0001` |

English:

> Hi! We're Overclock. We run TapeOut circuits that are too big for a block. In plain words: we run the circuit off-chain and post the answer on X Layer with a deposit, and anyone can challenge it.
>
> On mainnet, TapeOut can only run about 875 beats of your circuit GateX #3 (100 gates) in one block. We ran 1,000 beats of it.
>
> Your circuit's page: https://overclock-board.onrender.com/#c/0x95AaacaA8aAECF6d215706d3E7FFF255a35c59Ed/3
> The run: https://www.oklink.com/x-layer/tx/<CLAIM TX>
> For scale: running it directly would take about 1.1 blocks for 1,000 beats, so it can't be sent as one transaction. Our gas for it was under 0.0001 OKB.
>
> It's yours to share. If you want more beats or your own inputs, tell us. If anything on the page looks wrong, tell us too: that's what the challenge window is for.

简体中文:

> 你好！我们是 Overclock，专门运行那些大到一个区块跑不动的 TapeOut 电路。简单说：我们在链下运行电路，带着押金把答案发到 X Layer 上，任何人都可以挑战。
>
> 在主网上，TapeOut 在一个区块里只能跑你的电路 GateX #3（100 门）约 875 拍。我们跑了 1,000 拍。
>
> 你的电路页面：https://overclock-board.onrender.com/#c/0x95AaacaA8aAECF6d215706d3E7FFF255a35c59Ed/3
> 本次运行：https://www.oklink.com/x-layer/tx/<CLAIM TX>
> 对比一下：直接在链上运行跑 1,000 拍约要 1.1 个区块，根本没法作为一笔交易发送。我们这次的 gas 不到 0.0001 OKB。
>
> 页面可以随意分享。想要更多拍数或你自己的输入，告诉我们。页面上有任何看起来不对的地方也请告诉我们：这正是挑战窗口存在的意义。

### 4.9 GateX, circuit #2

| | |
|---|---|
| Send to wallet | `0x9Fa5db29dfc46E9BfDdE271E44364d4bA64244c4` ([OKLink](https://www.oklink.com/x-layer/address/0x9Fa5db29dfc46E9BfDdE271E44364d4bA64244c4)) |
| Circuit | processor `0x95AaacaA8aAECF6d215706d3E7FFF255a35c59Ed` #2, 100 gates, 2 state bits |
| Beats | 1,000 |
| Directly on-chain | about 240M gas (1.1 blocks of 210M) |
| Run it | `node bin/overclock.js post --cpu 0x95AaacaA8aAECF6d215706d3E7FFF255a35c59Ed --id 2 --beats 1000 --fee 0.0001` |
| Or in an MCP client | `run_circuit` with processor `0x95AaacaA8aAECF6d215706d3E7FFF255a35c59Ed`, id `2`, beats `1000`, post `true`, fee `0.0001` |

English:

> Hi! We're Overclock. We run TapeOut circuits that are too big for a block. In plain words: we run the circuit off-chain and post the answer on X Layer with a deposit, and anyone can challenge it.
>
> On mainnet, TapeOut can only run about 875 beats of your circuit GateX #2 (100 gates) in one block. We ran 1,000 beats of it.
>
> Your circuit's page: https://overclock-board.onrender.com/#c/0x95AaacaA8aAECF6d215706d3E7FFF255a35c59Ed/2
> The run: https://www.oklink.com/x-layer/tx/<CLAIM TX>
> For scale: running it directly would take about 1.1 blocks for 1,000 beats, so it can't be sent as one transaction. Our gas for it was under 0.0001 OKB.
>
> It's yours to share. If you want more beats or your own inputs, tell us. If anything on the page looks wrong, tell us too: that's what the challenge window is for.

简体中文:

> 你好！我们是 Overclock，专门运行那些大到一个区块跑不动的 TapeOut 电路。简单说：我们在链下运行电路，带着押金把答案发到 X Layer 上，任何人都可以挑战。
>
> 在主网上，TapeOut 在一个区块里只能跑你的电路 GateX #2（100 门）约 875 拍。我们跑了 1,000 拍。
>
> 你的电路页面：https://overclock-board.onrender.com/#c/0x95AaacaA8aAECF6d215706d3E7FFF255a35c59Ed/2
> 本次运行：https://www.oklink.com/x-layer/tx/<CLAIM TX>
> 对比一下：直接在链上运行跑 1,000 拍约要 1.1 个区块，根本没法作为一笔交易发送。我们这次的 gas 不到 0.0001 OKB。
>
> 页面可以随意分享。想要更多拍数或你自己的输入，告诉我们。页面上有任何看起来不对的地方也请告诉我们：这正是挑战窗口存在的意义。

### 4.10 Agent Standard Cells, circuit #2

| | |
|---|---|
| Send to wallet | `0x60FDa8130B7341027147a1B88CD4c2A1AF44eCD0` ([OKLink](https://www.oklink.com/x-layer/address/0x60FDa8130B7341027147a1B88CD4c2A1AF44eCD0)) |
| Circuit | processor `0x6586C806b192B167E3D56AD669Ee60fcb16C3082` #2, 112 gates, 4 state bits |
| Beats | 1,000 |
| Directly on-chain | about 269M gas (1.3 blocks of 210M) |
| Run it | `node bin/overclock.js post --cpu 0x6586C806b192B167E3D56AD669Ee60fcb16C3082 --id 2 --beats 1000 --fee 0.0001` |
| Or in an MCP client | `run_circuit` with processor `0x6586C806b192B167E3D56AD669Ee60fcb16C3082`, id `2`, beats `1000`, post `true`, fee `0.0001` |

English:

> Hi! We're Overclock. We run TapeOut circuits that are too big for a block. In plain words: we run the circuit off-chain and post the answer on X Layer with a deposit, and anyone can challenge it.
>
> On mainnet, TapeOut can only run about 781 beats of your circuit Agent Standard Cells #2 (112 gates) in one block. We ran 1,000 beats of it.
>
> Your circuit's page: https://overclock-board.onrender.com/#c/0x6586C806b192B167E3D56AD669Ee60fcb16C3082/2
> The run: https://www.oklink.com/x-layer/tx/<CLAIM TX>
> For scale: running it directly would take about 1.3 blocks for 1,000 beats, so it can't be sent as one transaction. Our gas for it was under 0.0001 OKB.
>
> It's yours to share. If you want more beats or your own inputs, tell us. If anything on the page looks wrong, tell us too: that's what the challenge window is for.

简体中文:

> 你好！我们是 Overclock，专门运行那些大到一个区块跑不动的 TapeOut 电路。简单说：我们在链下运行电路，带着押金把答案发到 X Layer 上，任何人都可以挑战。
>
> 在主网上，TapeOut 在一个区块里只能跑你的电路 Agent Standard Cells #2（112 门）约 781 拍。我们跑了 1,000 拍。
>
> 你的电路页面：https://overclock-board.onrender.com/#c/0x6586C806b192B167E3D56AD669Ee60fcb16C3082/2
> 本次运行：https://www.oklink.com/x-layer/tx/<CLAIM TX>
> 对比一下：直接在链上运行跑 1,000 拍约要 1.3 个区块，根本没法作为一笔交易发送。我们这次的 gas 不到 0.0001 OKB。
>
> 页面可以随意分享。想要更多拍数或你自己的输入，告诉我们。页面上有任何看起来不对的地方也请告诉我们：这正是挑战窗口存在的意义。

---

## 5. Grant ask

Now. Target: the TapeOut community ecosystem fund's XLayer Builder Grants (co-run with TapeOutX), or the hackathon's support channel (item 1 already carries the short version). The same text lives in [grant-ask.md](grant-ask.md).

English:

> **Project.** Overclock runs TapeOut circuits that are too big or too long for one block. In plain words: we run your circuit off-chain and post the answer with a deposit that anyone can challenge. If the answer is wrong, the dispute narrows to one gate, the chain re-checks that gate, and the cheater loses the deposit. An honest answer finalizes and any contract can read it.
>
> **What is true today** (every line has a file or a transaction in the repo)
> - **v2 is built and reviewed.** 16-way disputes (5 rounds instead of 18), deposits that scale with the job, results other contracts can read. It has been through three rounds of security review, ours and AI-assisted, not an outside audit ([docs/review-opus.md](https://github.com/nice-bills/overclock/blob/main/docs/review-opus.md), [review-2](https://github.com/nice-bills/overclock/blob/main/docs/review-2.md), [review-3](https://github.com/nice-bills/overclock/blob/main/docs/review-3.md)). Every finding is fixed. 308 tests.
> - **v2 is live on X Layer testnet** at `0x52bD3f18263c4b05cE7550B5c601780F9A495742`: an honest job and a lying operator caught on-chain, every transaction listed in [docs/testnet-run.md](https://github.com/nice-bills/overclock/blob/main/docs/testnet-run.md). Testnet uses a stand-in for TapeOut, not the real one.
> - **Mainnet has v1** at `0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710` (retired once v2 is live): 3 jobs, a planted cheat caught in each. A 4-bit CPU ran 10,000 beats for 816K gas against 34.3B directly (42,003x less); AlephTape's 161K-gate digit net ran 173x cheaper ([docs/headline-demos.md](https://github.com/nice-bills/overclock/blob/main/docs/headline-demos.md)).
> - **Our evaluator matches TapeOut's own `eval`/`step` on 11,552 of 11,552 mainnet circuits** ([docs/conformance.json](https://github.com/nice-bills/overclock/blob/main/docs/conformance.json)).
> - **FabX miner certificates.** 8 checked off-chain against FabX's official reference (every input where the design has no memory) ([docs/certificates/](https://github.com/nice-bills/overclock/blob/main/docs/certificates)): 3 certified, 3 fail FabX's own official vectors (all 3 marked verified on-chain), 2 can't be judged because FabX's GC-098 reference outputs all zeros ([docs/fabx-research.md](https://github.com/nice-bills/overclock/blob/main/docs/fabx-research.md)).
> - **The census** ([docs/census.md](https://github.com/nice-bills/overclock/blob/main/docs/census.md)): 12,027 circuits on 463 processors (30 Nov); 1,071 machines can't run 1,000 beats in a block, held by 238 wallets; 7 AlephTape nets can't run even once.
>
> **What the grant pays for** (X Layer gas is about 0.02 gwei, so transactions are cheap; the money is mostly deposits and one fee)
>
> | Item | OKB | Comes back? |
> |---|---:|---|
> | DeWEB container (ERC-6551 fee), to publish the site | 0.08 | No. Skip it if FabX hosts us |
> | Deploy v2 on mainnet (about 4M gas) | ~0.0001 | No |
> | Deposits for running the 10 biggest community circuits: 0.0101 each (0.01 minimum + the job fee), up to 5 locked at once | 0.0505 | Yes, after each 1-hour challenge window |
> | Job fees for those 10 runs (0.0001 each; we are also the operator that collects them) | 0.001 | Mostly (98% to us as operator, 2% to our own treasury) |
> | Gas for those 10 runs (up to about 3M gas each) | ~0.0006 | No |
> | One flagship FabX certificate settled on X Layer (tape out one test bench) | ~0.005 | No |
> | Margin for retries | ~0.013 | |
> | **Total** | **0.15** | about 0.086 is spent for good; about 0.051 comes back |
>
> Without the container (if FabX hosts us), the ask is about 0.07 OKB. Our wallet holds about 0.0024 OKB. That pays for the v2 deploy but not for a single claim, because a mainnet deposit is at least 0.01 OKB. So without this grant nothing runs on mainnet.
>
> **What we do with it.** Deploy v2 on mainnet, run each of the 10 biggest non-FabX circuits (LoteGate, Covenant, AlephTape, My hero, TAPELIQUID, Nandverse, GateX, Agent Standard Cells), message each owner their page, issue one FabX certificate on X Layer, and publish the site.
>
> Open source: https://github.com/nice-bills/overclock. Site: https://overclock-board.onrender.com.

简体中文:

> **项目。** Overclock 运行那些对一个区块来说太大或太长的 TapeOut 电路。简单说：我们在链下运行你的电路，带着一笔任何人都能挑战的押金把答案发到链上。答案有误时，争议会缩小到唯一一个门，链上重新核验那个门，作弊者输掉押金。诚实的答案最终确认后，任何合约都能读取。
>
> **今天已经成立的事实**（每一条在仓库里都有文件或交易可查）
> - **v2 已完成并审查过。** 16 路切分争议（5 轮而不是 18 轮）、随任务增长的押金、可被其他合约读取的结果。已经过三轮安全审查，是我们自己做的、AI 辅助的，不是外部审计（[review-opus](https://github.com/nice-bills/overclock/blob/main/docs/review-opus.md)、[review-2](https://github.com/nice-bills/overclock/blob/main/docs/review-2.md)、[review-3](https://github.com/nice-bills/overclock/blob/main/docs/review-3.md)），所有发现均已修复，308 项测试。
> - **v2 已在 X Layer 测试网上线**，地址 `0x52bD3f18263c4b05cE7550B5c601780F9A495742`：一个诚实任务，外加一个撒谎的 operator 在链上被抓，每笔交易见 [docs/testnet-run.md](https://github.com/nice-bills/overclock/blob/main/docs/testnet-run.md)。测试网用的是 TapeOut 的替身，不是真正的 TapeOut。
> - **主网目前是 v1**，地址 `0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710`（v2 上线后退役）：3 个任务，每个都抓到了植入的作弊。一台 4 位 CPU 跑 10,000 拍只用 816K gas，直接跑要 34.3B（便宜 42,003 倍）；AlephTape 161K 门的数字识别网络便宜 173 倍（[docs/headline-demos.md](https://github.com/nice-bills/overclock/blob/main/docs/headline-demos.md)）。
> - **我们的求值器与 TapeOut 自己的 `eval`/`step` 在 11,552 个主网电路中全部一致（11,552/11,552）**（[docs/conformance.json](https://github.com/nice-bills/overclock/blob/main/docs/conformance.json)）。
> - **FabX 矿机证书。** 已在链下对照 FabX 官方参考电路检查 8 台（无记忆的设计覆盖全部输入）（[docs/certificates/](https://github.com/nice-bills/overclock/blob/main/docs/certificates)）：3 台通过，3 台没通过 FabX 自己的官方向量（链上都标为已验证），2 台无法判定，因为 FabX 的 GC-098 参考电路输出全为 0（[docs/fabx-research.md](https://github.com/nice-bills/overclock/blob/main/docs/fabx-research.md)）。
> - **普查**（[docs/census.md](https://github.com/nice-bills/overclock/blob/main/docs/census.md)）：463 台处理器上共 12,027 个电路（11 月 30 日）；1,071 台机器在一个区块里跑不完 1,000 拍，属于 238 个钱包；7 个 AlephTape 网络连一次都跑不完。
>
> **资助用于什么**（X Layer 的 gas 约 0.02 gwei，交易很便宜；主要开销是押金和一笔费用）
>
> | 项目 | OKB | 会退回吗 |
> |---|---:|---|
> | DeWEB 容器（ERC-6551 费用），用于发布网站 | 0.08 | 不退。如果 FabX 托管我们就不需要 |
> | 在主网部署 v2（约 4M gas） | ~0.0001 | 不退 |
> | 运行社区最大的 10 个电路的押金：每次 0.0101（最低 0.01 + 任务费），同时最多锁 5 笔 | 0.0505 | 会，每个 1 小时挑战窗口结束后退回 |
> | 这 10 次运行的任务费（每次 0.0001；我们同时是收取它的 operator） | 0.001 | 大部分（98% 回到我们，2% 进我们自己的金库） |
> | 这 10 次运行的 gas（每次最多约 3M gas） | ~0.0006 | 不退 |
> | 在 X Layer 上结算一份旗舰 FabX 证书（tape out 一个测试台） | ~0.005 | 不退 |
> | 重试余量 | ~0.013 | |
> | **合计** | **0.15** | 约 0.086 是真正花掉的，约 0.051 会退回 |
>
> 如果不需要容器（FabX 托管我们），请求约 0.07 OKB。我们钱包里只有约 0.0024 OKB，够部署 v2，但一次认领都做不了，因为主网押金至少 0.01 OKB。所以没有这笔资助，主网上什么都跑不起来。
>
> **拿到后做什么。** 在主网部署 v2，把 10 个最大的非 FabX 电路各跑一遍（LoteGate、Covenant、AlephTape、My hero、TAPELIQUID、Nandverse、GateX、Agent Standard Cells），把各自的页面发给持有者，在 X Layer 上签发一份 FabX 证书，并发布网站。
>
> 开源：https://github.com/nice-bills/overclock。网站：https://overclock-board.onrender.com。

**How the total is computed:**

| Line | Math | OKB |
|---|---|---:|
| DeWEB container | fee | 0.08 |
| Deploy v2 | ~4M gas x 0.02 gwei | 0.00008 |
| Deposits | 5 in flight x 0.0101 | 0.0505 |
| Job fees | 10 x 0.0001 | 0.001 |
| Run gas | 10 x 3M gas x 0.02 gwei | 0.0006 |
| Flagship certificate | tape out one bench (PLAN.md D4: 0.0013 plus transistors; the CPU's tapeout cost 0.0041) | 0.005 |
| Subtotal | | 0.1372 |
| Margin | | 0.0128 |
| **Ask** | | **0.15** |

---

## 6. X launch thread

Posts 1 to 6 after Gate A. Post 7 is **[AFTER MAINNET]**: fill in `<V2 ADDRESS>`. Attach the film to post 1 and the `resolveLeaf` OKLink screenshot to post 4. Tag @XLayerOfficial @TapeOutWorld @Fabx_global in the last post only. The counts are X's weighted counts (links 23, each Chinese character 2); every post is at most 280. The same text lives in [launch-thread-v2.md](launch-thread-v2.md).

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

---

## What I checked, and where it comes from

- Reviews, test count, v2 testnet address and runs: [docs/review-3.md](https://github.com/nice-bills/overclock/blob/main/docs/review-3.md), [README.md](https://github.com/nice-bills/overclock/blob/main/README.md), [docs/testnet-run.md](https://github.com/nice-bills/overclock/blob/main/docs/testnet-run.md).
- Mainnet v1 numbers: [docs/headline-demos.md](https://github.com/nice-bills/overclock/blob/main/docs/headline-demos.md), [docs/mainnet-run.md](https://github.com/nice-bills/overclock/blob/main/docs/mainnet-run.md), [docs/demo-script.md](https://github.com/nice-bills/overclock/blob/main/docs/demo-script.md) (347,509 gas for the one-gate proof).
- Certificates: all 8 files in [docs/certificates/](https://github.com/nice-bills/overclock/blob/main/docs/certificates). Failed and unsound details match [docs/fabx-research.md](https://github.com/nice-bills/overclock/blob/main/docs/fabx-research.md).
- Census, holders and "beats per block": [docs/census.md](https://github.com/nice-bills/overclock/blob/main/docs/census.md), [holders.csv](holders.csv). Evaluator match: [docs/conformance.json](https://github.com/nice-bills/overclock/blob/main/docs/conformance.json) (11,552 of 11,552).
- Budget: [PLAN.md](https://github.com/nice-bills/overclock/blob/main/PLAN.md) cost table, [deployments/196.json](https://github.com/nice-bills/overclock/blob/main/deployments/196.json) (v1 deploy used 3,654,075 gas), `Overclock.bondFor`, `scripts/deploy.js` (mainnet refuses a bond under 0.01 OKB or a window under an hour).
- Not claimed anywhere: forced errors (designed, no runner live), certificates on X Layer (not yet), v2 on mainnet (not yet), an outside audit (none).
