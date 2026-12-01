// scripts/deploy-certificates.js and scripts/attest-certificates.js, run as the owner would run them, on local chains:
// a TapeOut stand-in with the netlist guard on, a registry with the guard off, and a ganache that claims to be chain 196
// (every mainnet refusal is checked there; nothing here talks to a real network).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ganache from 'ganache';
import { Contract } from 'ethers';
import { CERTIFICATES_ABI } from '../src/certificates-onchain.js';
import { startStack } from './helpers/circuits-stack.js';

const ROOT = new URL('..', import.meta.url).pathname;
const DEPLOY = join(ROOT, 'scripts/deploy-certificates.js');
const ATTEST = join(ROOT, 'scripts/attest-certificates.js');
const run = promisify(execFile);
const sh = (script, args, { rpc, key, cwd }) => run(process.execPath, [script, ...args], { cwd, env: { ...process.env, RPC_URL: rpc, ...(key ? { PRIVATE_KEY: key } : {}) }, maxBuffer: 20 << 20 }).then((r) => ({ code: 0, out: r.stdout + r.stderr }), (e) => ({ code: e.code, out: (e.stdout ?? '') + (e.stderr ?? '') }));
const addrOf = (out, label) => out.match(new RegExp(`${label}: (0x[0-9a-fA-F]{40})`))[1];

describe('deploy and attest scripts', () => {
  let s, tmp, certDir, ids, mainnetLike, key196;
  before(async () => {
    s = await startStack();
    tmp = mkdtempSync(join(tmpdir(), 'attest-'));
    mkdirSync(join(tmp, 'deployments'));
    certDir = join(tmp, 'certs');
    mkdirSync(certDir);
    // the real certificate of miner #2346, filed for the two circuits of the stand-in that hold its netlist
    // (the stand-in's "design", and "good", a copy of the reference, which gets the reference's hash)
    const base = JSON.parse(readFileSync(join(ROOT, 'docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-2346.json'), 'utf8'));
    const proc = new Contract(s.processor, ['function netlist(uint256) view returns (bytes)'], s.provider);
    const { keccak256 } = await import('ethers');
    ids = [s.ids.design, s.ids.good, s.ids.zeroDesign];
    for (const id of ids) {
      const c = JSON.parse(JSON.stringify(base));
      c.design.processor = s.processor; c.design.id = id; c.design.netlistHash = keccak256(await proc.netlist(id));
      writeFileSync(join(certDir, `${s.processor}-${id}.json`), JSON.stringify(c, null, 1));
    }
    mainnetLike = ganache.server({ logging: { quiet: true }, chain: { hardfork: 'shanghai', chainId: 196 }, wallet: { deterministic: true, totalAccounts: 2, defaultBalance: 1000 } });
    const port = 41000 + Math.floor(Math.random() * 10000);
    await mainnetLike.listen(port);
    mainnetLike.url = `http://127.0.0.1:${port}`;
    key196 = Object.values(mainnetLike.provider.getInitialAccounts())[0].secretKey;
  });
  after(async () => { s.close(); await mainnetLike.close(); });

  test('deploy-certificates: guard off by default off mainnet, on when asked, recorded in deployments/<chain>.json', async () => {
    const r = await sh(DEPLOY, [], { rpc: s.url, key: s.keys[0], cwd: tmp });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /netlist guard OFF/);
    const file = JSON.parse(readFileSync(join(tmp, 'deployments/1337.json'), 'utf8'));
    assert.equal(file.certificates.address, addrOf(r.out, 'Certificates'));
    assert.equal(file.certificates.checkNetlist, false);
    assert.ok(!r.out.includes(s.keys[0].slice(2)), 'the key is never printed');
  });

  test('attest: a registry without the guard needs --unchecked-netlist, then files every certificate in batches and is resumable', async () => {
    const dep = JSON.parse(readFileSync(join(tmp, 'deployments/1337.json'), 'utf8'));
    const reg = dep.certificates.address;
    const base = ['--registry', reg, '--dir', certDir, '--state', join(tmp, 'state.json'), '--snapshot', join(tmp, 'snap.json'), '--no-verify-source'];
    let r = await sh(ATTEST, base, { rpc: s.url, key: s.keys[0], cwd: tmp });
    assert.equal(r.code, 1);
    assert.match(r.out, /netlist guard off.*--unchecked-netlist/s);
    // dry run: no key, no transactions
    const nonce0 = await s.provider.getTransactionCount(s.owner.address);
    r = await sh(ATTEST, [...base, '--dry-run'], { rpc: s.url, cwd: tmp });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /dry run .*gas for 3 records/);
    assert.equal(await s.provider.getTransactionCount(s.owner.address), nonce0, 'a dry run sends nothing');
    // one record, then the rest (a second run continues where the first stopped)
    r = await sh(ATTEST, [...base, '--unchecked-netlist', '--limit', '1', '--batch', '1'], { rpc: s.url, key: s.keys[0], cwd: tmp });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /1 of 3 already filed|0 of 3 already filed/);
    r = await sh(ATTEST, [...base, '--unchecked-netlist', '--batch', '2'], { rpc: s.url, key: s.keys[0], cwd: tmp });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /1 of 3 already filed/);
    assert.match(r.out, /filed 2 records/);
    const c = new Contract(reg, CERTIFICATES_ABI, s.provider);
    for (const id of ids) {
      const rec = await c.latest(s.owner.address, s.processor, id);
      assert.equal(Number(rec.verdict), 2);
      assert.equal(Number(rec.flags) & 2, 0, 'filed unchecked, and the record says so');
    }
    // nothing left
    r = await sh(ATTEST, [...base, '--unchecked-netlist'], { rpc: s.url, key: s.keys[0], cwd: tmp });
    assert.match(r.out, /3 of 3 already filed/);
    assert.match(r.out, /nothing left to file/);
    const snap = JSON.parse(readFileSync(join(tmp, 'snap.json'), 'utf8'));
    assert.equal(snap.registry, reg);
    assert.equal(snap.checkNetlist, false);
    assert.equal(Object.keys(snap.records[s.processor.toLowerCase()]).length, 3);
    assert.ok(snap.batches.length >= 2 && snap.batches.every((b) => /^0x[0-9a-f]{64}$/.test(b.tx)));
    assert.ok(!r.out.includes(s.keys[0].slice(2)), 'the key is never printed');
    assert.ok(!readFileSync(join(tmp, 'state.json'), 'utf8').includes(s.keys[0].slice(2)), 'nor kept in the state file');
  });

  test('with the guard on, the contract checks every record: a certificate with a wrong netlist hash is not filed', async () => {
    const r1 = await sh(DEPLOY, ['--check-netlist'], { rpc: s.url, key: s.keys[1], cwd: tmp });
    assert.equal(r1.code, 0, r1.out);
    assert.match(r1.out, /netlist guard ON/);
    const reg = addrOf(r1.out, 'Certificates');
    const bad = join(tmp, 'bad');
    mkdirSync(bad);
    const f = join(certDir, `${s.processor}-${ids[0]}.json`);
    const c = JSON.parse(readFileSync(f, 'utf8'));
    c.design.netlistHash = `0x${'ab'.repeat(32)}`;
    writeFileSync(join(bad, 'x.json'), JSON.stringify(c));
    const r2 = await sh(ATTEST, ['--registry', reg, '--dir', bad, '--state', join(tmp, 'bad-state.json')], { rpc: s.url, key: s.keys[1], cwd: tmp });
    assert.notEqual(r2.code, 0);
    assert.match(r2.out, /NetlistMismatch|execution reverted/);
    // the real ones go through, and are marked as checked
    const r3 = await sh(ATTEST, ['--registry', reg, '--dir', certDir, '--state', join(tmp, 'good-state.json')], { rpc: s.url, key: s.keys[1], cwd: tmp });
    assert.equal(r3.code, 0, r3.out);
    assert.match(r3.out, /netlist guard ON/);
    const rec = await new Contract(reg, CERTIFICATES_ABI, s.provider).latest(new (await import('ethers')).Wallet(s.keys[1]).address, s.processor, ids[0]);
    assert.equal(Number(rec.flags) & 2, 2);
  });

  test('chain 196: every step needs --mainnet, the guard, and a confirmation; nothing is sent without them', async () => {
    const n0 = await new (await import('ethers')).JsonRpcProvider(mainnetLike.url).getTransactionCount(new (await import('ethers')).Wallet(key196).address);
    let r = await sh(DEPLOY, [], { rpc: mainnetLike.url, key: key196, cwd: tmp });
    assert.equal(r.code, 1);
    assert.match(r.out, /pass --mainnet/);
    r = await sh(DEPLOY, ['--mainnet', '--no-netlist-check', '--yes'], { rpc: mainnetLike.url, key: key196, cwd: tmp });
    assert.equal(r.code, 1);
    assert.match(r.out, /netlist guard must be on/);
    r = await sh(DEPLOY, ['--mainnet'], { rpc: mainnetLike.url, key: key196, cwd: tmp }); // no terminal, no --yes
    assert.equal(r.code, 1);
    assert.match(r.out, /needs a confirmation/);
    r = await sh(ATTEST, ['--registry', '0x' + '11'.repeat(20), '--dir', certDir], { rpc: mainnetLike.url, key: key196, cwd: tmp });
    assert.equal(r.code, 1);
    assert.match(r.out, /chain 196 is X Layer mainnet.*--mainnet/s);
    assert.equal(await new (await import('ethers')).JsonRpcProvider(mainnetLike.url).getTransactionCount(new (await import('ethers')).Wallet(key196).address), n0, 'no transaction was sent');
    // with both flags and --yes (the rehearsal's way) the deploy and the filing go through on this local "196"
    r = await sh(DEPLOY, ['--mainnet', '--yes'], { rpc: mainnetLike.url, key: key196, cwd: tmp });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /netlist guard ON/);
    const reg = addrOf(r.out, 'Certificates');
    // filing without --yes and without a terminal is refused before anything is sent
    const before = await new (await import('ethers')).JsonRpcProvider(mainnetLike.url).getTransactionCount(new (await import('ethers')).Wallet(key196).address);
    r = await sh(ATTEST, ['--registry', reg, '--mainnet', '--dir', certDir, '--state', join(tmp, 's196.json')], { rpc: mainnetLike.url, key: key196, cwd: tmp });
    assert.equal(r.code, 1);
    assert.match(r.out, /needs a confirmation/);
    assert.equal(await new (await import('ethers')).JsonRpcProvider(mainnetLike.url).getTransactionCount(new (await import('ethers')).Wallet(key196).address), before);
  });
});
