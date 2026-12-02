// Regression tests for the off-chain security review (docs/review-offchain.md, fixes in
// docs/security-audit.md). Each was a proof-of-concept that passed while its bug was there; each now
// plays the same scenario and asserts the fixed behaviour.
//
// Local only: ganache in-process (over HTTP where a child process needs it), Playwright with
// Chromium for the browser findings (skipped when either is missing). No real network is used.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, readdirSync, cpSync, existsSync, statSync, chmodSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ganache from 'ganache';
import { JsonRpcProvider, Wallet, ContractFactory, Contract, parseEther, toQuantity, ZeroHash } from 'ethers';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { load, pack, hexToBytes, bytesToHex } from '../src/tap02.js';
import { Operator, Challenger } from '../src/agents.js';
import { traceJob, Tree } from '../src/trace.js';
import { artifact, readJob, readGame, waitForBlock } from '../src/chain.js';
import { streamedTrace } from '../src/stream-trace.js';
import { createServer } from '../src/mcp.js';
import { WalletBridge } from '../src/wallet.js';

const vectors = JSON.parse(readFileSync(new URL('../vendor-tap02/vectors.json', import.meta.url)));
const byName = Object.fromEntries(vectors.valid.map((v) => [v.name, v]));
const BOND = parseEther('1');
const WINDOW = 600;
const ZERO = '0x0000000000000000000000000000000000000000';

let server, url, provider, keys, poster, liar, cpu, oc;
const circuits = {}; // name -> { id, c, addr }

const deploy = async (name, signer, ...args) => {
  const a = artifact(name);
  const ct = await new ContractFactory(a.abi, a.bytecode, signer).deploy(...args);
  await ct.waitForDeployment();
  return ct;
};
async function register(name) {
  const v = byName[name];
  const c = load(hexToBytes(v.netlist), v.nIn, v.nOut);
  const id = Number(await cpu.nextId());
  await (await cpu.store(v.netlist, v.nIn, v.nOut, c.nState, c.nGates)).wait();
  circuits[name] = { id, c, addr: (await cpu.getAddress()).toLowerCase() };
}
async function post(name, beats = 1, fee = 0n, from = poster) {
  const { id, c, addr } = circuits[name];
  const rc = await (await oc.connect(from).postJob(addr, id, bytesToHex(pack(new Array(c.nIn).fill(1))), bytesToHex(pack(new Array(c.nState).fill(0))), beats, false, { value: fee })).wait();
  return Number(rc.logs.map((l) => { try { return oc.interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === 'JobPosted').args.jobId);
}
const mine = async (seconds) => { await provider.send('evm_increaseTime', [seconds]); await provider.send('evm_mine', []); };
const challengedJobs = async () => (await oc.queryFilter(oc.filters.Challenged())).map((e) => Number(e.args.jobId));
const fresh = async (eth = '10') => {
  const w = Wallet.createRandom(provider);
  if (eth !== '0') await (await poster.sendTransaction({ to: w.address, value: parseEther(eth) })).wait();
  return w;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  server = ganache.server({ logging: { quiet: true }, chain: { hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 6, defaultBalance: 100000 } });
  await server.listen(port);
  url = `http://127.0.0.1:${port}`;
  keys = Object.values(server.provider.getInitialAccounts()).map((a) => a.secretKey);
  provider = new JsonRpcProvider(url, undefined, { cacheTimeout: -1, batchMaxCount: 1 });
  poster = new Wallet(keys[0], provider);
  liar = new Wallet(keys[1], provider);
  cpu = await deploy('MockProcessor', poster);
  oc = await deploy('Overclock', poster, BOND, WINDOW, WINDOW, ZERO, poster.address, 0, 0, 0, ZERO);
  await register('popcount8_3151');
  await register('toggle');
});
after(async () => { await server?.close(); });

// Streamed traces from these tests (and their child processes) are checkpointed here, not in ~/.cache.
process.env.OVERCLOCK_CACHE_DIR = mkdtempSync(join(tmpdir(), 'review-cache-'));

// ------------------------------------------------------------------------------------------------
// H-1. Watcher: a challenge that fails once is retried, with backoff, until it lands.

test('review H-1 (fixed): a watcher whose challenge fails once (empty wallet) logs it loudly, retries with backoff, and challenges the lie', async () => {
  const jobId = await post('popcount8_3151');
  const op = new Operator({ oc, signer: liar, name: 'liar', lie: () => 3 });
  op.only = new Set([jobId]);
  await op.tick(); // claims a wrong trace
  // the watcher's wallet is empty for a moment (or the RPC drops the request): the challenge fails
  const watcherWallet = await fresh('0');
  const said = [];
  const watcher = new Challenger({ oc, signer: watcherWallet, name: 'watcher', retry: { baseMs: 300, maxMs: 1000 }, log: (e) => said.push(e) });
  watcher.only = new Set([jobId]);
  await watcher.tick(); // no throw: the error is logged and the claim stays unchecked
  assert.ok(said.some((e) => e.level === 'error' && /COULD NOT CHECK job/.test(e.what) && /funds/i.test(e.what)), `logged loudly: ${said.map((e) => e.what).join(' | ')}`);
  assert.equal(watcher.checked.size, 0, 'a failed challenge does not mark the claim checked');
  assert.ok(!(await challengedJobs()).includes(jobId));
  await watcher.tick(); // inside the backoff: not tried again yet
  assert.equal(said.filter((e) => /COULD NOT CHECK/.test(e.what)).length, 1, 'backs off between attempts');
  // topped up again, it keeps polling inside the window and challenges
  await (await poster.sendTransaction({ to: watcherWallet.address, value: parseEther('10') })).wait();
  for (let i = 0; i < 5 && !(await challengedJobs()).includes(jobId); i++) { await sleep(400); await watcher.tick(); }
  assert.ok((await challengedJobs()).includes(jobId), 'the watcher challenged the wrong claim once it could');
  await mine(WINDOW + 1);
  await assert.rejects(oc.connect(liar).finalize(jobId), 'the lie cannot finalize while the game is open');
});

test('review H-1 (fixed): one job\'s error does not skip the other claims in the same tick', async () => {
  const a = await post('popcount8_3151'), b = await post('popcount8_3151');
  const op = new Operator({ oc, signer: liar, name: 'liar', lie: () => 4 });
  op.only = new Set([a, b]);
  await op.tick();
  const watcher = new Challenger({ oc, signer: await fresh('10'), name: 'watcher', retry: { baseMs: 100 } });
  watcher.only = new Set([a, b]);
  const real = watcher.check.bind(watcher);
  let failOnce = true;
  watcher.check = (i, ...rest) => { if (i === a && failOnce) { failOnce = false; throw new Error('RPC timeout'); } return real(i, ...rest); };
  await watcher.tick();
  let ch = await challengedJobs();
  assert.ok(ch.includes(b) && !ch.includes(a), 'b is challenged although a failed first');
  await sleep(150);
  await watcher.tick();
  ch = await challengedJobs();
  assert.ok(ch.includes(a), 'a is challenged on the retry');
});

// ------------------------------------------------------------------------------------------------
// H-2. One huge job no longer stalls the watcher; tracing never stops the games.

test('review H-2 (fixed): `overclock watch` skips a 4-billion-beat job (logged) and catches a later lie within seconds', { timeout: 120000 }, async () => {
  const attacker = await fresh('10');
  const big = await post('toggle', 2 ** 32 - 1, 0n, attacker); // the contract still accepts it (contract team: maxTraceSize)
  const { c } = circuits.toggle;
  await (await oc.connect(attacker).claim(big, ZeroHash, bytesToHex(pack(new Array(c.nOut).fill(0))), bytesToHex(pack(new Array(c.nState).fill(0))), { value: BOND })).wait();
  const victim = await post('popcount8_3151');
  const op = new Operator({ oc, signer: liar, name: 'liar', lie: () => 5 });
  op.only = new Set([victim]);
  await op.tick();

  // the real command, as shipped: default limits and stream options
  const child = spawn(process.execPath, [new URL('../bin/overclock.js', import.meta.url).pathname, 'watch', '--poll', '500'], {
    env: { ...process.env, RPC_URL: url, OVERCLOCK: await oc.getAddress(), PRIVATE_KEY: keys[2] }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  try {
      for (let i = 0; i < 150 && !(await challengedJobs()).includes(victim); i++) await sleep(100);
      assert.ok((await challengedJobs()).includes(victim), `the watcher reached the lie within 15 s (watcher said: ${out.slice(-1500)})`);
      assert.match(out, new RegExp(`ALERT watcher skips job ${big} has [\\d,]+ trace leaves, over this agent's limit`), 'the huge job is skipped, and said so');
      assert.equal(child.exitCode, null, 'still running');
  } finally {
    child.kill('SIGKILL');
  }
  await mine(WINDOW + 1);
  await assert.rejects(oc.connect(liar).finalize(victim), 'the lie does not finalize');
});

test('review H-2 (fixed): while a trace runs, the operator keeps answering its open games, soonest deadline first', { timeout: 120000 }, async () => {
  const A = await post('toggle', 3000); // deep enough for several rounds
  const honest = await fresh('10');
  const op = new Operator({ oc, signer: honest, name: 'operator', gamePollMs: 100 });
  op.only = new Set([A]);
  await op.tick(); // claims A honestly
  const griefer = oc.connect(await fresh('10'));
  const rc = await (await griefer.challenge(A, { value: await oc.bondFor(A) })).wait();
  const g = Number(rc.logs.map((l) => { try { return oc.interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === 'Challenged').args.gameId);
  const reveals = async () => (await oc.queryFilter(oc.filters.Revealed16(g))).length;
  await op.tick(); // games come first: reveals level 1
  assert.equal(await reveals(), 1);
  await (await griefer.pick16(g, 0)).wait();

  // a new job whose trace takes as long as we like: the operator is busy tracing it
  const B = await post('popcount8_3151');
  op.only.add(B);
  let finish;
  const slow = new Promise((r) => { finish = r; });
  op.inflight.set(`${B}:-1`, slow);
  const tickDone = op.tick().then(() => true);
  const cc = circuits.popcount8_3151.c;
  const job = await readJob(oc, B);
  const t = traceJob(cc, { state: job.stateBits, inputs: job.inputBits, beats: job.beats, perBeat: job.perBeat });
  const done = () => { op.traces.set(`${B}:-1`, { t, tree: new Tree(t.leaves), c: cc }); finish(op.traces.get(`${B}:-1`)); };
  try {
  for (let i = 0; i < 600 && (await reveals()) < 2; i++) await sleep(100);
  assert.equal(await reveals(), 2, 'answered the game at the start of the tick');
  assert.equal((await readGame(oc, g)).turn, 1, 'challenger to move');
  await (await griefer.pick16(g, 0)).wait(); // the claimant is due again, mid-trace
  for (let i = 0; i < 600 && (await reveals()) < 3; i++) await sleep(100);
  assert.equal(await reveals(), 3, 'answered the game while the trace was still running');
  assert.equal(await Promise.race([tickDone, sleep(50).then(() => false)]), false, 'the tick is still waiting on the trace');
  } finally {
    done(); // the trace finishes (also on a failure, so the tick does not wait forever): the job is claimed in the same tick
  }
  await tickDone;
  assert.equal((await readJob(oc, B)).claimant.toLowerCase(), honest.address.toLowerCase());
});

test('review H-2 (fixed): a trace over its timeout is abandoned and logged, and the claim is retried later', { timeout: 60000 }, async () => {
  const jobId = await post('toggle', 100000);
  const op = new Operator({ oc, signer: liar, name: 'liar', lie: () => 9, stream: { above: 0, workers: 1, dir: mkdtempSync(join(tmpdir(), 'h2-liar-')) } });
  op.only = new Set([jobId]);
  await op.tick();
  const said = [];
  const watcher = new Challenger({ oc, signer: await fresh('10'), name: 'watcher', traceTimeoutMs: 1, retry: { baseMs: 50 }, stream: { above: 0, workers: 1, dir: mkdtempSync(join(tmpdir(), 'h2-w-')) }, log: (e) => said.push(e) });
  watcher.only = new Set([jobId]);
  await watcher.tick();
  assert.ok(said.some((e) => e.level === 'error' && /timed out/.test(e.what)), said.map((e) => e.what).join(' | '));
  assert.ok(!(await challengedJobs()).includes(jobId));
  watcher.traceTimeoutMs = 60000;
  await sleep(100);
  await watcher.tick();
  assert.ok((await challengedJobs()).includes(jobId), 'challenged on the retry');
});

// ------------------------------------------------------------------------------------------------
// M-1. The streamed-trace cache is private and verified.

test('review M-1 (fixed): a trace planted in the old shared tmp dir, or forged in the cache itself, is not trusted; the watcher challenges the lie', { timeout: 120000 }, async () => {
  const shared = mkdtempSync(join(tmpdir(), 'review-m1-tmp-'));
  const cache = mkdtempSync(join(tmpdir(), 'review-m1-cache-'));
  chmodSync(cache, 0o777); // opened up by mistake: the agent closes it again
  const saved = { TMPDIR: process.env.TMPDIR, OVERCLOCK_CACHE_DIR: process.env.OVERCLOCK_CACHE_DIR };
  process.env.TMPDIR = shared;
  process.env.OVERCLOCK_CACHE_DIR = cache;
  try {
    const jobId = await post('toggle', 100000); // over 2^16 leaves, so the root comes from chunk roots
    const job = await readJob(oc, jobId);
    const { c } = circuits.toggle;
    const FAULT = 7;
    const liarDir = mkdtempSync(join(tmpdir(), 'liar-'));
    const op = new Operator({ oc, signer: liar, name: 'liar', lie: () => FAULT, stream: { above: 0, workers: 1, dir: liarDir } });
    op.only = new Set([jobId]);
    await op.tick();
    // the attacker computes both traces from public data and plants the lie under the honest key, twice:
    // where the cache used to be (the shared tmp dir), and in the cache itself (as if it could write there)
    const scratch = mkdtempSync(join(tmpdir(), 'attacker-'));
    await streamedTrace(c, job, { workers: 1, dir: join(scratch, 'honest') });
    await streamedTrace(c, job, { workers: 1, dir: join(scratch, 'lie'), fault: FAULT });
    const one = (d) => join(d, readdirSync(d).find((f) => !f.startsWith('.')));
    const honestKey = JSON.parse(readFileSync(join(one(join(scratch, 'honest')), 'meta.json'), 'utf8')).key;
    for (const root of [join(shared, 'overclock-stream'), cache]) {
      const plant = join(root, honestKey.slice(0, 16));
      mkdirSync(plant, { recursive: true });
      cpSync(one(join(scratch, 'lie')), plant, { recursive: true });
      const meta = JSON.parse(readFileSync(join(plant, 'meta.json'), 'utf8'));
      writeFileSync(join(plant, 'meta.json'), JSON.stringify({ ...meta, key: honestKey, outputs: [0], newState: [0] }));
    }
    const said = [];
    const watcher = new Challenger({ oc, signer: new Wallet(keys[3], provider), name: 'watcher', stream: { above: 0, workers: 1 }, log: (e) => said.push(e.what) });
    watcher.only = new Set([jobId]);
    await watcher.tick();
    assert.ok(said.some((s) => /trace root differs, challenging/.test(s)), `the watcher sees the lie: ${said.join(' | ')}`);
    assert.ok((await challengedJobs()).includes(jobId));
    assert.equal(statSync(cache).mode & 0o777, 0o700, 'the cache dir is private again');
    // and its own saved trace, signed with its secret, is reused next time
    const again = await streamedTrace(c, job, { workers: 1 });
    assert.ok(again.tree.resumed, 'a genuine cache entry still loads');
    assert.equal(again.tree.root, watcher.traces.get(`${jobId}:-1`).tree.root);
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

// ------------------------------------------------------------------------------------------------
// L-1. "missing revert data": with settle (as bin/overclock.js now passes), reads wait for the node.

class LaggingProvider extends JsonRpcProvider {
  // while `lag` is set this is a node one block behind: its block number and its calls are a block old
  async send(method, params) {
    if (this.lag && method === 'eth_call' && params[1] === 'latest') {
      const n = BigInt(await super.send('eth_blockNumber', []));
      params = [params[0], toQuantity(n - 1n)];
    }
    if (this.lag && method === 'eth_blockNumber') return toQuantity(BigInt(await super.send(method, params)) - 1n);
    return super.send(method, params);
  }
}

test('review L-1 (fixed): with settle, a watcher on a node a block behind waits for it after challenging, and its next tick reads the new game', { timeout: 120000 }, async () => {
  const jobId = await post('popcount8_3151');
  const op = new Operator({ oc, signer: liar, name: 'liar', lie: () => 2 });
  op.only = new Set([jobId]);
  await op.tick();
  const lagging = new LaggingProvider(url, undefined, { cacheTimeout: -1, batchMaxCount: 1 });
  const s = new Wallet(keys[4], lagging);
  const said = [];
  const watcher = new Challenger({ oc: new Contract(await oc.getAddress(), artifact('Overclock').abi, s), signer: s, name: 'watcher', settle: waitForBlock(lagging, 100), log: (e) => said.push(e) });
  watcher.only = new Set([jobId]);
  await provider.send('evm_mine', []); // so the claim is already a block old
  lagging.lag = true;
  // The node catches up a block later. Keep mining (not once) so a slow, loaded machine whose challenge
  // lands after the first mined block still sees a newer one and never waits forever.
  const miner = setInterval(() => provider.send('evm_mine', []).catch(() => {}), 1500);
  try {
    await watcher.tick(); // challenges, then waits until the node has the block
  } finally { clearInterval(miner); }
  const gameId = [...watcher.games.keys()].at(-1);
  assert.ok(gameId !== undefined, 'challenged');
  await watcher.oc.games(gameId); // the lagging node now has the game: no Panic 0x32
  await watcher.tick(); // and the tick that plays it does not throw
  assert.ok(watcher.games.has(gameId));
  assert.ok(!said.some((e) => e.level === 'error'), said.map((e) => e.what).join(' | '));
  lagging.lag = false;
});

// ------------------------------------------------------------------------------------------------
// MCP server

async function mcpClient(ctx) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(ctx).connect(a);
  const c = new Client({ name: 'review', version: '1.0.0' });
  await c.connect(b);
  return c;
}
const callTool = async (c, name, args = {}) => {
  const r = await c.callTool({ name, arguments: args }, undefined, { timeout: 120000 });
  const text = r.content[0].text;
  if (r.isError) throw new Error(`${name}: ${text}`);
  return JSON.parse(text);
};

test('review M-2 (fixed): with OVERCLOCK_PRIVATE_KEY a prompt-injected post_job for 5,000 OKB is refused; a per-transaction and a daily cap apply', async () => {
  const key = await fresh('6000');
  const args = { processor: circuits.popcount8_3151.addr, circuitId: circuits.popcount8_3151.id, inputs: '0xff' };
  const c = await mcpClient({ provider, overclock: await oc.getAddress(), signer: key }); // the defaults: 0.01 a transaction, 0.1 a day
  const before = await provider.getBalance(key.address);
  await assert.rejects(callTool(c, 'post_job', { ...args, fee: '5000' }), /over the limit of 0\.01 OKB per transaction \(OVERCLOCK_MAX_FEE\)/);
  assert.equal(await provider.getBalance(key.address), before, 'nothing left the wallet, not even gas');
  const r = await callTool(c, 'post_job', { ...args, fee: '0.01' });
  assert.equal(typeof r.jobId, 'number', 'a fee within the limit is paid');
  await c.close();
  // the daily cap counts every transaction's value, across calls
  const c2 = await mcpClient({ provider, overclock: await oc.getAddress(), signer: key, spend: { maxFee: '2', maxPerDay: '3' } });
  await callTool(c2, 'post_job', { ...args, fee: '2' });
  await assert.rejects(callTool(c2, 'post_job', { ...args, fee: '1.5' }), /daily limit is 3\.0 OKB \(OVERCLOCK_MAX_PER_DAY\)/);
  await callTool(c2, 'post_job', { ...args, fee: '1' });
  await c2.close();
});

// Raw HTTP with a chosen Host header: what a DNS-rebinding page (evil.example resolving to 127.0.0.1) sends.
function rawPost(port, path, body, headers = {}) {
  return new Promise((ok, bad) => {
    const data = JSON.stringify(body);
    const req = httpRequest({ host: '127.0.0.1', port, path, method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'content-length': Buffer.byteLength(data), ...headers } }, (res) => {
      let t = '';
      res.on('data', (d) => { t += d; });
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: t }));
    });
    req.on('error', bad);
    req.end(data);
  });
}
function startMcp(args, env) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, [new URL('../bin/overclock-mcp.js', import.meta.url).pathname, '--http', '--port', String(port), ...args], { env: { ...process.env, RPC_URL: url, OVERCLOCK: '', ...env }, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  const exited = new Promise((r) => child.on('exit', (code) => r(code)));
  const ready = (async () => { for (let i = 0; i < 100 && !/overclock-mcp: http/.test(err) && child.exitCode === null; i++) await sleep(100); })();
  return { port, child, ready, exited, log: () => err };
}
const INIT = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'review', version: '1' } } };

test('review H-3 (fixed): the HTTP MCP server refuses a key without OVERCLOCK_HTTP_TOKEN, refuses foreign Host headers, and needs the bearer token', { timeout: 60000 }, async () => {
  const key = await fresh('200');
  // a key with no token: refuses to start
  const bare = startMcp([], { OVERCLOCK: await oc.getAddress(), OVERCLOCK_PRIVATE_KEY: key.privateKey, OVERCLOCK_HTTP_TOKEN: '' });
  assert.equal(await bare.exited, 1);
  assert.match(bare.log(), /needs OVERCLOCK_HTTP_TOKEN/);

  const TOKEN = 'review-token-0123456789';
  const s = startMcp([], { OVERCLOCK: await oc.getAddress(), OVERCLOCK_PRIVATE_KEY: key.privateKey, OVERCLOCK_HTTP_TOKEN: TOKEN, OVERCLOCK_MAX_FEE: '1000' });
  try {
    await s.ready;
    const before = await provider.getBalance(key.address);
    const auth = { authorization: `Bearer ${TOKEN}` };
    // a rebinding page: right token or not, its Host gives it away
    const evil = { host: `rebind.evil.example:${s.port}`, origin: `http://rebind.evil.example:${s.port}` };
    assert.equal((await rawPost(s.port, '/mcp', INIT, { ...evil, ...auth })).status, 403, 'foreign Host refused');
    // our own Host, but no token (or a wrong one)
    const local = { host: `127.0.0.1:${s.port}` };
    assert.equal((await rawPost(s.port, '/mcp', INIT, local)).status, 401, 'no token refused');
    assert.equal((await rawPost(s.port, '/mcp', INIT, { ...local, authorization: 'Bearer nope' })).status, 401, 'wrong token refused');
    // the owner: our Host and the token
    const init = await rawPost(s.port, '/mcp', INIT, { ...local, ...auth });
    assert.equal(init.status, 200, init.body);
    const sid = init.headers['mcp-session-id'];
    await rawPost(s.port, '/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, { ...local, ...auth, 'mcp-session-id': sid });
    // a stolen session id alone is not enough
    const r = await rawPost(s.port, '/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'post_job', arguments: { processor: circuits.popcount8_3151.addr, circuitId: circuits.popcount8_3151.id, inputs: '0xff', fee: '150' } } }, { ...local, 'mcp-session-id': sid });
    assert.equal(r.status, 401);
    assert.equal(await provider.getBalance(key.address), before, 'the server wallet paid nothing');
  } finally {
    s.child.kill('SIGKILL');
  }
});

test('hosted on Render: the service answers its own public name (RENDER_EXTERNAL_HOSTNAME) and still refuses others', { timeout: 60000 }, async () => {
  // The H-3 host check refused every request on Render (29 Nov): the public name reaches us only as Host.
  const s = startMcp(['--read-only'], { OVERCLOCK: await oc.getAddress(), RENDER_EXTERNAL_HOSTNAME: 'overclock-mcp-testnet.onrender.com' });
  try {
    await s.ready;
    const ours = await rawPost(s.port, '/mcp', INIT, { host: 'overclock-mcp-testnet.onrender.com' });
    assert.equal(ours.status, 200, ours.body);
    assert.equal((await rawPost(s.port, '/mcp', INIT, { host: 'rebind.evil.example' })).status, 403, 'foreign Host refused');
  } finally {
    s.child.kill('SIGKILL');
  }
});

test('review L-6 (fixed): HTTP sessions are capped per IP; the least recently used idle one makes room', { timeout: 60000 }, async () => {
  const s = startMcp([], { OVERCLOCK_MAX_SESSIONS_PER_IP: '2' });
  try {
    await s.ready;
    const local = { host: `127.0.0.1:${s.port}` };
    const ids = [];
    for (let i = 0; i < 3; i++) { const r = await rawPost(s.port, '/mcp', INIT, local); assert.equal(r.status, 200); ids.push(r.headers['mcp-session-id']); await sleep(20); }
    const ping = (sid) => rawPost(s.port, '/mcp', { jsonrpc: '2.0', id: 9, method: 'ping' }, { ...local, 'mcp-session-id': sid });
    assert.equal((await ping(ids[0])).status, 404, 'the oldest session was dropped');
    assert.equal((await ping(ids[2])).status, 200);
  } finally {
    s.child.kill('SIGKILL');
  }
});

test('review L-2 (fixed): --read-only does not start the operator, even with OVERCLOCK_OPERATOR_KEY set', { timeout: 60000 }, async () => {
  const jobId = await post('popcount8_3151');
  const key = await fresh('10');
  const s = startMcp(['--read-only'], { OVERCLOCK: await oc.getAddress(), OVERCLOCK_OPERATOR_KEY: key.privateKey, OPERATOR_POLL_MS: '300' });
  try {
    await s.ready;
    await sleep(3000); // the operator polled every 300 ms, so it would have claimed by now
    assert.equal((await readJob(oc, jobId)).claimant, ZERO, 'nobody claimed the job');
    assert.equal(await provider.getTransactionCount(key.address), 0, 'the operator key sent nothing');
    assert.match(s.log(), /--read-only: OVERCLOCK_OPERATOR_KEY and OVERCLOCK_RUNNER are ignored/);
  } finally {
    s.child.kill('SIGKILL');
  }
});

// ------------------------------------------------------------------------------------------------
// L-4. The bridge accepts only a transaction sent after the request (and on its chain).

test('review L-4 (fixed): the bridge refuses an earlier identical transaction as the answer to a new request', { timeout: 60000 }, async () => {
  const from = new Wallet(keys[5], provider);
  const bridge = new WalletBridge({ provider, chainId: Number((await provider.getNetwork()).chainId), rpcUrl: url });
  const link = await bridge.listen(0);
  const postTo = (p, body) => fetch(link + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await postTo('/connect', { address: from.address, wallet: 'stub' });
  const answer = async (hashFor) => {
    for (let i = 0; i < 100; i++) {
      const st = await (await fetch(link + '/state')).json();
      if (st.pending.length) { const r = st.pending[0]; await postTo('/picked', { id: r.id }); await postTo('/result', { id: r.id, hash: await hashFor(r) }); return; }
      await sleep(50);
    }
  };
  const tx = { to: from.address, value: 1n };
  let first;
  const one = bridge.signer.sendTransaction(tx);
  await answer(async (r) => (first = await provider.send('eth_sendTransaction', [{ from: r.tx.from, to: r.tx.to, data: r.tx.data, value: r.tx.value }])));
  assert.equal((await one).hash, first);
  const two = bridge.signer.sendTransaction(tx);
  await answer(async () => first); // the old hash again: same from, to, data, value
  await assert.rejects(two, /is not the one that was requested/);
  bridge.close();
});

// ------------------------------------------------------------------------------------------------
// Browser findings

async function launch() {
  const mod = process.env.PLAYWRIGHT_MODULE || (existsSync(`${process.env.HOME}/.dev-browser/node_modules/playwright/index.mjs`) ? `${process.env.HOME}/.dev-browser/node_modules/playwright/index.mjs` : 'playwright');
  const { chromium } = await import(mod);
  const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find((f) => f && existsSync(f));
  return chromium.launch(exe ? { executablePath: exe } : {});
}
let browser = null;
try { browser = await launch(); } catch { /* no browser here */ }
const e2e = { skip: browser ? false : 'no Playwright and Chromium here', timeout: 90000 };
after(async () => { await browser?.close(); });

test('review H-4 (fixed): ?contract= that is not an address is ignored, in English and in Chinese, and the OKLink link stays whole', e2e, async () => {
  const out = join(mkdtempSync(join(tmpdir(), 'review-web-')), 'page.html');
  execFileSync(process.execPath, ['scripts/build-web.js', 'web/demo-run.json', out], { cwd: new URL('..', import.meta.url) });
  const payload = 'x"><img src=x onerror="document.body.dataset.pwned=1">';
  for (const lang of ['en', 'zh']) {
    const page = await browser.newPage();
    await page.addInitScript((l) => { try { localStorage.setItem('oc:lang', l); } catch (e) { /* file: storage */ } }, lang);
    // no network at all: every X Layer node "fails", the branch that used to inject the parameter
    await page.route((u) => !/^(file|data|about):/.test(u.protocol), (r) => r.abort());
    await page.goto(`file://${out}?contract=${encodeURIComponent(payload)}#board`);
    await page.waitForSelector('#jobs .empty a', { timeout: 30000 });
    assert.equal(await page.evaluate(() => document.body.dataset.pwned), undefined, `${lang}: no attacker script ran`);
    assert.equal(await page.locator('#jobs img').count(), 0, `${lang}: no injected element`);
    const href = await page.getAttribute('#jobs .empty a', 'href');
    assert.match(href, /^https:\/\/www\.oklink\.com\/x-layer\/address\/0x[0-9a-f]{40}$/, `${lang}: the link is the default contract's: ${href}`);
    assert.equal(await page.textContent('#jobs .empty a'), 'OKLink');
    // switching language re-draws it through the other sink: still whole
    await page.evaluate((l) => window.OCI.set(l === 'en' ? 'zh' : 'en'), lang);
    assert.equal(await page.locator('#jobs .empty a').count(), 2); // OKLink, and the recorded run to watch meanwhile
    assert.equal(await page.getAttribute('#jobs .empty a >> nth=1', 'href'), '#replay?play');
    assert.equal(await page.evaluate(() => document.body.dataset.pwned), undefined);
    await page.close();
  }
});

test('review M-3 (fixed): with two approval pages open (a reload, phone and laptop), one request is sent once; the other page says it is open elsewhere', e2e, async () => {
  const from = new Wallet(keys[5], provider);
  const bridge = new WalletBridge({ provider, chainId: Number((await provider.getNetwork()).chainId), rpcUrl: url });
  const link = await bridge.listen(0);
  const sends = [];
  const openPage = async (delayMs) => {
    const page = await browser.newPage();
    await page.exposeFunction('nodeSend', async (tx) => {
      sends.push(tx);
      const { chainId, ...rest } = tx; // the page names the chain now (L-3); ganache's unlocked send takes it without
      assert.equal(Number(chainId), Number((await provider.getNetwork()).chainId), 'the send names the chain');
      return provider.send('eth_sendTransaction', [{ ...rest, from: from.address }]); // ganache: this account is unlocked
    });
    await page.addInitScript(({ addr, chainId, delayMs }) => {
      window.ethereum = {
        request: async ({ method, params }) => {
          if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [addr];
          if (method === 'eth_chainId') return chainId;
          if (method === 'eth_sendTransaction') { await new Promise((r) => setTimeout(r, delayMs)); return window.nodeSend(params[0]); } // the user reads, then approves
          return null;
        },
        on() {},
      };
    }, { addr: from.address, chainId: toQuantity((await provider.getNetwork()).chainId), delayMs });
    await page.goto(link);
    return page;
  };
  const p1 = await openPage(3000);
  await sleep(1500); // page 1 connects
  const fromBlock = await provider.getBlockNumber();
  const req = bridge.signer.sendTransaction({ to: await oc.getAddress(), data: oc.interface.encodeFunctionData('postJob', [circuits.popcount8_3151.addr, circuits.popcount8_3151.id, '0xff', '0x', 1, false]), value: parseEther('7') });
  await sleep(1500); // page 1 has handed it to the wallet and the prompt is open
  const p2 = await openPage(500); // the user opens the link again (or reloads)
  await p2.waitForFunction(() => /open in another window/.test(document.getElementById('reqs').textContent), null, { timeout: 10000 });
  const sent = await req;
  await sleep(2500);
  assert.equal(sends.length, 1, 'only the page that picked the request sent it');
  const posted = (await oc.queryFilter(oc.filters.JobPosted(), fromBlock + 1)).length;
  assert.equal(posted, 1, 'one job, one fee, for one tool call');
  assert.ok(sent.hash);
  await p1.close(); await p2.close();
  bridge.close();
});

test('review (fixed): an approved transaction whose report to the bridge fails once is retried as sent, not reported as refused, and the page takes the next request', e2e, async () => {
  const from = new Wallet(keys[5], provider);
  const bridge = new WalletBridge({ provider, chainId: Number((await provider.getNetwork()).chainId), rpcUrl: url });
  const link = await bridge.listen(0);
  const page = await browser.newPage();
  await page.exposeFunction('nodeSend', async ({ chainId, ...tx }) => provider.send('eth_sendTransaction', [{ ...tx, from: from.address }]));
  await page.addInitScript(({ addr, chainId }) => {
    window.ethereum = {
      request: async ({ method, params }) => {
        if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [addr];
        if (method === 'eth_chainId') return chainId;
        if (method === 'eth_sendTransaction') return window.nodeSend(params[0]);
        return null;
      },
      on() {},
    };
  }, { addr: from.address, chainId: toQuantity((await provider.getNetwork()).chainId) });
  let dropped = 0;
  // the first report after the wallet sent it does not reach the server (it restarted, the network blinked)
  await page.route('**/result', (route) => (dropped++ === 0 ? route.abort('connectionreset') : route.continue()));
  await page.goto(link);
  await sleep(1500);
  const one = await bridge.signer.sendTransaction({ to: from.address, value: 1n });
  assert.ok(one.hash, 'the tool got the hash of the sent transaction');
  assert.equal(dropped >= 2, true, 'the report was retried');
  assert.doesNotMatch(await page.textContent('#hist'), /Failed to fetch|fetch/i, 'the history shows it sent, not refused');
  const two = await bridge.signer.sendTransaction({ to: from.address, value: 2n }); // the page is not stuck busy
  assert.ok(two.hash);
  await page.close();
  bridge.close();
});
