import { test, expect, chromium } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('installs and launches Oltrarno Ricette as a standalone application', async ({baseURL}) => {
  const profile = await mkdtemp(join(tmpdir(), 'brace-install-'));
  const url = new URL('./', baseURL).href;
  const context = await chromium.launchPersistentContext(profile, {
    channel: process.env.PLAYWRIGHT_CHROME_CHANNEL || 'chromium', headless: true,
  });
  try {
    const page = context.pages()[0] || await context.newPage();
    await page.goto(url);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await expect(page).toHaveTitle('Oltrarno Ricette');
    const session = await context.newCDPSession(page);
    const parsed = await session.send('Page.getAppManifest');
    expect(parsed.manifest?.id).toBe(url);
    expect(parsed.manifest?.name).toBe('Oltrarno Ricette');
    await expect.poll(async () => (await session.send('Page.getInstallabilityErrors')).installabilityErrors.map(e => e.errorId)).toEqual([]);
    await session.send('PWA.install', {manifestId: url, installUrlOrBundleUrl: url});
    try {
      // CDP installs use the browser's default launch preference. Exercise the standalone window.
      await session.send('PWA.changeAppUserSettings', {manifestId: url, displayMode: 'standalone'});
      await session.send('PWA.launch', {manifestId: url});
      await expect.poll(async () => {
        for (const tab of context.pages()) {
          if (tab.url().startsWith(url) && await tab.evaluate(() => matchMedia('(display-mode: standalone)').matches)) return true;
        }
        return false;
      }).toBe(true);
    } finally {
      await session.send('PWA.uninstall', {manifestId: url});
    }
  } finally {
    await context.close();
    await rm(profile, {recursive: true, force: true});
  }
});
