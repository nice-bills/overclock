# Phone test script

About 15 minutes. Tick each box; if something looks wrong, just say the step number. The debug log already has what you tapped and any error.

**Start (laptop):** `node scripts/debug-server.js` (already running now).
**Open (phone):** http://172.20.10.4:53317/?debug=1
You should see a small green **log** button in the bottom-left corner. It counts every tap, scroll and error; a ⚠ means an error happened.

## 1. Home
- [ ] 1.1 The headline reads "Your AI agent can now run any circuit on X Layer.", the connect card (mainnet/testnet URL and a tab per agent) sits under the logos, and the old headline "Any machine on X Layer can be run in full. Any wrong gate is provable." heads the next section
- [ ] 1.2 Tap a gate on the chip picture ("tap a gate to cheat"). It should show the claim being challenged.
- [ ] 1.3 Scroll to the bottom. Nothing overlaps, and nothing is cut off on the right.
- [ ] 1.4 Tap **中文**, then **EN**. All the text switches language and back.

## 2. Replay (how a cheat gets caught)
- [ ] 2.1 Open the menu → **Replay** → **Play the run**. The 7 steps light up one by one in about 20 seconds.
- [ ] 2.2 Tap one transaction link (e.g. step 5). OKLink opens showing a real X Layer mainnet transaction. Come back.
- [ ] 2.3 Drag the generation slider. The two boards change; at generation 25 one cell is red.

## 3. Certificates
- [ ] 3.1 **Certificates**: "80 miners that FabX marks verified fail FabX's own test vectors".
- [ ] 3.2 The **Recorded on X Layer (testnet)** card says 1,317 of 1,317.
- [ ] 3.3 On the #4890 card tap **On-chain record**. OKLink opens a testnet transaction. Come back.
- [ ] 3.4 Tap **#4890** to open its page. The Certificate box shows "Fails on input 0x00" and three links: the lie, the proof, the result.

## 4. The Floor
- [ ] 4.1 **The Floor**: the counts at the top (1,317 certificates issued) and coloured cells below.
- [ ] 4.2 Tap any green cell. Its page opens; the **← The Floor** link brings you back.

## 5. Your circuit (no wallet)
- [ ] 5.1 **Your circuit**: try the example, or paste processor `0x87BFCa3494AA228ff589AB9b642143A5E8C8F9a6` and circuit `4890`, then run.
- [ ] 5.2 It shows a result and a cost comparison. No error.

## 6. Owner lookup
- [ ] 6.1 **Owner lookup**: paste `0x7240` … any owner address from a certificate card (tap the owner link on #4890 to copy it). It lists that wallet's circuits.

## 7. Run a job on testnet (needs OKX Wallet with a little test OKB)
Do this inside the **OKX Wallet app's browser** (Discover → paste the address), so the page can see the wallet.
- [ ] 7.1 **Run a job** → Game of Life, Glider, 40 generations → **Post the job**. The wallet asks you to approve; approve.
- [ ] 7.2 The page shows the job posted, then claimed by an operator, then final after the window (about 2 minutes on testnet).
- [ ] 7.3 The page says the final board matches its own check.

If you have no test OKB: the Run page links the faucet. Skip 7 if it's a hassle; 1 to 6 need no wallet.

## When you're done
Tell me "done" (and any step numbers that looked off). I read the log on the laptop (`logs/`); you don't need to send anything. To stop logging on the phone: **log** → **Turn off**.
