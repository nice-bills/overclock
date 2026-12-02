// The Run page's "Catch a cheat" demo, end to end on a local chain (ganache): a throwaway key (web/cheat-core.js, the code
// the page runs) posts a Game of Life job that asks for a lying operator; the operator (src/agents.js, demoLiar) claims a
// wrong board; the key re-runs the job, challenges, plays every pick16 by itself and proves the one wrong gate with
// resolveLeaf; the liar's bond is split between the key and the treasury; the operator then claims the job honestly and
// finalizes it. A job without the marker is never lied on, and the lie is told once.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import ganache from 'ganache';
import { JsonRpcProvider, Wallet, ContractFactory, Contract, parseEther } from 'ethers';
import { artifact } from '../src/chain.js';
import { cellCircuit, boardCircuit } from '../src/life.js';
import { load, pack, bytesToHex } from '../src/tap02.js';
import { Operator, demoFault } from '../src/agents.js';
import { Burner, makeRpc, newKey, postJobData, reader, loadCircuit, honestRun, playDispute, wrongBits, EV, DEMO_LIAR_MARKER } from '../web/cheat-core.js';

const port = 21000 + Math.floor(Math.random() * 20000);
const server = ganache.server({ logging: { quiet: true }, chain: { hardfork: 'shanghai', chainId: 1337 }, wallet: { deterministic: true, totalAccounts: 4, defaultBalance: 1000 } });
await server.listen(port);
after(() => server.close());
const url = `http://127.0.0.1:${port}`;
const keys = Object.values(server.provider.getInitialAccounts()).map((a) => a.secretKey);
const provider = new JsonRpcProvider(url, undefined, { cacheTimeout: -1, polling: true, pollingInterval: 50 });
const [deployer, operatorKey, treasuryKey] = keys;
const owner = new Wallet(deployer, provider);
const treasury = new Wallet(treasuryKey).address;
const ZERO = '0x0000000000000000000000000000000000000000';
const BOND = parseEther('0.001'), FEE = parseEther('0.0001'), WINDOW = 120;

const deploy = async (name, ...args) => { const a = artifact(name); const c = await new ContractFactory(a.abi, a.bytecode, owner).deploy(...args); await c.waitForDeployment(); return c; };
const cpu = await deploy('MockProcessor');
const proc = (await cpu.getAddress()).toLowerCase();
const cell = cellCircuit(), cc = load(cell.netlist, 9, 1);
await (await cpu.store(cell.netlist, 9, 1, 0, cc.nGates)).wait();
const bd = boardCircuit(8, 8, proc, 1);
await (await cpu.store(bd.netlist, 0, 64, 64, 64 * cc.nGates)).wait();
// the testnet's terms: 0.001 bond + 100% of the fee, 2% protocol fee, 2-minute window, no forced-error runner
const oc = await deploy('Overclock', BOND, WINDOW, WINDOW, ZERO, treasury, 200, 10000, 0, ZERO);
const OC = (await oc.getAddress()).toLowerCase();

const rpc = makeRpc(url);
const R = reader(rpc, OC);
const glider = () => { const cells = new Array(64).fill(0); for (const [x, y] of [[2, 1], [3, 2], [1, 3], [2, 3], [3, 3]]) cells[y * 8 + x] = 1; return bytesToHex(pack(cells)); };
const mine = async (sec) => { await provider.send('evm_increaseTime', [sec]); await provider.send('evm_mine', []); };

// the laptop's operator, ticking in the background like `overclock operator` on the testnet
const opWallet = new Wallet(operatorKey, provider);
const logs = [];
const operator = new Operator({ oc: new Contract(OC, artifact('Overclock').abi, provider), signer: opWallet, name: 'operator', demoLiar: true, log: (e) => logs.push(e), gamePollMs: 100, retry: { baseMs: 100, maxMs: 500 } });
let running = true;
const ticking = (async () => { while (running) { try { await operator.tick(); } catch (e) { logs.push({ what: `tick: ${e.message}` }); } await new Promise((r) => setTimeout(r, 150)); } })();
after(async () => { running = false; await ticking; });

const until = async (what, fn, ms = 60_000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}; operator log: ${logs.map((l) => l.what).slice(-8).join(' | ')}`); await new Promise((r) => setTimeout(r, 100)); } };

async function fundedBurner() {
  const b = new Burner(newKey(), { rpc, chainId: 1337 });
  await (await owner.sendTransaction({ to: b.address, value: parseEther('0.005') })).wait();
  return b;
}

test('cheat demo: the throwaway key signs its own transactions; the posting calldata carries the liar marker', async () => {
  const b = await fundedBurner();
  assert.equal(await b.balance(), parseEther('0.005'));
  assert.throws(() => new Burner(newKey(), { rpc, chainId: 196 }), /testnet/);
  const data = postJobData({ cpu: proc, id: 2, state: glider(), beats: 3 });
  assert.ok(data.endsWith(DEMO_LIAR_MARKER));
  assert.equal(postJobData({ cpu: proc, id: 2, state: glider(), beats: 3, liar: false }), oc.interface.encodeFunctionData('postJob', [proc, 2, '0x', glider(), 3, false]));
});

test('cheat demo: wrong board claimed, challenged from the page key, narrowed to one gate, liar slashed, then the honest result finalizes', async () => {
  // an ordinary job first: never lied on
  const plain = await fundedBurner();
  const rcPlain = await plain.send({ to: OC, data: postJobData({ cpu: proc, id: 2, state: glider(), beats: 2, liar: false }), value: FEE });
  const plainId = Number(BigInt(rcPlain.logs.find((l) => l.topics[0] === EV.JobPosted).topics[1]));

  const me = await fundedBurner();
  const beats = 6, state = glider();
  const rc = await me.send({ to: OC, data: postJobData({ cpu: proc, id: 2, state, beats }), value: FEE });
  const jobId = Number(BigInt(rc.logs.find((l) => l.topics[0] === EV.JobPosted).topics[1]));

  const c = await loadCircuit(rpc, proc, 2);
  const run = honestRun(c, { state, beats });
  const honestPlain = honestRun(c, { state: glider(), beats: 2 });
  // the operator claims both; the plain one honestly, ours with one flipped gate
  const lie = await until('the lying claim', async () => { const j = await R.job(jobId); return j.claimant !== ZERO && j; });
  assert.equal(lie.claimant.toLowerCase(), opWallet.address.toLowerCase());
  assert.notEqual(lie.traceRoot, run.root, 'the claim is not the honest trace');
  const wrong = wrongBits(lie.newState, run.newState, 64);
  assert.equal(wrong.length, 1, 'one wrong cell on the claimed board');
  const plainJob = await until('the plain claim', async () => { const j = await R.job(plainId); return j.claimant !== ZERO && j; });
  assert.equal(plainJob.traceRoot, honestPlain.root, 'a job without the marker is claimed honestly');

  // the page's side: challenge and play every move with the throwaway key
  const before = await me.balance(), treasuryBefore = await oc.slashed();
  const bond = await R.bondFor(jobId);
  assert.equal(bond, BOND + FEE);
  const events = [];
  let gasPaid = 0n;
  const send = me.send.bind(me);
  me.send = async (tx) => { const r = await send(tx); gasPaid += BigInt(r.gasUsed) * BigInt(r.effectiveGasPrice); return r; };
  const out = await playDispute({ rpc, burner: me, overclock: OC, jobId, run, poll: 100, on: (e, d) => events.push([e, d]) });
  assert.equal(out.won, true);
  const names = events.map(([e]) => e);
  assert.equal(names[0], 'challenged');
  const picks = events.filter(([e]) => e === 'picked').map(([, d]) => d.left);
  // 6 generations = 27,276 leaves, a tree of depth 15: four rounds, 2^11 → 2^7 → 2^3 → 1
  assert.deepEqual(picks, [2048, 128, 8, 1]);
  const [, res] = events.find(([e]) => e === 'resolved');
  assert.equal(res.won, true);
  assert.equal(res.reason, 'wrong step');
  assert.equal(res.kind, 'gate', 'the dispute ends on a NAND gate');
  assert.equal(res.q, demoFault(c, { jobId: BigInt(jobId), beats }), 'on the gate the operator flipped');
  // the liar's bond: half to the challenger (on top of its own bond back), half to the treasury
  assert.equal((await me.balance()) + gasPaid - before, bond / 2n, 'the key gets its bond back plus half the liar\'s');
  assert.equal((await oc.slashed()) - treasuryBefore, bond - bond / 2n);
  assert.equal(await oc.strikes(jobId), 1n);

  // the operator then claims honestly (with twice the bond) and, after the window, finalizes the honest board
  const honest = await until('the honest claim', async () => { const j = await R.job(jobId); return j.claimant !== ZERO && j; });
  assert.equal(honest.traceRoot, run.root);
  assert.equal(await R.claimCount(jobId), 3n, 'lied once (claim 1, overturned 2), then honest (3)');
  await mine(WINDOW + 1);
  const fin = await until('finalize', async () => { const j = await R.job(jobId); return j.finalized && j; });
  assert.equal(fin.newState, run.newState);
  assert.ok(logs.some((l) => /lies on job \d+ on purpose/.test(l.what)));
});

test('cheat demo: a lie nobody challenges is never finalized by the operator', async () => {
  const me = await fundedBurner();
  const rc = await me.send({ to: OC, data: postJobData({ cpu: proc, id: 2, state: glider(), beats: 1 }), value: FEE });
  const jobId = Number(BigInt(rc.logs.find((l) => l.topics[0] === EV.JobPosted).topics[1]));
  await until('the lying claim', async () => (await R.job(jobId)).claimant !== ZERO);
  await mine(WINDOW + 1);
  await until('the operator to pass on it', async () => logs.some((l) => l.what === `leaves its demo lie on job ${jobId} unfinalized: nobody challenged it`));
  assert.equal((await R.job(jobId)).finalized, false);
});
