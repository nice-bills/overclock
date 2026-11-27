// Review R-12: the deploy script refuses demo parameters on X Layer mainnet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deployProblems, MIN_MAINNET_WINDOW } from '../src/deploy-checks.js';

const RUNNER = '0x1111111111111111111111111111111111111111';

test('R-12: a mainnet deploy needs a window of an hour or more and a runner, or an explicit --no-runner', () => {
  assert.equal(deployProblems({ chainId: 196, window: 600, runner: RUNNER }).length, 1, 'the old 600 s default is refused');
  assert.equal(deployProblems({ chainId: 196, window: MIN_MAINNET_WINDOW }).length, 1, 'no runner and no --no-runner is refused');
  assert.deepEqual(deployProblems({ chainId: 196, window: MIN_MAINNET_WINDOW, runner: RUNNER }), []);
  assert.deepEqual(deployProblems({ chainId: 196n, window: 4 * 3600, noRunner: true }), [], 'no runner on purpose');
  assert.equal(deployProblems({ chainId: 196, window: 3600, runner: RUNNER, noRunner: true }).length, 1);
});

test('R-12: testnets and local chains keep short demo windows', () => {
  assert.deepEqual(deployProblems({ chainId: 1952, window: 120 }), []);
  assert.deepEqual(deployProblems({ chainId: 1337, window: 600 }), []);
  assert.equal(deployProblems({ chainId: 1952, window: NaN }).length, 1);
});
