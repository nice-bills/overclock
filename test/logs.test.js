// X Layer's public RPCs refuse eth_getLogs over more than 100 blocks. On the 1 Dec testnet run a watcher
// that restarted could not find its own game that way, stopped playing, and the liar won it on time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queryLogs, blockAt, LOG_CHUNK } from '../src/chain.js';

const refusing = (head) => {
  const calls = [];
  const provider = { getBlockNumber: async () => head, getBlock: async (n) => ({ timestamp: 1000 + n }) };
  return {
    calls,
    runner: { provider },
    queryFilter: async (filter, from, to) => {
      const t = to === 'latest' ? head : to;
      calls.push([from, t]);
      if (t - from + 1 > LOG_CHUNK) throw new Error('could not coalesce error (error={ "code": -32602, "message": "block range greater than 100 max" })');
      return [{ from, to: t }];
    },
  };
};

test('queryLogs walks a refused range in 100-block chunks and covers every block once', async () => {
  const c = refusing(1049);
  const logs = await queryLogs(c, {}, 800);
  assert.equal(logs.length, 3);
  assert.deepEqual(logs.map((l) => [l.from, l.to]), [[800, 899], [900, 999], [1000, 1049]]);
});

test('queryLogs asks once when the node accepts the range, and passes other errors through', async () => {
  const c = refusing(50);
  assert.equal((await queryLogs(c, {}, 0)).length, 1);
  assert.equal(c.calls.length, 1);
  const broken = { ...c, queryFilter: async () => { throw new Error('missing revert data'); } };
  await assert.rejects(queryLogs(broken, {}, 0), /missing revert data/);
});

test('blockAt finds the first block at or after a time', async () => {
  const { runner: { provider } } = refusing(5000);
  assert.equal(await blockAt(provider, 1000), 0);
  assert.equal(await blockAt(provider, 3333), 2333);
  assert.equal(await blockAt(provider, 999999), 5000);
});
