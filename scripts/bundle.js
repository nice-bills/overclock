// Bundle the MCP server into dist/ so a plugin install starts with no `npm install`:
//   dist/overclock-mcp.js   bin/overclock-mcp.js and everything it imports, dependencies included
//   dist/stream-trace.js    the worker-thread entry (src/stream-trace.js starts workers from its own folder)
// dist/ is committed. `node scripts/bundle.js --check` exits 1 when it no longer matches src/ and the lockfile
// (npm test runs the check), so a stale bundle cannot ship.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';

const inputs = () => ['package-lock.json', 'bin/overclock-mcp.js', ...readdirSync('src').filter((f) => f.endsWith('.js')).sort().map((f) => `src/${f}`), 'deployments/']
  .flatMap((p) => (p.endsWith('/') ? readdirSync(p).sort().map((f) => p + f) : [p]));
export const fingerprint = () => {
  const h = createHash('sha256');
  for (const f of inputs()) h.update(f).update(readFileSync(f));
  return h.digest('hex');
};

if (process.argv[1]?.endsWith('bundle.js')) {
  const stamp = 'dist/SOURCES.sha256';
  if (process.argv.includes('--check')) {
    let have = '';
    try { have = readFileSync(stamp, 'utf8').trim(); } catch {}
    if (have !== fingerprint()) { console.error('dist/ is stale: run `node scripts/bundle.js` and commit dist/'); process.exit(1); }
    console.log('dist/ matches src/');
  } else {
    const common = {
      bundle: true, platform: 'node', format: 'esm', target: 'node20', outdir: 'dist', logLevel: 'warning', legalComments: 'none',
      // CommonJS packages inside the bundle (ethers' deps, express) call require() and use __filename
      banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    };
    await build({ ...common, entryPoints: ['bin/overclock-mcp.js'], outExtension: { '.js': '.js' } });
    // keep the file name the worker URL in src/stream-trace.js expects
    await build({ ...common, entryPoints: ['src/stream-trace.js'] });
    mkdirSync('dist', { recursive: true });
    writeFileSync(stamp, fingerprint() + '\n');
    console.log('bundled dist/overclock-mcp.js, dist/stream-trace.js');
  }
}
