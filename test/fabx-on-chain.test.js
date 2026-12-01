// scripts/fabx-on-chain.js end to end on a local chain, no network: deploy-stack builds the playground, the
// three failing FabX miners' real mainnet netlists (test/fixtures/fabx-failing.json) are mirrored into its
// stand-in, and for each the liar is slashed by a one-gate proof and the miner's true output finalizes.
// Also: the script resumes after being killed in the middle of a dispute, and refuses chain 196.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ganache from 'ganache';
import { Contract, JsonRpcProvider, Wallet, formatEther } from 'ethers';
import { artifact } from '../src/chain.js';
import { CIRCUITS_FULL_ABI } from '../src/tapeout.js';
import { hexToBytes } from '../src/tap02.js';

const ROOT = new URL('..', import.meta.url).pathname;
const SCRIPT = join(ROOT, 'scripts/fabx-on-chain.js');
const FIXTURE = join(ROOT, 'test/fixtures/fabx-failing.json');
const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
const WINDOW = 30;
const MINERS = [4890, 4897, 2346];

// A local chain with the playground deployed on it by scripts/deploy-stack.js (a 30 s window).
async function stack() {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = ganache.server({ logging: { quiet: true }, chain: { hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 2, defaultBalance: 1000 } });
  await server.listen(port);
  const rpc = `http://127.0.0.1:${port}`;
  const key = Object.values(server.provider.getInitialAccounts())[0].secretKey;
  const dir = mkdtempSync(join(tmpdir(), 'fabx-on-chain-'));
  writeFileSync(join(dir, 'key'), `${key}\n`);
  await promisify(execFile)('node', [join(ROOT, 'scripts/deploy-stack.js'), '--window', String(WINDOW)], { cwd: dir, env: { ...process.env, RPC_URL: rpc, PRIVATE_KEY: key } }); // async: ganache runs in this process
  const provider = new JsonRpcProvider(rpc, undefined, { cacheTimeout: -1 });
  const chainId = Number((await provider.getNetwork()).chainId);
  const deployments = join(dir, 'deployments', `${chainId}.json`);
  const dep = JSON.parse(readFileSync(deployments, 'utf8'));
  const oc = new Contract(dep.overclock, artifact('Overclock').abi, provider);
  const args = (extra = []) => ['--rpc', rpc, '--key-file', join(dir, 'key'), '--deployments', deployments, '--source-file', FIXTURE, '--state', join(dir, 'state.json'), '--out', join(dir, 'record.json'), '--doc', join(dir, 'testnet-run.md'), '--fast-forward', '--poll', '100', ...extra];
  return { server, rpc, key, dir, provider, chainId, dep, oc, deployments, args, main: new Wallet(key).address, close: () => server.close() };
}

// Run the script to the end (or until `until` matches its output, when it is killed with SIGKILL).
function runScript(args, { until = null, env = {} } = {}) {
  return new Promise((ok, no) => {
    const child = spawn('node', [SCRIPT, ...args], { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', killed = false;
    const feed = (d) => {
      out += d;
      if (until && !killed && until.test(out)) { killed = true; child.kill('SIGKILL'); }
    };
    child.stdout.on('data', feed);
    child.stderr.on('data', feed);
    child.on('exit', (code, signal) => (killed || code === 0 ? ok({ out, code, killed }) : no(new Error(`exit ${code} ${signal}\n${out}`))));
  });
}

let a, b;
before(async () => { a = await stack(); });
after(() => { a?.close(); b?.close(); });

test('the three failing miners: liar slashed by a one-gate proof, true output finalized, funds refunded', { timeout: 600_000 }, async () => {
  const { out } = await runScript(a.args());
  assert.doesNotMatch(out, new RegExp(a.key.replace(/^0x/, '')), 'the key is never printed');
  const rec = JSON.parse(readFileSync(join(a.dir, 'record.json'), 'utf8'));
  assert.equal(rec.schema, 1);
  assert.equal(rec.miners.length, 3);
  const processor = new Contract(a.dep.machines.life.processor, CIRCUITS_FULL_ABI, a.provider);
  for (const m of rec.miners) {
    const src = fixture.miners.find((x) => x.id === m.fabx.id);
    // mirrored byte for byte (these netlists have no REFs to rewire)
    assert.deepEqual(hexToBytes(await processor.netlist(m.mirror.id)), hexToBytes(src.netlist), `#${m.fabx.id} netlist`);
    // the lie claims what FabX expects; the miner does something else
    assert.equal(m.lie.claimedOutput, m.vector.expectedOutput);
    assert.notEqual(m.vector.minerOutput, m.vector.expectedOutput);
    // the liar lost: the watcher won the game, the job was struck once, and the miner's own output finalized
    const job = await a.oc.jobs(m.jobId);
    assert.equal(Number(await a.oc.strikes(m.jobId)), 1, `#${m.fabx.id} struck once`);
    assert.ok(job.finalized);
    assert.equal(m.slashed.byWatcher, true);
    assert.match(m.slashed.reason, /./);
    assert.equal(m.finalized.outputs, m.vector.minerOutput);
    assert.equal(m.finalized.matchesMiner, true);
    // every step is a transaction on the chain: post, lie, challenge, the dissection, the leaf, the honest claim, finalize
    const names = m.txs.map((t) => `${t.role} ${t.what}`);
    for (const re of [/poster posts job/, /liar claims .*FabX expects/, /watcher challenges/, /watcher picks node/, /watcher proves the wrong step/, /watcher claims the result/, /watcher finalizes/]) assert.ok(names.some((n) => re.test(n)), `#${m.fabx.id}: ${re}\n${names.join('\n')}`);
    for (const t of m.txs) { assert.match(t.tx, /^0x[0-9a-f]{64}$/); assert.ok(t.gas > 0); }
    const leaf = m.txs.find((t) => t.fn === 'resolveLeaf');
    assert.ok(leaf, 'the one wrong gate is proved with resolveLeaf');
  }
  assert.ok((await a.oc.slashed()) > 0n, 'the treasury half of the slashed bonds is in the contract');
  assert.equal(rec.miners[0].fabx.id, 4890);
  assert.equal(rec.miners[2].lie.wrongLeaves.length, 2, 'GC-094 needs two output bits changed: two wrong gates, the dispute ends on the first');
  // the throwaway wallets were emptied back into the main address; the run cost gas, fees and the treasury's half
  for (const role of ['poster', 'liar', 'watcher']) assert.ok((await a.provider.getBalance(rec.accounts[role])) < 10n ** 14n, `${role} refunded`);
  assert.ok(Number(rec.totals.spentOKB) > 0 && Number(rec.totals.spentOKB) < 0.05, rec.totals.spentOKB);
  // the readable section
  const doc = readFileSync(join(a.dir, 'testnet-run.md'), 'utf8');
  assert.match(doc, /# FabX miners proved wrong on X Layer testnet/);
  assert.match(doc, /#4890 GC-013/);
  assert.match(doc, /proves the wrong step/);
});

test('running it again changes nothing: mirrored circuits are reused, a finished run stays finished', { timeout: 300_000 }, async () => {
  const processor = new Contract(a.dep.machines.life.processor, CIRCUITS_FULL_ABI, a.provider);
  const circuitsBefore = await processor.nextId();
  const jobsBefore = await a.oc.jobCount();
  await runScript(a.args());
  assert.equal(await processor.nextId(), circuitsBefore);
  assert.equal(await a.oc.jobCount(), jobsBefore);
  // a new run (no state) mirrors nothing new either: it finds the circuits already in the stand-in
  const { out } = await runScript(a.args(['--miners', '4890', '--state', join(a.dir, 'second.json'), '--out', join(a.dir, 'second.json.record')]));
  assert.equal(await processor.nextId(), circuitsBefore, 'no tapeout');
  assert.match(out, /already there/);
  const rec = JSON.parse(readFileSync(join(a.dir, 'second.json.record'), 'utf8'));
  assert.equal(rec.miners[0].mirror.reused, true);
  assert.equal(Number(await a.oc.strikes(rec.miners[0].jobId)), 1);
});

test('killed in the middle of a dispute, it picks up where it was and finishes', { timeout: 600_000 }, async () => {
  b = await stack();
  const first = await runScript(b.args(['--miners', '2346']), { until: /watcher\s+challenges/ });
  assert.ok(first.killed, 'the run was killed');
  // mid-dispute: a game is open on the job, and nothing has finalized
  const nGames = Number(await b.oc.gameCount());
  assert.equal(nGames, 1);
  const game = await b.oc.games(0);
  assert.notEqual(Number(game.level), 255, 'the game is still open');
  assert.equal((await b.oc.jobs(0)).finalized, false);
  assert.ok(existsSync(join(b.dir, 'state.json')));
  const state = JSON.parse(readFileSync(join(b.dir, 'state.json'), 'utf8'));
  assert.equal(JSON.stringify(state).includes(b.key.replace(/^0x/, '')), false, 'the state file holds no key');
  // the same command, again
  const second = await runScript(b.args(['--miners', '2346']));
  assert.doesNotMatch(second.out, /posts job/, 'the job is not posted twice');
  const rec = JSON.parse(readFileSync(join(b.dir, 'record.json'), 'utf8'));
  const m = rec.miners[0];
  assert.equal(rec.miners.length, 1);
  assert.equal(Number(await b.oc.jobCount()), 1);
  assert.equal(Number(await b.oc.strikes(0)), 1);
  assert.equal(m.slashed.byWatcher, true);
  assert.equal(m.finalized.outputs, m.vector.minerOutput);
  assert.ok(m.txs.some((t) => t.fn === 'resolveLeaf'));
  assert.ok(m.txs.some((t) => t.fn === 'challenge'), 'the challenge sent before the kill is in the record');
  assert.equal(new Set(m.txs.map((t) => t.tx)).size, m.txs.length, 'no transaction twice');
});

test('chain 196 is refused, and a dry run sends nothing', { timeout: 120_000 }, async () => {
  // a stand-in RPC that says it is X Layer mainnet
  const server = ganache.server({ logging: { quiet: true }, chain: { chainId: 196, networkId: 196 }, wallet: { deterministic: true, totalAccounts: 1 } });
  const port = 20000 + Math.floor(Math.random() * 20000);
  await server.listen(port);
  try {
    await assert.rejects(runScript(['--rpc', `http://127.0.0.1:${port}`, '--key-file', join(a.dir, 'key'), '--source-file', FIXTURE]), /refusing to run on X Layer mainnet/);
    await assert.rejects(runScript(['--rpc', `http://127.0.0.1:${port}`, '--dry-run', '--source-file', FIXTURE]), /refusing to run on X Layer mainnet/);
  } finally { await server.close(); }
  const before = await a.provider.getBlockNumber();
  const { out } = await runScript(a.args(['--dry-run', '--state', join(a.dir, 'dry.json')]));
  assert.match(out, /nothing was sent/);
  assert.match(out, /you will spend\s+about [\d.]+ OKB/);
  assert.equal(await a.provider.getBlockNumber(), before);
  assert.equal(existsSync(join(a.dir, 'dry.json')), false);
  assert.ok(Number(formatEther(await a.provider.getBalance(a.main))) > 0);
  assert.deepEqual(MINERS.length, 3);
});
