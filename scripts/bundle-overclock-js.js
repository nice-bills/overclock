// Build the publishable overclock-js: the library imports the repository's src/ modules, so `npm pack` and
// `npm publish` (prepack) bundle them into packages/overclock-js/dist/ and copy the compiled contract ABIs to
// packages/overclock-js/build/. ethers stays a peer dependency; everything else is inside the bundle.
//
//   node scripts/bundle-overclock-js.js [--out packages/overclock-js]
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const i = process.argv.indexOf('--out');
const root = fileURLToPath(new URL('..', import.meta.url));
const out = resolve(i > 0 ? process.argv[i + 1] : join(root, 'packages/overclock-js')); // from where it is run; the repository is found from this file
process.chdir(root);
if (!existsSync('build/Overclock.json')) { console.error('build/ is missing: run `npm run build` first'); process.exit(1); }
const common = {
  absWorkingDir: root, bundle: true, platform: 'node', format: 'esm', target: 'node20', outdir: join(out, 'dist'), logLevel: 'warning', legalComments: 'none',
  external: ['ethers'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
};
await build({ ...common, entryPoints: ['packages/overclock-js/src/index.js'] });
// src/stream-trace.js starts its worker threads from a file of the same name next to the bundle
await build({ ...common, entryPoints: ['src/stream-trace.js'] });
mkdirSync(join(out, 'build'), { recursive: true });
cpSync('build', join(out, 'build'), { recursive: true });
copyFileSync('LICENSE', join(out, 'LICENSE'));
console.error(`bundled ${join(out, 'dist/index.js')} and copied build/ and LICENSE`);
