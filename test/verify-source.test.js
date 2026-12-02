// scripts/verify-source.js rebuilds a commit's exact compiler input; at HEAD it must reproduce what compile.js builds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { standardInput, compileNamed, compilerVersion } from '../scripts/verify-source.js';

test('verify-source: the standard input at HEAD compiles to the same creation code as build/', () => {
  const input = standardInput('HEAD');
  assert.ok(input.sources['Certificates.sol'] && !Object.keys(input.sources).some((k) => k.startsWith('contracts/')), 'sources are keyed by bare file name, as compile.js keys them');
  assert.deepEqual({ ...input.settings, outputSelection: undefined }, { optimizer: { enabled: true, runs: 200 }, viaIR: true, evmVersion: 'shanghai', outputSelection: undefined });
  const c = compileNamed(input, 'Certificates');
  assert.equal('0x' + c.creation, JSON.parse(readFileSync('build/Certificates.json', 'utf8')).bytecode);
  assert.match(compilerVersion(), /^v0\.8\.\d+\+commit\.[0-9a-f]{8}$/);
});

test('verify-source: every target names a contract, a commit and its deploy transaction', () => {
  const targets = JSON.parse(readFileSync('docs/verified-source/targets.json', 'utf8'));
  assert.ok(targets.length >= 4);
  for (const t of targets) {
    assert.ok([196, 1952].includes(t.chainId));
    assert.match(t.address, /^0x[0-9a-fA-F]{40}$/);
    assert.match(t.deployTx, /^0x[0-9a-f]{64}$/);
    assert.match(t.commit, /^[0-9a-f]{7,40}$/);
  }
});
