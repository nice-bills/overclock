// The drift check of `npm run verify` (scripts/verify.js, docs/verification.md), run with the other
// tests so a contract change the TLA+ model has not been re-read against fails here too. No Java needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contractFacts, generated, drift, parseTlc } from '../scripts/verify.js';

const src = readFileSync(new URL('../contracts/Overclock.sol', import.meta.url), 'utf8');

test('verify: the committed spec constants are generated from the contract as it is now', () => {
  assert.deepEqual(drift(), [], 'run `npm run verify -- --write` after re-reading spec/tla/Overclock.tla against the contract');
  const tla = readFileSync(new URL('../spec/tla/OverclockConstants.tla', import.meta.url), 'utf8');
  assert.match(tla, /CANCEL_WINDOWS == 4\b/);
  assert.match(tla, /MAX_STRIKES == 32\b/);
});

test('verify: a changed constant, a changed modelled function or a changed payout split is drift', () => {
  const base = contractFacts(src);
  const now = generated(base)['spec/tla/OverclockConstants.tla'];
  const constant = contractFacts(src.replace('CANCEL_WINDOWS = 4;', 'CANCEL_WINDOWS = 5;'));
  assert.equal(constant.CANCEL_WINDOWS, 5);
  assert.notEqual(generated(constant)['spec/tla/OverclockConstants.tla'], now);
  // a code change inside a modelled function (finalize) moves the fingerprint
  const code = contractFacts(src.replace('j.finalized = true;', 'j.finalized = true; j.openGames = 0;'));
  assert.notEqual(code.FINGERPRINT, base.FINGERPRINT);
  // a comment-only change does not
  assert.equal(contractFacts(src.replace('function finalize(uint256 jobId) external {', 'function finalize(uint256 jobId) external { // note')).FINGERPRINT, base.FINGERPRINT);
  // the payout split the model and the outcome table use must still be in _settle, literally
  assert.throws(() => contractFacts(src.replace('uint256 cut = b - b / 2;', 'uint256 cut = b / 2;')), /_settle no longer contains/);
  assert.throws(() => contractFacts(src.replace('amount / 2;', 'amount / 3;')), /_slash split changed/);
});

test('verify: TLC output is read for state counts and the violated property', () => {
  const pass = 'Model checking completed. No error has been found.\n806089 states generated, 242326 distinct states found, 0 states left on queue.';
  assert.deepEqual(parseTlc(`${pass}\nThe depth of the complete state graph search is 31.`), { states: 806089, distinct: 242326, depth: 31, violated: null, ok: true });
  assert.equal(parseTlc('Error: Invariant Solvency is violated.\nState 1: <Initial predicate>\nState 2: <Claim line 9>\nState 3: <Cancel line 20>\nThe depth of the complete state graph search is 9.').depth, 3);
  assert.equal(parseTlc('Error: Invariant Solvency is violated.\n36561 states generated, 16584 distinct states found, 1 states left on queue.').violated, 'Solvency');
  assert.equal(parseTlc('Error: Action property TakeoverOrder is violated.').violated, 'TakeoverOrder');
  assert.equal(parseTlc('Error: Temporal properties were violated.').violated, 'temporal');
});
