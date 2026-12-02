// scripts/rehearse-mainnet.js: the full v2 rehearsal against the real TapeOut on a local fork of X Layer mainnet.
// The refusal test needs no network. The short rehearsal (4 generations, one failing FabX miner) forks the real
// chain, so it runs only when rpc.xlayer.tech answers (hardhat's fork reads it); otherwise it is skipped with the reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const SCRIPT = join(ROOT, 'scripts/rehearse-mainnet.js');
const run = promisify(execFile);

async function mainnetReachable() {
  try {
    const r = await fetch('https://rpc.xlayer.tech', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }), signal: AbortSignal.timeout(10_000) });
    return Number((await r.json()).result) === 196 ? null : 'rpc.xlayer.tech did not answer as chain 196';
  } catch (e) {
    return `rpc.xlayer.tech is not reachable (${e.cause?.code ?? e.message})`;
  }
}

test('the rehearsal refuses an RPC that is not on this machine, before sending anything', async () => {
  for (const rpc of ['https://rpc.xlayer.tech', 'https://testrpc.xlayer.tech', 'http://10.0.0.5:8545']) {
    await assert.rejects(run(process.execPath, [SCRIPT, '--rpc', rpc, '--no-doc']), (e) => e.code === 1 && /is not on this machine/.test(e.stderr), rpc);
  }
});

test('the rehearsal refuses an unknown miner', async () => {
  await assert.rejects(run(process.execPath, [SCRIPT, '--miners', '1', '--no-doc']), (e) => e.code === 1 && /not one of the failing miners/.test(e.stderr));
});

test('the committed rehearsal record is complete and has no holes', () => {
  const doc = join(ROOT, 'docs/mainnet-rehearsal.md');
  assert.ok(existsSync(doc), 'run `npm run rehearse:mainnet` to write docs/mainnet-rehearsal.md');
  const text = readFileSync(doc, 'utf8');
  assert.doesNotMatch(text, /undefined|NaN|\[object|null OKB/);
  for (const part of ['Deploy, exactly as the planned mainnet command', 'The real 8x8 Life board', 'The three real failing FabX miners', 'Gas per step', 'The Certificates registry', 'What it costs on mainnet', 'What the owner', 'What a fork cannot prove']) assert.ok(text.includes(part), part);
  for (const id of [4890, 4897, 2346]) assert.ok(text.includes(`#${id}`), `#${id}`);
  assert.match(text, /0 failed/);
  assert.doesNotMatch(text, /\*\*FAIL\*\*/);
});

test('a short rehearsal on a fork of chain 196 passes every step', { timeout: 1_500_000 }, async (t) => {
  const why = await mainnetReachable();
  if (why) return t.skip(`the fork reads the real chain: ${why}`);
  const out = join(mkdtempSync(join(tmpdir(), 'rehearse-mainnet-')), 'run.json');
  const { stdout } = await run(process.execPath, [SCRIPT, '--short', '--no-doc', '--out', out], { cwd: ROOT, maxBuffer: 20 * 1024 * 1024, timeout: 1_400_000 });
  assert.match(stdout, /rehearsal ok: \d+ checks passed on a fork of X Layer \(chain 196/);
  const r = JSON.parse(readFileSync(out, 'utf8'));
  assert.ok(r.checks.length >= 35 && r.checks.every((c) => c.ok), r.checks.filter((c) => !c.ok).map((c) => c.name).join('; '));
  // what the planned mainnet deploy costs and what it left behind
  assert.ok(r.deploy.gas > 4_500_000 && r.deploy.gas < 6_000_000, `deploy gas ${r.deploy.gas}`);
  assert.ok(r.deploy.runtimeBytes <= 24_576 - 512, `runtime ${r.deploy.runtimeBytes}`);
  assert.equal(r.params.window, 3600);
  assert.equal(r.params.moveTime, 300, 'the planned mainnet deploy: a long window, short moves');
  assert.equal(r.params.bond, '10000000000000000');
  // the Life job finalized and matched the evaluator and TapeOut's own step() (those are checks), the miner was caught
  for (const name of [/result == TapeOut's own on-chain step\(\)/, /liar was slashed/, /restarted watcher took the game over/, /after the slash the honest claim puts up twice the bond/, /withdraw\(to\) pays/, /cancel after 4 windows refunds/]) {
    assert.ok(r.checks.some((c) => name.test(c.name)), String(name));
  }
  assert.equal(r.miners.length, 1);
  assert.equal(r.miners[0].id, 4890);
  assert.notEqual(r.miners[0].minerOutput, r.miners[0].expected, 'the miner fails what FabX expects');
  // the restarted watcher looks back 34 moves of moveTime (300 s here), not 34 windows, so the walk is shorter than it was
  assert.ok(r.restarts >= 1 && r.getLogs.refused >= 1 && r.getLogs.chunks > 20, `the watcher restarted behind a 100-block log cap: ${JSON.stringify(r.getLogs)}`);
  assert.ok(BigInt(r.gasPriceWei) > 0n && BigInt(r.budgetWei) > 0n);
  // the Certificates registry, deployed with the guard on and filled against the real TapeOut
  for (const name of [/Certificates deploy succeeds on the fork, with the netlist guard ON/, /refuses a tampered netlistHash/, /refuses a circuit id TapeOut does not have/, /refuses an address that is no processor/, /carries the netlist-checked flag/, /equals its certificate/, /#2346: the on-chain record says failed at vector 17, cycle 4/, /keyed by attester/]) {
    assert.ok(r.checks.some((c) => name.test(c.name) && c.ok), String(name));
  }
  assert.equal(r.certificates.records, 12);
  assert.ok(r.certificates.perRecord > 100_000 && r.certificates.perRecord < 400_000, `gas per record ${r.certificates.perRecord}`);
  assert.ok(r.certificates.runtimeBytes < 4_000);
});
