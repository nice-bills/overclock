// Final pre-mainnet review (28 Nov 2026). Each finding's proof of concept states what should hold, so it
// FAILS while the finding is open (the style of test/review-2.test.js before its fixes). See docs/review-3.md.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ganache from 'ganache';
import { BrowserProvider, ContractFactory, parseEther } from 'ethers';
import { load, pack, hexToBytes, bytesToHex } from '../src/tap02.js';
import { traceBeat, Tree } from '../src/trace.js';
import { Operator } from '../src/agents.js';
import { deployProblems } from '../src/deploy-checks.js';

const vectors = JSON.parse(readFileSync(new URL('../vendor-tap02/vectors.json', import.meta.url)));
const art = (n) => JSON.parse(readFileSync(new URL(`../build/${n}.json`, import.meta.url)));
const BOND = parseEther('1');
const WINDOW = 3600;
const ZERO = '0x0000000000000000000000000000000000000000';

let provider, signers, cpu, oc, popId, pop;
let poster, opA, opB, treasury;

async function deploy(a, signer, ...args) {
  const ct = await new ContractFactory(a.abi, a.bytecode, signer).deploy(...args);
  await ct.waitForDeployment();
  return ct;
}
const events = (rc, name) => rc.logs.map((l) => { try { return oc.interface.parseLog(l); } catch { return null; } }).filter((e) => e?.name === name).map((e) => e.args);
const send = async (p) => (await p).wait();
const warp = async (s) => { await provider.send('evm_increaseTime', [s]); await provider.send('evm_mine', []); };

before(async () => {
  provider = new BrowserProvider(ganache.provider({
    logging: { quiet: true }, chain: { hardfork: 'shanghai' },
    miner: { blockGasLimit: 100_000_000, callGasLimit: 100_000_000 },
    wallet: { totalAccounts: 6, defaultBalance: 1000 },
  }), undefined, { cacheTimeout: -1 });
  signers = await Promise.all([...Array(6).keys()].map((i) => provider.getSigner(i)));
  [poster, opA, opB, treasury] = signers;
  cpu = await deploy(art('MockProcessor'), poster);
  oc = await deploy(art('Overclock'), poster, BOND, WINDOW, ZERO, treasury.address, 0, 10000n, 0, ZERO);
  const v = vectors.valid.find((x) => x.name === 'popcount8_3151');
  pop = load(hexToBytes(v.netlist), v.nIn, v.nOut);
  popId = Number(await cpu.nextId());
  await send(cpu.store(v.netlist, v.nIn, v.nOut, pop.nState, pop.nGates));
});

const INPUTS = [1, 0, 1, 1, 0, 1, 1, 1];
async function post(fee = 0n) {
  const rc = await send(oc.connect(poster).postJob(await cpu.getAddress(), popId, bytesToHex(pack(INPUTS)), '0x', 1, false, { value: fee }));
  return events(rc, 'JobPosted')[0].jobId;
}
const honestClaim = () => {
  const t = traceBeat(pop, [], INPUTS);
  return { root: new Tree(t.leaves).root, outputs: bytesToHex(pack(t.outputs)), newState: bytesToHex(pack(t.newState)) };
};

// ------------------------------------------------------------------ F-2 (Low): R-10 ping-pong

test('F-2: two honest operators that both committed to the same claim do not trade it back and forth until the window ends', async () => {
  const jobId = await post(parseEther('1'));
  const log = [];
  const a = new Operator({ oc, signer: opA, name: 'A', log: (e) => log.push(e) });
  const b = new Operator({ oc, signer: opB, name: 'B', log: (e) => log.push(e) });
  a.only = b.only = new Set([Number(jobId)]);
  // both see the job and race for it: each commits a block ahead, then claims (src/agents.js Operator.job)
  await Promise.all([a.tick(), b.tick()]);
  // then the two bots keep polling, as `overclock operator` does every 4 s, for a short while
  for (let i = 0; i < 4; i++) { await a.tick(); await b.tick(); }
  const takeovers = log.filter((e) => e.events?.some((x) => x.name === 'TakenOver')).length;
  console.log(`    F-2: ${takeovers} takeovers between two honest operators in 5 polls each; claimant now ${(await oc.jobs(jobId)).claimant === opA.address ? 'A' : 'B'}`);
  assert.ok(takeovers <= 1, `the claim changed hands ${takeovers} times: two honest operators trade it back and forth on every poll, each paying gas, until the window ends`);
});

test('F-2: the operator that committed first keeps its claim (R-10 says earlier commitment has priority)', async () => {
  const jobId = await post(parseEther('1'));
  const c = honestClaim();
  const commitOf = (who) => oc.claimCommitment(jobId, who.address, c.root, c.outputs, c.newState);
  await send(oc.connect(opA).commitClaim(await commitOf(opA))); // A commits first
  await send(oc.connect(opB).commitClaim(await commitOf(opB))); // B commits a block later
  await send(oc.connect(opA).claim(jobId, c.root, c.outputs, c.newState, { value: await oc.bondFor(jobId) }));
  // B, which committed after A, claims the same result: the contract compares B's commitment with A's
  // claim block, not with A's commitment, so B takes the claim (and the fee) from A
  await oc.connect(opB).claim(jobId, c.root, c.outputs, c.newState, { value: await oc.bondFor(jobId), gasLimit: 500_000 }).then((t) => t.wait()).catch(() => {});
  assert.equal((await oc.jobs(jobId)).claimant, opA.address, 'an operator that committed later took the claim from the one that committed first');
});
