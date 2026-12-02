// src/faucet.js on a local chain: it sends test OKB once per wallet a day, only to a near-empty wallet, within a daily cap.
import test from 'node:test';
import assert from 'node:assert/strict';
import ganache from 'ganache';
import { BrowserProvider, Wallet, parseEther } from 'ethers';
import { makeFaucet } from '../src/faucet.js';

const KEY = '0x' + '42'.repeat(32);
const gp = ganache.provider({ logging: { quiet: true }, chain: { chainId: 31337 }, wallet: { accounts: [{ secretKey: KEY, balance: '0x' + parseEther('1').toString(16) }] } });
const provider = new BrowserProvider(gp, 31337, { cacheTimeout: -1 });
const fresh = () => Wallet.createRandom().address;

test('faucet: drips 0.005 to an empty wallet, then refuses the same wallet, a full wallet, a busy IP and a spent day', async () => {
  let t = Date.UTC(2026, 11, 2);
  const f = makeFaucet({ key: KEY, chainId: 31337, provider, dailyCap: '0.015', perIp: 3, now: () => t });
  const a = fresh();
  const r = await f.give(a, '1.1.1.1');
  assert.equal(r.ok, true, r.error);
  await provider.waitForTransaction(r.hash);
  assert.equal(await provider.getBalance(a), parseEther('0.005'));
  assert.equal((await f.give(a, '2.2.2.2')).status, 429, 'one drip per wallet a day');
  assert.equal((await f.give('nope', '1.1.1.1')).status, 400);
  // a wallet that already has test OKB gets none
  const rich = fresh();
  await (await new Wallet(KEY, provider).sendTransaction({ to: rich, value: parseEther('0.01') })).wait();
  assert.equal((await f.give(rich, '3.3.3.3')).status, 409);
  // three per IP a day
  for (let i = 0; i < 2; i++) { const x = await f.give(fresh(), '1.1.1.1'); assert.equal(x.ok, true, x.error); await provider.waitForTransaction(x.hash); }
  assert.equal((await f.give(fresh(), '1.1.1.1')).status, 429);
  // the daily cap (0.015 = three drips) is spent
  assert.equal((await f.give(fresh(), '4.4.4.4')).status, 503);
  // the next day it opens again, and the first wallet may ask again
  t += 24 * 3600 * 1000;
  assert.equal((await f.give(fresh(), '1.1.1.1')).ok, true);
});

test('faucet: refuses to run on mainnet', () => {
  assert.throws(() => makeFaucet({ key: KEY, chainId: 196 }), /only runs on X Layer testnet/);
});
