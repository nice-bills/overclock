// Review R-12 and review-2 N-5 / N-6: the deploy script refuses demo parameters on X Layer mainnet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deployProblems, MIN_MAINNET_WINDOW, MIN_MAINNET_BOND, MIN_MAINNET_MOVE_TIME, DEFAULT_MAX_LEAF_GAS } from '../src/deploy-checks.js';

const RUNNER = '0x1111111111111111111111111111111111111111';
const TREASURY = '0x2222222222222222222222222222222222222222';
const OK = { chainId: 196, window: MIN_MAINNET_WINDOW, runner: RUNNER, bond: '0.05', treasury: TREASURY, moveTime: 300 };

test('R-12: a mainnet deploy needs a window of an hour or more and a runner, or an explicit --no-runner', () => {
  assert.equal(deployProblems({ ...OK, window: 600 }).length, 1, 'the old 600 s default is refused');
  assert.equal(deployProblems({ ...OK, runner: undefined }).length, 1, 'no runner and no --no-runner is refused');
  assert.deepEqual(deployProblems(OK), []);
  assert.deepEqual(deployProblems({ ...OK, chainId: 196n, window: 4 * 3600, runner: undefined, noRunner: true }), [], 'no runner on purpose');
  assert.equal(deployProblems({ ...OK, noRunner: true }).length, 1);
});

test('N-6: a mainnet deploy needs an explicit --bond of at least MIN_MAINNET_BOND', () => {
  assert.match(deployProblems({ ...OK, bond: undefined }).join(), /no --bond/, 'the 0.001 default is refused');
  assert.match(deployProblems({ ...OK, bond: '0.001' }).join(), /too small/, 'an explicit 0.001 too');
  assert.deepEqual(deployProblems({ ...OK, bond: MIN_MAINNET_BOND }), []);
  assert.equal(deployProblems({ ...OK, bond: 'lots' }).length, 1);
});

test('N-5: maxLeafGas defaults to 16M, and mainnet refuses more than a 2^24 per-transaction cap allows', () => {
  assert.equal(DEFAULT_MAX_LEAF_GAS, 16_000_000);
  assert.deepEqual(deployProblems({ ...OK, maxLeafGas: DEFAULT_MAX_LEAF_GAS }), []);
  assert.match(deployProblems({ ...OK, maxLeafGas: 30_000_000 }).join(), /max-leaf-gas/);
  assert.deepEqual(deployProblems({ chainId: 1952, window: 120, maxLeafGas: 30_000_000 }), [], 'testnets may test bigger checks');
  assert.equal(deployProblems({ chainId: 1952, window: 120, maxLeafGas: 0 }).length, 1);
});

test('R-12: testnets and local chains keep short demo windows', () => {
  assert.deepEqual(deployProblems({ chainId: 1952, window: 120 }), []);
  assert.deepEqual(deployProblems({ chainId: 1337, window: 600 }), []);
  assert.equal(deployProblems({ chainId: 1952, window: NaN }).length, 1);
});

test('review-4 P1-4: on mainnet --treasury is mandatory (the default would be the deploying hot key)', () => {
  assert.match(deployProblems({ ...OK, treasury: undefined }).join(), /no --treasury/);
  assert.deepEqual(deployProblems(OK), []);
  assert.deepEqual(deployProblems({ chainId: 1952, window: 120 }), [], 'testnets and local chains keep the default');
});

test('moveTime: mainnet wants an explicit short per-move deadline of at least MIN_MAINNET_MOVE_TIME; any chain wants a positive one', () => {
  assert.equal(MIN_MAINNET_MOVE_TIME, 300, 'the planned mainnet move time: long enough for an honest agent to land a transaction, with a replacement, inside it');
  const ok = { ...OK, moveTime: 300 };
  assert.match(deployProblems({ ...ok, moveTime: 120 }).join(), /too short for mainnet: use --move-time 300/, 'the old 120 s minimum is no longer enough');
  assert.match(deployProblems({ ...ok, moveTime: 299 }).join(), /too short for mainnet/);
  assert.deepEqual(deployProblems(ok), [], 'a 30-minute-class window with 5-minute moves is allowed (moves may be shorter than the window)');
  assert.deepEqual(deployProblems({ ...ok, moveTime: 2 * MIN_MAINNET_WINDOW, MIN_MAINNET_MOVE_TIME }), [], 'and longer than it, it only slows a stalled game');
  assert.match(deployProblems({ ...ok, moveTime: undefined }).join(), /no --move-time/, 'the default of one whole window is refused on mainnet');
  assert.match(deployProblems({ ...ok, moveTime: MIN_MAINNET_MOVE_TIME - 1 }).join(), /too short for mainnet/);
  assert.deepEqual(deployProblems({ ...ok, moveTime: MIN_MAINNET_MOVE_TIME }), []);
  assert.deepEqual(deployProblems({ chainId: 1952, window: 120, moveTime: 20 }), [], 'testnets may use quick moves');
  for (const bad of [0, -5, 1.5, NaN, 31 * 86400]) assert.equal(deployProblems({ chainId: 1952, window: 120, moveTime: bad }).length, 1, `${bad} is refused`);
});
