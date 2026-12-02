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
