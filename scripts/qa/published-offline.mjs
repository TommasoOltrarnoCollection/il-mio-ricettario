// Run with node scripts/qa/published-offline.mjs after installing the project's Chromium.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium, devices, expect, webkit } from '@playwright/test';
import { build, preview } from 'vite';
import approvedManifest from '../../src/data/approved-photos.json' with { type: 'json' };

const root = fileURLToPath(new URL('../../', import.meta.url));
const stackURL = process.env.BRACE_LOCAL_API;
if (stackURL && !/^http:\/\/127\.0\.0\.1:\d+$/.test(stackURL)) throw new Error('Expected a loopback test stack');
const key = stackURL ? process.env.BRACE_LOCAL_PUBLIC_KEY : 'sb_publishable_test_fixture';
const id = '11111111-2222-4333-8444-555555555555';
const recipe = {
  id, slug: 'schiacciata-al-rosmarino', status: 'published', category: 'pane-schiacciata', created_at: '2026-01-01',
  base_yield: 4, yield_unit: 'porzioni', revision: 1, difficulty: 2,
  portions_raw: '4', info_raw: '|Tempo totale|45 min|', nutrition_raw: '',
  recipe_texts: [
    {locale: 'it', translation_state: 'original', title: 'Schiacciata al rosmarino', description: '',
      sections: [{heading: 'INGREDIENTI', level: 2, raw: '## INGREDIENTI\nFarina – 350 g\nSi può usare la semola.'},
        {heading: 'PROCEDIMENTO', level: 2, raw: '## PROCEDIMENTO\nImpasta la farina.'}]},
    {locale: 'en', translation_state: 'reviewed', title: 'Rosemary focaccia', description: '',
      sections: [], translated_markdown: '## Ingredients\nFlour — 350 g\nSemolina can also be used.\n## Method\nKnead the flour.'},
  ],
  recipe_ingredients: [{ordinal: 0, group_it: 'Impasto', group_en: 'Dough',
    text_it: 'Farina – 350 g', text_en: 'Flour — 350 g', quantity: 350, unit: 'g', scalable: true}],
  recipe_links: [
    {ordinal: 0, target_recipe_id: '22222222-2222-4333-8444-555555555555', target_title_it: 'Salsa di prova'},
    {ordinal: 1, target_recipe_id: null, target_title_it: 'Impasto citato'},
  ],
  recipe_photos: [{ordinal: 0, object_path: 'fixtures/pane.png', provenance: 'real',
    alt_it: 'Pane sul tagliere', alt_en: 'Bread on a board'},
    {ordinal: 1, object_path: 'fixtures/passo.png', provenance: 'generated', alt_it: 'Impasto steso', alt_en: 'Rolled dough'}],
};

const companion = {
  ...recipe, id: '22222222-2222-4333-8444-555555555555', slug: 'salsa-di-prova', created_at: '2026-01-02', recipe_photos: [], recipe_links: [],
  recipe_texts: recipe.recipe_texts.map(text => ({...text, title: text.locale === 'it' ? 'Salsa di prova' : 'Test sauce'})),
};
const approved = {
  ...recipe, id: '33333333-2222-4333-8444-555555555555', slug: 'carbonara', created_at: '2026-01-03', recipe_photos: [], recipe_links: [],
  recipe_texts: recipe.recipe_texts.map(text => ({...text, title: 'Carbonara'})),
};

const editorialFolder = '61234567-aaaa-4aaa-8aaa-aaaaaaaaaaaa/editorial-' + 'a'.repeat(64);
const editorial = {
  ...recipe, id:'99999999-9999-4999-8999-999999999999', slug:'gnocchi-dinamici', category:'primi',
  created_at:'2026-02-01', recipe_links: [],
  recipe_texts: recipe.recipe_texts.map(text => ({...text, title:text.locale === 'it' ? 'Gnocchi dinamici' : 'Dynamic gnocchi'})),
  recipe_photos: ['full','thumb'].map((kind,ordinal) => ({ordinal,
    object_path:editorialFolder + '/' + kind + '.webp',alt_it:'Gnocchi al piatto',alt_en:'Plated gnocchi'})),
};
const variantFixture = 'public/assets/approved/carbonara-' + approvedManifest.carbonara.sourceSha256.slice(0,8);
const fullBytes = await readFile(join(root,variantFixture + '.webp'));
const thumbBytes = await readFile(join(root,variantFixture + '-thumb.webp'));

const work = await mkdtemp(join(tmpdir(), 'brace-published-'));
const dist = join(work, 'dist');
const seen = [];
let editorialMode = false;
let catalogMode = 'published';
let editorialFull = 'hold';
let pendingFull;
function respondFull() {
  const response = pendingFull;
  pendingFull = undefined;
  if (editorialFull === 'failed') response.writeHead(503).end();
  else response.writeHead(200,{'Content-Type':'image/webp'})
    .end(editorialFull === 'truncated' ? fullBytes.subarray(0, 100) : fullBytes);
}
const api = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'apikey');
  res.setHeader('Access-Control-Allow-Methods', 'GET');
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return;
  }
  seen.push({method: req.method, path: url.pathname, key: req.headers.apikey});
  if (req.method !== 'GET' || req.headers.apikey !== key) {
    res.writeHead(403).end();
  } else if (url.pathname === '/rest/v1/recipes' && url.searchParams.get('status') === 'eq.published') {
    if (catalogMode === 'denied') {
      res.writeHead(403).end();
      return;
    }
    res.writeHead(200, {'Content-Type': 'application/json'})
      .end(JSON.stringify(catalogMode === 'empty' || url.searchParams.has('id') ? [] : [recipe, companion, approved, ...(editorialMode ? [editorial] : [])]));
  } else if (editorialMode && url.pathname === '/storage/v1/object/authenticated/recipe-photos/' + editorialFolder + '/full.webp') {
    pendingFull = res;
    if (editorialFull !== 'hold') respondFull();
  } else if (editorialMode && url.pathname === '/storage/v1/object/authenticated/recipe-photos/' + editorialFolder + '/thumb.webp') {
    res.writeHead(200,{'Content-Type':'image/webp'}).end(thumbBytes);
  } else {
    res.writeHead(404).end();
  }
});

let app, browser;
try {
  if (!stackURL) {
    api.listen(0, '127.0.0.1');
    await once(api, 'listening');
  }
  const apiURL = stackURL || 'http://127.0.0.1:' + api.address().port;
  process.env.VITE_SUPABASE_URL = apiURL;
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = key;
  await build({root, envDir: false, build: {outDir: dist, emptyOutDir: true}, logLevel: 'warn'});
  await mkdir(join(work, 'scripts'));
  await copyFile(join(root, 'scripts/worker-template.js'), join(work, 'scripts/worker-template.js'));
  await promisify(execFile)(process.execPath, [join(root, 'scripts/build-worker.mjs')], {cwd: work});

  app = await preview({root, configFile: false, build: {outDir: dist}, logLevel: 'warn',
    preview: {host: '127.0.0.1', port: 0, strictPort: true}});
  const appURL = 'http://127.0.0.1:' + app.httpServer.address().port;
  const mobile = process.env.BRACE_QA_BROWSER === 'webkit';
  browser = mobile ? await webkit.launch() : await chromium.launch({channel: process.env.PLAYWRIGHT_CHROME_CHANNEL});
  const device = process.env.BRACE_QA_DEVICE || (mobile ? 'iPhone 13' : 'Desktop Chrome');
  const {defaultBrowserType, ...profile} = devices[device];
  assert.ok(defaultBrowserType, 'Known Playwright device');
  const context = await browser.newContext(profile);
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(90_000);
  const brace = expect.configure({timeout: 60_000});
  const heading = page.getByRole('heading', {level: 1});
  async function checkApprovedPhoto() {
    const image = page.locator('.recipe-hero img[src*="/assets/approved/carbonara-"]');
    await brace(image).toBeVisible();
    await image.evaluate(element => element.decode());
    assert.ok(await image.evaluate(element => element.naturalWidth > 0));
    await brace(image).toHaveAttribute('srcset', /carbonara-.*-thumb\.webp 480w/);
    await brace(page.locator('.recipe-hero figcaption')).toHaveCount(0);
  }
  async function checkUnapprovedPhoto() {
    // Both fixture recipes contain uploaded Storage rows. The release manifest does not approve them.
    await brace(page.locator('.recipe-hero img')).toHaveCount(0);
  }

  const target = stackURL ? 'local-antonino-test' : id;
  const title = stackURL ? 'Prova locale' : 'Schiacciata al rosmarino';
  const publicRequests = [];
  const requestedOrigins = new Set();
  page.on('request', request => {
    requestedOrigins.add(new URL(request.url()).origin);
    if (new URL(request.url()).origin === apiURL) publicRequests.push(request);
  });
  await page.goto(appURL + '/#recipe/' + target, {waitUntil: 'domcontentloaded'});
  assert.deepEqual(await context.cookies(), []);
  await brace(heading).toHaveText(title);
  await brace(page.getByText(stackURL ? '1 pz' : '350 g', {exact: true})).toBeVisible();
  await checkUnapprovedPhoto();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, {timeout: 60_000});
  if (!stackURL) {
    assert.ok(!seen.some(request => request.path.startsWith('/storage/v1/object/')));
    await brace(page.getByText('Si può usare la semola.', {exact: true})).toBeVisible();
    await brace(page.getByText('Impasto citato', {exact: true})).toHaveAttribute('lang', 'it');
    await brace(page.getByText('Impasto citato', {exact: true}).locator('xpath=ancestor::a')).toHaveCount(0);
    const linked = page.getByRole('link', {name:/Salsa di prova/});
    await brace(linked).toHaveAttribute('href', '#recipe/salsa-di-prova');
    await linked.click();
    await brace(heading).toHaveText('Salsa di prova');
    await page.goBack();
    await brace(heading).toHaveText(title);
    await checkUnapprovedPhoto();
    await page.goto(appURL + '/#recipe/' + approved.id);
    await brace(heading).toHaveText('Carbonara');
    await checkApprovedPhoto();
    await page.goto(appURL + '/#recipe/' + target);
    await brace(heading).toHaveText(title);
  }
  assert.ok(publicRequests.some(request => new URL(request.url()).pathname === '/rest/v1/recipes'));
  assert.ok(!publicRequests.some(request => new URL(request.url()).pathname.startsWith('/storage/v1/object/')));
  for (const request of publicRequests) {
    assert.equal(request.method(), 'GET');
    assert.equal((await request.allHeaders()).apikey, key);
  }
  if (stackURL) {
    // PR #2's fixture saves this recipe as a draft through its authoring RPC.
    await page.goto(appURL + '/#recipe/local-imported-source');
    await brace(heading).toHaveText('Pagina non trovata');
    await page.goto(appURL + '/#recipe/' + target);
    await checkUnapprovedPhoto();
  }

  await page.getByRole('button', {name:'App e uso offline'}).click();
  await page.getByRole('button', {name:'Rendi disponibile offline'}).click();
  const offlineStatus = page.getByRole('dialog').getByRole('status').first();
  await brace(offlineStatus).toHaveText('Catalogo disponibile offline');
  await page.waitForFunction(async version => {
    const cache = await caches.open('ricettario.approved-photos.v1');
    const base = `./assets/approved/carbonara-${version}`;
    return !!(await cache.match(new URL(`${base}.webp`, location.href))) &&
      !!(await cache.match(new URL(`${base}-thumb.webp`, location.href)));
  }, approvedManifest.carbonara.sourceSha256.slice(0, 8));
  await page.getByRole('button', {name:'Chiudi', exact:true}).click();

  await context.setOffline(true);
  await page.reload({waitUntil: 'domcontentloaded'});
  await brace(heading).toHaveText(title);
  await brace(page.getByText('Stai consultando la copia salvata sul dispositivo.')).toBeVisible();
  await checkUnapprovedPhoto();
  await page.getByRole('button', {name: 'Switch to English'}).click();
  await brace(heading).toHaveText(stackURL ? 'Local test' : 'Rosemary focaccia');
  if (!stackURL) {
    await brace(page.getByText('Semolina can also be used.', {exact:true})).toBeVisible();
    await page.goto(appURL + '/#recipe/' + approved.id);
    await brace(heading).toHaveText('Carbonara');
    await checkApprovedPhoto();
    await page.goto(appURL + '/#recipe/' + target);
    await brace(heading).toHaveText('Rosemary focaccia');
  }
  await page.getByRole('link', {name: 'Kitchen mode'}).click();
  await brace(page.getByText(stackURL ? 'Slice and serve the tomato.' : 'Knead the flour.', {exact: true})).toBeVisible();
  if (!stackURL) {
    catalogMode = 'denied';
    await context.setOffline(false);
    await brace(heading).toHaveText('Collection unavailable');
    await context.setOffline(true);
    await page.reload({waitUntil: 'domcontentloaded'});
    await brace(heading).toHaveText('Collection unavailable');
    catalogMode = 'empty';
    await context.setOffline(false);
    await page.goto(appURL + '/#home');
    await brace(page.getByText('No recipes have been published.')).toBeVisible();
    catalogMode = 'denied';
    await page.reload();
    await brace(heading).toHaveText('Collection unavailable');
    catalogMode = 'published';
    await page.getByRole('button', {name: 'Retry'}).click();
    await brace(heading).toHaveText('Rosemary focaccia');
    await checkUnapprovedPhoto();
  }
  if (!stackURL) {
    // Simulate a publication added after the initial catalog and service worker were loaded.
    editorialMode = true;
    await page.goto(appURL + '/#home');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await brace(page.getByRole('link',{name:/Dynamic gnocchi/})).toBeVisible();
    await page.getByRole('button', {name:'App and offline use'}).click();
    await expect.poll(() => !!pendingFull).toBe(true);
    await brace(offlineStatus).toHaveText('Downloading photos');
    editorialFull = 'failed';
    respondFull();
    await brace(offlineStatus).toHaveText('Offline catalogue with some photos missing');
    const retryPhotos = page.getByRole('button',{name:'Retry downloading photos'});
    editorialFull = 'truncated';
    await retryPhotos.click();
    await brace(offlineStatus).toHaveText('Offline catalogue with some photos missing');
    editorialFull = 'complete';
    await retryPhotos.click();
    await brace(offlineStatus).toHaveText('Catalogue available offline');
    await page.getByRole('button', {name:'Close', exact:true}).click();
    await page.goto(appURL + '/#archive/primi');
    await brace(page.getByRole('link',{name:/Dynamic gnocchi/})).toBeVisible();
    await page.goto(appURL + '/#search');
    await page.getByRole('searchbox').fill('gnocchi');
    await brace(page.locator('.card-title')).toHaveText('Dynamic gnocchi');
    await page.goto(appURL + '/#recipe/' + editorial.slug);
    await brace(heading).toHaveText('Dynamic gnocchi');
    const editorialImage = page.locator('.recipe-hero img').and(page.getByRole('img',{name:'Plated gnocchi'}));
    await brace(editorialImage).toBeVisible();
    await editorialImage.evaluate(image => image.decode());
    await page.waitForFunction(folder => {
      return caches.open('ricettario.public-photos.v1').then(async cache =>
        (await cache.keys()).filter(key => key.url.includes(folder)).length === 2);
    },editorialFolder);
    await context.setOffline(true);
    await page.reload({waitUntil:'domcontentloaded'});
    await brace(heading).toHaveText('Dynamic gnocchi');
    await brace(editorialImage).toBeVisible();
    await editorialImage.evaluate(image => image.decode());
    assert.ok(seen.some(request => request.path.endsWith(editorialFolder + '/thumb.webp')));
    assert.ok(seen.some(request => request.path.endsWith(editorialFolder + '/full.webp')));
  }
  await context.setOffline(true);
  await page.goto(appURL + '/#privacy');
  await brace(page.getByRole('heading', {name:'Privacy and cookies'})).toBeVisible();
  await brace(page.getByRole('link', {name:'info@oltrarnocollection.it'})).toBeVisible();
  assert.deepEqual(await context.cookies(), []);
  assert.deepEqual([...requestedOrigins].sort(), [...new Set([new URL(appURL).origin, apiURL])].sort());
  console.log(`Passed (${stackURL ? 'local Supabase' : 'HTTP fixture'}, ${device + (mobile ? ' WebKit' : ' Chromium')}): anonymous catalog, approved-photo gate, offline deep link and English kitchen.`);

} finally {
  pendingFull?.destroy();
  await browser?.close();
  await app?.close();
  if (api.listening) await new Promise(resolve => api.close(resolve));
  await rm(work, {recursive: true, force: true});
}
