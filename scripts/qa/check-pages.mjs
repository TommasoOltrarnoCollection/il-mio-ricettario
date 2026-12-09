// Inspect the exact offline package used by the manual Pages release.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

const root = new Set(['CNAME', 'assets', 'index.html', 'mcp-consent.html', 'manifest.webmanifest', 'ricettedaprovare', 'sw.js']);
assert.deepEqual(new Set(await readdir('dist')), root);
assert.equal(await readFile('dist/CNAME', 'utf8'), await readFile('CNAME', 'utf8'));

const assets = await readdir('dist/assets', {recursive:true, withFileTypes:true});
const approved = JSON.parse(await readFile('src/data/approved-photos.json', 'utf8'));
const photos = new Map();
for (const [slug, value] of Object.entries(approved)) {
  assert.match(slug, /^[a-z0-9-]+$/);
  assert.match(value.sourceSha256, /^[a-f0-9]{64}$/);
  assert.equal(value.provenance, 'generated');
  const prefix = `assets/approved/${slug}-${value.sourceSha256.slice(0,8)}`;
  photos.set(`${prefix}.webp`, value.fullSha256);
  photos.set(`${prefix}-thumb.webp`, value.thumbSha256);
}
const seen = new Set();
for (const entry of assets) {
  if (entry.isDirectory()) continue;
  const path = join(entry.parentPath, entry.name);
  const packaged = relative('dist', path).split(sep).join('/');
  if (/\.webp$/i.test(path)) {
    assert.ok(photos.has(packaged), `Unapproved or demonstration photo in Pages: ${packaged}`);
    assert.equal(createHash('sha256').update(await readFile(path)).digest('hex'), photos.get(packaged), `Photo bytes changed: ${packaged}`);
    seen.add(packaged);
  }
  assert.match(path, /\.(?:js|css|svg|png|webp|ttf|txt)$/);
  if (!/\.(?:js|css|svg|txt)$/.test(path)) continue;
  const source = await readFile(path, 'utf8');
  assert.doesNotMatch(source, /F6_PRIVATE_CANARY|sb_secret_[\w-]+|-----BEGIN [\w ]*PRIVATE KEY-----/);
  if (/\.js$/.test(path)) assert.doesNotMatch(source, /Fotografia reale illustrativa|The ragù simmers until the tomato clings/, 'Illustrative demonstration recipes must not ship to Pages');
}
assert.deepEqual(seen, new Set(photos.keys()), 'Approved photo derivatives must all be packaged');
const consent = await readFile('dist/mcp-consent.html', 'utf8');
assert.match(consent, /<meta name="referrer" content="no-referrer">/);
assert.match(consent, /<template id="oauth-consent">[\s\S]*<form id="login" method="post" hidden>[\s\S]*<\/template>/);
assert.match(consent, /Content-Security-Policy" content="base-uri 'none'; form-action 'none'; object-src 'none'"/);
// The private lab: a single page, never indexed, never precached.
assert.deepEqual(await readdir('dist/ricettedaprovare'), ['index.html']);
const lab = await readFile('dist/ricettedaprovare/index.html', 'utf8');
assert.match(lab, /<meta name="robots" content="noindex, nofollow[^"]*">/);
assert.match(lab, /<meta name="referrer" content="no-referrer">/);
assert.match(lab, /Content-Security-Policy" content="base-uri 'none'; form-action 'none'; object-src 'none'"/);
const worker = await readFile('dist/sw.js', 'utf8');
assert.doesNotMatch(worker, /__BUILD_ID__|\.nojekyll|["']CNAME["']|mcp-consent\.html|ricettedaprovare|assets\/lab-/);
console.log('Pages package, host files and client credential boundary verified.');
