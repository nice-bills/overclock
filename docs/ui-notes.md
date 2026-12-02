# UI notes: the Run page tracker

## What I looked at
- **Chrome's "Progress ring" guidance** (developer.chrome.com, modern web guidance) and the classic SVG
  `stroke-dasharray` / `stroke-dashoffset` ring (CSS-Tricks, Liquid Light): a ring is the clearest way to show
  "time left" at a glance, it costs one SVG circle, and it degrades to a still arc under `prefers-reduced-motion`.
- **Deploy / status timelines** (the Vercel and Linear pattern): a vertical list of stages, one "now" dot that
  breathes, done stages checked off, details (links, hashes) rising in as they land. Legible at a glance, calm.
- **Wallet tx trackers** (Uniswap, Rainbow, Family): pending = a spinner orbit, confirmed = a check that *lands*;
  one primary visual, one line of copy, links only when there is something real to link.
- **Compute visualisations** (live grids, circuit pulses): the job here *is* a grid machine, so the best "working"
  animation is the machine itself running, not a generic loader.

## What I chose, and why
- **The machine in a ring.** The 8×8 Life board (or the CPU's 16 RAM words as 2×2 blocks of bits) sits inside a
  ring with a 60-tick bezel. One picture carries every stage:
  - posting: dim board, slow grey orbit;
  - operator running off-chain: the ring's lime arc orbits and the board replays the same job in the page
    (torus Life, or a small 4-bit CPU interpreter); newly-set cells flash lime and settle, the touched RAM word glows;
  - claim posted: the claimed final state sits in the ring in lime, and the ring counts the challenge window down
    in **chain time** (block timestamp, skew-corrected, ticked every 250 ms) with a big mono `m:ss`;
  - dispute: the ring turns amber and a frame halves over the cells down to one, then repeats (the bisection game);
  - final: the ring sweeps closed; checked: the cells sweep in, a check seal drops onto the ring, and the result
    (e.g. `a = 195, b = 197`) blurs up into view.
- **Timeline under it**: the existing five steps, now on a rail that fills lime, with check-marked dots; tx/claim
  links rise in once when they first appear (not on every countdown refresh).
- **Restraint**: one accent (lime), amber only for disputes, red only for a mismatch. No libraries: SVG + CSS +
  ~150 lines of JS. Everything still under `prefers-reduced-motion` (no orbit, no replay, no sweep; same states).
- **Connected = no more asking**: the hero becomes "Run a job", the no-wallet hints hide, the Run card becomes one
  compact line (wallet · address · network · balance) and a full-width Post button; once a job is in flight the
  Post card gives way to the tracker, which scrolls into view, with "Post another" at the end.

## Catch a cheat (testnet demo)
- **Why a key in the tab, not a watcher service.** The dispute needs one challenge plus a pick16 per round (5 for a
  40-generation board) and a resolveLeaf; asking a judge's wallet for each would be 7 prompts. A throwaway testnet key
  in `sessionStorage`, funded once by the faucet next to the page, signs them all: zero wallet prompts, and the key really
  is the challenger, so "half to you" is literal (the contract pays `msg.sender`). The page re-runs the job itself
  (the same `src/trace.js` / `src/game.js` the agents use, bundled from `web/cheat-core.js`), so the phone, not a server,
  finds the wrong cell and picks each piece. A watcher service would pay its own key and only report back.
- **How the lie is asked for.** The postJob calldata ends with ascii `overclock:liar`; the contract ignores trailing bytes,
  and the laptop's testnet operator (`demoLiar`, on by default on chains 1952/31337/1337, never 196) reads the posting
  transaction. It lies once (first claim only), flipping the NAND behind one cell's next state in the last beat, so the
  board shows exactly one wrong cell and the dispute ends on that gate. It never finalizes a lie; after the slash it claims
  honestly and the job settles as usual. Jobs without the marker are untouched.
- **What the judge sees.** The ring turns red with the claimed board and the wrong cell blinking, a countdown, one big
  Challenge button (auto-challenge at 12 s left). Then amber: the frame closes in on the wrong cell round by round, with the
  real numbers (`54,552 steps → 4,096 → 256 → 16 → 1`). Then a red ✕ seal: "Gate #N checked on-chain: the claim was
  wrong", and the split (+0.00055 OKB to you · 0.00055 to the treasury). A short story list under the ring keeps each
  step with its transaction. After 7 s the tracker hands back to the honest run: window, final, checked.
- **Robustness.** A reload mid-dispute resumes (the key, job and every revealed node are in sessionStorage); a failed move
  is retried from chain state; another watcher catching it first refunds the bond; a long job is cut to ~300k steps.
