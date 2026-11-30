# Overclock film plan: 3 minutes, shot by shot

Target **2:55** (hard cap 3:00). Fourteen shots in four blocks, one per question the judges ask:

| Block | Time | Judging brief | Shots |
|---|---|---|---|
| A. The problem | 0:00 – 0:28 | What is broken, and for whom? | 1–3 |
| B. The product, working | 0:28 – 2:00 | Core features, demonstrated, not described | 4–9 |
| C. Users and business model | 2:00 – 2:26 | Who needs it, who pays | 10–11 |
| D. TapeOut and the ecosystem | 2:26 – 2:55 | Which TapeOut features, which ecosystem tools | 12–14 |

The voiceover and Chinese subtitle text for each shot are in [film-script.md](film-script.md) (same numbers).
This file says what to put on screen and the exact command or page for each shot. **Nothing here has been
recorded.** Everything below was run or opened on 29 Nov 2026 and works today.

## What works today (checked 29 Nov)

| Thing the film shows | Command or page | Result on 29 Nov |
|---|---|---|
| Catching a cheat, CLI on a local chain | `deploy-stack.js`, `operator --lie-at 500`, `watch`, `post` (shot 5) | Liar claims a wrong result; watcher challenges, narrows 164,400 steps to leaf 500 in 5 rounds, proves the wrong step on-chain (575,769 gas). About 55 s in real time |
| A "verified" FabX miner failing | MCP `certify` on `0x87BF…F9a6` #4890 (shot 9) | `status: fail`, 240 of 256 official vectors pass, first failure input `0x00` (expected `0x01`, got `0`). 5.0 s. Plugin starts in about 2 s |
| An owner's circuits | MCP `find_my_circuits` for `0x72404Fd83e6CAD26d3a4c56B93a34679E5273Ecd` (shot 10) | 1 circuit (#4890) with its failed certificate, 2.5 s (it was 57 s before the owner snapshot) |
| Real transactions on X Layer testnet (v2) | [testnet-run.md](testnet-run.md) (shot 7) | Honest 1,000-beat CPU job finalized; a liar caught at leaf 777,777 and slashed |
| Real transactions on X Layer mainnet (v1) | [mainnet-run.md](mainnet-run.md), [headline-demos.md](headline-demos.md) (shot 8) | CPU, 10,000 beats, 816,083 gas vs 34.3B direct |
| The Floor, owner lookup and circuit pages | `node scripts/build-web.js`, open `web/overclock.html#floor` | Builds clean. The site is being changed while this plan is written: open each page the day you record and use what is there |

## Rules

- **Say only what exists.** v2 is live on X Layer **testnet** on the `TapeOutLocal` stand-in (not real
  TapeOut), 120 s window; v1 is on mainnet. Every number carries its label: *local EVM, v2*, *X Layer
  testnet, v2* or *X Layer mainnet, v1*. Do not say v2 is on mainnet.
- The 8 existing certificates were issued on a **local chain**. `certify` (shot 9) runs live against X Layer
  and FabX's API; say which one you are showing.
- Say "every input" only where the certificate says `all N inputs` (#4890: all 256). Of the 1,317 FabX verdicts,
  567 groups were swept on every input, 619 on 4,096 random sequences, and 600 were settled as Overclock jobs
  (on a local chain) while 717 were replayed off-chain. Never "every miner checked on every input", never
  "settled on X Layer" for a certificate, never "every stuck machine is running" (three jobs have run).
- Forced errors are in the contract and not running. No prices, no "certified miners sell more easily":
  both are hypotheses.
- No outside user has used it yet. Do not imply otherwise.
- Muted-friendly: a caption on every number, English above, 简体中文 below, burned in.
- No background music under shots 5 and 9, so the catch and the first failing input land.

## Before recording (pre-flight, off camera)

```sh
export PATH=$HOME/.local/share/mise/installs/node/latest/bin:$PATH   # if node is not on PATH
cd overclock && npm ci && node scripts/compile.js                     # or: ln -s <old checkout>/node_modules node_modules
node scripts/build-web.js                                             # writes web/overclock.html for shots 1, 4, 10
```

Browser 1920×1080, 125% zoom, dark theme. Terminal font 20 pt or larger. Record each shot as its own clip;
record the voiceover last, against the cut. For shot 5, deploy the local stack once before the camera runs
(it takes 23 s):

```sh
# terminal 1: a local chain (leave it running)
npx ganache --wallet.deterministic --wallet.totalAccounts 4 --wallet.defaultBalance 1000 --chain.hardfork shanghai --port 8545

# terminal 2, repo root: ganache's public dev keys, nothing real
export RPC_URL=http://127.0.0.1:8545
export K0=0x4f3edf983ac636a65a842ce7c78d9aa706d3b113bce9c46f30d7d21715b23b1d   # poster and deployer
export K1=0x6cbed15c793ce57650b9877cf6fa156fbef513c4e6134f022a85b1ffdd59b2a1   # the cheating operator
export K2=0x6370fd033278c143179d81c5526140625662b8daa446c22ee2d73db3707e620c   # the watcher
PRIVATE_KEY=$K0 node scripts/deploy-stack.js --bond 0.001 --window 20
#   prints:  processor: 0x7e66…45be   4-bit CPU: circuit #3   Overclock: 0x0290…0C16   wrote deployments/1337.json
```

The processor address is printed by `deploy-stack.js` and written to `deployments/1337.json`; it is the same
on a fresh ganache. Delete `deployments/1337.json` when you are done (`rm deployments/1337.json`).

## Shot by shot

Times are the cut's. "Caption" is what is burned in; "Source" is where to capture it.

### A. The problem (0:00 – 0:28)

| # | Time | Capture | Caption EN | 字幕 中文 |
|---|---|---|---|---|
| 1 | 0:00–0:08 | **Page:** `web/overclock.html#floor` (the Floor). Slow scroll over the grid; hold on a grey square, then a coloured one. No browser chrome | **1,071 machines X Layer can't run 1,000 beats of · held by 238 wallets** (X Layer mainnet census, 30 Nov, block 77,300,133, [census.md](census.md)) | **X Layer 上有 1,071 台机器，链上连 1,000 拍都跑不动 · 由 238 个钱包持有** |
| 2 | 0:08–0:18 | **Terminal**, repo root: `node -e "const g=JSON.parse(require('fs').readFileSync('web/demo-run.json')).gas;console.log('directly on-chain:',g.directTotal.toLocaleString(),'gas   block limit: 210,000,000')"` → `directly on-chain: 4,340,285,500 gas   block limit: 210,000,000` | **4,340,285,500 gas to run it directly · a block holds 210,000,000 · local EVM, v2** | **直接在链上运行要 43.4 亿 gas，一个区块只有 2.1 亿 · 本地 EVM，v2** |
| 3 | 0:18–0:28 | **Page:** https://fabx.tech/en/pod/algo (mining mechanics: sample check). If the page changed, scroll [fabx-research.md](fabx-research.md) lines 8–12 and 44–55 instead. Highlight "256 vectors" and "sample 3–32" | **A miner is "verified" after 3–32 of 256 test vectors** | **一台矿机只要通过 256 个测试向量中的 3 到 32 个，就算"已验证"** |

### B. The product, working (0:28 – 2:00)

| # | Time | Capture | Caption EN | 字幕 中文 |
|---|---|---|---|---|
| 4 | 0:28–0:36 | **Page:** landing (`web/overclock.html`, no hash). One loop of the chip: beats, claim, challenge, halving to one gate. Wait until the figures finish counting up | **Run it off-chain · bond the answer · prove a lie with one gate** | **链下运行 · 保证金担保 · 一个门就能证明作假** |
| 5 | 0:36–1:06 | **Terminal, three panes** (30 s after a 2× speed ramp of about 55 s real time). Commands below. Hold the last line 2 s | **A cheat, caught. 164,400 steps → 1 gate in 5 rounds · one-gate check 575,769 gas · local EVM, v2** (read the numbers off the log on the day) | **作假被抓住：5 轮把 164,400 步缩小到 1 个门 · 单门检查 575,769 gas · 本地 EVM，v2** |
| 6 | 1:06–1:14 | **Terminal:** `node -e "const g=JSON.parse(require('fs').readFileSync('web/demo-run.json')).gas;console.log('honest path:',(g.claim+g.finalize).toLocaleString(),'gas  vs  directly:',g.directTotal.toLocaleString())"` → `248,678` vs `4,340,285,500` | **17,453× less gas · local EVM, v2** | **少 17,453 倍的 gas · 本地 EVM，v2** |
| 7 | 1:14–1:26 | **Pages:** [OKLink testnet, "proves the wrong step"](https://www.oklink.com/x-layer-testnet/tx/0xf6ae8766fb1e2de06216944a6489ff5be9f11777337d4e009fa79e0699ddf14c) (293,275 gas), then [the honest job's finalize](https://www.oklink.com/x-layer-testnet/tx/0xdcd9b2394f247d74bb2af0196cd1c1e65b12fe57c92afbe66fa975d2bfc33370) (61,152 gas). Overclock v2 `0x52bD…5742`, 27 Nov | **Real chain: X Layer testnet, v2 · liar slashed at step 777,777** | **真实链：X Layer 测试网，v2 · 作假者在第 777,777 步被罚没** |
| 8 | 1:26–1:34 | **Page:** [OKLink mainnet, CPU finalize](https://www.oklink.com/x-layer/tx/0xf9e3738e5cc9ce905197526b755579d2da0d416b6ba07d5cdbe0a717bfd2ea6d) | **X Layer mainnet, v1: 34.3B gas, 163 blocks → 816,083 gas · 42,003× less** | **X Layer 主网，v1：343 亿 gas、163 个区块 → 816,083 gas · 少 42,003 倍** |
| 9 | 1:34–2:00 | **Claude Code with the plugin** (`/plugin install overclock --marketplace nice-bills/overclock`; first start about 2 s). Prompt: `Is FabX miner #4890 on 0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6 correct?` The agent calls `certify`: `status: fail`, `passed 240`, `failed 16`, `firstFailure input 0x00, expected 0x01, got 0` (5 s). Cut to [the certificate](certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-4890.json): zoom on `verdict: failed`, `firstFailingInput: 0x00`, `coverage: all 256 inputs` | **FabX marks #4890 verified. It fails on input 0x00 · live check from X Layer · saved certificate issued on a local chain** | **FabX 把 #4890 标为已验证，但它在输入 0x00 上就出错 · 实时读取 X Layer 检查 · 已保存的证书在本地链上签发** |

Shot 5 commands (terminal 2 is the pane that posts; panes 3 and 4 are the two bots). Start the bots first,
then post:

```sh
# pane 3: the cheating operator, corrupts leaf 500 of every claim
export RPC_URL=http://127.0.0.1:8545 && PRIVATE_KEY=0x6cbed15c793ce57650b9877cf6fa156fbef513c4e6134f022a85b1ffdd59b2a1 node bin/overclock.js operator --lie-at 500
# pane 4: the watcher
export RPC_URL=http://127.0.0.1:8545 && PRIVATE_KEY=0x6370fd033278c143179d81c5526140625662b8daa446c22ee2d73db3707e620c node bin/overclock.js watch
# pane 2: post a 100-beat run of the 4-bit CPU (circuit #3 on the processor deploy-stack.js printed)
PRIVATE_KEY=$K0 node bin/overclock.js post --cpu 0x7e664541678c4997ad9dbdb9978c6e2b5a9445be --id 3 --beats 100 --fee 0.01
```

Lines to land on screen, in order (timestamps and hashes differ each run): `operator computed 164400 leaves
and corrupted leaf 500` → `operator claims a wrong result` → `watcher re-ran job 0: trace root differs,
challenging` → `operator reveals level 18 … 14 … 10 … 6 … 2` and `watcher picks node … at level …` →
`watcher narrowed the dispute to leaf 500` → **`watcher proves the wrong step (575769 gas …)`**. Cut there.
After the catch the cheat claims again and is caught again; that is expected, and not for the film. Stop both
bots with Ctrl-C.

### C. Users and business model (2:00 – 2:26)

| # | Time | Capture | Caption EN | 字幕 中文 |
|---|---|---|---|---|
| 10 | 2:00–2:14 | **Claude Code**, same session: `What circuits does 0x72404Fd83e6CAD26d3a4c56B93a34679E5273Ecd own?` The agent calls `find_my_circuits`: 1 circuit, #4890, certificate **failed** (2.5 s). Then the site's `#owner` page (paste the same address, or use the example button if it exists on the day) | **Paste a wallet → its circuits, runs and verdicts · 2.5 s** | **粘贴钱包地址 → 它的电路、运行记录和结论 · 2.5 秒** |
| 11 | 2:14–2:26 | **Static card** (same font as the site), two lines. Line 1: *Circuit owners · miner builders · apps that read results · watchers · AI agents.* Line 2: *2% fee on every job that finalizes · half of every slashed bond to the treasury · watchers keep a liar's bond. Certificates, hosted watching, agent API: planned.* | **2% of every finalized job · half of a slashed bond · no prices yet** | **每个最终确认的任务收取 2% · 被罚没保证金的一半 · 尚无定价** |

### D. TapeOut and the ecosystem (2:26 – 2:55)

| # | Time | Capture | Caption EN | 字幕 中文 |
|---|---|---|---|---|
| 12 | 2:26–2:36 | **Static card:** *TapeOut: netlists on-chain · REF · LATCH · factory and transistors · ERC-6551 accounts (fork rehearsal). FabX: references and vectors. X Layer · OKX Wallet · MCP.* Behind it, the Floor grid, dimmed | **Built on TapeOut's netlists, REF and LATCH · FabX's own references · X Layer · OKX Wallet** | **基于 TapeOut 的网表、REF 和 LATCH · 对照 FabX 自己的参考电路 · X Layer · OKX Wallet** |
| 13 | 2:36–2:48 | **Editor**, [packages/overclock-js/README.md](../packages/overclock-js/README.md) (or the 5-line block in the root [README](../README.md#for-tapecode-apps-overclock-js)): `connect` → `postJob` → `watchJob` → `getResult({ verify: true })`. Type nothing; scroll | **TapeCode: `overclock-js`, 5 lines to post a job and read a checked result** | **TapeCode：`overclock-js`，五行代码发布任务、读取经过验证的结果** |
| 14 | 2:48–2:55 | **Editor:** [tap-optimistic-execution.md](tap-optimistic-execution.md) scrolling past (trace layout, one-step semantics). End card: **Overclock · github.com/nice-bills/overclock · overclock-board.onrender.com** | **Written up as a TAP so anyone can implement it** | **已写成 TAP 草案，人人都能实现** |

## If something is missing on the day

| Missing | Use instead |
|---|---|
| Floor or `#owner` page changed or down | `web/overclock.html` built from this branch; for shot 10 only the MCP half |
| Plugin does not start in Claude Code (30 s connect limit) | `sh bin/mcp-launch.sh` in a terminal first to see why; or register the server by hand: `claude mcp add overclock -e RPC_URL=https://rpc.xlayer.tech -- sh $PWD/bin/mcp-launch.sh` |
| `certify` cannot reach FabX's API | `get_certificate` for the same miner: the saved verdict and failing input come back with no network call except the chain |
| Local chain is slow | Record shot 5 in two takes (claim and challenge; then the last rounds); the lines are the same |
| A number on screen differs from [README.md](../README.md), "The numbers" | The README wins; fix the caption, not the README |

## Edit notes

- Export 1080p H.264 under 100 MB. Upload unlisted to YouTube; link it in the README and the form.
- Before export, check against the README: 248,678 · 4,340,285,500 · 17,453× · 42,003× · 816,083 ·
  1,071 machines · 238 wallets (the 30 Nov census; one snapshot for every number). Shot 5's numbers come from the run itself.
- A caption-only cut (no voiceover) must work on its own. Record the voiceover last.
