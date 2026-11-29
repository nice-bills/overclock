// First start of the plugin: dist/ (the bundled server) and build/ (compiled contracts) are committed so
// `sh bin/mcp-launch.sh` needs no `npm install` and no compile. Claude Code gives an MCP server 30 s to connect.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { cpSync, mkdtempSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('dist/ matches src/ and the lockfile (run `node scripts/bundle.js` after changing src/)', () => {
  const r = spawnSync(process.execPath, ['scripts/bundle.js', '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('a fresh install, with no node_modules, answers initialize and lists the tools within seconds', async () => {
  // a stand-in JSON-RPC node, so the server finds its network without the internet
  const rpc = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const one = (q) => ({ jsonrpc: '2.0', id: q.id, result: q.method === 'eth_chainId' ? '0x7a69' : q.method === 'net_version' ? '31337' : '0x0' });
      const q = JSON.parse(body);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(Array.isArray(q) ? q.map(one) : one(q)));
    });
  });
  await new Promise((r) => rpc.listen(0, '127.0.0.1', r));
  const dir = mkdtempSync(join(tmpdir(), 'overclock-plugin-'));
  try {
    for (const p of ['dist', 'build', 'deployments', 'package.json', 'bin/mcp-launch.sh', 'bin/overclock-mcp.js', 'src', 'web/runs.json']) {
      if (!existsSync(p)) continue;
      mkdirSync(join(dir, p, '..'), { recursive: true });
      cpSync(p, join(dir, p), { recursive: true });
    }
    assert.ok(!existsSync(join(dir, 'node_modules')));
    const t0 = Date.now();
    const p = spawn('sh', ['bin/mcp-launch.sh', '--read-only', '--no-open'], { cwd: dir, env: { ...process.env, RPC_URL: `http://127.0.0.1:${rpc.address().port}`, OVERCLOCK: '', OVERCLOCK_PRIVATE_KEY: '' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let err = '', buf = '';
    p.stderr.on('data', (d) => (err += d));
    const lines = [];
    const waiters = [];
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); }
      waiters.splice(0).forEach((w) => w());
    });
    const reply = async (id) => {
      for (let n = 0; n < 600; n++) {
        const m = lines.find((l) => l.id === id);
        if (m) return m;
        await new Promise((r) => { waiters.push(r); setTimeout(r, 50); });
      }
      throw new Error(`no reply to ${id} after 30 s; stderr: ${err.slice(-500)}`);
    };
    const send = (m) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bundle-test', version: '1' } } });
    const init = await reply(1);
    const took = Date.now() - t0;
    assert.equal(init.result.serverInfo.name, 'overclock');
    assert.ok(took < 15000, `first start took ${took} ms`);
    send({ method: 'notifications/initialized' });
    send({ id: 2, method: 'tools/list' });
    const names = (await reply(2)).result.tools.map((t) => t.name);
    for (const n of ['find_my_circuits', 'certify', 'get_certificate', 'run_circuit']) assert.ok(names.includes(n), n);
    p.kill();
  } finally {
    rpc.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
