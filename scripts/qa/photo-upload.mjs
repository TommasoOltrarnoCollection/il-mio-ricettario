import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve, sep } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { chromium, devices, webkit } from 'playwright';

const dist = resolve('dist');
const mime = {html:'text/html', js:'text/javascript', css:'text/css', wasm:'application/wasm'};
const server = createServer(async (request, response) => {
  const relative = new URL(request.url, 'http://127.0.0.1').pathname.slice(1);
  const target = resolve(dist, relative);
  const type = mime[relative.split('.').at(-1)];
  if (!type || !target.startsWith(dist + sep)) return response.writeHead(404).end();
  try {
    const body = await readFile(target);
    response.writeHead(200, {'Content-Type':type}).end(body);
  } catch {
    response.writeHead(404).end();
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const path = origin + '/mcp-photo-upload.html';
const ticket = 'x'.repeat(160);
const api = 'https://cmcsbartuhsbruzqccfx.supabase.co';
const proof = 'Private GPS data used only in this test';
const frameHost = createServer((_request, response) => {
  response.writeHead(200, {'Content-Type':'text/html'}).end(
    '<iframe title="Test frame" src="' + path + '#ticket=' + ticket + '"></iframe>',
  );
});
frameHost.listen(0, '127.0.0.1');
await once(frameHost, 'listening');

async function verify(engine, mobile) {
  const browser = await engine.launch();
  try {
    const context = await browser.newContext(mobile ? devices['iPhone 15'] : undefined);
    const page = await context.newPage();
    await page.addInitScript(() => {
      const fetch = window.fetch;
      window.fetch = async (input, options) => {
        if (typeof input === 'string' && input.endsWith('/antonino/photo-upload') && options?.body instanceof Blob) {
          window.uploadedPhotoForTest = Array.from(new Uint8Array(await options.body.arrayBuffer()));
        }
        return fetch(input, options);
      };
    });
    await page.route(api + '/auth/v1/**', async route => {
      const login = route.request().url().includes('grant_type=password');
      await route.fulfill({json: login ? {access_token:'fixture-access'} : {}, headers:{'Access-Control-Allow-Origin':origin}});
    });
    let posted = false;
    await page.route(api + '/functions/v1/antonino/photo-upload', async route => {
      const request = route.request();
      assert.equal(request.headers().authorization, 'Bearer fixture-access');
      assert.equal(request.headers()['x-antonino-upload'], ticket);
      if (request.method() === 'POST') {
        assert.equal(request.headers()['content-type'], 'image/webp');
        posted = true;
      }
      await route.fulfill({
        json: request.method() === 'POST' ? {uploaded:true} : {recipe:'Pane di prova',uploaded:false},
        headers:{'Access-Control-Allow-Origin':origin},
      });
    });
    await page.goto(path + '#ticket=' + ticket);
    await page.getByLabel('Email').waitFor();
    assert.equal(page.url(),path);
    await page.getByLabel('Email').fill('fixture@example.com');
    await page.getByLabel('Password').fill('fixture-password');
    await page.getByRole('button',{name:'Accedi al Ricettario'}).click();
    await page.getByRole('heading',{name:'Pane di prova'}).waitFor();
    const accessibility = await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
    assert.deepEqual(accessibility.violations.map(({id}) => id), []);
    const jpeg = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 2400;
      canvas.height = 1200;
      const context = canvas.getContext('2d');
      context.fillStyle = '#d14132';
      context.fillRect(0,0,2400,1200);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    }), 'base64');
    const exif = Buffer.concat([Buffer.from('Exif\0\0II*\0\b\0\0\0\0\0\0\0\0\0'),Buffer.from(proof)]);
    const marker = Buffer.from([255,225,0,exif.length + 2]);
    const taggedPicture = Buffer.concat([jpeg.subarray(0,2),marker,exif,jpeg.subarray(2)]);
    assert.ok(taggedPicture.includes(proof));
    const heic = mobile && process.env.ANTONINO_HEIC_FIXTURE;
    await page.getByLabel('Foto della ricetta').setInputFiles(heic
      ? {name:'foto-iphone.heic',mimeType:'image/heic',buffer:await readFile(heic)}
      : {name:'foto-iphone.jpg',mimeType:'image/jpeg',buffer:taggedPicture});
    await page.getByRole('button',{name:'Carica la foto'}).click();
    await page.getByRole('status').getByText('Foto caricata.',{exact:false}).waitFor();
    assert.ok(posted);
    const sent = Buffer.from(await page.evaluate(() => window.uploadedPhotoForTest));
    assert.ok(sent.length <= 1024 * 1024);
    assert.equal(sent.toString('ascii', 0, 4), 'RIFF');
    assert.equal(sent.toString('ascii', 8, 16), 'WEBPVP8 ');
    assert.equal(sent.readUInt16LE(26) & 0x3fff, 1920);
    assert.equal(sent.readUInt16LE(28) & 0x3fff, 960);
    assert.ok(!sent.includes(proof) && !sent.includes('EXIF'));

    await page.goto('http://127.0.0.1:' + frameHost.address().port);
    const frame = page.frameLocator('iframe[title="Test frame"]');
    await frame.locator('template#photo-upload').waitFor({state:'attached',timeout:8000});
    assert.equal(await frame.locator('form').count(),0);
    console.log(engine.name(), 'upload, WebP dimensions, metadata removal, URL scrubbing and framing passed.');
  } finally {
    await browser.close();
  }
}

try {
  await verify(chromium, false);
  await verify(webkit, true);
} finally {
  frameHost.close();
  server.close();
}
