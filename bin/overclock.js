#!/usr/bin/env node
// Overclock command line. Network settings come from the environment:
//   RPC_URL      JSON-RPC endpoint (X Layer mainnet: https://rpc.xlayer.tech, chain 196)
//   PRIVATE_KEY  key for commands that send transactions
//   OVERCLOCK    address of the Overclock contract (default: deployments/<chainId>.json for the RPC's chain, which
//                scripts/deploy.js and scripts/deploy-stack.js write; on X Layer mainnet without that file, the
//                first version in src/tapeout.js: `job` reads it, but operator, watch and post need a v2 contract)
//   OVERCLOCK_MAX_LEAVES   operator and watch skip (and log) any job with more trace leaves (default 2^30)
//   OVERCLOCK_TRACE_TIMEOUT_MS  give up on one trace after this long (default 600000; a watcher also stops at
//                the claim's window end)
//   OVERCLOCK_DEMO_LIAR=0  the operator on a testnet ignores jobs that ask for a lying operator (the Run page's
//                "Catch a cheat" demo appends "overclock:liar" to postJob's calldata); never active on mainnet
//   OVERCLOCK_CACHE_DIR    where streamed traces are checkpointed (default ~/.cache/overclock/stream, kept 0700)
//
//   overclock operator [--lie-at LEAF]     claim open jobs and defend the claims
//   overclock watch                        re-run every claim and challenge wrong ones
//   overclock post --cpu A --id N --beats B [--state HEX] [--inputs HEX] [--per-beat] [--fee OKB]
//   overclock trace --cpu A --id N --beats B [--state HEX] [--inputs HEX] [--per-beat]
//   overclock job N                        show a job and its result
//   overclock cancel N                     take back the fee of your job nobody claimed for 4 windows
//   overclock withdraw [--to A]            collect payouts the contract could not push to you (owed)
//   overclock keeper --world A                advance an Overclock World whenever its epoch is final
//   overclock life --w 16 --h 16 --cpu A --cell-id N
//                                          print Game of Life netlists, ready to tape out

import { JsonRpcProvider, Wallet, Contract, parseEther, formatEther } from 'ethers';
import { Operator, Challenger, WorldKeeper } from '../src/agents.js';
import { artifact, loadCircuit, readJob, waitForBlock, cancelStatus } from '../src/chain.js';
import { traceJob, Tree } from '../src/trace.js';
import { hexToBytes, bytesToHex, pack, unpack, load } from '../src/tap02.js';
import { cellCircuit, boardCircuit } from '../src/life.js';
import { resolveDeployment } from '../src/config.js';

const [cmd, ...rest] = process.argv.slice(2);
const flag = (k, d) => { const i = rest.indexOf(`--${k}`); return i < 0 ? d : rest[i + 1] ?? true; };
const has = (k) => rest.includes(`--${k}`);
const env = (k) => { if (!process.env[k]) { console.error(`set ${k}`); process.exit(2); } return process.env[k]; };

const provider = () => new JsonRpcProvider(env('RPC_URL'));
const signer = () => new Wallet(env('PRIVATE_KEY'), provider());
// the contract for the RPC's chain: OVERCLOCK, else deployments/<chainId>.json, else (mainnet) src/tapeout.js
let ocAddress = null;
async function connect(runner) {
  if (!ocAddress) {
    const { chainId } = await (runner.provider ?? runner).getNetwork();
    ocAddress = resolveDeployment(chainId).overclock;
    if (!ocAddress) { console.error(`no Overclock on chain ${chainId}: set OVERCLOCK, or deploy one (deployments/${chainId}.json)`); process.exit(2); }
  }
  return overclock(runner);
}
const overclock = (runner) => new Contract(ocAddress, artifact('Overclock').abi, runner);
const log = (e) => (e.level === 'error' ? console.error : console.log)(`${new Date().toISOString()} ${e.level === 'error' ? 'ALERT ' : ''}${e.who} ${e.what}${e.gas ? ` (${e.gas} gas, ${e.tx})` : ''}`);
// what every agent here shares: wait for the read side after each send, and the size and time limits
const agentOpts = (s) => ({
  settle: waitForBlock(s.provider), log,
  ...(process.env.OVERCLOCK_MAX_LEAVES ? { maxLeaves: Number(process.env.OVERCLOCK_MAX_LEAVES) } : {}),
  ...(process.env.OVERCLOCK_TRACE_TIMEOUT_MS ? { traceTimeoutMs: Number(process.env.OVERCLOCK_TRACE_TIMEOUT_MS) } : {}),
});

async function loop(agent) {
  const every = Number(flag('poll', 4000));
  for (;;) {
    try { await agent.tick(); } catch (e) { console.error(e.shortMessage ?? e.message); }
    await new Promise((r) => setTimeout(r, every));
  }
}

function jobBits(c, beats) {
  const perBeat = has('per-beat');
  return {
    beats,
    perBeat,
    state: unpack(hexToBytes(flag('state', '0x')), c.nState),
    inputs: unpack(hexToBytes(flag('inputs', '0x')), perBeat ? beats * c.nIn : c.nIn),
  };
}

switch (cmd) {
  case 'operator': {
    const lieAt = flag('lie-at');
    const s = signer();
    // the Run page's "Catch a cheat" demo: on a testnet or local chain, lie once on a job whose poster asks for it
    // (src/agents.js, demoLiar). Never on mainnet; OVERCLOCK_DEMO_LIAR=0 turns it off.
    const chainId = Number((await s.provider.getNetwork()).chainId);
    const demoLiar = [1952, 31337, 1337].includes(chainId) && process.env.OVERCLOCK_DEMO_LIAR !== '0';
    if (demoLiar) console.log('demo liar on: a job posted with the "overclock:liar" marker gets one deliberately wrong claim (testnet only)');
    await loop(new Operator({ oc: await connect(s), signer: s, name: 'operator', ...agentOpts(s), demoLiar, lie: lieAt ? () => Number(lieAt) : undefined }));
    break;
  }
  case 'watch': {
    const s = signer();
    await loop(new Challenger({ oc: await connect(s), signer: s, name: 'watcher', ...agentOpts(s) }));
    break;
  }
  case 'keeper': {
    const s = signer();
    await loop(new WorldKeeper({ world: new Contract(flag('world'), artifact('World').abi, s), oc: await connect(s), signer: s, log, settle: waitForBlock(s.provider) }));
    break;
  }
  case 'post': {
    const s = signer();
    const c = await loadCircuit(s, flag('cpu'), BigInt(flag('id')));
    const beats = Number(flag('beats', 1));
    const j = jobBits(c, beats);
    const tx = await (await connect(s)).postJob(flag('cpu'), BigInt(flag('id')), bytesToHex(pack(j.inputs)), bytesToHex(pack(j.state)), beats, j.perBeat, { value: parseEther(flag('fee', '0')) });
    const rc = await tx.wait();
    const ev = rc.logs.map((l) => { try { return overclock(s).interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === 'JobPosted');
    console.log(`job ${ev.args.jobId} posted (${rc.hash})`);
    break;
  }
  case 'trace': {
    const c = await loadCircuit(provider(), flag('cpu'), BigInt(flag('id')));
    const beats = Number(flag('beats', 1));
    const t = traceJob(c, jobBits(c, beats));
    const tree = new Tree(t.leaves);
    console.log(JSON.stringify({ gates: c.nGates, leaves: t.n, depth: tree.depth, root: tree.root, outputs: bytesToHex(pack(t.outputs)), newState: bytesToHex(pack(t.newState)) }, null, 1));
    break;
  }
  case 'job': {
    const oc = await connect(provider());
    const j = await readJob(oc, BigInt(rest[0]));
    // what claiming or challenging this job locks: v2 asks bondFor(job), the first contract version a flat bond
    const bond = await oc.bondFor(j.jobId).catch(() => oc.bond());
    console.log(JSON.stringify({ ...j, fee: formatEther(j.fee), bond: formatEther(bond), jobId: String(j.jobId), id: String(j.id), inputBits: undefined, stateBits: undefined }, null, 1));
    break;
  }
  case 'cancel': {
    const s = signer();
    const oc = await connect(s);
    const jobId = BigInt(rest[0]);
    const st = await cancelStatus(oc, jobId, s.address);
    if (!st.ok) { console.error(st.reason); process.exit(1); }
    const rc = await (await oc.cancel(jobId)).wait();
    console.log(`job ${jobId} cancelled, ${formatEther(st.fee)} OKB back to ${s.address} (${rc.hash})`);
    break;
  }
  case 'withdraw': {
    const s = signer();
    const oc = await connect(s);
    const amount = await oc.owed(s.address);
    if (amount === 0n) { console.error(`nothing is owed to ${s.address}`); process.exit(1); }
    const to = flag('to', s.address);
    const rc = await (await oc.withdraw(to)).wait();
    console.log(`withdrew ${formatEther(amount)} OKB to ${to} (${rc.hash})`);
    break;
  }
  case 'life': {
    const w = Number(flag('w', 16)), h = Number(flag('h', 16));
    const cell = cellCircuit();
    const bd = boardCircuit(w, h, flag('cpu', '0x' + '00'.repeat(20)), Number(flag('cell-id', 0)));
    const cc = load(cell.netlist, 9, 1);
    console.log(JSON.stringify({
      cell: { nIn: 9, nOut: 1, nState: 0, gates: cc.nGates, netlist: bytesToHex(cell.netlist) },
      board: { nIn: 0, nOut: w * h, nState: w * h, refs: w * h, netlist: bytesToHex(bd.netlist) },
      note: 'Tape out the cell first, then the board with --cpu and --cell-id set to where the cell landed.',
    }, null, 1));
    break;
  }
  default:
    console.log('usage: overclock operator|watch|keeper|post|trace|job|cancel|withdraw|life (see bin/overclock.js)');
}
