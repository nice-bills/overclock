// find_my_circuits speed: balanceOf and the committed owner snapshot (src/owners.js) shorten the lookup without
// changing what it returns, including when the snapshot is stale, the chain lacks balanceOf, or a wallet holds nothing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Wallet, Contract } from 'ethers';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/mcp.js';
import { ownerScanner } from '../src/owners.js';
import { startStack } from './helpers/circuits-stack.js';

let stack, snapshot, clients = [];
const calls = { ethCall: 0, multicall: 0 };

// a provider that counts the calls made through it, and can hide balanceOf (a contract without it reverts)
function counted(provider, { noBalanceOf = false } = {}) {
  return new Proxy(provider, {
    get(t, k) {
      if (k !== 'call') return typeof t[k] === 'function' ? t[k].bind(t) : t[k];
      return async (tx) => {
        calls.ethCall++;
        if (tx.to?.toLowerCase() === '0xca11bde05977b3631167028862be2a173976ca11') calls.multicall++;
        if (noBalanceOf && tx.data?.startsWith('0x70a08231')) throw new Error('execution reverted');
        return t.call(tx);
      };
    },
  });
}
async function lookup(ctx, args) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer({ overclock: stack.overclock, processors: [stack.processor], readOnly: true, ...ctx }).connect(a);
  const c = new Client({ name: 'owners-test', version: '1.0.0' });
  await c.connect(b);
  clients.push(c);
  calls.ethCall = calls.multicall = 0;
  const r = await c.callTool({ name: 'find_my_circuits', arguments: args });
  assert.ok(!r.isError, r.content[0].text);
  return JSON.parse(r.content[0].text);
}

before(async () => {
  stack = await startStack();
  snapshot = await ownerScanner(stack.provider).snapshot(stack.processor);
});
after(async () => {
  await Promise.all(clients.map((c) => c.close()));
  await stack?.close();
});

test('the snapshot lists every circuit and its owner', () => {
  const all = Object.values(snapshot.owners).flat().sort((a, b) => a - b);
  assert.equal(snapshot.scanned, Number(Math.max(...Object.values(stack.ids))));
  assert.deepEqual(snapshot.owners[stack.owner.address.toLowerCase()].sort((a, b) => a - b), all);
});

test('with a fresh snapshot, the answer equals the full scan and takes fewer calls', async () => {
  const args = { address: stack.owner.address };
  const full = await lookup({ provider: counted(stack.provider), ownerIndex: null }, args);
  const fullCalls = calls.ethCall;
  const fast = await lookup({ provider: counted(stack.provider), ownerIndex: { [stack.processor]: snapshot } }, args);
  assert.deepEqual(fast, full);
  assert.equal(fast.count, Object.keys(stack.ids).length);
  assert.ok(fullCalls >= 3 && calls.ethCall <= fullCalls, `${calls.ethCall} vs ${fullCalls}`);
});

test('a wallet that holds nothing is answered without scanning', async () => {
  const none = new Wallet(stack.keys[2]).address;
  const r = await lookup({ provider: counted(stack.provider), ownerIndex: { [stack.processor]: snapshot } }, { address: none });
  assert.deepEqual(r, { owner: none, count: 0, circuits: [] });
  assert.equal(calls.multicall, 0, 'no ownerOf scan for a balance of 0');
});

test('a stale snapshot never changes the answer: a circuit moved after it is still found', async () => {
  const other = new Wallet(stack.keys[3]).address;
  const circuits = new Contract(stack.processor, ['function transferFrom(address,address,uint256)'], stack.owner);
  const moved = stack.ids.good;
  await (await circuits.transferFrom(stack.owner.address, other, moved)).wait(); // after the snapshot
  const want = Object.values(stack.ids).filter((i) => i !== moved).sort((a, b) => a - b);
  const fast = await lookup({ provider: counted(stack.provider), ownerIndex: { [stack.processor]: snapshot } }, { address: stack.owner.address });
  assert.deepEqual(fast.circuits.map((x) => x.id), want); // the snapshot's id list for the old owner is partly wrong; the check drops it
  const gained = await lookup({ provider: counted(stack.provider), ownerIndex: { [stack.processor]: snapshot } }, { address: other });
  assert.deepEqual(gained.circuits.map((x) => x.id), [moved]); // the snapshot knows nothing of this; the full scan finds it
  assert.deepEqual(gained, await lookup({ provider: counted(stack.provider), ownerIndex: null }, { address: other }));
});

test('without balanceOf on the contract the full scan still gives the same answer', async () => {
  const r = await lookup({ provider: counted(stack.provider, { noBalanceOf: true }), ownerIndex: { [stack.processor]: snapshot } }, { address: stack.owner.address });
  assert.deepEqual(r.circuits.map((x) => x.id), Object.values(stack.ids).filter((i) => i !== stack.ids.good).sort((a, b) => a - b));
});

test('docs/owners-196.json is a snapshot of the processors find_my_circuits searches on X Layer', () => {
  const f = JSON.parse(readFileSync(new URL('../docs/owners-196.json', import.meta.url), 'utf8'));
  assert.equal(f.chainId, 196);
  assert.ok(f.processors['0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6'].scanned > 7000);
  assert.deepEqual(f.processors['0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6'].owners['0x72404fd83e6cad26d3a4c56b93a34679e5273ecd'], [4890]);
});
