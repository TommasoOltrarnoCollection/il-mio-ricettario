// Inspect the exact offline package used by the manual Pages release.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = new Set(['CNAME', 'assets', 'index.html', 'manifest.webmanifest', 'sw.js']);
assert.deepEqual(new Set(await readdir('dist')), root);
assert.equal(await readFile('dist/CNAME', 'utf8'), await readFile('CNAME', 'utf8'));

const assets = await readdir('dist/assets', {recursive:true, withFileTypes:true});
for (const entry of assets) {
  if (entry.isDirectory()) continue;
  const path = join(entry.parentPath, entry.name);
  assert.doesNotMatch(path, /\.(?:webp)$/i, 'Illustrative demonstration photos must not ship to Pages');
  assert.match(path, /\.(?:js|css|svg|png|webp|ttf|txt)$/);
  if (!/\.(?:js|css|svg|txt)$/.test(path)) continue;
  const source = await readFile(path, 'utf8');
  assert.doesNotMatch(source, /F6_PRIVATE_CANARY|sb_secret_[\w-]+|-----BEGIN [\w ]*PRIVATE KEY-----/);
  if (/\.js$/.test(path)) assert.doesNotMatch(source, /Fotografia reale illustrativa|The ragù simmers until the tomato clings/, 'Illustrative demonstration recipes must not ship to Pages');
}
const worker = await readFile('dist/sw.js', 'utf8');
assert.doesNotMatch(worker, /__BUILD_ID__|\.nojekyll|["']CNAME["']/);
console.log('Pages package, host files and client credential boundary verified.');
