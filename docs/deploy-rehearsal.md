# Rehearsal of the mainnet deploy (30 Nov 2026)

`npm run rehearse` ([scripts/rehearse-deploy.js](../scripts/rehearse-deploy.js)) runs the exact `scripts/deploy.js`
command the mainnet deploy would use, on a **local fork of X Layer (chain 196)** made by `hardhat node`. The
fork reads the real chain (read-only calls to `rpc.xlayer.tech`); every write stays on this machine.

- It makes a throwaway key and a throwaway treasury, funds the key with `hardhat_setBalance` (a real RPC has no
  such method), and refuses any `--rpc` that is not `localhost` or `127.0.0.1`.
- `deploy.js` runs in a scratch directory, so `deployments/196.json` is never touched.
- Because the fork has the real TapeOut factory, `factoryProblems` and the `isCPU` check run against the real
  contract.

Result of the run on 30 Nov 2026 (fork block 77,300,070):

```
node scripts/deploy.js --bond 0.01 --window 3600 --bond-bps 10000 --fee-bps 200 --no-runner --treasury <throwaway> --yes
Overclock: 0x… (5,153,880 gas)
  at 0.02 gwei  0.0001030776 OKB
```

So the deploy costs about **0.000103 OKB** at X Layer's 0.02 gwei (read 30 Nov), well under the wallet's
0.002413 OKB. EIP-170: the runtime is under the 24,576-byte limit with a margin
(`test/review-4.test.js` guards it).

## The full rehearsal (1 Dec 2026)

`npm run rehearse:mainnet` ([scripts/rehearse-mainnet.js](../scripts/rehearse-mainnet.js)) goes past the deploy: on the
same kind of fork it runs the real 8x8 Life board and the three failing FabX miners on TapeOut's real contracts, a
watcher restart mid-dispute, `withdraw`, `cancel` and the bytecode guard, and prices every step at the mainnet gas
price. The result and the projected mainnet costs are in [mainnet-rehearsal.md](mainnet-rehearsal.md).

## The mainnet command (when the owner approves)

```sh
RPC_URL=https://rpc.xlayer.tech PRIVATE_KEY=<deployer> node scripts/deploy.js \
  --bond 0.01 --window 3600 --bond-bps 10000 --fee-bps 200 --no-runner --treasury <a separate address>
```

`--treasury` is required on chain 196 (it would otherwise default to the deploying key), `--no-runner` because no
production bot can play the forced-error role, and the 0.01 OKB bond and the 3,600 s window are the floors the
deploy enforces. It prints the parameters and waits for you to type `deploy`.

## After the deploy: one file

`scripts/deploy.js` rewrites `deployments/196.json` (keeping v1 as `retired`). The rest follows from it:

1. `node scripts/bundle.js` (`src/tapeout.js` imports the address from that file).
2. `node scripts/snapshot-board.js && node scripts/build-web.js` (the board's default contract and first block,
   and the page's contract link, are filled in from the file at build time).
3. Set `OVERCLOCK` on the Render mainnet MCP service to the new address.
4. Text that names the contract by hand: the README status box and the two submissions.
