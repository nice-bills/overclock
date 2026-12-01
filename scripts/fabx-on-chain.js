// Prove real failing FabX miners wrong on X Layer, step by step, on a testnet (1952) or a local chain.
//
// TapeOut has no testnet, so each miner's real mainnet netlist is mirrored byte for byte into the
// TapeOutLocal stand-in that deployments/<chainId>.json uses. For each miner that fails FabX's own
// published vector (docs/fabx-findings.md, class A: #4890 GC-013, #4897 GC-014, #2346 GC-094) the
// script then plays the whole story on Overclock:
//
//   1. mirror    the miner into the stand-in (skipped when a circuit with the same bytes is already there)
//   2. post      an Overclock job on it with the failing FabX vector, for the beats it needs
//   3. lie       a "liar" account claims the output FabX expects, as if the miner passed
//   4. dispute   a "watcher" account challenges, plays the 16-way dissection and proves the one wrong
//                gate on-chain with resolveLeaf; the liar's bond is slashed
//   5. finalize  an honest claim, the miner's true output, finalizes
//
// Run:    node scripts/fabx-on-chain.js --key-file ~/.xlayer-testnet.key
// Check:  node scripts/fabx-on-chain.js --dry-run [--key-file ...]   estimates gas and OKB, sends nothing
//
// The key comes from $PRIVATE_KEY or --key-file (never a command-line value). The poster, liar and
// watcher are three throwaway wallets derived from it and funded with only what each needs; whatever
// is left is sent back to the main address at the end. Only addresses are ever printed.
//
// Resumable: progress is in a state file (default ./.fabx-on-chain.<chainId>.state.json, no secrets)
// and read back from the chain, so a crashed run continues with the same command. Chain 196 is refused.
// On chain 1952 the finished run writes docs/fabx-on-chain.json and a section of docs/testnet-run.md.
//
// Options:
//   --key-file <path>       file holding the funded key (default: $PRIVATE_KEY)
//   --rpc <url>             destination RPC (default $RPC_URL, else https://testrpc.xlayer.tech)
//   --mainnet-rpc <url>     where the miners are read (default https://rpc.xlayer.tech; free view calls)
//   --deployments <file>    deployment file (default deployments/<chainId>.json)
//   --miners <ids>          comma list (default 4890,4897,2346)
//   --fee <okb>             fee of each job (default 0.0001)
//   --state <file>          state file
//   --out <file>            result JSON (default docs/fabx-on-chain.json on 1952; required elsewhere to write one)
//   --doc <file>            markdown to add the section to (default docs/testnet-run.md on 1952)
//   --poll <ms>             pause between ticks (default 3000)
//   --source-file <file>    read the miners, tasks and vectors from a JSON file instead of X Layer mainnet (offline, tests)
//   --fast-forward          local chains only: skip the challenge window by moving the chain's clock
//   --no-refund             keep the throwaway wallets' leftovers where they are
//   --dry-run               estimate and print; no transactions

import { readFileSync, writeFileSync, existsSync, renameSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, JsonRpcProvider, Wallet, formatEther, parseEther, keccak256, solidityPacked } from 'ethers';
import { artifact, loadCircuit, readJob, waitForBlock, queryLogs } from '../src/chain.js';
import { Operator, Challenger } from '../src/agents.js';
import { Tree, traceJob, layout } from '../src/trace.js';
import { rounds } from '../src/game.js';
import { bytesToHex, decode, hexToBytes, load, pack, unpack, REF } from '../src/tap02.js';
import { CIRCUITS_FULL_ABI, TRANSISTORS_ABI, burnCost } from '../src/tapeout.js';
import { officialCheck, vectorFrames, mainnetSource, MINER_PROCESSOR, KNOWN_FAILING } from '../src/certify.js';
import { collectCircuits, mirrorCircuit, refKey, findCircuit, rewriteRefs, previewMapping, MAINNET_RPC } from '../src/mirror.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TESTNET = 1952;
const MAINNET = 196;
const TESTNET_RPC = 'https://testrpc.xlayer.tech';
const EXPLORER = { [TESTNET]: 'https://www.oklink.com/x-layer-testnet' };
const ZERO = '0x0000000000000000000000000000000000000000';
const MARK = ['<!-- fabx-on-chain:start -->', '<!-- fabx-on-chain:end -->'];

// What each step used on the testnet runs (docs/testnet-run.md), rounded up. Only --dry-run uses them.
const GAS = { mint: 90_000, tapeout: 450_000, post: 330_000, commit: 46_000, claim: 175_000, challenge: 210_000, reveal: 440_000, pick: 60_000, leaf: 300_000, finalize: 62_000, fund: 21_000 };

// ---------------------------------------------------------------------------------------- arguments

const FLAGS = new Set(['dry-run', 'help', 'fast-forward', 'no-refund']);
const opts = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) throw new Error(`unexpected argument ${a}`);
  const eq = a.indexOf('=');
  const k = eq > 0 ? a.slice(2, eq) : a.slice(2);
  if (eq > 0) opts[k] = a.slice(eq + 1);
  else if (FLAGS.has(k)) opts[k] = true;
  else opts[k] = process.argv[++i];
}
if (opts.help) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
  process.exit(0);
}
const fail = (msg) => { console.error(`fabx-on-chain: ${msg}`); process.exit(1); };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const okb = (wei) => Number(formatEther(wei)).toFixed(6);
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const rel = (p) => resolve(ROOT, p);

// ---------------------------------------------------------------------------------------- the chain

const rpc = opts.rpc ?? process.env.RPC_URL ?? TESTNET_RPC;
const provider = new JsonRpcProvider(rpc, undefined, { cacheTimeout: -1 });
const net = await provider.getNetwork();
const chainId = Number(net.chainId);
if (chainId === MAINNET) fail('refusing to run on X Layer mainnet (chain 196): this script is for the testnet and local chains. Mainnet comes later, with a separate go-ahead.');
const local = [31337, 1337].includes(chainId);
if (opts['fast-forward'] && !local) fail(`--fast-forward only moves the clock of a local chain (31337 or 1337), not chain ${chainId}`);

const depFile = opts.deployments ? resolve(opts.deployments) : rel(`deployments/${chainId}.json`);
if (!existsSync(depFile)) fail(`no deployment for chain ${chainId}: ${depFile} (scripts/deploy-stack.js writes one)`);
const dep = JSON.parse(readFileSync(depFile, 'utf8'));
if (Number(dep.chainId) !== chainId) fail(`${depFile} is for chain ${dep.chainId}, the RPC is chain ${chainId}`);
if (!dep.overclock || !dep.factory || !dep.machines?.life?.processor) fail(`${depFile} needs overclock, factory and machines.life.processor`);
const PROCESSOR = dep.machines.life.processor.toLowerCase(); // the TapeOutLocal processor the miners are mirrored into

const oc = new Contract(dep.overclock, artifact('Overclock').abi, provider);
const circuits = new Contract(PROCESSOR, CIRCUITS_FULL_ABI, provider);
const explorer = EXPLORER[chainId] ?? null;
const txUrl = (h) => (explorer ? `${explorer}/tx/${h}` : null);

// ---------------------------------------------------------------------------------------- the miners

const fileSource = (file) => {
  const f = JSON.parse(readFileSync(file, 'utf8'));
  const key = (cpu, id) => refKey(cpu, id);
  const byKey = new Map(f.miners.map((m) => [key(m.processor, m.id), m]));
  return {
    chainId: MAINNET,
    provider: { getNetwork: async () => ({ chainId: BigInt(MAINNET) }) },
    circuit: async (cpu, id) => {
      const m = byKey.get(key(cpu, id));
      if (!m) throw new Error(`${file} has no circuit ${cpu}#${id}`);
      const netlist = hexToBytes(m.netlist);
      return { processor: m.processor.toLowerCase(), id: BigInt(m.id), nIn: m.nIn, nOut: m.nOut, nState: m.nState, gateCount: m.gateCount, netlist, refs: decode(netlist, m.nIn).filter((e) => e.op === REF).map((e) => ({ processor: e.cpu.toLowerCase(), id: e.id })) };
    },
    miner: async (cpu, id) => (byKey.has(key(cpu, id)) ? { taskId: byKey.get(key(cpu, id)).taskId } : null),
    task: async (t) => ({ taskId: Number(t), ...f.tasks[t] }),
    vectors: async (t) => f.vectors[t],
  };
};
const source = opts['source-file'] ? fileSource(resolve(opts['source-file'])) : mainnetSource({ provider: new JsonRpcProvider(opts['mainnet-rpc'] ?? MAINNET_RPC, undefined, { cacheTimeout: -1 }), quiet: true });

const wanted = String(opts.miners ?? '4890,4897,2346').split(',').map((s) => Number(s.trim()));
for (const id of wanted) if (!KNOWN_FAILING.some((k) => k.id === id)) fail(`#${id} is not one of the failing miners in docs/fabx-findings.md (${KNOWN_FAILING.map((k) => k.id).join(', ')})`);

// Load a circuit and everything it REFs from the source (the mainnet netlists), for the plan.
async function sourceCircuit(id) {
  const graph = await collectCircuits(source.provider, MINER_PROCESSOR, id, { fetch: (cpu, cid) => source.circuit(cpu, cid) });
  const loaded = new Map();
  for (const c of graph.order) loaded.set(refKey(c.processor, c.id), load(c.netlist, c.nIn, c.nOut, (a, i) => loaded.get(refKey(a, i)) ?? null));
  return { graph, c: loaded.get(refKey(MINER_PROCESSOR, id)), raw: graph.root };
}

// What FabX expects, what the miner does, and the lie that claims what FabX expects.
// A lie is a set of wrong gates: one when a single wrong gate gives FabX's answer, two or more when it takes
// several (GC-094 wants two output bits changed). The dispute ends on the first of them.
function forge(c, m) {
  const trace = (fault = -1) => traceJob(c, { inputs: m.inputBits, beats: m.beats, perBeat: true, fault });
  const honest = trace();
  const L = layout(c, m.beats);
  const last = (m.beats - 1) * L.B;
  const same = (t) => t.outputs.length === m.expected.length && t.outputs.every((v, i) => v === m.expected[i]);
  const lastBeat = [], everything = [];
  for (let p = 0; p < L.n; p++) {
    const inBeat = p % L.B;
    if (inBeat < 2 + c.nIn) continue; // constants and inputs are not gates
    everything.push(p);
    if (p >= last) lastBeat.push(p);
  }
  for (const pool of [lastBeat, everything]) {
    for (const a of pool) if (same(trace(a))) return { honest, faults: [a], forged: trace(a) };
    for (const a of pool) for (const b of pool) if (b > a && same(trace([a, b]))) return { honest, faults: [a, b], forged: trace([a, b]) };
  }
  throw new Error(`no one or two wrong gates make #${m.id} give FabX's answer ${m.expected.join('')}`);
}

async function planMiner(id) {
  const { c, raw } = await sourceCircuit(id);
  const miner = await source.miner(MINER_PROCESSOR, id);
  if (!miner?.taskId) throw new Error(`#${id} is not a claimed FabX miner`);
  const task = await source.task(miner.taskId);
  const vectors = await source.vectors(task.taskId);
  const check = officialCheck(raw, task, vectors);
  if (!check.firstFailure) throw new Error(`#${id} passes all ${check.total} of ${task.name}'s official vectors: nothing to prove`);
  const ff = check.firstFailure, cycle = ff.cycle, beats = cycle + 1;
  const frames = vectorFrames(ff.input, task, raw.nIn).slice(0, beats);
  const outFrame = Math.ceil(raw.nOut / 8);
  const expected = unpack(hexToBytes(ff.expected).slice(cycle * outFrame, (cycle + 1) * outFrame), raw.nOut);
  const m = {
    id, task: task.name.match(/^GC-\d+/)?.[0] ?? `task ${task.taskId}`, taskId: task.taskId, taskName: task.name, nIn: raw.nIn, nOut: raw.nOut, nState: raw.nState, gates: raw.gateCount,
    vector: { index: ff.index, input: ff.input, cycle }, beats, inputBits: frames.flat(), expected,
  };
  const f = forge(c, m);
  m.honestOutputs = f.honest.outputs;
  m.faults = f.faults;
  return m;
}

// ---------------------------------------------------------------------------------------- keys and roles

function readKey() {
  const raw = opts['key-file'] ? (existsSync(opts['key-file']) ? readFileSync(opts['key-file'], 'utf8') : fail(`no such key file: ${opts['key-file']}`)) : process.env.PRIVATE_KEY;
  if (!raw) return null;
  const hex = raw.trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) fail('the key must be 64 hex characters (with or without 0x)');
  return `0x${hex}`;
}
const key = readKey();
if (!key && !opts['dry-run']) fail('no key: pass --key-file <path> or set PRIVATE_KEY (or use --dry-run)');

// Three throwaway wallets, the same ones every run: a hash of the main key and the role, so a restart
// finds them again and nothing but the main key has to be kept.
const derive = (role) => steady(new Wallet(keccak256(solidityPacked(['bytes32', 'string'], [key, `overclock/fabx-on-chain/${chainId}/${role}`])), provider));

// A public RPC behind a load balancer can answer "how many transactions" from a node a block behind. Never go
// back: the next nonce is the larger of the chain's answer and the one after our last send. (A send that fails
// before it is sent uses no nonce, so this never leaves a gap.)
function steady(w) {
  let next = 0;
  const send = w.sendTransaction.bind(w);
  w.getNonce = async () => Math.max(next, await provider.getTransactionCount(w.address, 'pending'));
  w.sendTransaction = async (tx) => { const r = await send(tx); next = r.nonce + 1; return r; };
  return w;
}

// ---------------------------------------------------------------------------------------- state

const stateFile = resolve(opts.state ?? `.fabx-on-chain.${chainId}.state.json`);
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : { version: 1, chainId, overclock: dep.overclock, processor: PROCESSOR, miners: {}, txs: [] };
if (state.chainId !== chainId || state.overclock.toLowerCase() !== dep.overclock.toLowerCase()) fail(`${stateFile} belongs to chain ${state.chainId} / ${state.overclock}; move it away to start over`);
function save() {
  mkdirSync(dirname(stateFile), { recursive: true });
  writeFileSync(`${stateFile}.tmp`, JSON.stringify(state, null, 1) + '\n');
  renameSync(`${stateFile}.tmp`, stateFile);
}
const log = (line) => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`);
function record(who, what, receipt, extra = {}) {
  const entry = { who, what, tx: receipt.hash ?? receipt.tx, gas: Number(receipt.gasUsed ?? receipt.gas), ...extra };
  if (!state.txs.some((t) => t.tx === entry.tx)) state.txs.push(entry);
  save();
  log(`${who.padEnd(7)} ${what} (${entry.gas} gas) ${entry.tx}`);
}

// ---------------------------------------------------------------------------------------- the dry run

async function estimate(plans, print) {
  const fee = parseEther(opts.fee ?? '0.0001');
  const [bond, bondBps, window, maxLeafGas] = await Promise.all([oc.bond(), oc.bondBps(), oc.window(), oc.maxLeafGas()]);
  const lock = bond + (fee * bondBps) / 10_000n;
  const gasPrice = (await provider.getFeeData()).gasPrice ?? 0n;
  const tapeFee = await circuits.TAPEOUT_FEE();
  const transistors = new Contract(await circuits.transistors(), TRANSISTORS_ABI, provider);
  const [mintPrice, protocolFee] = await Promise.all([transistors.mintPrice(), transistors.protocolFee()]);
  const say = print ? (l) => console.log(l) : () => {};
  say(`chain ${chainId} (${rpc}), Overclock ${dep.overclock}, stand-in processor ${PROCESSOR}`);
  say(`bond ${okb(bond)} + ${bondBps} bps of the fee = ${okb(lock)} OKB per claim, window ${window} s, fee per job ${okb(fee)}, gas price ${(Number(gasPrice) / 1e9).toFixed(4)} gwei`);
  let mirrorFees = 0n, gasTotal = 0, locked = 0n, forTheTreasury = 0n;
  for (const m of plans) {
    const { graph } = await sourceCircuit(m.id);
    const mapping = previewMapping(graph.order, PROCESSOR, 1n);
    let todo = 0, mints = 0;
    for (const c of graph.order) {
      // (a circuit with REFs would be looked for after its REFs are mirrored: counted as new here)
      if (await findCircuit(circuits, rewriteRefs(c.netlist, c.nIn, mapping), c).catch(() => null)) continue;
      const need = burnCost(c.netlist, c.nIn);
      const calls = Number(need.nand > 0) + Number(need.latch > 0);
      todo++;
      mints += calls;
      mirrorFees += tapeFee + BigInt(need.nand + need.latch) * mintPrice + BigInt(calls) * protocolFee;
    }
    const depth = Math.ceil(Math.log2(Math.max(2, m.beats * (m.gates + 2 + m.nIn + m.nState))));
    const rr = rounds(depth);
    gasTotal += todo * GAS.tapeout + mints * GAS.mint + GAS.post + GAS.claim + rr * (GAS.reveal + GAS.pick) + GAS.challenge + GAS.leaf + GAS.commit + GAS.claim + GAS.finalize;
    locked += fee + 4n * lock; // the job's fee, the liar's bond, the watcher's challenge bond and its doubled honest bond
    forTheTreasury += lock / 2n + (fee * 200n) / 10_000n; // half the liar's bond stays in the contract for the treasury, and the fee's cut
    say(`  #${m.id} ${m.task}: vector #${m.vector.index} ${m.vector.input} fails at cycle ${m.vector.cycle}; FabX expects ${m.expected.join('')}, the miner gives ${m.honestOutputs.join('')}; ${m.beats} beat${m.beats > 1 ? 's' : ''}, ${rr} dissection round${rr > 1 ? 's' : ''}; ${todo ? 'to be mirrored' : 'already mirrored'}; the lie changes ${m.faults.length > 1 ? 'leaves' : 'leaf'} ${m.faults.join(', ')}`);
  }
  const gasCost = BigInt(gasTotal) * gasPrice;
  const spend = mirrorFees + gasCost + forTheTreasury;
  const start = mirrorFees + gasCost + locked + 2n * BigInt(plans.length) * 21_000n * gasPrice * 6n; // + the transfers that fund and refund the wallets
  say('\nestimate, an upper bound (gas per step from docs/testnet-run.md):');
  say(`  gas, all roles          ${gasTotal.toLocaleString('en-US')} gas = ${okb(gasCost)} OKB`);
  say(`  mirror fees             ${okb(mirrorFees)} OKB (tapeout fee and transistors for circuits not yet in the stand-in)`);
  say(`  bonds and fees locked   ${okb(locked)} OKB across the three roles; all of it comes back except what is in the next line`);
  say(`  kept by the contract    ${okb(forTheTreasury)} OKB (half of each liar's bond, for the treasury, and the fee's cut)`);
  say(`  you will spend          about ${okb(spend)} OKB`);
  say(`  have in the wallet      at least ${okb(start)} OKB to start; the rest is refunded at the end`);
  if (key && print) {
    const me = new Wallet(key).address;
    const bal = await provider.getBalance(me);
    say(`  main address ${me} holds ${okb(bal)} OKB: ${bal >= start ? 'enough' : `${okb(start - bal)} OKB short`}`);
  }
  if (print) say('nothing was sent.');
  return { start, spend };
}

// ---------------------------------------------------------------------------------------- run

async function run(plans) {
  const main = steady(new Wallet(key, provider));
  const roles = { poster: derive('poster'), liar: derive('liar'), watcher: derive('watcher') };
  const addr = { main: main.address, ...Object.fromEntries(Object.entries(roles).map(([k, w]) => [k, w.address])) };
  state.roles = addr;
  log(`chain ${chainId}; main ${addr.main}, poster ${addr.poster}, liar ${addr.liar}, watcher ${addr.watcher}`);
  const fee = parseEther(opts.fee ?? '0.0001');
  const [bond, bondBps, window] = await Promise.all([oc.bond(), oc.bondBps(), oc.window()]);
  const lock = bond + (fee * bondBps) / 10_000n;
  const poll = Number(opts.poll ?? 3000);
  const settle = waitForBlock(provider, 250);
  if (state.startBalance === undefined) {
    const { start } = await estimate(plans, false);
    const have = await provider.getBalance(main.address);
    if (have < start) fail(`${main.address} holds ${okb(have)} OKB and this run needs about ${okb(start)} (see --dry-run); nothing was sent`);
  }
  if (state.startBalance === undefined) { state.startBalance = (await provider.getBalance(main.address)).toString(); state.startBlock = await provider.getBlockNumber(); state.startedAt = new Date().toISOString(); save(); }

  // 1. mirror, once per miner (a circuit with the same bytes already in the stand-in is used as it is)
  const mainCircuits = new Contract(PROCESSOR, CIRCUITS_FULL_ABI, main);
  const mainTransistors = new Contract(await circuits.transistors(), TRANSISTORS_ABI, main);
  for (const m of plans) {
    const s = (state.miners[m.id] ??= { id: m.id, jobs: [] });
    if (s.mirror) continue;
    const r = await mirrorCircuit({
      provider: source.provider, processor: MINER_PROCESSOR, id: m.id, circuits: mainCircuits, transistors: mainTransistors, reuse: true,
      fetch: (cpu, id) => source.circuit(cpu, id), log: (l) => log(l.trim()),
      onTx: (what, rc) => record('main', what, rc, { miner: m.id }),
    });
    const root = r.mapping.find((e) => e.from.id === BigInt(m.id));
    s.mirror = { processor: root.to.processor, id: Number(root.to.id), reused: !!root.reused, netlistBytes: root.netlistBytes };
    save();
  }

  // the miners, as run against the mirrored circuits (the plan was made on the mainnet copies)
  const cache = new Map();
  for (const m of plans) {
    const s = state.miners[m.id];
    const c = await loadCircuit(provider, s.mirror.processor, s.mirror.id, cache);
    const f = forge(c, m);
    if (bytesToHex(pack(f.honest.outputs)) !== bytesToHex(pack(m.honestOutputs)) || JSON.stringify(f.faults) !== JSON.stringify(m.faults)) throw new Error(`the mirror of #${m.id} behaves differently from the mainnet netlist`);
    m.circuit = c;
    m.trace = f;
    m.claim = { outputs: bytesToHex(pack(f.forged.outputs)), newState: bytesToHex(pack(f.forged.newState)) };
    m.forgedTree = new Tree(f.forged.leaves);
    m.claim.root = m.forgedTree.root;
  }

  // 2. fund the throwaway wallets with what is still to be done, no more
  const pending = plans.filter((m) => !state.miners[m.id].done);
  const gasPrice = (await provider.getFeeData()).gasPrice ?? 1_000_000_000n;
  const gas = (n) => BigInt(n) * gasPrice * 2n;
  const need = {
    poster: BigInt(pending.length) * (2n * fee + gas(GAS.post)),
    liar: BigInt(pending.length) * (lock + gas(GAS.claim + 3 * GAS.reveal)),
    watcher: BigInt(pending.length) * (3n * lock + gas(GAS.challenge + 3 * GAS.pick + GAS.leaf + GAS.commit + GAS.claim + GAS.finalize)),
  };
  for (const [role, w] of Object.entries(roles)) {
    const have = await provider.getBalance(w.address);
    if (have >= need[role]) continue;
    const rc = await (await main.sendTransaction({ to: w.address, value: need[role] - have })).wait();
    await settle(rc);
    record('main', `funds the ${role} with ${okb(need[role] - have)} OKB`, rc);
  }

  // the agents: the library's own Operator and Challenger, one per role
  const agentLog = (e) => { if (e.tx) record(e.who, e.what, e, { fn: e.fn, arg0: e.arg0 }); else if (e.level === 'error') log(`${e.who}: ${e.what}`); };
  const common = (w, name) => ({ oc, signer: w, name, log: agentLog, circuits: cache, settle, gamePollMs: 60_000, saltDir: null });
  const liar = new Operator({ ...common(roles.liar, 'liar'), commit: false });
  const honest = new Operator(common(roles.watcher, 'watcher'));
  const watcher = new Challenger(common(roles.watcher, 'watcher'));
  const posterOc = oc.connect(roles.poster);

  // what the liar claims is rebuilt from the state on every start: the trace of a lie is not stored anywhere else
  const adopt = (m) => {
    const s = state.miners[m.id];
    if (s.jobId === undefined) return;
    liar.mine.set(s.jobId, 'lie');
    liar.traces.set(`${s.jobId}:lie`, { t: m.trace.forged, tree: m.forgedTree, c: m.circuit });
  };
  plans.forEach(adopt);

  const byJob = (jobId) => plans.find((m) => state.miners[m.id].jobId === jobId);
  const stateBits = (n) => `0x${'00'.repeat(Math.ceil(n / 8))}`;

  async function post(m) {
    const s = state.miners[m.id];
    // a job we posted before a crash and never wrote down
    const n = Number(await oc.jobCount());
    for (let i = n - 1; i >= Math.max(0, n - 40); i--) {
      const j = await oc.jobs(i);
      const ours = j.poster.toLowerCase() === addr.poster.toLowerCase() && j.cpu.toLowerCase() === s.mirror.processor && Number(j.id) === s.mirror.id;
      if (ours && !j.finalized && !(await oc.cancelled(i)) && !Object.values(state.miners).some((x) => x.jobs.includes(i)) && (j.claimant === ZERO || j.claimant.toLowerCase() === addr.liar.toLowerCase())) {
        s.jobId = i; s.jobs.push(i); save(); log(`#${m.id}: found its job ${i} from before the restart`); return;
      }
    }
    const rc = await (await posterOc.postJob(s.mirror.processor, s.mirror.id, bytesToHex(pack(m.inputBits)), stateBits(m.nState), m.beats, true, { value: fee })).wait();
    await settle(rc);
    const ev = rc.logs.map((l) => { try { return oc.interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === 'JobPosted');
    s.jobId = Number(ev.args.jobId);
    s.jobs.push(s.jobId);
    s.postBlock = rc.blockNumber;
    save();
    record('poster', `posts job ${s.jobId}: #${m.id}, ${m.beats} beat${m.beats > 1 ? 's' : ''}, vector #${m.vector.index}`, rc, { job: s.jobId });
    adopt(m);
  }

  async function lie(m) {
    const s = state.miners[m.id];
    s.lie = { faults: m.faults, outputs: m.claim.outputs };
    save();
    await liar.send(`claims ${m.expected.join('')}, what FabX expects, for #${m.id}`, 'claim', s.jobId, m.claim.root, m.claim.outputs, m.claim.newState, { value: await oc.bondFor(s.jobId) });
  }

  const now = async () => Number((await provider.send('eth_getBlockByNumber', ['latest', false])).timestamp);

  // One pass over every miner: post and lie when it is its turn, notice what is settled. Returns what each is waiting for.
  async function pass() {
    const status = [];
    let busy = false; // a lie is being disputed: one at a time, so a claim never outlives its window unchallenged
    const rows = [];
    for (const m of plans) {
      const s = state.miners[m.id];
      if (s.done) { status.push('done'); continue; }
      if (s.jobId === undefined) { rows.push({ m, phase: 'new' }); continue; }
      const job = await readJob(oc, s.jobId);
      const strikes = Number(await oc.strikes(s.jobId));
      if (job.finalized) { rows.push({ m, phase: 'final', job }); continue; }
      if (strikes === 0 && job.claimant.toLowerCase() === addr.liar.toLowerCase()) { busy = true; rows.push({ m, phase: 'dispute', job }); continue; }
      if (strikes === 0 && job.claimant !== ZERO) { rows.push({ m, phase: 'taken', job }); continue; }
      rows.push({ m, phase: strikes === 0 ? 'open' : 'slashed', job, strikes });
    }
    for (const { m, phase, job } of rows) {
      const s = state.miners[m.id];
      if (phase === 'final') await finish(m, job);
      else if (phase === 'taken') {
        // someone else's honest claim got in before the liar: that job proves nothing, so post a fresh one
        log(`#${m.id}: job ${s.jobId} was claimed by ${job.claimant} before the liar; posting another`);
        if (s.jobs.length >= 4) throw new Error(`#${m.id}: four jobs were claimed by someone else before the liar could`);
        s.jobId = undefined;
        save();
      } else if (phase === 'new' && !busy) { await post(m); await lie(m); busy = true; }
      else if (phase === 'open' && !busy) { await lie(m); busy = true; }
      else if (phase === 'dispute') {
        if ((await now()) >= job.claimedAt + Number(window) && job.openGames === 0) throw new Error(`#${m.id}: the liar's claim on job ${s.jobId} sat past its window and nobody challenged it: it can now finalize with the wrong result. Post a new job (delete this miner's entry in ${stateFile}).`);
      }
    }
    return rows;
  }

  async function finish(m, job) {
    const s = state.miners[m.id];
    const strikes = Number(await oc.strikes(s.jobId));
    const final = hexToBytes(job.outputs);
    const finalBits = unpack(final, m.nOut);
    s.done = true;
    s.result = {
      strikes,
      finalized: true,
      outputs: bytesToHex(final),
      outputBits: finalBits.join(''),
      matchesMiner: finalBits.join('') === m.honestOutputs.join(''),
      claimant: job.claimant,
    };
    save();
    log(`#${m.id}: job ${s.jobId} finalized ${finalBits.join('')} (the miner's own output); FabX expects ${m.expected.join('')}`);
  }

  // The loop. Each pass moves every role one step; then it waits for the chain.
  let fastForwarded = 0;
  for (;;) {
    const before = state.txs.length;
    const rows = await pass();
    watcher.only = new Set(plans.map((m) => state.miners[m.id].jobId).filter((j) => j !== undefined));
    await watcher.tick();
    await liar.playGames();
    honest.only = new Set(rows.filter((r) => r.phase === 'slashed').map((r) => state.miners[r.m.id].jobId));
    if (honest.only.size) await honest.tick();
    // a claim by someone else that nobody finalizes: anyone can
    for (const r of rows) {
      if (r.phase !== 'slashed') continue;
      const j = await readJob(oc, state.miners[r.m.id].jobId);
      if (j.claimant !== ZERO && j.claimant.toLowerCase() !== addr.watcher.toLowerCase() && !j.finalized && j.openGames === 0 && (await now()) >= j.claimedAt + Number(window)) {
        await honest.send('finalizes the claim that replaced the lie', 'finalize', state.miners[r.m.id].jobId);
      }
    }
    if (plans.every((m) => state.miners[m.id].done)) break;
    for (const r of rows) if (r.phase === 'final') continue;
    if (state.txs.length === before) {
      // nothing to do but wait for a window; on a local chain, move the clock instead
      const idle = rows.length && rows.every((r) => r.phase === 'slashed' || r.phase === 'final');
      if (opts['fast-forward'] && idle && fastForwarded < 1000) {
        await provider.send('evm_increaseTime', [Number(window) + 1]);
        await provider.send('evm_mine', []);
        fastForwarded++;
      } else await sleep(poll);
    }
  }

  // 6. evidence from the chain: who won each game, what the contract slashed, the receipts of every transaction
  return { addr, lock, fee, roles, main };
}

// ---------------------------------------------------------------------------------------- the record

async function buildRecord(ctx, plans) {
  const { addr } = ctx;
  const who = new Map(Object.entries(addr).map(([k, v]) => [v.toLowerCase(), k]));
  // any transaction of ours the state does not know (a crash between a send and its write): found from the chain's events
  const known = new Set(state.txs.map((t) => t.tx));
  const from = Math.max(0, (state.startBlock ?? 1) - 1);
  for (const m of plans) {
    const s = state.miners[m.id];
    for (const jobId of s.jobs) {
      const games = (await queryLogs(oc, oc.filters.Challenged(jobId), from)).map((e) => Number(e.args.gameId));
      const evs = [
        ...(await queryLogs(oc, oc.filters.JobPosted(jobId), from)), ...(await queryLogs(oc, oc.filters.Claimed(jobId), from)), ...(await queryLogs(oc, oc.filters.Challenged(jobId), from)),
        ...(await queryLogs(oc, oc.filters.Resolved(jobId), from)), ...(await queryLogs(oc, oc.filters.Finalized(jobId), from)),
        ...(await Promise.all(games.flatMap((g) => [queryLogs(oc, oc.filters.Revealed16(g), from), queryLogs(oc, oc.filters.Picked(g), from)]))).flat(),
      ];
      for (const e of evs) {
        if (known.has(e.transactionHash)) continue;
        const tx = await provider.getTransaction(e.transactionHash);
        const ours = who.has(tx.from.toLowerCase());
        // the honest claim and the finalize may come from another operator watching the contract (on testnet, the
        // operator built into the hosted MCP service): recorded too, under its address, so the record shows the result
        const other = !ours && ['Claimed', 'Finalized'].includes(e.fragment.name);
        if (!ours && !other) continue;
        known.add(e.transactionHash);
        const fn = { Claimed: 'claim', Finalized: 'finalize' }[e.fragment.name];
        state.txs.push(other
          ? { who: 'operator', what: `operator ${tx.from.slice(0, 6)}…${tx.from.slice(-4)} ${fn === 'claim' ? 'claims the true output' : 'finalizes'}`, fn, from: tx.from, tx: e.transactionHash, gas: 0, job: jobId, recovered: true }
          : { who: who.get(tx.from.toLowerCase()), what: e.fragment.name, tx: e.transactionHash, gas: 0, job: jobId, recovered: true });
      }
    }
  }
  // attribute every transaction to a miner: by job id, by game id, or (a commit) by the claim that follows it
  const gameJob = new Map();
  const jobOfGame = async (g) => { if (!gameJob.has(g)) gameJob.set(g, Number((await oc.games(g)).jobId)); return gameJob.get(g); };
  const minerOfJob = (j) => plans.find((m) => state.miners[m.id].jobs.includes(j))?.id ?? null;
  const txs = [];
  for (const [i, t] of state.txs.entries()) {
    let miner = t.miner ?? null;
    if (miner === null && t.job !== undefined) miner = minerOfJob(t.job);
    if (miner === null && ['claim', 'challenge', 'finalize', 'disputeOutput'].includes(t.fn)) miner = minerOfJob(Number(t.arg0));
    if (miner === null && ['reveal16', 'pick16', 'resolveLeaf', 'timeout'].includes(t.fn)) miner = minerOfJob(await jobOfGame(Number(t.arg0)));
    if (miner === null && t.fn === 'commitClaim') {
      const next = state.txs.slice(i + 1).find((x) => x.who === t.who && x.fn === 'claim');
      if (next) miner = minerOfJob(Number(next.arg0));
    }
    const rc = await provider.getTransactionReceipt(t.tx);
    if (!rc || rc.status !== 1) throw new Error(`transaction ${t.tx} is not a success on the chain`);
    const price = rc.gasPrice ?? 0n;
    txs.push({ miner, role: t.who, what: t.what, fn: t.fn ?? null, tx: t.tx, block: rc.blockNumber, gas: Number(rc.gasUsed), gasPriceWei: price.toString(), costOKB: formatEther(rc.gasUsed * price), url: txUrl(t.tx) });
  }
  const ours = txs.filter((t) => t.role !== 'operator'); // another operator's gas is not ours
  const miners = [];
  for (const m of plans) {
    const s = state.miners[m.id];
    const mine = txs.filter((t) => t.miner === m.id);
    const resolved = (await queryLogs(oc, oc.filters.Resolved(s.jobs.at(-1)), from)).map((e) => ({ winner: e.args.winner, reason: e.args.reason, tx: e.transactionHash }));
    const slash = resolved.find((r) => r.winner.toLowerCase() === addr.watcher.toLowerCase()) ?? resolved[0] ?? null;
    miners.push({
      fabx: { processor: MINER_PROCESSOR.toLowerCase(), id: m.id, challenge: m.task, taskId: m.taskId, name: m.taskName, gates: m.gates, nIn: m.nIn, nOut: m.nOut, nState: m.nState },
      vector: { ...m.vector, beats: m.beats, expectedOutput: m.expected.join(''), minerOutput: m.honestOutputs.join('') },
      mirror: s.mirror,
      jobId: s.jobs.at(-1),
      lie: { claimedOutput: unpack(hexToBytes(s.lie.outputs), m.nOut).join(''), wrongLeaves: s.lie.faults, firstWrongLeaf: s.lie.faults[0] },
      slashed: slash && { winner: slash.winner, reason: slash.reason, tx: slash.tx, byWatcher: slash.winner.toLowerCase() === addr.watcher.toLowerCase(), strikes: s.result.strikes },
      finalized: { outputs: s.result.outputBits, matchesMiner: s.result.matchesMiner, claimant: s.result.claimant },
      gas: mine.reduce((n, t) => n + t.gas, 0),
      txs: mine,
    });
    if (!s.result.matchesMiner) throw new Error(`#${m.id}: the finalized output is not the miner's own`);
  }
  const main = new Wallet(key, provider);
  const endBalance = await provider.getBalance(main.address);
  const startBalance = BigInt(state.startBalance);
  const record = {
    schema: 1,
    chainId,
    explorer,
    generatedAt: new Date().toISOString(),
    overclock: dep.overclock,
    standIn: { processor: PROCESSOR, factory: dep.factory, note: 'TapeOutLocal stand-in: the real mainnet netlists, mirrored byte for byte' },
    accounts: addr,
    params: { bond: dep.bond, window: Number(dep.window), feePerJob: parseEther(opts.fee ?? '0.0001').toString() },
    miners,
    otherTxs: txs.filter((t) => t.miner === null),
    totals: { txs: ours.length, gas: ours.reduce((n, t) => n + t.gas, 0), gasCostOKB: formatEther(ours.reduce((n, t) => n + BigInt(t.gas) * BigInt(t.gasPriceWei), 0n)), startBalanceOKB: formatEther(startBalance), endBalanceOKB: formatEther(endBalance), spentOKB: formatEther(startBalance - endBalance) },
  };
  return record;
}

function section(r) {
  const link = (t) => (t.url ? `[tx](${t.url})` : `\`${t.tx}\``);
  const lines = [MARK[0], `# FabX miners proved wrong on X Layer testnet (${r.generatedAt.slice(0, 10)})`, ''];
  lines.push(`Overclock v2: \`${r.overclock}\` (chain ${r.chainId}). The miners' real mainnet netlists, byte for byte, in the TapeOutLocal stand-in \`${r.standIn.processor}\` (TapeOut has no testnet). Script: \`scripts/fabx-on-chain.js\`. Overclock shows what each miner's own gates output on FabX's own published vector; it says nothing about FabX's verifier, and nothing of FabX's was touched. Throwaway accounts: poster \`${r.accounts.poster}\`, liar \`${r.accounts.liar}\`, watcher \`${r.accounts.watcher}\`, funded from and refunded to \`${r.accounts.main}\`.`, '');
  lines.push(`Net cost of the whole run: ${Number(r.totals.spentOKB).toFixed(6)} test OKB, ${r.totals.txs} transactions, ${r.totals.gas.toLocaleString('en-US')} gas.`, '');
  for (const m of r.miners) {
    lines.push(`## #${m.fabx.id} ${m.fabx.challenge}: job ${m.jobId}`, '');
    lines.push(`FabX's own vector #${m.vector.index} (\`${m.vector.input}\`), clock cycle ${m.vector.cycle}: FabX expects \`${m.vector.expectedOutput}\`, the miner gives \`${m.vector.minerOutput}\`. The liar claims \`${m.lie.claimedOutput}\` by changing ${m.lie.wrongLeaves.length === 1 ? 'one gate' : `${m.lie.wrongLeaves.length} gates`} of the trace (first wrong leaf ${m.lie.firstWrongLeaf}). Mirror: stand-in circuit #${m.mirror.id}${m.mirror.reused ? ' (already there)' : ''}.`, '');
    for (const t of m.txs) lines.push(`- ${t.role} ${t.what}: ${t.gas} gas, ${link(t)}`);
    lines.push('', m.slashed ? `Result: the ${m.slashed.byWatcher ? 'watcher' : 'a watcher'} won the game (\`${m.slashed.reason}\`), the liar's bond was slashed, and the true output \`${m.finalized.outputs}\` finalized.` : `Result: the true output \`${m.finalized.outputs}\` finalized.`, '');
  }
  const other = r.otherTxs;
  if (other.length) { lines.push('## Funding and refunds', ''); for (const t of other) lines.push(`- ${t.role} ${t.what}: ${t.gas} gas, ${link(t)}`); lines.push(''); }
  lines.push(MARK[1]);
  return lines.join('\n');
}

function writeDoc(file, text) {
  const old = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const a = old.indexOf(MARK[0]), b = old.indexOf(MARK[1]);
  const next = a >= 0 && b > a ? old.slice(0, a) + text + old.slice(b + MARK[1].length) : `${old.replace(/\n*$/, '\n')}\n${text}\n`;
  writeFileSync(file, next);
}

async function refund(ctx) {
  const { roles, main } = ctx;
  for (const [role, w] of Object.entries(roles)) {
    const fee = await provider.getFeeData();
    const price = fee.maxFeePerGas ?? fee.gasPrice ?? 1_000_000_000n;
    for (let reserve = 3n; reserve <= 96n; reserve *= 4n) {
      const bal = await provider.getBalance(w.address);
      const cost = 21_000n * price * reserve;
      if (bal <= cost) break;
      try {
        const rc = await (await w.sendTransaction({ to: main.address, value: bal - cost, gasLimit: 21_000n, gasPrice: price })).wait();
        record(role, `sends ${okb(bal - cost)} OKB back to the main address`, rc);
        break;
      } catch (e) { log(`${role}: refund failed (${e.shortMessage ?? e.message}); trying with a larger reserve`); }
    }
  }
}

// ---------------------------------------------------------------------------------------- main

const plans = [];
for (const id of wanted) plans.push(await planMiner(id));
if (opts['dry-run']) { await estimate(plans, true); process.exit(0); }

const ctx = await run(plans);
if (!opts['no-refund']) await refund(ctx);
const result = await buildRecord(ctx, plans);
const outFile = opts.out ? resolve(opts.out) : chainId === TESTNET ? rel('docs/fabx-on-chain.json') : null;
const docFile = opts.doc ? resolve(opts.doc) : chainId === TESTNET ? rel('docs/testnet-run.md') : null;
if (outFile) { mkdirSync(dirname(outFile), { recursive: true }); writeFileSync(outFile, JSON.stringify(result, null, 1) + '\n'); log(`wrote ${outFile}`); }
if (docFile) { writeDoc(docFile, section(result)); log(`wrote the section in ${docFile}`); }
state.finished = true;
save();
for (const m of result.miners) console.log(`#${m.fabx.id} ${m.fabx.challenge}: liar claimed ${m.lie.claimedOutput}, caught (${m.slashed?.reason ?? 'no game'}), finalized ${m.finalized.outputs}, ${m.gas} gas`);
console.log(`spent ${result.totals.spentOKB} OKB net over ${result.totals.txs} transactions`);
process.exit(0);
