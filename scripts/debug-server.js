// Serve the built site (web/overclock.html) to a phone on the same network and save its debug log.
//
//   node scripts/debug-server.js [--port 53317] [--faucet-key-file <testnet key file>]
//
// With --faucet-key-file the page's "Get test OKB" button works: POST /__faucet sends 0.005 test OKB from that key to a
// wallet holding less than 0.002 (src/faucet.js; testnet only, rate-limited). The key is read from the file, never printed.
//
// Open the printed address on the phone. With ?debug=1 in the address the page (web/debug.js) sends every tap, scroll,
// page change, error, failed request and wallet request here; each session is appended to logs/<date>-<session>.jsonl,
// one event per line. Nothing is logged for a page opened without ?debug=1.
//
// Port 53317 is the default because Omarchy's firewall leaves it open (for LocalSend); stop LocalSend first if it runs.
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync, appendFileSync, statSync } from 'node:fs';
import { join, extname, normalize, dirname } from 'node:path';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { makeFaucet, faucetHandler } from '../src/faucet.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(ROOT, 'web');
const LOGS = join(ROOT, 'logs');
const args = process.argv.slice(2);
const port = Number(args[args.indexOf('--port') + 1] || 0) || 53317;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.css': 'text/css' };
const MAX_BODY = 1 << 20;

export function logFile(session, start) {
  const day = String(start || new Date().toISOString()).slice(0, 10);
  return join(LOGS, `${day}-${String(session).replace(/[^a-z0-9]/gi, '').slice(0, 16) || 'unknown'}.jsonl`);
}

export function server({ quiet = false, faucet = null } = {}) {
  const drip = faucet ? faucetHandler(faucet) : null;
  return createServer((req, res) => {
    if (req.url === '/__faucet') {
      if (!drip) { res.writeHead(404).end('no faucet: start the server with --faucet-key-file'); return; }
      drip(req, res); return;
    }
    if (req.method === 'POST' && req.url === '/__log') {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > MAX_BODY) req.destroy(); });
      req.on('end', () => {
        try {
          const { session, start, events } = JSON.parse(body);
          if (!Array.isArray(events)) throw new Error('no events');
          mkdirSync(LOGS, { recursive: true });
          const file = logFile(session, start);
          appendFileSync(file, events.map((e) => JSON.stringify(e)).join('\n') + '\n');
          if (!quiet) for (const e of events) if (e.type === 'error' || e.type === 'console' || (e.type === 'wallet' && e.phase === 'fail') || e.type === 'fetch') console.log(`[${session}] ${e.type} ${e.route} ${JSON.stringify({ ...e, t: undefined, type: undefined, route: undefined })}`);
          res.writeHead(204).end();
        } catch (e) { res.writeHead(400).end(String(e.message)); }
      });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/' || path === '') path = '/overclock.html';
    const file = normalize(join(WEB, path));
    if (!file.startsWith(WEB) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : readFileSync(file));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const kf = args.includes('--faucet-key-file') ? args[args.indexOf('--faucet-key-file') + 1] : null;
  const faucet = kf ? makeFaucet({ key: '0x' + readFileSync(kf, 'utf8').trim().replace(/^0x/, '') }) : null;
  if (faucet) console.log(`faucet on: ${faucet.amount} test OKB per wallet, from ${faucet.address}`);
  server({ faucet }).listen(port, '0.0.0.0', () => {
    const ips = Object.values(networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a.address);
    console.log(`serving web/overclock.html; debug logs go to ${LOGS}`);
    for (const ip of ips) console.log(`  on the phone: http://${ip}:${port}/?debug=1`);
  });
}
