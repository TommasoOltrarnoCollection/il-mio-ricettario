// Rehearse a previous PWA release and the return to pre-PWA hosting on loopback.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { chromium } from 'playwright';

const candidate = await readFile('dist/sw.js', 'utf8');
const previous = candidate.replace(/(const name = namespace \+ ')[a-f0-9]{20}'/, "$1previous-fixture'");
assert.notEqual(previous, candidate);
const retirement = await readFile('tools/retire-pages-worker.js');
const workers = {candidate, previous, legacy:retirement};
const scope = '/ricettario/';
let release = 'previous';
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  res.setHeader('Cache-Control', 'no-store');
  if (path === scope + 'sw.js') {
    res.setHeader('Content-Type', 'text/javascript');
    res.end(workers[release]);
  } else if (['/', scope, scope + 'index.html'].includes(path)) {
    res.setHeader('Content-Type', 'text/html');
    res.end('<title>' + release + '</title>');
  } else if (path.startsWith(scope)) {
    try {
      if (path.endsWith('.html')) res.setHeader('Content-Type', 'text/html');
      res.end(await readFile('dist/' + path.slice(scope.length)));
    }
    catch { res.writeHead(404).end(); }
  } else res.writeHead(404).end();
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  browser = await chromium.launch();
  const context = await browser.newContext();
  const operator = await context.newPage(); // Outside the PWA scope, survives every change.
  const origin = 'http://127.0.0.1:' + server.address().port;
  await operator.goto(origin);
  async function waitForShell(marker) {
    await operator.waitForFunction(async ({scope, marker}) => {
      const prefix = 'brace:' + location.origin + scope + ':';
      const shells = (await caches.keys()).filter(key => key.startsWith(prefix));
      if (shells.length !== 1) return false;
      const response = await (await caches.open(shells[0])).match(scope + 'index.html');
      return await response?.text() === '<title>' + marker + '</title>';
    }, {scope, marker});
  }
  await operator.evaluate(path => navigator.serviceWorker.register(path).then(() => true), scope + 'sw.js');
  const update = () => operator.evaluate(async path => {
    await (await navigator.serviceWorker.getRegistration(path)).update();
  }, scope);
  await waitForShell(release);
  let page = await context.newPage();
  await page.goto(origin + scope);
  for (const target of ['candidate', 'previous']) {
    const active = release;
    release = target;
    await update();
    await operator.waitForFunction(async path => !!(await navigator.serviceWorker.getRegistration(path))?.waiting, scope);
    assert.equal(await page.title(), active);
    await page.close();
    await waitForShell(release);
    page = await context.newPage();
    await page.goto(origin + scope);
    assert.equal(await page.title(), release);
  }
  await page.evaluate(async () => {
    await caches.open('ricettario.public-photos.v1');
    await caches.open('unrelated-app');
    localStorage.setItem('ricettario.language.v1', 'en');
  });
  release = 'legacy';
  await update();
  await operator.waitForFunction(async path => !(await navigator.serviceWorker.getRegistration(path)), scope);
  await page.reload();
  assert.equal(await page.title(), 'legacy');
  assert.deepEqual(await page.evaluate(() => caches.keys()), ['unrelated-app']);
  assert.equal(await page.evaluate(() => localStorage.getItem('ricettario.language.v1')), 'en');
  console.log('Verified PWA upgrade, rollback to the cached release and return to the pre-PWA site.');
} finally {
  await browser?.close();
  server.close();
}
