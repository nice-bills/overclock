# Judge review: Overclock (TapeOut Accelerate), 29 Nov 2026

A strict judge's read of the entry as it stands today, 8 days before the 7 Dec deadline. Written as the
review sub-agent. Everything below was checked on 29 Nov: the live site, the branch build, the CLI on a
local ganache chain, the MCP server over stdio, and read-only calls to X Layer.

## The one-line verdict

**The engineering is top-tier and the public face is two weeks stale.** The access link a judge clicks
(overclock-board.onrender.com) serves the 14 Nov build, which still has the cut "World" tab and no Floor
(`docs/judge-shots/0-live-site-today.png`). The repo's default branch `main` is 109 commits behind this
branch, so GitHub shows the old README. There is no film, no outside user and no v2 on mainnet. Each of
these is cheap to fix, and together they cost the entry more points than anything in the code.

## Scores today

| # | Criterion | Score /10 | One-line reason |
|---|---|---:|---|
| 1 | User value and commercial potential | **4** | A real problem, well measured (census; FabX's sample check misses broken miners). But 0 outside users, 0 messages sent, revenue is a hypothesis, and the Floor shows 3 of 1,022 run |
| 2 | Innovation | **7** | One-gate fraud proofs on TapeOut, 16-way dissection, forced errors, exhaustive certificates that caught 3 "verified" FabX miners failing. Loses points because the best result is invisible on the site |
| 3 | Ecosystem integration | **5** | Deep use of TapeOut (netlists, REF, LATCH, factory, ERC-6551 on a fork), FabX references, X Layer, OKX Wallet, MCP. DeWEB, TapeSend and TapeKit are not live. TapeCode (`overclock-js`) is not mentioned anywhere a judge reads. The TAP draft was never opened as a PR. v2 runs on a stand-in, not real TapeOut |
| 4 | Product readiness and UX | **4** | Branch build is polished. But the public link is the old build; the Floor is 99.7% grey; certificates are on no page; a judge has no address to paste into Owner lookup; there is jargon everywhere; and mainnet MCP is read-only v1 |
| 5 | Demo video | **0** | Not recorded. The script (`docs/film-script.md`) is good |
| | **Average** | **4.0** | |

**Realistic after the plan below: about 6.8.** That would be User 5, Innovation 8, Ecosystem 7,
Readiness 7 and Video 7. The gains come mostly from the owner's items, not from more code.

## Evidence (what I did as a newcomer)

| Tried | Result |
|---|---|
| Opened the access link (live site) | 14 Nov build: nav has **World**, no Floor, no Owner lookup, no 中文. Hero says "688/688 samples" (old figure). Not the product the write-up describes |
| `node scripts/build-web.js`, served `web/overclock.html` | Builds clean, 390 KB, no console errors, no horizontal scroll at 390 px. The design is strong (`1-landing-branch.png`) |
| Landing hero stats | **"0 certificates issued"** and "3 machines run, of 1,022". The first numbers a judge sees advertise emptiness |
| `#floor` | 1,019 grey cells, 3 blue, 0 green (`2-floor-empty.png`). "Runs index updated 2026-11-17" |
| `#c/0x87BF…F9a6/4890` (the comparator FabX marks verified that fails on input 0x00) | **"Circuit not on the Floor"** (`3-miner-4890-not-on-floor.png`). None of the 8 certificates appears anywhere on the site |
| `#owner` | Empty box, no example address (`4-owner-lookup-empty.png`). With a LoteGate holder's address: 2 circuits, all "Queued", 0 runs, 0 certificates |
| `#c/LoteGate/3` | Good page: what it is, owner, direct vs Overclock cost (14,301× less, an estimate), share buttons. Status "Not run yet" |
| Landing table vs ticker | The CPU row says Overclock honest = **182K gas, 2 txs**. The ticker and the 42,003× card say **816K, three transactions**. Both are true (one counts the post), but a judge will see a contradiction |
| CLI on ganache: `deploy-stack.js`, `post`, `operator --lie-at 500`, `watch` | Works. The liar was caught at leaf 500 in 6 reveal rounds, re-claimed, and was caught again. Gap: the README never says how to start a local chain, and `post` gives no hint for `--state` |
| MCP over stdio (23 tools) | `certify` on #4890 returns `fail`, input 0x00 expected 1, in 8.5 s: the best demo moment in the project. `get_certificate` works. **`find_my_circuits` took 57 s** for one address. `overclock_info` on mainnet says "earlier contract version … reads only" |
| MCP in this Claude session | **Connect timed out at 30 s.** `bin/mcp-launch.sh` runs `npm install` on first launch, which is longer than Claude Code's MCP connect timeout. A judge who installs the plugin may hit this |
| Hosted MCP (mainnet, testnet) | Both answer `initialize` with 200 |
| Read-only RPC | Mainnet v1: 3 jobs, holds 0. Testnet v2 `0x52bD…5742`: **2 jobs, both ours**. Deployer/treasury: 0.00241 OKB on mainnet, 0.116 test OKB on testnet |
| `TapeOutProtocol/TAPs` PRs | No Overclock TAP PR exists |
| `npm view overclock-js` | 404: not published. Not linked from README or submission |
| Docs consistency | `docs/submission.md` gives the testnet processor as `0x85a7…8bff` (the old 22 Nov playground); the live one is `0x0834…d4e5`. Submission says "the live site today is the v1 build", which is true but self-defeating. All outreach drafts (17 Nov) quote stale facts: "86 circuits", "74 of 74 tests", "347,509 gas", "live on mainnet", "this week" |
| Length | README 5,600 words; submission 3,050 words. Judges skim |

## The 5 biggest risks that would make a judge mark us down

1. **The access link shows a different, older product.** A judge opens overclock-board.onrender.com, sees
   "World" and no Floor, and reads the write-up as vapourware. Every Readiness and Ecosystem point
   depends on fixing this first.
2. **"Built, not running" everywhere.** v2 is on testnet only (on a stand-in, not real TapeOut).
   Certificates were issued on a local chain. The runner has never run. Forced errors have no runner.
   DeWEB and TapeSend are not live. Each caveat is honest, but stacked together they read as "nothing is
   live". The fix is to make 2 or 3 of them live, not to write more caveats.
3. **An empty product.** "0 certificates issued", "1,019 queued: nothing has run them yet" and "Queued"
   on every holder's page. The pitch is "every machine running", and the screen says the opposite.
4. **Jargon and text volume.** beats, LATCH, REF, TAP-02, `resolveLeaf`, `leafGasBound`, bond, watcher,
   bisection and dissection all appear before a judge knows what the product is for. Add a 5,600-word
   README and a 3,050-word submission. The Chinese-speaking judges get the jargon twice.
5. **Claims without users.** The revenue model and "how we reach them" describe outreach that never
   happened (0 messages, 0 replies, not registered on the leaderboard). A judge scoring "user value"
   wants one real owner saying "yes, this found a bug in my miner".

## Top gaps, ranked by points gained per hour of work

"Points" means estimated points on the 50-point total. Owner time is marked.

| Rank | Gap | Who | Hours | Points | Where, exactly |
|---:|---|---|---:|---:|---|
| 1 | **Ship the current build to the access link.** Merge this branch (or `v2`) into `main` so Render redeploys the site, README and MCP servers. Check the two MCP services' env first | Owner merges; agent opens the PR | 0.5 | +3 | Render deploys from `main` (HANDOFF "Render"). Live site still has `#world` |
| 2 | **Record the film**, even a captioned screen recording with no voiceover | Owner (agent prepares the clips) | 4 | +6 | `docs/film-script.md`; criterion 5 is worth 10 points and is at 0 |
| 3 | **A Certificates page plus the miner pages.** Add `#certs` listing the 8 certificates (label: "issued on a local chain"), led by "3 miners FabX marks *verified* fail FabX's own vectors". Make `#c/<FAB>/4890`, `/4897`, `/2346`, `/325` etc. render their certificate instead of "Circuit not on the Floor" | Agent | 4 | +2.5 | `web/floor.js` (certs only come from `runs.json`); add `docs/certificates/*.json` to the build in `scripts/build-web.js` |
| 4 | **Change the hero's empty stats.** Replace "0 certificates issued" with "8 certificates · 3 'verified' FabX miners caught failing". Replace "3 of 1,022" with steps settled / cheats caught until the runner fills it. Change "Live on X Layer" to "v1 on mainnet · v2 on testnet" | Agent | 1 | +1 | `web/index.html:553` and the hero eyebrow |
| 5 | **Open the TAP PR** on TapeOutProtocol/TAPs from `docs/tap-optimistic-execution.md` | Owner (agent formats it) | 0.5 | +1 | Criterion 3, "potential to expand TapeOut". Free and public. The repo is active: 4 PRs in Nov |
| 6 | **Fill the Floor on testnet.** Run `scripts/runner.js` against mirrors for the 26 machines and the 10 biggest miner shapes; publish `web/runs.json`. Label them "testnet mirror" | Owner runs it (needs the testnet key); agent writes the exact command and checks the output | 3 | +2 | Floor shows 3/1,022; testnet gas is free (0.116 test OKB on hand, faucet for more) |
| 7 | **Owner lookup example buttons.** Add "Try: LoteGate's owner" and "Try: owner of miner #4890 (failed certificate)" | Agent | 0.5 | +0.5 | `#owner` (`4-owner-lookup-empty.png`) |
| 8 | **Send 10 holder messages and the FabX finding.** Start with the owners of #4890, #4897 and #2346 ("your miner is marked verified but fails input 0x00; here is the proof") and LoteGate. One reply is worth more than any feature | Owner | 2 | +1.5 | `docs/outreach/holder-message.md`, `holders.csv`. Refresh the drafts first (gap 11) |
| 9 | **v2 on mainnet plus one real holder run** (LoteGate #3 on real TapeOut, not a stand-in) | Owner; **needs about 0.011 OKB** (see the funding table) | 1 | +1.5 | `scripts/deploy.js` refuses a mainnet bond under 0.01 OKB, so 0.0024 OKB cannot fund even one v2 claim |
| 10 | **Put TapeCode on the record:** a section on `packages/overclock-js` in the README and the submission's "Ecosystem features used", plus `npm publish` | Agent writes it; owner publishes | 0.5 | +0.5 | Today the library is not mentioned outside PLAN.md |
| 11 | **Refresh every outward-facing doc.** Outreach drafts (86 circuits → 11,552; 74 → 308 tests; "live on mainnet" → v1). Fix the submission's testnet processor (`0x85a7…` → `0x0834…d4e5`). Remove "the live site today is the v1 build" once gap 1 is done | Agent | 1.5 | +0.5 | `docs/outreach/*.md`, `docs/submission.md` |
| 12 | **Cut the submission to about 900 words** and put a 5-line "What a judge should click" box at the top of the README | Agent | 2 | +1 | `docs/submission.md`, `README.md` |
| 13 | **Fix the plugin's first-launch timeout** (ship deps or document `npm ci` before adding the server), and **speed up `find_my_circuits`** with a precomputed owner index from the census (57 s → under 1 s) | Agent | 1.5 | +0.5 | `bin/mcp-launch.sh`; `src/mcp.js` |
| 14 | **A plain-words layer.** Add a 3-line "How it works" under the hero (someone runs it off-chain → puts money down → anyone can prove a lie and take the money). Add hover-glossary for beat, bond, watcher. Keep TAP-02, `resolveLeaf` and `leafGasBound` off the first two screens | Agent | 2 | +0.5 | `web/index.html` sections 02–03 |
| 15 | **Make the CPU gas figures agree** (182K for claim + finalize vs 816K for post + claim + finalize) by labelling which transactions each counts | Agent | 0.25 | +0.25 | `web/index.html:572` and `:585` |
| 16 | **Register on the community leaderboard** (H1) if not done | Owner | 0.25 | voting only | PLAN H1 |
| 17 | **DeWEB site via a container** | Owner; **0.08 OKB** plus the binding fee (`publish-deweb.js --dry-run` prints it) | 1 | +1 | Ecosystem integration; can also go through FabX hosting for free (fabx-ask.md, ask 3) |
| 18 | **TapeSend a certificate** to one holder's container | Owner; needs the same container (0.08 OKB) | 1 | +0.5 | Only reaches holders with an open container. Lowest value per OKB |

## (a) What code and agents can do in 8 days

Gaps 3, 4, 7, 10 (docs), 11, 12, 13, 14 and 15 are about 13 agent-hours in total. Also:

- **Film raw material:** headless Playwright recordings of the Floor, replay, a certificate page and
  `#c/LoteGate/3`. A recording of the real `certify` MCP call on #4890. Burned-in EN and 中文 captions
  with ffmpeg (installed). A complete **caption-only cut** as a fallback, so a film exists even if
  the owner can't record a voice.
- The runner command, the mainnet deploy command and the TAP PR body, ready to paste, each with the
  expected cost.
- The merge PR from this branch to `main`, with a checklist of Render env vars to confirm.

## (b) What only the owner can do, and what it costs

| Item | Minimum OKB (mainnet) | Why that much |
|---|---:|---|
| Merge to `main` (Render redeploy) | 0 | |
| Record the film (voiceover over agent-made clips) | 0 | |
| Open the TAP PR; register on the leaderboard; send holder and FabX messages | 0 | |
| Run the runner on testnet | 0 (test OKB) | The testnet key lives only on Render or with the owner |
| `npm publish` overclock-js | 0 | |
| **Deploy v2 on mainnet** | ~0.0001 | About 4M gas at 0.02 gwei |
| **One v2 mainnet run of a holder's circuit** | **~0.0105 locked, ~0.0002 spent** | `deploy.js` requires a mainnet `--bond ≥ 0.01` (N-6). The bond comes back at finalize, so runs can go one after another on the same 0.01 |
| One flagship certificate on mainnet (tape out a bench) | ~0.0013 plus transistors | `mint` costs `amount × mintPrice + protocolFee` on the chosen processor |
| DeWEB site | 0.08 plus the binding's monthly fee | Container open; skip it if FabX hosts |
| TapeSend | 0 more once the container is open | |

**Total to make everything live: about 0.1 OKB.** Without DeWEB and TapeSend, **about 0.015 OKB** (buy
about 0.013 more). That is a small purchase on OKX withdrawn to X Layer; don't wait for the 0.5 OKB grant.

## Recommended plan, day by day to 7 Dec

| Day | Agent | Owner |
|---|---|---|
| **Sun 29 Nov** | Open the merge PR with the env checklist. Gaps 4 and 15 (hero stats, CPU labels) | Merge to `main`; confirm Render redeployed (site has a Floor, no World). Buy about 0.015 OKB |
| **Mon 30 Nov** | Gap 3 (Certificates page, miner pages). Gap 7 (example owners). Gap 11 (refresh drafts) | Open the TAP PR. Run the runner on testnet (agent gives the command) |
| **Tue 1 Dec** | Gaps 13 and 14 (MCP speed and timeout, plain words). Rebuild `runs.json` from the runner's output | Deploy v2 on mainnet; run LoteGate #3 and one FabX miner on it. Send the first 10 holder messages, the #4890, #4897 and #2346 owners first, plus FabX |
| **Wed 2 Dec** | Record all film clips and make the caption-only cut. Update the README and submission with the mainnet v2 addresses and transactions | Review the cut. Post the launch thread (posts 1–4 and 7–8 only) |
| **Thu 3 Dec** | Gaps 10 and 12 (TapeCode section, shorter submission, judge box). Check every link | Record the voiceover; upload to YouTube unlisted. `npm publish` overclock-js |
| **Fri 4 Dec** | Final consistency pass: every number on the site, README, submission and film matches | Quote any holder reply in the submission (with permission). Optional: DeWEB, if funded or FabX hosts |
| **Sat 5 Dec** | Fix whatever the owner finds | **Submit the form.** Fill the leaderboard entry |
| **Sun 6 – Mon 7 Dec** | Buffer only; no risky deploys | Buffer. Keep answering holders |

**Cut first if time runs short:** TapeSend, then DeWEB, then the mainnet certificate. **Never cut:**
the merge, the film, the Certificates page and the first holder messages.

## Screenshots

`docs/judge-shots/`:
- `0-live-site-today.png`: what the access link shows today (World tab, no Floor).
- `1-landing-branch.png`: the current build; note "0 certificates issued".
- `2-floor-empty.png`: 3 of 1,022 run.
- `3-miner-4890-not-on-floor.png`: the best finding has no page.
- `4-owner-lookup-empty.png`: no example to try.
