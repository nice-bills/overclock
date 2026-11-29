// overclock-js is publish-ready: `npm pack` (its prepack bundles the repository's src/ into dist/) gives a
// tarball with no stray files that installs next to ethers and works without the repository.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('npm pack gives a clean overclock-js tarball that imports and runs outside the repository', () => {
  const dir = mkdtempSync(join(tmpdir(), 'overclock-js-'));
  try {
    const pkgDir = resolve('packages/overclock-js');
    const meta = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', dir], { cwd: pkgDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))[0];
    const files = meta.files.map((f) => f.path);
    assert.ok(files.includes('dist/index.js') && files.includes('README.md') && files.includes('LICENSE') && files.includes('build/Overclock.json'));
    assert.deepEqual(files.filter((f) => !/^(dist\/|build\/|README\.md$|LICENSE$|package\.json$)/.test(f)), [], 'only dist, build, README, LICENSE, package.json');
    const pj = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
    for (const k of ['name', 'version', 'description', 'license', 'repository', 'homepage', 'bugs', 'keywords', 'engines']) assert.ok(pj[k], `package.json: ${k}`);
    assert.equal(pj.private, undefined);
    // install: unpack under node_modules, ethers beside it (a peer dependency, so the app brings it)
    const app = join(dir, 'app');
    mkdirSync(join(app, 'node_modules'), { recursive: true });
    execFileSync('tar', ['-xzf', join(dir, meta.filename), '-C', app]);
    execFileSync('mv', [join(app, 'package'), join(app, 'node_modules/overclock-js')]);
    symlinkSync(resolve('node_modules/ethers'), join(app, 'node_modules/ethers'));
    writeFileSync(join(app, 'package.json'), '{"type":"module"}');
    writeFileSync(join(app, 'check.mjs'), `
      import { JsonRpcProvider } from 'ethers';
      import * as oc from 'overclock-js';
      const names = ['connect', 'Status', 'NotFinalizedError', 'OVERCLOCK_ABI', 'Operator', 'Challenger', 'artifact', 'traceJob', 'Tree', 'pack', 'unpack'];
      for (const n of names) if (!(n in oc)) throw new Error('missing export ' + n);
      if (!oc.artifact('Overclock').abi.length) throw new Error('no ABI shipped');
      const app = oc.connect({ provider: new JsonRpcProvider('http://127.0.0.1:1', 196, { staticNetwork: true }), overclock: '0x' + '11'.repeat(20) });
      for (const m of ['postJob', 'getJob', 'watchJob', 'finalize', 'getResult', 'runLocally', 'verifyClaim']) if (typeof app[m] !== 'function') throw new Error('missing ' + m);
      console.log('ok');
    `);
    assert.equal(execFileSync(process.execPath, ['check.mjs'], { cwd: app, encoding: 'utf8' }).trim(), 'ok');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
