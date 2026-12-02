// Rehearse the Run page's "Catch a cheat" demo on X Layer testnet (or a local chain) without a browser: the same code the
// page runs (web/cheat-core.js) posts a Game of Life job that asks for a lying operator, a demo-liar Operator (src/agents.js)
// claims it wrong, the throwaway key challenges and plays the dispute to the one wrong gate, and the liar is slashed. Then
// the liar stops, and the network's ordinary operator claims the job honestly and finalizes it. Prints every transaction.
//
//   RPC_URL=https://testrpc.xlayer.tech PRIVATE_KEY=0x… node scripts/cheat-demo.js [--gens 12] [--wait-final]
//
// PRIVATE_KEY only funds two fresh keys (the liar: 0.003 OKB, the page's key: 0.003 OKB); it signs nothing else. Testnets only.
import { JsonRpcProvider, Wallet, Contract, parseEther, formatEther } from 'ethers';
import { Operator } from '../src/agents.js';
import { artifact, waitForBlock } from '../src/chain.js';
import { resolveDeployment } from '../src/config.js';
import { Burner, makeRpc, newKey, postJobData, reader, loadCircuit, honestRun, playDispute, wrongBits, EV } from '../web/cheat-core.js';
import { pack, bytesToHex } from '../src/tap02.js';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const url = process.env.RPC_URL || 'https://testrpc.xlayer.tech';
const provider = new JsonRpcProvider(url, undefined, { cacheTimeout: -1 });
const chainId = Number((await provider.getNetwork()).chainId);
if (![1952, 31337, 1337].includes(chainId)) { console.error('testnets and local chains only'); process.exit(2); }
const dep = resolveDeployment(chainId);
const OC = dep.overclock, proc = dep.machines.life.processor, lifeId = dep.machines.life.circuitId;
const explorer = chainId === 1952 ? 'https://www.oklink.com/x-layer-testnet/tx/' : '';
const funder = new Wallet(process.env.PRIVATE_KEY, provider);
const rpc = makeRpc(url);
const R = reader(rpc, OC);
const say = (what, hash) => console.log(`${new Date().toISOString().slice(11, 19)} ${what}${hash ? ` ${explorer}${hash}` : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const liarKey = new Wallet(newKey(), provider);
const me = new Burner(newKey(), { rpc, chainId });
say(`funder ${funder.address} has ${formatEther(await provider.getBalance(funder.address))} OKB; liar ${liarKey.address}, page key ${me.address}`);
for (const to of [liarKey.address, me.address]) {
  const tx = await funder.sendTransaction({ to, value: parseEther('0.003') });
  await tx.wait();
  say(`funded ${to} with 0.003 OKB`, tx.hash);
}

// the liar: claims only the demo job, plays its side of the dispute
const logs = [];
const liar = new Operator({ oc: new Contract(OC, artifact('Overclock').abi, provider), signer: liarKey, name: 'liar', demoLiar: true, settle: waitForBlock(provider), log: (e) => { logs.push(e); if (e.tx || /lies/.test(e.what)) say(`liar ${e.what}`, e.tx); }, gamePollMs: 500 });
liar.only = new Set();
let liarOn = true;
const liarLoop = (async () => { while (liarOn) { try { await liar.tick(); } catch (e) { say(`liar tick: ${e.shortMessage ?? e.message}`); } await sleep(400); } })();
await sleep(1500); // its first tick marks where it starts reading jobs

const gens = Number(arg('gens', 12));
const cells = new Array(64).fill(0);
for (const [x, y] of [[2, 1], [3, 2], [1, 3], [2, 3], [3, 3]]) cells[y * 8 + x] = 1;
const state = bytesToHex(pack(cells));
const c = await loadCircuit(rpc, proc, lifeId);
const run = honestRun(c, { state, beats: gens });
say(`${gens} generations of Life: ${run.t.n.toLocaleString('en-US')} steps, honest root ${run.root.slice(0, 10)}…`);
const rc = await me.send({ to: OC, data: postJobData({ cpu: proc, id: lifeId, state, beats: gens }), value: parseEther('0.0001') });
const jobId = Number(BigInt(rc.logs.find((l) => l.topics[0] === EV.JobPosted).topics[1]));
liar.only.add(jobId);
say(`posted job ${jobId}, asking for a lying operator`, rc.transactionHash);

let claim;
for (;;) { claim = await R.job(jobId).catch(() => null); if (claim && claim.claimant !== '0x0000000000000000000000000000000000000000') break; await sleep(800); }
if (claim.claimant.toLowerCase() !== liarKey.address.toLowerCase() || claim.traceRoot === run.root) {
  say(`job ${jobId} was claimed honestly by ${claim.claimant} first: no lie to catch this time`);
  liarOn = false; await liarLoop; process.exit(1);
}
say(`the liar claimed a wrong board: state bits ${wrongBits(claim.newState, run.newState, 64).join(', ')} differ`);

let resume = null, out = null;
for (let i = 0; i < 8 && !out; i++) {
  try {
    out = await playDispute({
      rpc, burner: me, overclock: OC, jobId, run, resume, poll: 1200, save: (g) => { resume = g; },
      on: (ev, d) => {
        if (ev === 'challenged') say(`challenged (game ${d.gameId}, bond ${formatEther(d.bond)} OKB)`, d.hash);
        if (ev === 'picked') say(`picked piece ${d.which}: ${d.left.toLocaleString('en-US')} steps left`, d.hash);
        if (ev === 'leaf') say(`down to ${d.kind} #${d.q}`);
        if (ev === 'resolved') say(`resolved: ${d.won ? 'the claim was wrong' : 'the operator won'} (${d.reason})`, d.hash);
      },
    });
  } catch (e) { say(`move failed (${e.message}); picking the game up again`); await sleep(3000); }
}
liarOn = false; await liarLoop;
say(`liar's strikes on job ${jobId}: ${await new Contract(OC, artifact('Overclock').abi, provider).strikes(jobId)}; page key now holds ${formatEther(await me.balance())} OKB`);
if (process.argv.includes('--wait-final')) {
  say('waiting for the ordinary operator to claim it honestly and finalize…');
  for (let i = 0; i < 120; i++) {
    const j = await R.job(jobId).catch(() => null);
    if (j?.finalized) { say(`job ${jobId} final: ${j.newState === run.newState ? 'the honest board' : 'a DIFFERENT board'}, claimed by ${j.claimant}`); break; }
    await sleep(5000);
  }
}
process.exit(out?.won ? 0 : 1);
