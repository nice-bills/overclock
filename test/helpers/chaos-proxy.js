// A JSON-RPC proxy in front of a local ganache that misbehaves the way public RPCs do (test/chaos.test.js):
//
//   delay   every request waits up to `delayMs`
//   html502 answered "502 Bad Gateway" with an HTML body, not forwarded
//   lost    forwarded (so a transaction IS sent), then answered 502: the response is lost
//   reset   the socket is destroyed without an answer
//   hang    never answered: the client's own timeout fires (ethers: TIMEOUT, fetch: AbortError)
//   lag     reads at "latest" are served from `lagBlocks` blocks back (a load-balanced node behind);
//           `lagIf(msg)` limits it to some requests
//
// Each fault has a probability in `p`; `only` limits a fault to some methods. Decisions come from a
// seeded PRNG, so a failing seed replays the same fault sequence. Local only: it listens on 127.0.0.1.
import { createServer, request } from 'node:http';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const READS_AT_LATEST = new Set(['eth_call', 'eth_getBalance', 'eth_getCode', 'eth_getStorageAt', 'eth_getBlockByNumber', 'eth_blockNumber']);

export async function chaosProxy(target, { seed = 1, p = {}, only = {}, delayMs = 0, lagBlocks = 2, lagIf = null } = {}) {
  const rand = mulberry32(seed);
  const stats = { requests: 0, html502: 0, lost: 0, reset: 0, hang: 0, lag: 0, delayed: 0 };
  const state = { p: { ...p }, only: { ...only }, delayMs, lagBlocks, lagIf, on: true };
  const hanging = new Set();

  const forward = (body) => new Promise((resolve, reject) => {
    const u = new URL(target);
    const r = request({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, (res) => {
      let out = '';
      res.on('data', (d) => { out += d; });
      res.on('end', () => resolve(out));
    });
    r.on('error', reject);
    r.end(body);
  });
  const latest = async () => Number(JSON.parse(await forward(JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'eth_blockNumber', params: [] }))).result);
  const hit = (fault, method) => state.on && (state.p[fault] ?? 0) > 0 && (!state.only[fault] || state.only[fault].includes(method)) && rand() < state.p[fault];

  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', async () => {
      stats.requests++;
      let msg;
      try { msg = JSON.parse(body); } catch { res.writeHead(400).end(); return; }
      const method = Array.isArray(msg) ? msg[0]?.method : msg.method;
      try {
        if (state.on && state.delayMs > 0) { stats.delayed++; await new Promise((r) => setTimeout(r, Math.floor(rand() * state.delayMs))); }
        if (hit('reset', method)) { stats.reset++; req.socket.destroy(); return; }
        if (hit('hang', method)) { stats.hang++; hanging.add(res); res.on('close', () => hanging.delete(res)); return; }
        if (hit('html502', method)) { stats.html502++; res.writeHead(502, { 'content-type': 'text/html' }).end('<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>'); return; }
        if (!Array.isArray(msg) && READS_AT_LATEST.has(method) && (!state.lagIf || state.lagIf(msg)) && hit('lag', method)) {
          const n = await latest();
          const at = `0x${Math.max(0, n - state.lagBlocks).toString(16)}`;
          if (method === 'eth_blockNumber') { stats.lag++; res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: at })); return; }
          const params = [...(msg.params ?? [])];
          const i = method === 'eth_getBlockByNumber' ? 0 : method === 'eth_getStorageAt' ? 2 : 1;
          if (params[i] === undefined || params[i] === 'latest') { params[i] = at; msg = { ...msg, params }; body = JSON.stringify(msg); stats.lag++; }
        }
        const out = await forward(body);
        if (hit('lost', method)) { stats.lost++; res.writeHead(502, { 'content-type': 'text/html' }).end('<html><body>502 Bad Gateway</body></html>'); return; }
        res.writeHead(200, { 'content-type': 'application/json' }).end(out);
      } catch {
        res.writeHead(502).end();
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    stats,
    set(next) { Object.assign(state, next); },
    calm() { state.on = false; },
    rough() { state.on = true; },
    close: () => new Promise((r) => { for (const res of hanging) res.destroy(); server.closeAllConnections?.(); server.close(() => r()); }),
  };
}
