import { expect, test } from '@playwright/test';

// Each Playwright test starts in a fresh browser context with no prior site data.
test('privacy notice and local storage choices in a clean browser', async ({page, context}) => {
  const requestedOrigins: string[] = [];
  page.on('request', request => {
    requestedOrigins.push(new URL(request.url()).origin);
  });
  await page.goto('./#privacy');
  await expect(page.getByRole('heading', {name:'Privacy e cookie'})).toBeVisible();
  expect(await context.cookies()).toEqual([]);
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
  expect(requestedOrigins.filter(origin => origin !== new URL(page.url()).origin)).toEqual([]);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  const before = await page.evaluate(async () => ({keys:Object.keys(localStorage), caches:await caches.keys()}));
  expect(before.keys).toEqual([]);
  expect(before.caches.filter(key => key.includes('public-photos') || key.includes('demo-photos'))).toEqual([]);
  await page.getByRole('link',{name:'Torna al ricettario'}).click();
  await page.getByRole('button',{name:'App e uso offline'}).click();
  await page.getByRole('button',{name:'Rendi disponibile offline'}).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('ricettario.offline.v1'))).toBe('enabled');
  await page.getByRole('button',{name:'Rimuovi catalogo offline'}).click();
  expect(await page.evaluate(() => localStorage.getItem('ricettario.offline.v1'))).toBeNull();
  await page.getByRole('button',{name:'Cancella i dati locali'}).click();
  await expect(page.getByText('Dati locali cancellati. Ricarica la pagina per ripristinare i file essenziali dell’app.')).toBeVisible();
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage))).toEqual([]);
  await expect.poll(() => page.evaluate(() => caches.keys())).toEqual([]);
  expect(await context.cookies()).toEqual([]);
});
