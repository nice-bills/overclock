// A small X Layer TESTNET faucet: sends a little test OKB to a wallet that has almost none, so a visitor can try
// Overclock without hunting for a faucet. Testnet only (it refuses any other chain), with limits so it cannot be drained:
// one drip per address and five per IP a day (a visitor's wallet, plus the throwaway key of each "Catch a cheat" demo on
// the Run page), only to a wallet holding less than `below`, and at most `dailyCap` (50 drips) a day.
import { JsonRpcProvider, Network, Wallet, getAddress, parseEther, formatEther } from 'ethers';

export const TESTNET = 1952;
const DAY = 24 * 3600 * 1000;

export function makeFaucet({ key, rpc = 'https://testrpc.xlayer.tech', chainId = TESTNET, amount = '0.005', below = '0.002', dailyCap = '0.25', perIp = 5, now = () => Date.now(), provider = null } = {}) {
  if (chainId !== TESTNET && chainId !== 31337) throw new Error('the faucet only runs on X Layer testnet');
  const p = provider ?? new JsonRpcProvider(rpc, Network.from(chainId), { staticNetwork: true, batchMaxCount: 1 });
  const wallet = new Wallet(key, p);
  const drip = parseEther(amount), limit = parseEther(below), cap = parseEther(dailyCap);
  const byAddr = new Map(), byIp = new Map();
  let day = Math.floor(now() / DAY), spent = 0n, busy = Promise.resolve();
  let nonce = null; // the next nonce as we count it

  async function give(address, ip = '') {
    let to;
    try { to = getAddress(String(address)); } catch { return { ok: false, status: 400, error: 'not an address' }; }
    const today = Math.floor(now() / DAY);
    if (today !== day) { day = today; spent = 0n; byIp.clear(); }
    if (byAddr.has(to) && now() - byAddr.get(to) < DAY) return { ok: false, status: 429, error: 'this wallet already got test OKB today' };
    if ((byIp.get(ip) ?? 0) >= perIp) return { ok: false, status: 429, error: 'too many requests from here today' };
    if (spent + drip > cap) return { ok: false, status: 503, error: 'the faucet is empty for today; use the OKX faucet' };
    const bal = await p.getBalance(to);
    if (bal >= limit) return { ok: false, status: 409, error: `this wallet already has ${formatEther(bal)} test OKB` };
    // one send at a time, so two requests cannot reuse a nonce
    const run = busy.then(async () => {
      byAddr.set(to, now()); byIp.set(ip, (byIp.get(ip) ?? 0) + 1); spent += drip;
      try {
        // the higher of the chain's pending count and our own, so a lagging RPC or another sender from the same key
        // (an operator) cannot make two sends share a nonce; one retry with a fresh count if it is taken anyway
        let tx;
        for (let i = 0; ; i++) {
          const pending = await p.getTransactionCount(wallet.address, 'pending');
          nonce = nonce === null || pending > nonce ? pending : nonce;
          try { tx = await wallet.sendTransaction({ to, value: drip, nonce }); break; }
          catch (e) { if (i >= 1 || !/nonce|replacement/i.test(e.shortMessage ?? e.message ?? '')) throw e; nonce = null; }
        }
        nonce++;
        return { ok: true, status: 200, hash: tx.hash, amount, to };
      } catch (e) {
        nonce = null;
        byAddr.delete(to); byIp.set(ip, (byIp.get(ip) ?? 1) - 1); spent -= drip;
        return { ok: false, status: 502, error: e.shortMessage ?? e.message };
      }
    });
    busy = run.catch(() => {});
    return run;
  }
  return { give, address: wallet.address, amount };
}

/// Read a JSON body ({ address }) from a request and answer with the faucet's result, CORS open (any page may ask).
export function faucetHandler(faucet) {
  return (req, res) => {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors).end(); return; }
    if (req.method !== 'POST') { res.writeHead(405, cors).end(); return; }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 2000) req.destroy(); });
    req.on('end', async () => {
      let r;
      try { r = await faucet.give(JSON.parse(body).address, (req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim()); }
      catch (e) { r = { ok: false, status: 400, error: 'send {"address": "0x…"}' }; }
      res.writeHead(r.status, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify({ ...r, status: undefined }));
    });
  };
}
