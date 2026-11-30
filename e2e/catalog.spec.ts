import { expect, test } from '@playwright/test';

test('Brace opens on the featured dish and keeps the recipe accessible in both languages', async ({ page }) => {
  await page.goto('./#kitchen/bread/2');
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
  await page.goto('./#home');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Schiacciata al rosmarino');
  await page.getByRole('link', { name: 'Inizia a cucinare' }).click();
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
  await page.goBack();
  await page.getByRole('button', { name: 'Switch to English' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Rosemary focaccia');
  await page.getByRole('link', { name: 'Read the recipe' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Rosemary focaccia');
  await expect(page).toHaveURL(/#recipe\/bread$/);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

test('the category index and archive combine category, keyword and ordering', async ({ page }) => {
  await page.goto('./#categories');
  await expect(page.locator('.category-card')).toHaveCount(8);
  await page.getByRole('link', { name: 'Pane e schiacciata 1 ricetta' }).click();
  await expect(page).toHaveURL(/#archive\/pane-schiacciata$/);
  const count = page.locator('.results-count');
  await expect(count).toHaveText('1 ricetta');
  await expect(page.locator('.card-title')).toHaveText('Schiacciata al rosmarino');
  const field = page.getByRole('searchbox', { name: 'Cerca nell’archivio' });
  await field.fill('coffee');
  await expect(count).toHaveText('0 ricette');
  const picker = page.getByRole('combobox', { name: 'Categoria', exact: true });
  const usePicker = await picker.isVisible();
  if (usePicker) expect((await picker.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  if (usePicker) await picker.selectOption('');
  else await page.getByRole('link', { name: 'Tutte', exact: true }).click();
  await expect(count).toHaveText('1 ricetta');
  await expect(page.locator('.card-title')).toHaveText('Tiramisù');
  await field.fill('');
  await page.getByLabel('Ordina').selectOption('name');
  await expect(page.locator('.card-title')).toHaveText(['Schiacciata al rosmarino', 'Tagliatelle al ragù', 'Tiramisù']);
  const starter = page.getByRole('link', { name: 'Antipasti', exact: true });
  const categoryControl = usePicker ? picker : starter;
  await categoryControl.focus();
  if (usePicker) await picker.selectOption('antipasti');
  else await starter.press('Enter');
  await expect(page.getByText('Nessuna ricetta in questa categoria.')).toBeVisible();
  await expect(categoryControl).toBeFocused();
});

test('search matches ingredients in both languages, accents and shareable query URLs', async ({ page }) => {
  await page.goto('./#search');
  const search = page.getByRole('searchbox');
  await search.fill('ROSEMARY');
  await expect(page.locator('.card-title')).toHaveText('Schiacciata al rosmarino');
  await page.getByRole('link', { name: 'Cerca', exact: true }).click();
  await expect(search).toHaveValue('');
  await page.getByRole('button', { name: 'Switch to English' }).click();
  await search.fill('caffe');
  await expect(page.locator('.card-title')).toHaveText('Tiramisu');
  await expect(page).toHaveURL(/#search\/caffe$/);
  await page.reload();
  await expect(search).toHaveValue('caffe');
  await expect(page.locator('.results-count')).toHaveText('1 recipe');
  await search.fill('not an ingredient');
  await expect(page.locator('.results-count')).toHaveText('0 recipes');
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(search).toBeFocused();
  await expect(page.locator('.recipe-card')).toHaveCount(3);
});

test('keyboard focus stays in the collection when favorites are removed', async ({ page }) => {
  await page.goto('./#archive');
  await page.getByRole('button', { name: 'Salva nei preferiti · Tagliatelle al ragù' }).click();
  await page.getByRole('button', { name: 'Salva nei preferiti · Tiramisù' }).click();
  await page.getByRole('link', { name: 'Preferiti', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Preferiti', exact: true })).toBeVisible();
  const first = page.getByRole('button', { name: 'Rimuovi dai preferiti · Tagliatelle al ragù' });
  await first.focus();
  await first.press('Enter');
  const last = page.getByRole('button', { name: 'Rimuovi dai preferiti · Tiramisù' });
  await expect(last).toBeFocused();
  await last.press('Enter');
  await expect(page.getByRole('link', { name: 'Esplora l’archivio' })).toBeFocused();
});

test('an unknown category offers a route back to the archive', async ({ page }) => {
  await page.goto('./#archive/categoria-assente');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Categoria non trovata');
  await page.getByRole('button', { name: 'Switch to English' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Category not found');
  await page.getByRole('link', { name: 'All recipes' }).click();
  await expect(page.locator('.results-count')).toHaveText('3 recipes');
});

test('the mobile header, archive controls and bottom navigation reflow at twice the text size', async ({page}) => {
  await page.setViewportSize({width: 320, height: 700});
  await page.goto('./#archive');
  await page.addStyleTag({content: 'html { font-size: 200%; }'});
  await page.getByRole('button', {name: 'Switch to English'}).click();
  await expect(page.getByRole('combobox', {name: 'Category', exact: true})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
  const links = page.getByRole('navigation', {name: 'Main navigation'}).getByRole('link');
  for (const link of await links.all()) {
    const bounds = await link.boundingBox();
    expect(bounds?.width).toBeGreaterThanOrEqual(44);
    expect(bounds?.height).toBeGreaterThanOrEqual(44);
  }
  await page.getByRole('link', {name: 'Home', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Rosemary focaccia'})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
});
