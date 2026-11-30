# Judge review, round 2 (30 Nov 2026)

**Verdict: a judge can now see Overclock work in one click, with no wallet.** The landing's main button plays
the real mainnet run step by step (job posted → wrong claim → challenge → narrowed to one gate → liar loses
its bond → honest claim → final), and every step links to its real transaction on OKLink.

How I checked: built `web/overclock.html`, opened every view in Playwright at 1280 px and 390 px, in English
and 中文 (`docs/judge-shots/round2/before-*` and `after-*`). No page errors, no sideways scroll at 390 px.

## What a first-time judge hit (before)

| # | Where | Problem | Kind |
|---|---|---|---|
| 1 | Landing | Main button was "See the Floor": a grid of 1,022 cells, mostly orange/grey. The thing that *works* (a cheat caught on-chain) was the third button | Hard to see it work |
| 2 | Run a job, no wallet | "Post the job" is disabled; the only way out is "Open in OKX Wallet" (`before-run-click-nowallet.png`) | Dead end |
| 3 | Job board, RPC down | "Jobs will appear here as soon as an X Layer node answers", retrying forever, nothing else to do (`before-board-offline-late.png`). Online it loads in about 9 s | Stuck state |
| 4 | Replay | Real run, but no transaction links anywhere on the page, so nothing a judge can verify; no "play the whole story" | Claim not backed on the page |
| 5 | Floor legend | "unsound reference" shown as a colour with no explanation | Jargon |
| 6 | Everywhere | "beats", "operator", "watcher" used before being defined | Jargon |
| 7 | Ticker | "resolveLeaf · 347,509 gas" (a function name) | Jargon |
| 8 | Landing | 42,003× card says 816K in three transactions; the table below says 182K in 2 txs. Both true (one counts the post), but it reads as a contradiction | Confusing |
| 9 | 中文 landing | Plain-words card 1 began with a stray comma (`，并为…`) | Bug |

## What I fixed

| # | Fix | Files |
|---|---|---|
| 1 | New main button **"Watch it work, no wallet needed"** → `#replay?play`, which auto-plays a 7-step story of the real mainnet run (`web/live-run.json`). Each step is an entry of the run's log and links to its tx on OKLink; the board below jumps to the lie and to the final board. Labelled as a replay of the recorded run. Below it, the same catch on testnet v2 (liar caught at step 777,777, link to the proof tx and to `docs/testnet-run.md`) | `web/index.html` |
| 2 | Run a job without a wallet: added **"No wallet? Watch a recorded run"** | `web/run.js` |
| 3 | Job board with no RPC: added a link to the recorded run | `web/board.js` |
| 4 | "Every transaction in the run" table now links each row to its tx | `web/index.html` |
| 5 | Floor intro now explains "fails its tests" and "unsound reference" | `web/index.html` |
| 6 | One line under "In plain words" defines beat, operator and watcher | `web/index.html` |
| 7 | Ticker: "resolveLeaf" → "One-gate proof" | `web/index.html` |
| 8 | Table footnote: "not counting the post (the 816K above includes it)" | `web/index.html` |
| 9 | Chinese card fixed. Every new string has a Chinese entry (the dictionary test passes) | `web/i18n-zh.js` |

Why the mainnet run and not the testnet run: the mainnet run is on real TapeOut contracts (testnet uses a
stand-in), its log has all 42 transaction hashes, and the board frames are already in the page. Nothing
is sent to any network; the replay only reads data that's already in the page.

## Before / after

| Before | After |
|---|---|
| ![](judge-shots/round2/before-home-1280-en.png) | ![](judge-shots/round2/after-home-1280-en.png) |
| ![](judge-shots/round2/before-replay-1280-en.png) | ![](judge-shots/round2/after-story-1280-en-a.png) |
| ![](judge-shots/round2/before-run-click-nowallet.png) | ![](judge-shots/round2/after-run-nowallet.png) |
| ![](judge-shots/round2/before-home-390-zh.png) | ![](judge-shots/round2/after-story-390-zh-b.png) |

Chinese plain-words card after the fix: `judge-shots/round2/after-plain-words-zh.png`.

## Still weak

- **Headline overclaims.** "Every machine on X Layer, running." The Floor says 3 of 1,022 machines are run. I left it,
  because it is the brand line and the owner should decide. Suggested: "Every machine on X Layer, runnable."
- **Floor is mostly orange.** 300 "unsound reference" outlines read as warnings at a glance. They are now explained,
  but they still dominate the grid.
- **The Floor and Certificates still need context to read.** "1,317 certificates" vs "7,027 miners" vs "80 fail" needs a
  sentence on shapes. A judge who skips text will be confused.
- **Live testnet action still needs a wallet and test OKB.** The one-click path is a replay. A hosted "post a job for me"
  button would need a server key, which is out of scope for this pass.
- **Job board takes about 9 s** to show jobs on first load (getLogs scan). It shows "Reading X Layer…" while it loads, so it doesn't look stuck, but it's slow.
- **No film yet.** The replay story is a ready-made shot list for it.

## Tests

- `test/web.test.js`: 30/30 pass, including a new e2e test. It clicks the landing button and waits for step 7 of 7. It checks that every story link is a tx hash from `web/live-run.json`, that the testnet proof link is there, and that Run a job without a wallet offers the replay.
- `node scripts/bundle.js --check`: dist matches src (no src changes).
- Full `npm test`: 342/344 on the first run. One failure was mine: the no-network board test expected one link in the empty state, and the replay link makes two. The test is updated and asserts the new link. The other failure was the Render hostname test, `ECONNREFUSED` on a local port. `test/review-offchain.test.js` then passed 16/16, both included.
