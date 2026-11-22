# Off-chain security review (22 Nov 2026)

Scope: `src/wallet.js`, `src/mcp.js`, `bin/`, `web/`, `src/agents.js`, `src/runner.js`, `src/stream-trace.js`,
`scripts/deploy*.js`, `packages/overclock-js`. The contract is out of scope (see `docs/security-audit.md`).
Nothing is fixed here. Each finding of Medium or above has a proof-of-concept test in
[`test/review-offchain.test.js`](../test/review-offchain.test.js). Each test passes while the bug is there.

| ID | Severity | Finding | PoC test |
|---|---|---|---|
| H-1 | High | A watcher marks a claim "checked" before it re-runs or challenges it, so one failed attempt drops a wrong claim for good | `review H-1` |
| H-2 | High | A huge job, claimed first, stalls the watcher (and the operator) indefinitely, so a lie on another job finalizes | `review H-2` |
| H-3 | High | The HTTP MCP server checks neither the Host header nor the caller; with `OVERCLOCK_PRIVATE_KEY`, anyone who reaches it (or any web page, by DNS rebinding) spends the key | `review H-3` |
| H-4 | High | Reflected XSS on the site: `?contract=` reaches `innerHTML` unescaped | `review H-4` |
| M-1 | Medium | The streamed-trace cache sits in a shared, predictable tmp dir and is trusted as is; a local user can make the watcher accept a lie | `review M-1` |
| M-2 | Medium | Private-key mode has no spending limit or confirmation; a prompt-injected tool call pays any fee | `review M-2` |
| M-3 | Medium | Two open approval pages each send the same request; one `post_job` pays twice | `review M-3` |
| L-1 | Low | The testnet "missing revert data": the watcher reads its new game from a node a block behind | `review L-1` |
| L-2 | Low | `--read-only` still starts the operator and runner when their keys are set | `review L-2` |
| L-3 | Low | Wallet sends carry no `chainId`; the site's finalize skips the chain check | none |
| L-4 | Low | The bridge's match check accepts an older, identical transaction | none |
| L-5 | Low | Runner budget guard: one item can spend past the cap and the floor | none |
| L-6 | Low | HTTP mode: unlimited sessions, each with its own server and bridge | none |
| I-1 | Info | XSS sweep: every other `innerHTML` sink | none |
| I-2 | Info | Keys and tokens | none |

## H-1. A failed challenge is never retried

`src/agents.js:173-176`. `Challenger.tick` adds `${jobId}:${traceRoot}:${claimedAt}` to `this.checked`
*before* it loads the circuit, traces the job and sends `challenge` / `disputeOutput`. If any of those
throws (an RPC timeout in `loadCircuit`, an empty wallet, a nonce clash, an estimateGas error from a lagging
node), the tick throws, and every later tick skips the claim. The watcher keeps running and logs nothing more,
while the wrong claim finalizes. `bin/overclock.js:38` swallows the error and loops on.

PoC *review H-1*: a liar claims a wrong trace. The watcher's wallet is empty for one tick, so the challenge
fails. Then it is topped up and ticks three more times inside the window. It never challenges, and the liar
finalizes.

Fix: add to `checked` only after the claim is found correct or the challenge has landed. Keep a retry count
and back off per claim, and alert (log loudly) when a claim inside its window cannot be challenged. Wrap
each job in its own try/catch so that one job's error doesn't skip the rest of the tick.

## H-2. One huge job stalls the watcher

`src/agents.js:176` (and `:123` for the operator) awaits the whole trace inline. `contracts/Overclock.sol:172-188`
(`_post`) caps neither `beats` nor `traceSize`. An attacker posts a small stateful circuit with
`beats = 2^32-1` (about 10^10 leaves) and fee 0, then claims it with a junk root for the minimum bond. The
watcher scans jobs in order and starts streaming that trace, which takes days. While it does, it checks no
other claim and plays no game. A lie on any other job finalizes. The junk claim finalizes too, so the
attacker loses nothing. The default in-memory path is also a crash risk: jobs up to `2^27` leaves (the
`stream.above` default) are built as a full Merkle tree in memory, which is several GB.

The operator is hit the same way. It claims the open huge job, then stops answering `reveal16` in its other
disputes, so it loses those bonds on timeout.

PoC *review H-2*: `overclock watch`, as shipped (default stream options, run from a file in a child
process), is given the 4-billion-beat job and a later lie. After 15 s it is still running and has re-run
nothing. Both claims finalize.

Fix: never block the loop on one job. Before tracing, check its size against a configured budget
(`maxLeaves`). Trace off the main loop (a worker, with a timeout), and keep playing open games while it
runs. Visit claims ordered by deadline, not by job id. Also consider a `maxTraceSize` in `postJob` (contract
team): a watcher that refuses to trace a job can't defend against a lie on it.

## H-3. The HTTP MCP server has no Host check and no auth

`bin/overclock-mcp.js:246-301`. `StreamableHTTPServerTransport` is built without
`enableDnsRebindingProtection` / `allowedHosts` (`:286`; the SDK default is off), and the server checks no
token. With `OVERCLOCK_PRIVATE_KEY` set, `signer` is shared by every session (`:162`, `:251`). So anyone who
can reach the port can call `post_job`, `create_processor` and the rest. That includes the internet when it
is hosted with `PUBLIC_URL`, and any web page the operator visits when it runs on 127.0.0.1: the page
rebinds its own hostname to 127.0.0.1 and becomes same-origin. The fee goes to whoever claims the job, so
the attacker claims it and keeps the money. In wallet mode the damage is limited, because each session gets
its own bridge.

PoC *review H-3*: `overclock-mcp --http` with a key. Raw requests carrying `Host: rebind.evil.example`
initialize a session and call `post_job` with fee 150. The server pays it.

Fix: pass `enableDnsRebindingProtection: true` and `allowedHosts` (127.0.0.1:port, localhost:port and the
`PUBLIC_URL` host). Refuse to start `--http` with `OVERCLOCK_PRIVATE_KEY` unless a bearer token
(`OVERCLOCK_HTTP_TOKEN`) is also set, and check that token on every `/mcp` request.

## H-4. Reflected XSS through `?contract=`

`web/board.js:24` reads `CONTRACT` from the query string (lowercased, otherwise raw). `web/board.js:449`,
and `:401` on a language switch, put it into `innerHTML` through
`T('… <a href="{href}">OKLink</a>.', { href: EXPLORER + '/address/' + CONTRACT })`. That branch runs whenever
the first RPC batch fails, and an invalid contract address makes every node fail, so the attacker controls
it. The page is the same origin as "Run a job" (`web/run.js`), so the injected script can drive the visitor's
connected wallet (`eth_sendTransaction` to any address, prompted by the real site) or rewrite the page.

PoC *review H-4*: `overclock.html?contract=x"><img src=x onerror=…>#board`, with the network down, runs the
attacker's handler.

Fix: validate `contract` with `/^0x[0-9a-f]{40}$/` and fall back to the default otherwise. Escape `href`
there too. Better still, make `T()` escape its parameters and add an explicit raw marker for the few HTML
fragments.

## M-1. A planted trace cache makes the watcher accept a lie

`src/stream-trace.js:415` defaults the cache to `join(os.tmpdir(), 'overclock-stream')`, shared by every
user on the host. `:340-353` (`_load`) trusts any `meta.json` whose `key` matches. The key is a hash of public
job data, so anyone can compute it. A local user (a shared box, a CI runner) computes the liar's streamed
trace and writes its `roots.bin` / `meta.json` (outputs and newState included) under the honest key. The
watcher then "re-runs" the claim, gets the liar's root and result, and calls the lie correct. The same plant
makes an honest operator claim a wrong result and lose its bond.

PoC *review M-1*: with `TMPDIR` pointed at a scratch "shared" dir, a 100,000-beat job, a planted lie, and
the watcher saying *claim is correct*. The lie finalizes.

Fix: a per-user cache dir (`$XDG_CACHE_HOME`, or a `mkdtemp` with mode 0700 checked on open). Store an
HMAC of the files under a per-process secret, or recompute and check a sample of chunk roots on load. Never
take `outputs` / `newState` from the cache without recomputing them.

## M-2. Private-key mode signs anything

`src/mcp.js:519-520`: with `ctx.signer`, a transaction tool runs at once. `fee` is any decimal string
(`:552`, `:564`, `:158`), and nothing caps value or count. Text the model reads can be written by
strangers: `find_my_circuits` returns `runs.json` `what` strings built from on-chain processor names
(`src/runner.js:500`), and revert reasons come back as tool errors. A prompt injection in that text can make
an unattended agent spend the whole key on fees an accomplice claims.

PoC *review M-2*: in-process server with a key; `post_job` with `fee: "5000"` pays 5,000.

Fix: `OVERCLOCK_MAX_FEE` and a per-day cap enforced in `tx()` (fee and value), with a low default. Refuse
`fee` above the cap with a clear error.

## M-3. Two approval pages send one request twice

`src/wallet.js:319-321`: the page approves `open[0]` of every request it hasn't handled itself (`done` is
per tab). `/picked` (`:156`) only resets the timer: `/state` keeps listing a picked request, and a second
page approves it again. A reload while the wallet prompt is open, or the link opened on both a phone and a
laptop, gives two wallet prompts. Approve both and both transactions are sent. The server takes the first
`/result`, the second gets 404, but the money is gone: two jobs and two fees for one `post_job`.

PoC *review M-3*: two Playwright pages with a stub wallet; one `sendTransaction` through the bridge; two
sends, two `JobPosted`.

Fix: make `/picked` a claim. Return 409 if the request is already picked, with a per-page id, and have the
page skip requests that are `picked` by someone else (show them as "open in another window").

## L-1. The testnet "missing revert data"

`bin/overclock.js:62` builds the watcher with no `settle` (the MCP operator and the runner pass one). Right
after `challenge` is mined, the same tick reads `games(gameId)` (`src/agents.js:199`). X Layer's public RPC is
load-balanced, so that read can land on a node a block behind. `games` is an array, so reading past its end
reverts with Panic 0x32. X Layer strips the revert data, and ethers reports "missing revert data". The tick
throws, and the next tick goes on, so it is harmless today. But it aborts the rest of that tick, and the same
lag in other reads is how H-1 can be triggered.

PoC *review L-1*: a provider that answers `eth_call` at `latest - 1` reproduces it.

Fix: pass the same `settle` (wait until `getBlockNumber() >= rc.blockNumber`) in `bin/overclock.js` for
operator, watcher and keeper.

## L-2. `--read-only` is not read-only

`bin/overclock-mcp.js:191` and `:220` start the operator, keeper and runner from `OVERCLOCK_OPERATOR_KEY` /
`OVERCLOCK_RUNNER`, whatever `--read-only` says. PoC *review L-2*: a `--read-only` server claims an open job.
Fix: skip both when `readOnly`, or refuse the combination.

## L-3. No chainId on wallet sends

`src/wallet.js:308` drops `r.tx.chainId` from `eth_sendTransaction`, and `web/run.js` `finalizeNow` doesn't
call `ensureChain()`. If the wallet's network changes between the check and the send, the transaction goes
to the same address on another chain. For the bridge, the server then never finds the hash (`#find`).
Fix: pass `chainId` in the params (wallets refuse a mismatch) and call `ensureChain()` before every send.

## L-4. The match check accepts an old transaction

`src/wallet.js:206-209` compares from, to, data and value, but not that the transaction is new. Anyone
holding the page token can answer `/result` with the hash of an earlier identical transaction. The tool
then reports success for a transaction that never happened this time (a second `finalize`, a repeated
`world_place`). Fix: record `getTransactionCount(from, 'pending')` when the request is queued, and require
`sent.nonce >=` that value. Also check `sent.chainId`.

## L-5. Runner budget guard

`src/runner.js:212-234` checks `budgetBlock()` only before an item starts, and `prepare()` / `put()` mint
transistors for the whole mirrored circuit (`:285-288`). That is up to `maxSteps` (20M) gates of a circuit
anyone can tape out on mainnet, because the census lists every stuck circuit. One item can blow through
`maxPerDay` and the floor. This is testnet money in mirror mode. Fix: estimate the mint cost in `prepare()`
and check it against the remaining budget first.

## L-6. Unlimited HTTP sessions

`bin/overclock-mcp.js:277-294`: every `initialize` creates an MCP server and a `WalletBridge`, kept for 6
hours. A loop of initializes grows memory without bound. Fix: cap sessions per IP, and in total.

## I-1. XSS sweep

Every `innerHTML` sink in `web/` was checked:

- Circuit and processor names, which are on-chain and attacker-chosen: escaped in `floor.js`, `try.js` and
  `world.js`.
- Contract revert reasons: escaped in `board.js` (`esc(TD(e.reason))`).
- `runs.json` and certificate fields: escaped, apart from ids that are numbers.
- Addresses and hashes: hex slices of RPC words.
- `put(…, true)` in `run.js`: only templates, `short(hex)`, `txLink(hash)` and computed numbers. `hash` comes
  from the wallet, which is trusted.

The i18n dictionary (`web/i18n-zh.js`) is static. `T()` never escapes its parameters, so each caller has to.
H-4 is the one caller that didn't.

The approval page (`src/wallet.js:236-326`) escapes labels, wallet names, icons and errors. `CFG` is
JSON-encoded with `<` escaped.

## I-2. Keys and tokens

No private key is logged or written anywhere in `src/`, `bin/` or `scripts/`. `scripts/mirror.js --key` puts a
key on the command line, where `ps` and shell history can see it. Prefer the environment variable.

The bridge token travels in the approval link. Over https it also goes to `okx.com` / `metamask.app.link`
inside the deeplinks (`src/wallet.js:65-72`, `:283`), by design. A holder of the link can see pending
transactions and post fake results, but can't sign. L-4 is the only gap there.

CSRF on the bridge is blocked: cross-origin POSTs carry an `Origin` that fails the host check, and
`application/json` needs a preflight that is never answered. DNS rebinding passes the Origin check but still
needs the token.

`packages/overclock-js` adds nothing new. It reuses `Challenger` only for tracing, so H-2 and M-1 apply to
`verifyClaim` / `runLocally` on hostile jobs.

`scripts/deploy*.js`: read keys from the environment and write only public deployment data.
