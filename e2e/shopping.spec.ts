import { expect, test } from '@playwright/test';

test('copies the current ingredients with the device fallback when clipboard access fails', async ({page}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {writeText: async () => { throw new DOMException('Denied', 'NotAllowedError'); }},
    });
  });
  await page.goto('./#recipe/bread');
  await expect(page.getByRole('heading', {name: 'Ingredienti', exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Aumenta porzioni'}).click();
  await page.getByRole('button', {name: 'Copia ingredienti'}).click();
  const dialog = page.getByRole('dialog', {name: 'Copia ingredienti'});
  await expect(dialog.getByRole('textbox')).toHaveValue(/625 g/);
  await expect(dialog.getByRole('textbox')).toBeFocused();
  await dialog.getByRole('button', {name: 'Chiudi'}).click();
  await expect(page.getByRole('button', {name: 'Copia ingredienti'})).toBeFocused();
  await expect(page.getByRole('link', {name: /Bring!/})).toHaveCount(0);
});
