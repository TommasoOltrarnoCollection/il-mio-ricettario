import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const routes = ['home', 'archive', 'categories', 'search', 'recipe/pasta', 'kitchen/pasta/1', 'favorites', 'timers', 'privacy'];

for (const language of ['it', 'en']) {
  test(`WCAG A/AA and responsive layouts (${language})`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.addInitScript(value => localStorage.setItem('ricettario.language.v1', value), language);
    await page.goto('./');
    for (const route of routes) {
      await page.goto(`./#${route}`);
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), route).toBe(true);
      const result = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
      expect(result.violations.map(v => ({rule:v.id, targets:v.nodes.map(n => n.target)})), route).toEqual([]);
    }
  });
}

test('production worker retains recipes, search, checklists and photos after an offline reload', async ({page, context}) => {
  await page.goto('./');
  await page.getByRole('button', {name:'App e uso offline'}).click();
  await page.getByRole('button', {name:'Rendi disponibile offline'}).click();
  await expect(page.getByRole('dialog').getByRole('status').first()).toHaveText('Catalogo disponibile offline');
  await page.getByRole('button', {name:'Chiudi',exact:true}).click();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await page.goto('./#recipe/pasta');
  await page.locator('.recipe-actions').getByRole('button', {name:/Salva nei preferiti/}).click();
  const ingredient = page.getByRole('checkbox').first();
  await ingredient.check();
  // The status confirms the catalogue; photos are cached afterwards. Wait for the displayed photo before going offline.
  await expect.poll(() => page.locator('.recipe-photo img').evaluate(async (el: HTMLImageElement) => {
    const url = new URL(el.currentSrc || el.src); url.search = ''; url.hash = '';
    return !!(await caches.match(url.href));
  }), {timeout: 30_000}).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', {name:'Tagliatelle al ragù', exact:true})).toBeVisible();
  await expect(page.getByRole('checkbox').first()).toBeChecked();
  await expect(page.locator('.recipe-actions').getByRole('button', {name:/Rimuovi dai preferiti/})).toBeVisible();
  await expect.poll(() => page.locator('.recipe-photo img').evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  await page.goto('./#search/coffee');
  await expect(page.getByRole('heading', {name:'Tiramisù', exact:true})).toBeVisible();
  await page.goto('./#kitchen/bread/1');
  await expect(page.getByRole('heading', {name:'Schiacciata al rosmarino',exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('progressbar')).toBeVisible();
});

test('install manifest, icons and platform guidance work beneath a project path', async ({page, request, browserName}) => {
  await page.goto('./');
  const manifestUrl = await page.locator('link[rel=manifest]').evaluate((el: HTMLLinkElement) => el.href);
  const response = await request.get(manifestUrl);
  expect(response.ok()).toBe(true);
  const manifest = await response.json();
  expect(manifest.display).toBe('standalone');
  expect(new URL(manifest.scope,manifestUrl).pathname).toBe('/ricettario/');
  expect(new URL(manifest.start_url,manifestUrl).pathname).toBe('/ricettario/');
  for(const icon of manifest.icons) {
    const res = await request.get(new URL(icon.src,manifestUrl).href);
    expect(res.headers()['content-type']).toMatch(/image\/png/);
    const png=await res.body();
    expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(icon.sizes);
  }
  await page.getByRole('button', {name:'App e uso offline'}).click();
  await expect(page.getByRole('dialog').getByRole('heading',{name:'Installazione'})).toBeVisible();
  if(browserName === 'webkit') await expect(page.getByText(/Aggiungi alla schermata Home/)).toBeVisible();

  await page.getByRole('button',{name:'Chiudi',exact:true}).click();
  await expect(page.getByRole('button',{name:'App e uso offline'})).toBeFocused();
});
