// Review-3 F-5: the poster of a job nobody claims takes its fee back with `cancel` (R-7), and a payout
// the contract could not push is collected with `withdraw` (R-2), from the CLI (bin/overclock.js) and
// the MCP server (cancel_job, withdraw). Review-3 F-6: the CLI finds the contract for the RPC's chain.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import ganache from 'ganache';
import { JsonRpcProvider, Wallet, ContractFactory, parseEther } from 'ethers';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { load, pack, hexToBytes, bytesToHex } from '../src/tap02.js';
import { artifact } from '../src/chain.js';

const vectors = JSON.parse(readFileSync(new URL('../vendor-tap02/vectors.json', import.meta.url)));
const BIN = new URL('../bin/overclock.js', import.meta.url).pathname;
const WINDOW = 3600;
const ZERO = '0x0000000000000000000000000000000000000000';
let server, url, provider, keys, owner, poster, oc, cpu, popId, client;

const cli = (args, env = {}) => new Promise((ok) => {
  const p = spawn(process.execPath, [BIN, ...args], { env: { ...process.env, RPC_URL: url, OVERCLOCK: '', ...env } });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { out += d; });
  p.on('close', (code) => ok({ code, out }));
});
const warp = async (s) => { await provider.send('evm_increaseTime', [s]); await provider.send('evm_mine', []); };
const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 120000 });
  if (r.isError) throw new Error(`${name}: ${r.content[0].text}`);
  return JSON.parse(r.content[0].text);
};
async function post(signer, fee) {
  const v = vectors.valid.find((x) => x.name === 'popcount8_3151');
  const rc = await (await oc.connect(signer).postJob(await cpu.getAddress(), popId, bytesToHex(pack([1, 0, 1, 1, 0, 1, 1, 1])), '0x', 1, false, { value: fee })).wait();
  return rc.logs.map((l) => { try { return oc.interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === 'JobPosted').args.jobId;
}

before(async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  server = ganache.server({ logging: { quiet: true }, chain: { hardfork: 'shanghai' }, wallet: { deterministic: true, totalAccounts: 4, defaultBalance: 1000 } });
  await server.listen(port);
  url = `http://127.0.0.1:${port}`;
  keys = Object.values(server.provider.getInitialAccounts()).map((a) => a.secretKey);
  provider = new JsonRpcProvider(url, undefined, { cacheTimeout: -1 });
  [owner, poster] = keys.map((k) => new Wallet(k, provider));
  const deploy = async (name, ...args) => {
    const a = artifact(name);
    const c = await new ContractFactory(a.abi, a.bytecode, owner).deploy(...args);
    await c.waitForDeployment();
    return c;
  };
  cpu = await deploy('MockProcessor');
  const v = vectors.valid.find((x) => x.name === 'popcount8_3151');
  const c = load(hexToBytes(v.netlist), v.nIn, v.nOut);
  popId = Number(await cpu.nextId());
  await (await cpu.store(v.netlist, v.nIn, v.nOut, c.nState, c.nGates)).wait();
  oc = await deploy('Overclock', parseEther('1'), WINDOW, WINDOW, ZERO, owner.address, 200, 10000, 0, ZERO);
  client = new Client({ name: 'overclock-test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [new URL('../bin/overclock-mcp.js', import.meta.url).pathname, '--no-open'],
    env: { ...process.env, RPC_URL: url, OVERCLOCK: await oc.getAddress(), OVERCLOCK_PRIVATE_KEY: keys[1] },
    stderr: process.env.MCP_DEBUG ? 'inherit' : 'ignore',
  }));
});

after(async () => {
  await client?.close();
  await server?.close();
});

test('F-6: the CLI finds no contract on a chain without a deployments file and says what to set', async () => {
  const r = await cli(['job', '0']);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /no Overclock on chain 1337: set OVERCLOCK/);
});

test('F-5: the CLI cancels an unclaimed job after four windows, and refuses earlier or for someone else', async () => {
  const fee = parseEther('0.5');
  const jobId = await post(poster, fee);
  const env = { OVERCLOCK: await oc.getAddress(), PRIVATE_KEY: keys[1] };
  let r = await cli(['cancel', String(jobId)], env);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /can be cancelled from/);
  await warp(4 * WINDOW + 1);
  r = await cli(['cancel', String(jobId)], { ...env, PRIVATE_KEY: keys[2] });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /only the poster/);
  const b0 = await provider.getBalance(poster.address);
  r = await cli(['cancel', String(jobId)], env);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /cancelled, 0\.5 OKB back/);
  assert.ok(await oc.cancelled(jobId));
  assert.ok((await provider.getBalance(poster.address)) > b0 + fee - parseEther('0.01'));
});

test('F-5: the MCP cancel_job tool cancels the poster\'s unclaimed job', async () => {
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(names.includes('cancel_job') && names.includes('withdraw'));
  const jobId = Number(await post(poster, parseEther('0.25')));
  await assert.rejects(call('cancel_job', { jobId }), /can be cancelled from/);
  await warp(4 * WINDOW + 1);
  const r = await call('cancel_job', { jobId });
  assert.equal(r.refunded, '0.25');
  assert.ok(await oc.cancelled(jobId));
  await assert.rejects(call('cancel_job', { jobId }), /already cancelled/);
});

// A payout to an address that refuses it is credited to `owed`. An EOA always accepts, so the poster's
// address is given code that reverts while the payout is made, then the code is removed.
async function owe(who, fee) {
  const jobId = await post(who, fee);
  await warp(4 * WINDOW + 1);
  await provider.send('evm_setAccountCode', [who.address, '0x60006000fd']); // PUSH 0 PUSH 0 REVERT
  await (await oc.connect(who).cancel(jobId)).wait();
  await provider.send('evm_setAccountCode', [who.address, '0x']);
  assert.equal(await oc.owed(who.address), fee);
}

test('F-5: the CLI withdraws what the contract owes, to --to', async () => {
  const fee = parseEther('0.3');
  await owe(poster, fee);
  const dest = Wallet.createRandom().address;
  const r = await cli(['withdraw', '--to', dest], { OVERCLOCK: await oc.getAddress(), PRIVATE_KEY: keys[1] });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /withdrew 0\.3 OKB/);
  assert.equal(await provider.getBalance(dest), fee);
  assert.equal(await oc.owed(poster.address), 0n);
  const again = await cli(['withdraw'], { OVERCLOCK: await oc.getAddress(), PRIVATE_KEY: keys[1] });
  assert.equal(again.code, 1);
  assert.match(again.out, /nothing is owed/);
});

test('F-5: the MCP withdraw tool collects what the contract owes', async () => {
  await assert.rejects(call('withdraw'), /nothing is owed/);
  const fee = parseEther('0.2');
  await owe(poster, fee);
  const r = await call('withdraw');
  assert.equal(r.withdrawn, '0.2');
  assert.equal(r.to, poster.address);
  assert.equal(await oc.owed(poster.address), 0n);
});
