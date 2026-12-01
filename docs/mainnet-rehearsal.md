# Mainnet rehearsal: Overclock v2 against the real TapeOut (2026-12-01)

`npm run rehearse:mainnet` ([scripts/rehearse-mainnet.js](../scripts/rehearse-mainnet.js)) ran the whole of Overclock v2 on a **local fork of X Layer mainnet** (chain 196, fork block 77,352,636), against TapeOut's **real contracts**: the real factory, the real processor that holds the 8x8 Life board, and the real FabX miner processor. TapeOut has no testnet, so this is the only place v2 meets the real TapeOut before any mainnet spend. Every key is thrown away with the process; every write stays on this machine. **53 checks passed, 0 failed.**

Gas is what the fork measured (the same EVM rules, Cancun). The OKB figures price that gas at **0.0200 gwei**, the mainnet price read for this run (eth_gasPrice on https://rpc.xlayer.tech, mainnet block 77,353,356). X Layer charged no L1 data fee on the v1 deploy receipt (`l1Fee` 0, effective gas price 0.02 gwei), so gas x price is the whole cost there.

## What ran

| Phase | Checks | Result |
|---|---:|---|
| Deploy | 11 | all passed |
| Life board | 9 | all passed |
| FabX miners | 21 | all passed |
| Edges | 12 | all passed |

<details><summary>Every check, with what it was compared with</summary>

- pass (deploy) deployProblems accepts the planned mainnet parameters
- pass (deploy) factoryProblems accepts the real TapeOut factory on the fork — 0x1f09daefa827f02cbb40967cc91b259763760761
- pass (deploy) deploy.js refuses a 600 s window on chain 196 — refusing to deploy: a 600 s challenge window is too short for mainnet: use --window 3600 or more
- pass (deploy) deploy.js refuses no --treasury on chain 196 — refusing to deploy: no --treasury: name a treasury address on purpose (a separate wallet, not the deploying key), the default would be the deployer
- pass (deploy) deploy.js refuses the demo bond on chain 196 — refusing to deploy: a 0.001 OKB minimum bond is too small for mainnet: use --bond 0.01 or more
- pass (deploy) deploy.js refuses a factory with no code on chain 196 — refusing to deploy: the factory 0x0D167DEC9Fc45fb76972B52fCdEbD73e1D679F07 has no code on this chain
- pass (deploy) no refused deploy sent a transaction
- pass (deploy) the planned mainnet deploy command succeeds on the fork — export OVERCLOCK=0x3B6a4dC2de249F988d0bC83f8D9344eE0FeA2d9d
- pass (deploy) the contract has exactly the planned parameters — bond 0.01, window 3600, bondBps 10000, feeBps 200, maxLeafGas 16000000, runner none
- pass (deploy) deployments/196.json (scratch copy) names the ready-made machines on the real processor — v1 kept as retired: 0xe29FD6E33De7810181BdA3FcAE4A8B5B0824E710
- pass (deploy) bytecode guard: the runtime is under EIP-170 (24,576) with a margin, the initcode under EIP-3860 (49,152) — runtime 23586 bytes (990 spare), initcode about 24439
- pass (life) the Life board is the real mainnet circuit #5 (64 cells, 3,712 gates per generation) — 0xb00f10bb4b2f32c561bf90e205e543d0a2395971 #5
- pass (life) the operator claimed the Life job — bond 0.0101 OKB locked
- pass (life) a watcher re-ran the claim and found it correct (it did not challenge)
- pass (life) finalize is refused inside the window
- pass (life) the Life job finalized after the window
- pass (life) result == the off-chain TAP-02 evaluator
- pass (life) result == a plain JS Game of Life, 40 generations
- pass (life) result == TapeOut's own on-chain step(), 40 eth_calls on the real circuit — 90.2 s
- pass (life) the treasury got exactly its 2% cut of the fee — 0.000002 OKB
- pass (fabx) #4890: the real miner processor's netlist is the netlist the failing FabX vector was checked against — 0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6 #4890, 7 bytes, 1 gates
- pass (fabx) #4897: the real miner processor's netlist is the netlist the failing FabX vector was checked against — 0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6 #4897, 7 bytes, 1 gates
- pass (fabx) #2346: the real miner processor's netlist is the netlist the failing FabX vector was checked against — 0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6 #2346, 106 bytes, 16 gates
- pass (fabx) #4890: the liar was slashed (one strike) by the watcher — wrong step; the lie changed leaf 10; 1 dissection round(s)
- pass (fabx) #4890: the liar's bond was split: half to the watcher, half held for the treasury — 0.00505 OKB
- pass (fabx) #4890: the restarted watcher took the game over from the chain's logs and finished it — eth_getLogs calls 1151 (1 refused as over 100 blocks, 1150 walked in chunks, 1149 of them before the contract existed)
- pass (fabx) #4890: after the slash the honest claim puts up twice the bond — 0.0202 OKB
- pass (fabx) #4890: the honest result finalized: the miner's own output, not what FabX expects — miner gives 0, FabX expects 1
- pass (fabx) #4890: the finalized output == TapeOut's own on-chain step()
- pass (fabx) #4897: the liar was slashed (one strike) by the watcher — wrong step; the lie changed leaf 6; 1 dissection round(s)
- pass (fabx) #4897: the liar's bond was split: half to the watcher, half held for the treasury — 0.00505 OKB
- pass (fabx) #4897: the restarted watcher took the game over from the chain's logs and finished it — eth_getLogs calls 1114 (1 refused as over 100 blocks, 1113 walked in chunks, 1112 of them before the contract existed)
- pass (fabx) #4897: after the slash the honest claim puts up twice the bond — 0.0202 OKB
- pass (fabx) #4897: the honest result finalized: the miner's own output, not what FabX expects — miner gives 0, FabX expects 1
- pass (fabx) #4897: the finalized output == TapeOut's own on-chain step()
- pass (fabx) #2346: the liar was slashed (one strike) by the watcher — wrong step; the lie changed leaves 92, 107; 2 dissection round(s)
- pass (fabx) #2346: the liar's bond was split: half to the watcher, half held for the treasury — 0.00505 OKB
- pass (fabx) #2346: the restarted watcher took the game over from the chain's logs and finished it — eth_getLogs calls 1077 (1 refused as over 100 blocks, 1076 walked in chunks, 1075 of them before the contract existed)
- pass (fabx) #2346: after the slash the honest claim puts up twice the bond — 0.0202 OKB
- pass (fabx) #2346: the honest result finalized: the miner's own output, not what FabX expects — miner gives 10000000000, FabX expects 00000000001
- pass (fabx) #2346: the finalized output == TapeOut's own on-chain step()
- pass (edges) cancel is refused at once
- pass (edges) cancel is still refused 4 windows less 30 s after the job opened
- pass (edges) only the poster can cancel
- pass (edges) cancel after 4 windows refunds the whole fee — 0.0001 OKB
- pass (edges) a cancelled job takes no claim
- pass (edges) a refund that is refused is credited to the owed ledger, not lost — 0.0001 OKB owed
- pass (edges) the contract holds exactly what it owes (and the slashed share) — 0.01525 OKB
- pass (edges) nobody else can withdraw it
- pass (edges) withdraw(to) pays the owed amount to `to` and clears the ledger
- pass (edges) a second withdraw is refused
- pass (edges) sweep sends the treasury its half of every slashed bond — 0.01515 OKB
- pass (edges) after every job settled, the contract holds nothing — 0.0 OKB left

</details>

### 1. Deploy, exactly as the planned mainnet command

```sh
node scripts/deploy.js --bond 0.01 --window 3600 --bond-bps 10000 --fee-bps 200 --no-runner --treasury <separate address> --yes
```

It goes through `src/deploy-checks.js`: four classic mistakes (a 600 s window, no `--treasury`, the 0.001 demo bond, a factory with no code) are refused with no transaction sent, and the real command succeeds and ends with exactly the planned parameters. The runtime is **23,586 bytes** (990 under EIP-170's 24,576); the initcode is about 24,439 (limit 49,152).

### 2. The real 8x8 Life board, 40 generations

Circuit #5 on TapeOut's real processor (64 REFs to the 57-gate cell rule, 3,712 gates a generation). An operator claimed it with a commitment first, a watcher re-ran it and found it correct, the window passed (the fork's clock was moved), and it finalized. The finalized output equals the off-chain TAP-02 evaluator, a plain JavaScript Game of Life, **and TapeOut's own on-chain `step()` called 40 times with `eth_call`** on the real circuit.

### 3. The three real failing FabX miners

#4890, #4897 and #2346 on the real FabX miner processor, **not mirrored**: their netlists are read from the real contract and are byte-identical to the ones FabX's published vectors fail on. For each: a liar claims the output FabX expects, a watcher challenges, the 16-way dissection narrows it to one gate, and `resolveLeaf` reads the real netlist from TapeOut and proves that gate wrong. The liar's bond is split (half to the watcher, half held for the treasury), the next claim puts up twice the bond, and the miner's own output finalizes.

| Miner | FabX challenge | Beats | Wrong leaves | FabX expects | Miner gives (finalized) | Gas (all roles, post to finalize) |
|---|---|---:|---|---|---|---:|
| #4890 | GC-013 | 1 | 10 | `1` | `0` | 1,492,192 |
| #4897 | GC-014 | 1 | 6 | `1` | `0` | 1,346,176 |
| #2346 | GC-094 | 5 | 92, 107 | `00000000001` | `10000000000` | 1,800,531 |

**Watcher restart mid-dispute (the 1 Dec testnet bug).** For each miner the watcher process was replaced by a new one with no memory of the game (after its challenge for the first miner, after its first pick for the others), behind a proxy that, like X Layer's public RPC, refuses `eth_getLogs` over 100 blocks. The new watcher found its game from the chain, replayed the claimant's reveals from the logs in chunks (`queryLogs` in `src/chain.js`) and won it. 3 restarts; 3 `eth_getLogs` ranges refused as over 100 blocks, then 1,150, 1,113, 1,076 chunked calls (one count per restart; 3,336 of the 3,339 ended before the contract existed and were answered by the proxy). A restarted watcher looks back 34 windows, 34 hours at 3,600 s, which on X Layer's 1 s blocks is about 122,400 blocks, **about 1,200 chunked calls per restart**. At a few tenths of a second a call that is minutes, inside a 3,600 s move deadline, paid once per restart. It is a real cost on mainnet and the one thing here a fork cannot time.

### 4. Withdraw, cancel, sweep, bytecode

- **cancel**: refused at once, refused 30 s short of 4 windows (`CANCEL_WINDOWS`), refused for anyone but the poster, then refunds the whole fee; a cancelled job takes no claim.
- **withdraw**: a refund sent to an address that refuses money is credited to the `owed` ledger instead of being lost; only that address can withdraw it, to any address, once.
- **sweep**: the treasury's half of every slashed bond reaches the treasury; with every job settled the contract holds 0 OKB.
- **bytecode guard**: 23,586 bytes of runtime, 990 spare.

## Gas per step

| Step | Who | Gas | OKB at 0.0200 gwei |
|---|---|---:|---:|
| **Deploy Overclock v2** | deployer | 5,153,868 | 0.0001031 |
| *Life board* | | | |
| posts the Life job: 40 generations | poster | 686,078 | 0.0000137 |
| commits to its claim | operator | 45,128 | 0.0000009 |
| claims the result | operator | 172,389 | 0.0000034 |
| finalizes | operator | 66,152 | 0.0000013 |
| *FabX miners (3; average per transaction, count)* | | | |
| postJob x3 | poster | 341,415 (max 371,324) | 0.0000068 |
| claim x3 | liar | 159,027 (max 172,439) | 0.0000032 |
| challenge x3 | watcher | 193,634 (max 204,970) | 0.0000039 |
| reveal16 x4 | liar | 271,534 (max 431,303) | 0.0000054 |
| pick16 x4 | watcher | 69,161 (max 73,451) | 0.0000014 |
| resolveLeaf x3 | watcher | 161,849 (max 175,717) | 0.0000032 |
| commitClaim x3 | watcher | 45,128 (max 45,128) | 0.0000009 |
| claim x3 | watcher | 124,823 (max 138,251) | 0.0000025 |
| finalize x3 | watcher | 66,164 (max 66,164) | 0.0000013 |
| *Edges* | | | |
| posts a job nobody claims | canceller | 226,069 | 0.0000045 |
| cancels the unclaimed job after 4 windows | canceller | 65,155 | 0.0000013 |
| posts a job that will be cancelled by a contract that refuses money | poster | 226,069 | 0.0000045 |
| cancels; its own address refuses the refund | poster | 88,841 | 0.0000018 |
| withdraws what the contract owes, to another address | poster | 33,466 | 0.0000007 |
| sweeps the slashed share to the treasury | anyone | 31,012 | 0.0000006 |

## What it costs on mainnet

Fee per job 0.0001 OKB, minimum bond 0.0100 OKB, bond rate 100% of the fee, so **one claim or challenge locks 0.010100 OKB** (and 0.020200 OKB once a claim has been proven wrong). Locked money comes back to whoever is right; the gas does not.

| What | Gas | OKB |
|---|---:|---:|
| Deploy v2 (once) | 5,153,868 | 0.0001031 |
| One honest 40-generation Life job, poster side (post) | 686,078 | 0.0000137 |
| One honest 40-generation Life job, operator side (commit, claim, finalize) | 283,669 | 0.0000057 |
| **One honest job, both sides** | 969,747 | **0.0000194** (plus the 0.0001 fee, which goes to the operator less the 2% cut) |
| A dispute (average of 3 FabX miners): the liar's claim and reveals | 521,072 | 0.0000104 |
| A dispute: the watcher's challenge, picks and one-step proof | 447,698 | 0.0000090 |
| **A dispute, both sides** | 968,769 | **0.0000194** |
| The honest claim and finalize after a dispute | 236,115 | 0.0000047 |
| Posting one of those jobs | 341,415 | 0.0000068 |

**What a watcher earns.** It locks 0.010100 OKB to challenge and gets it back with half of the liar's bond: **0.005050 OKB per catch**, against about 0.0000090 OKB of gas. The other 0.005050 OKB goes to the treasury (`sweep`). With `--no-runner` there is no jackpot pool.

**Bonds locked.** For one dispute the contract held at most **0.025350 OKB** at once: the job fee (0.0001), the doubled honest claim (0.020200) and the slashed half of the liar's bond (0.005050), which stays until someone calls `sweep`; during the dispute itself it is the fee plus two bonds (0.020300). Several disputes at once hold that much each. A single wallet playing every role needs about this much at hand.

## What the owner's budget allows

The deployer/treasury wallet holds **0.002413 OKB** (eth_getBalance of the owner's deployer/treasury wallet 0xA9B480C2694aa3F16cd109FCD2C91aCbf3BC689F).

- Deploying v2 costs **0.000103 OKB**; 0.002310 OKB is left.
- One claim locks 0.010100 OKB, more than the whole wallet, so it **cannot claim or challenge even one job** after (or without) the deploy. An honest job needs about 0.010219 OKB at hand and a caught lie about 0.025400 OKB (the peak locked plus gas); both come back except the gas and the cuts.
- It can **post** about 21 jobs (0.000107 OKB each: 0.0001 fee plus gas), each sitting unclaimed until someone with a bond takes it, or until its poster cancels it after 4 windows.
- Running the whole demo from one wallet (deploy, one honest Life job, one caught lie on a FabX miner) needs the peak locked 0.025350 OKB plus gas 0.000153 OKB, so **about 0.0255 OKB at hand**. Almost all of it comes back; what is spent is the gas (0.000153 OKB) and the 2% cuts.

## What a fork cannot prove

- **Real RPC limits.** The fork has no 100-block log cap, no rate limits, no load balancer lagging a block behind. This run puts a cap in front of the watcher only, and it is my model of X Layer's refusal, not X Layer's. Only a live run shows how the real RPCs behave under a restart's 1,200 chunked calls.
- **Real latency and block production.** The fork mines a block per transaction instantly; X Layer makes 1 s blocks with confirmations. The 3,600 s window is crossed by moving the fork's clock, so nothing here tests that a bot finalizes at the right time against a real clock.
- **The mempool.** There is no one else on the fork: no front-running of a claim (the commit-before-claim defence is exercised only by its own bot), no competing watcher, no gas auction, no dropped or reordered transactions. The `commitClaim` step is executed and priced, not attacked.
- **The real gas price tomorrow.** The OKB figures use today's 0.02 gwei; gas used is exact, the price is not. X Layer's data-availability footprint counts against the block gas limit but not against the receipt's `gasUsed`, so a very large block is a risk the fork cannot show.
- **FabX's side.** The failing miners are checked against FabX's published vectors from a saved copy (`test/fixtures/fabx-failing.json`); their netlists are read live from the real contract, but FabX's verifier and its API were not touched.
- **Anything that needs a person**: OKX Wallet approval, the MCP service on Render, the site. Those are covered by other tests, not by this one.

## Reproduce

```sh
npm run rehearse:mainnet                       # about 10 to 20 minutes; starts and stops its own fork (reads only)
node scripts/rehearse-mainnet.js --short --no-doc   # a few minutes: 4 generations, one miner
```
