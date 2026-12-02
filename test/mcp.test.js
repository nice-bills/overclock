// The MCP server end to end: a real MCP client spawns bin/overclock-mcp.js over stdio against a
// local chain with the TapeOut stand-in, connects a wallet through the approval page, posts and
// claims a job through tools, finalizes it, and catches a cheating operator through challenge_claim.
// No private key is given to the server: a stand-in for the browser page polls the approval
// endpoints and sends each transaction from an unlocked ganache account, as a wallet would.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import ganache from 'ganache';
import { JsonRpcProvider, Wallet, ContractFactory, parseEther } from 'ethers';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { load, pack, unpack, hexToBytes, bytesToHex } from '../src/tap02.js';
import { layout, flatSize } from '../src/trace.js';
import { cellCircuit, boardCircuit, lifeStep, board, PATTERNS } from '../src/life.js';
import { artifact } from '../src/chain.js';
import { createCPU, mint, burnCost, tapeout } from '../src/tapeout.js';
import { Operator } from '../src/agents.js';

const W = 6, H = 6, WINDOW = 3600;
let server, provider, factoryAddr, keys, oc, cpuAddr, cellId, boardId, bdC, cellC, client, start, me, page;

// Plays the approval page and the user's wallet: connects `address`, then approves (or rejects, or
// swaps for another transaction) every request.
function fakePage(url, address) {
  const p = { mode: 'approve', stop: false, seen: [] };
  const post = (path, body) => fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  p.loop = (async () => {
    await post('/connect', { address, wallet: 'Test Wallet' });
    while (!p.stop) {
      const s = await (await fetch(url + '/state')).json();
      for (const r of p.mode === 'hold' ? [] : s.pending) {
        p.seen.push(r);
        await post('/picked', { id: r.id });
        if (p.mode === 'reject') { await post('/result', { id: r.id, error: 'User rejected the request.' }); continue; }
        const tx = p.mode === 'swap' ? { from: r.tx.from, to: r.tx.from, value: '0x1' } : { from: r.tx.from, to: r.tx.to, data: r.tx.data, value: r.tx.value, gas: r.tx.gas };
        await post('/result', { id: r.id, hash: await provider.send('eth_sendTransaction', [tx]) });
      }
      await new Promise((r) => setTimeout(r, 50));
    }
  })().catch((e) => { p.error = e; }); // surface it in after(); a bare rejection would escape as unhandled
  return p;
}

// One tool call, exactly as the server answers it. A transaction tool returns "waiting for
// approval" when the wallet takes longer than OVERCLOCK_APPROVAL_WAIT_MS; that reply only exists
// to keep a chat from hanging, so most tests should not assert on it. Use call() for a result.
const callRaw = async (name, args = {}) => {
  const t0 = Date.now();
  const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 600000 });
  if (process.env.MCP_DEBUG) console.error(name, Date.now() - t0, 'ms');
  const text = r.content[0].text;
  if (r.isError) throw new Error(`${name}: ${text}`);
  return JSON.parse(text);
};

// A tool call whose result matters: follow the documented waiting path through transaction_status
// as a client would, instead of assuming the transaction finished inside the approval wait. That
// keeps the tests independent of how long the chain takes (the seconds the server hands back the
// link are deliberately short so the waiting path shows up at all).
const call = async (name, args = {}) => {
  let r = await callRaw(name, args);
  for (let i = 0; r?.status === 'waiting for approval'; i++) {
    assert.ok(i < 10, `${name} is still waiting for approval after 10 transaction_status calls`);
    r = await callRaw('transaction_status', { requestId: r.requestId, waitSeconds: 120 });
  }
  return r;
};

// A tool call that must fail: it may fail at once (revert while estimating, a rejected wallet
// request) or only after returning "waiting for approval", so finish that request as a client would.
const callFails = async (name, args, re) => {
  let r;
  try { r = await callRaw(name, args); } catch (e) { assert.match(e.message, re); return; }
  assert.equal(r?.status, 'waiting for approval', `${name} should have failed, not returned a result`);
  await assert.rejects(callRaw('transaction_status', { requestId: r.requestId, waitSeconds: 30 }), re);
};

before(async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  server = ganache.server({ logging: { quiet: true }, chain: { hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 4, defaultBalance: 1000 } });
  await server.listen(port);
  keys = Object.values(server.provider.getInitialAccounts()).map((a) => a.secretKey);
  const url = `http://127.0.0.1:${port}`;
  provider = new JsonRpcProvider(url, undefined, { cacheTimeout: -1 });
  const owner = new Wallet(keys[0], provider);
  const deploy = async (name, ...args) => {
    const a = artifact(name);
    const c = await new ContractFactory(a.abi, a.bytecode, owner).deploy(...args);
    await c.waitForDeployment();
    return c;
  };
  const factory = await deploy('TapeOutFactoryLocal');
  factoryAddr = await factory.getAddress();
  const cpu = await createCPU(owner, await factory.getAddress(), { name: 'Test', symbol: 'T', story: '', supply: 100000, mintPrice: parseEther('0.00001') });
  cpuAddr = (await cpu.circuits.getAddress()).toLowerCase();
  const cell = cellCircuit(), bd = boardCircuit(W, H, cpuAddr, 1);
  await mint(cpu.transistors, 0, burnCost(cell.netlist, 9).nand);
  await mint(cpu.transistors, 1, W * H);
  cellId = Number((await tapeout(cpu.circuits, cell)).id);
  boardId = Number((await tapeout(cpu.circuits, bd)).id);
  cellC = load(cell.netlist, 9, 1);
  bdC = load(bd.netlist, 0, W * H, () => cellC);
  oc = await deploy('Overclock', parseEther('1'), WINDOW, WINDOW, await factory.getAddress(), owner.address, 200, 5000, 0, '0x0000000000000000000000000000000000000000'); // a job's bond is 1 + half its fee
  start = board(W, H, [[PATTERNS.glider, 0, 0]]);

  client = new Client({ name: 'overclock-test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [new URL('../bin/overclock-mcp.js', import.meta.url).pathname, '--no-open'],
    env: { ...process.env, RPC_URL: url, OVERCLOCK: await oc.getAddress(), FACTORY: factoryAddr, OVERCLOCK_APPROVAL_WAIT_MS: process.env.TEST_APPROVAL_WAIT_MS ?? '2000' },
    stderr: process.env.MCP_DEBUG ? 'inherit' : 'ignore',
  }));
});

after(async () => {
  if (page) { page.stop = true; await page.loop; }
  await client?.close();
  await server?.close();
  if (page?.error) throw page.error;
});

test('transactions wait for a connected wallet; no private key needed', async () => {
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name);
  for (const n of ['overclock_info', 'list_jobs', 'get_job', 'describe_circuit', 'run_locally', 'verify_claim', 'connect_wallet', 'post_job', 'claim_job', 'challenge_claim', 'finalize_job', 'tapeout_circuit'])
    assert.ok(names.includes(n), n);
  let info = await call('overclock_info');
  assert.equal(info.bond, '1.0');
  assert.equal(info.bondShareOfFeeBps, 5000);
  assert.equal(info.slashedPool, '0.0');
  assert.equal(info.forcedErrorRunner, null);
  assert.equal(info.challengeWindowSeconds, WINDOW);
  assert.equal(info.wallet.connected, false);

  // read-only tools work with no wallet; a transaction tool hands back the approval link and waits
  const w = await callRaw('finalize_job', { jobId: 0 });
  assert.equal(w.status, 'waiting for approval');
  assert.match(w.approve, /^http:\/\/127\.0\.0\.1:\d+\/wallet\/[0-9a-f]{32}$/);
  const { approvalPage, connected } = await call('connect_wallet', { waitSeconds: 0 });
  assert.equal(connected, false);
  assert.equal(approvalPage, w.approve);
  const html = await (await fetch(approvalPage)).text();
  assert.match(html, /Overclock wallet/);
  assert.equal((await fetch(approvalPage.replace(/[0-9a-f]{32}$/, '0'.repeat(32)))).status, 404, 'the page needs the token');

  me = new Wallet(keys[1]).address;
  page = fakePage(approvalPage, me);
  const c = await call('connect_wallet', { waitSeconds: 10 });
  assert.equal(c.connected, true);
  assert.equal(c.address, me);
  // the waiting transaction carries on once a wallet connects (here it reverts: there is no job 0)
  await assert.rejects(callRaw('transaction_status', { requestId: w.requestId }), /revert/i);
  await assert.rejects(callRaw('transaction_status', { requestId: w.requestId }), /No transaction request/);
  info = await call('overclock_info');
  assert.equal(info.wallet.address, me);
});

test('a transaction left in the wallet returns a request id, and transaction_status finishes it', async () => {
  page.mode = 'hold';
  const w = await callRaw('post_job', { processor: cpuAddr, circuitId: boardId, beats: 1, fee: '0.05' });
  assert.equal(w.status, 'waiting for approval');
  page.mode = 'approve';
  const r = await call('transaction_status', { requestId: w.requestId, waitSeconds: 30 });
  assert.equal(r.jobId, 0);
  assert.match(r.tx, /^0x[0-9a-f]{64}$/);
});

test('a rejected or swapped transaction fails the tool and sends nothing else', async () => {
  page.mode = 'reject';
  await callFails('post_job', { processor: cpuAddr, circuitId: boardId, beats: 1, fee: '0.05' }, /Wallet: User rejected/);
  page.mode = 'swap';
  await callFails('post_job', { processor: cpuAddr, circuitId: boardId, beats: 1, fee: '0.05' }, /not the one that was requested/);
  page.mode = 'approve';
  assert.match(page.seen.at(-1).label, /^post_job · 0\.05 OKB to 0x/);
  assert.equal(Number(await oc.jobCount()), 1);
});

test('describes a taped-out circuit and runs it locally', async () => {
  const d = await call('describe_circuit', { processor: cpuAddr, circuitId: boardId });
  assert.equal(d.nState, W * H);
  assert.equal(d.gatesFlattened, W * H * cellC.nGates + W * H);
  assert.deepEqual(d.refs, [`${cpuAddr}#${cellId}`]);
  const r = await call('run_locally', { processor: cpuAddr, circuitId: boardId, beats: 4, state: bytesToHex(pack(start)) });
  let ref = start;
  for (let g = 0; g < 4; g++) ref = lifeStep(ref, W, H);
  assert.deepEqual(unpack(hexToBytes(r.finalState.hex), W * H), ref);
});

test('creates a processor and tapes out circuits through tools, minting the transistors it burns', async () => {
  const { processor } = await call('create_processor', { name: 'Agent CPU', symbol: 'AGT' });
  const { cell } = await call('life_circuits', {});
  const t = await call('tapeout_circuit', { processor, netlist: cell.netlist, nIn: cell.nIn, nOut: cell.nOut });
  assert.equal(t.circuitId, 1);
  assert.equal(t.gatesFlattened, cellC.nGates);
  assert.equal(t.minted.nand, t.burned.nand);
  const { board: bd } = await call('life_circuits', { w: 4, h: 4, processor, cellId: 1 });
  const b = await call('tapeout_circuit', { processor, netlist: bd.netlist, nIn: bd.nIn, nOut: bd.nOut });
  assert.equal(b.nState, 16);
  assert.deepEqual((await call('describe_circuit', { processor, circuitId: b.circuitId })).refs, [`${processor.toLowerCase()}#1`]);
});

test('post, claim, verify and finalize a job through tools', async () => {
  const { jobId } = await call('post_job', { processor: cpuAddr, circuitId: boardId, beats: 6, state: bytesToHex(pack(start)), fee: '0.05' });
  const open = await call('get_job', { jobId });
  assert.equal(open.status, 'open');
  assert.equal(open.bond, '1.025', 'bondFor: the minimum plus half of the 0.05 fee');
  const c = await call('claim_job', { jobId });
  assert.equal(c.claimant, me);
  assert.equal((await call('verify_claim', { jobId })).verdict, 'correct');
  await assert.rejects(call('finalize_job', { jobId })); // too early, and a failed send must not break the next one
  await provider.send('evm_increaseTime', [WINDOW + 1]);
  await provider.send('evm_mine', []);
  assert.equal((await call('list_jobs', { status: 'ready to finalize' })).jobs[0].jobId, jobId);
  const f = await call('finalize_job', { jobId });
  let ref = start;
  for (let g = 0; g < 6; g++) ref = lifeStep(ref, W, H);
  assert.deepEqual(unpack(hexToBytes(f.finalState), W * H), ref);
});

test('challenge_claim catches a cheat down to one gate and takes the bond', async () => {
  const BEATS = 5;
  const { jobId } = await call('post_job', { processor: cpuAddr, circuitId: boardId, beats: BEATS, state: bytesToHex(pack(start)), fee: '0.05' });
  const L = layout(bdC, BEATS);
  const leaf = 2 * L.B + 2 + bdC.nState + 7 * (flatSize(cellC) + 1) + flatSize(cellC) - 1; // one cell rule's last NAND, beat 2
  const cheatSigner = new Wallet(keys[2], provider);
  // The cheat tells one lie, then only defends that claim while the bisection runs. It must not
  // claim again after the claim is thrown out: that would race the test's "the job reopened" check
  // and leave a fresh claim (and bond) behind, which is not what this test is about.
  let lied = false;
  const cheat = new Operator({ oc, signer: cheatSigner, name: 'cheat', lie: (j) => (Number(j.jobId) === jobId && !lied ? leaf : null) });
  cheat.only = new Set([jobId]);
  await cheat.tick();
  lied = true;
  assert.match((await call('verify_claim', { jobId })).verdict, /^wrong/);

  const before = await provider.getBalance(me);
  let stop = false;
  let loopError = null;
  const loop = (async () => { while (!stop) { try { await cheat.tick(); } catch (e) { if (!stop) loopError = e; } await new Promise((r) => setTimeout(r, 300)); } })();
  let res;
  const actions = [];
  try {
    res = await call('challenge_claim', { jobId, waitSeconds: 120 });
    actions.push(...res.actions);
    for (let i = 0; i < 5 && res.openDisputes.length; i++) {
      res = await call('advance_disputes', { waitSeconds: 120 });
      actions.push(...res.actions);
    }
  } finally {
    // Always stop the cheat's poll loop, even when a call throws: otherwise it keeps ticking
    // against a closed ganache and surfaces as an unhandled ECONNREFUSED after the test ended.
    stop = true;
    await loop;
  }
  if (loopError) throw loopError;
  assert.equal(res.openDisputes.length, 0);
  assert.ok(actions.some((a) => a.fn === 'resolveLeaf'), 'proved the wrong step');
  assert.ok(actions.some((a) => a.fn === 'pick16'), 'played the sixteen-way dissection');
  assert.equal((await call('overclock_info')).slashedPool, '0.5125', 'half of the cheat\'s 1.025 bond went to the slashed pool');
  const j = await call('get_job', { jobId });
  assert.equal(j.status, 'open', 'the wrong claim was thrown out and the job reopened');
  assert.ok((await provider.getBalance(me)) > before, 'the challenger won the cheat\'s bond');
});

test('OVERCLOCK_PRIVATE_KEY signs unattended, as an opt-in', async () => {
  const keyed = new Client({ name: 'keyed', version: '1.0.0' });
  await keyed.connect(new StdioClientTransport({
    command: process.execPath,
    args: [new URL('../bin/overclock-mcp.js', import.meta.url).pathname, '--no-open'],
    env: { ...process.env, RPC_URL: provider._getConnection().url, OVERCLOCK: await oc.getAddress(), OVERCLOCK_PRIVATE_KEY: keys[3] },
    stderr: 'ignore',
  }));
  try {
    const names = (await keyed.listTools()).tools.map((t) => t.name);
    assert.ok(names.includes('post_job') && !names.includes('connect_wallet'));
    const info = JSON.parse((await keyed.callTool({ name: 'overclock_info', arguments: {} })).content[0].text);
    assert.match(info.wallet.mode, /private key/);
    assert.equal(info.wallet.address, new Wallet(keys[3]).address);
  } finally {
    await keyed.close();
  }
});

test('HTTP mode serves the same tools to remote agents, and only read-only ones with --read-only', async () => {
  const { spawn } = await import('node:child_process');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const port = 40000 + Math.floor(Math.random() * 20000);
  const env = { ...process.env, RPC_URL: provider._getConnection().url, OVERCLOCK: await oc.getAddress() };
  delete env.OVERCLOCK_PRIVATE_KEY;
  const child = spawn(process.execPath, [new URL('../bin/overclock-mcp.js', import.meta.url).pathname, '--http', '--port', String(port), '--read-only'], { env, stdio: ['ignore', 'ignore', 'pipe'] });
  try {
    await new Promise((ok, bad) => { child.stderr.on('data', (d) => String(d).includes('/mcp') && ok()); child.on('exit', bad); });
    const remote = new Client({ name: 'remote', version: '1.0.0' });
    await remote.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
    const names = (await remote.listTools()).tools.map((t) => t.name);
    assert.ok(names.includes('verify_claim'));
    assert.ok(!names.includes('post_job') && !names.includes('connect_wallet'), 'read-only: no transaction tools');
    const r = await remote.callTool({ name: 'overclock_info', arguments: {} });
    const info = JSON.parse(r.content[0].text);
    assert.equal(info.overclock, await oc.getAddress());
    assert.match(info.wallet, /read-only/);
    await remote.close();
  } finally {
    child.kill();
  }
});

test('HTTP mode gives each session its own approval page on the same server', async () => {
  const { spawn } = await import('node:child_process');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const port = 40000 + Math.floor(Math.random() * 20000);
  const env = { ...process.env, RPC_URL: provider._getConnection().url, OVERCLOCK: await oc.getAddress() };
  delete env.OVERCLOCK_PRIVATE_KEY;
  const child = spawn(process.execPath, [new URL('../bin/overclock-mcp.js', import.meta.url).pathname, '--http', '--port', String(port)], { env, stdio: ['ignore', 'ignore', 'pipe'] });
  try {
    await new Promise((ok, bad) => { child.stderr.on('data', (d) => String(d).includes('/mcp') && ok()); child.on('exit', bad); });
    const remote = new Client({ name: 'remote', version: '1.0.0' });
    await remote.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
    const r = JSON.parse((await remote.callTool({ name: 'connect_wallet', arguments: {} })).content[0].text);
    assert.ok(r.approvalPage.startsWith(`http://127.0.0.1:${port}/wallet/`));
    assert.match(await (await fetch(r.approvalPage)).text(), /Overclock wallet/);
    const blind = await fetch(r.approvalPage + '/connect', { method: 'POST', headers: { origin: 'https://evil.example' }, body: '{}' });
    assert.equal(blind.status, 403, 'other sites cannot post to the page');
    // a second client (another chat) gets its own page, and connecting one leaves the other alone
    const other = new Client({ name: 'other', version: '1.0.0' });
    await other.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
    const r2 = JSON.parse((await other.callTool({ name: 'connect_wallet', arguments: {} })).content[0].text);
    assert.notEqual(r2.approvalPage, r.approvalPage);
    await fetch(r.approvalPage + '/state');
    await fetch(r.approvalPage + '/connect', { method: 'POST', body: JSON.stringify({ address: '0x' + '11'.repeat(20) }) });
    assert.equal(JSON.parse((await remote.callTool({ name: 'connect_wallet', arguments: {} })).content[0].text).connected, true);
    assert.equal(JSON.parse((await other.callTool({ name: 'connect_wallet', arguments: {} })).content[0].text).connected, false);
    await other.close();
    await remote.close();
  } finally {
    child.kill();
  }
});
