import { expect, test } from '@playwright/test';

test('OAuth consent renders the login document only at the top level', async ({page}) => {
  await page.goto('mcp-consent.html');
  await expect(page.getByRole('heading', {name: 'Autorizza il collegamento'})).toBeVisible();
  await expect(page.locator('#login')).toBeAttached();

  await page.evaluate(() => new Promise<void>((resolve) => {
    const frame = document.createElement('iframe');
    frame.title = 'Embedded consent';
    frame.addEventListener('load', () => resolve(), {once: true});
    frame.src = 'mcp-consent.html?authorization_id=framed-fixture';
    document.body.append(frame);
  }));
  const embedded = page.frameLocator('iframe[title="Embedded consent"]');
  await expect(embedded.locator('template#oauth-consent')).toHaveCount(1);
  await expect(embedded.locator('#login, #consent')).toHaveCount(0);
});
