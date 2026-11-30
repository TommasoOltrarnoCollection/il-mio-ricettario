import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4173/ricettario/';
export default defineConfig({
  testDir: './e2e', outputDir: 'node_modules/.cache/brace-e2e', workers: 1, timeout: 90_000,
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: {command: 'npm run preview -- --base=/ricettario/ --port=4173 --strictPort --bypass-lock', url: baseURL, reuseExistingServer: false},
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, channel: process.env.PLAYWRIGHT_CHROME_CHANNEL } },
    { name: 'iPhone', testIgnore: '**/install.desktop.spec.ts', use: { ...devices['iPhone 15'], browserName:'webkit', viewport:{width:390,height:844} } },
    { name: 'iPad', testIgnore: '**/install.desktop.spec.ts', use: { ...devices['iPad (gen 7)'], browserName:'webkit', viewport:{width:820,height:1180} } },
  ],
});
