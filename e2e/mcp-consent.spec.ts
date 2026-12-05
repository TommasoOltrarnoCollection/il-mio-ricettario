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

test.describe('OAuth password recovery', () => {
  const project = process.env.VITE_SUPABASE_URL?.replace(/\/$/, '');
  test.skip(!project, 'This flow needs a build with a synthetic public Auth configuration.');

  test('sends an S256 challenge, accepts the email link in a new tab and changes the password', async ({ context, page, baseURL }, testInfo) => {
    let verifier = '';
    let passwordUpdated = false;
    let signedOut = false;
    await context.route(`${project}/auth/v1/**`, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/auth/v1/recover') {
        expect(request.method()).toBe('POST');
        expect(url.searchParams.get('redirect_to')).toBe(new URL('mcp-consent.html', baseURL).href);
        const data = request.postDataJSON();
        expect(data).toMatchObject({ email: 'account@example.test', code_challenge_method: 's256' });
        expect(data.code_challenge).toMatch(/^[a-zA-Z0-9_-]{43}$/);
        verifier = await page.evaluate((host) => JSON.parse(localStorage.getItem(`ricettario:password-recovery:${host}`)!).verifier, project);
        const { createHash } = await import('node:crypto');
        expect(data.code_challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
        await route.fulfill({ json: {} });
      } else if (url.pathname === '/auth/v1/token') {
        expect(url.searchParams.get('grant_type')).toBe('pkce');
        expect(request.postDataJSON()).toEqual({ auth_code: 'recovery-code', code_verifier: verifier });
        await route.fulfill({ json: { access_token: 'fixture-recovery-bearer', refresh_token: 'fixture-refresh' } });
      } else if (url.pathname === '/auth/v1/user') {
        expect(request.method()).toBe('PUT');
        expect(request.headers().authorization).toBe('Bearer fixture-recovery-bearer');
        expect(request.postDataJSON()).toEqual({ password: 'a-password-for-a-test' });
        passwordUpdated = true;
        await route.fulfill({ json: {} });
      } else if (url.pathname === '/auth/v1/logout') {
        expect(url.searchParams.get('scope')).toBe('local');
        signedOut = true;
        await route.fulfill({ status: 204 });
      } else {
        throw new Error(`Unexpected Auth request: ${url.pathname}`);
      }
    });
    await page.goto('mcp-consent.html?authorization_id=fixture-claude');
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
    if (process.env.BRACE_CAPTURE_AUTH) await page.screenshot({path: testInfo.outputPath('login.png'), fullPage: true});
    await page.getByRole('textbox', { name: 'Email' }).fill('account@example.test');
    await page.getByRole('button', { name: 'Password dimenticata?' }).click();
    await expect(page.getByRole('textbox', { name: 'Email' })).toHaveValue('account@example.test');
    await page.getByRole('button', { name: 'Invia il link di recupero' }).click();
    await expect(page.getByRole('status')).toContainText('Se l’indirizzo è abilitato');
    const recovered = await context.newPage();
    await recovered.goto('mcp-consent.html?code=recovery-code');
    await expect(recovered.getByRole('heading', { name: 'Scegli una nuova password' })).toBeVisible();
    await expect(recovered).toHaveURL(new URL('mcp-consent.html', baseURL).href);
    await expect(recovered.getByLabel('Nuova password', { exact: true })).toBeFocused();
    expect(await recovered.evaluate(() => JSON.stringify(localStorage))).not.toContain('fixture-recovery-bearer');
    await recovered.getByLabel('Nuova password', { exact: true }).fill('a-password-for-a-test');
    await recovered.getByLabel('Conferma la nuova password').fill('does-not-match');
    await recovered.getByRole('button', { name: 'Salva la nuova password' }).click();
    await expect(recovered.getByRole('status')).toContainText('devono coincidere');
    expect(passwordUpdated).toBe(false);
    await recovered.getByLabel('Conferma la nuova password').fill('a-password-for-a-test');
    await recovered.getByRole('button', { name: 'Salva la nuova password' }).click();
    await expect(recovered.getByRole('heading', { name: 'Password aggiornata' })).toBeVisible();
    await expect.poll(() => signedOut).toBe(true);
    expect(passwordUpdated).toBe(true);
  });

  test('keeps the existing login and Claude consent flow available', async ({ context, page }) => {
    const callback = 'https://claude.ai/api/mcp/auth_callback';
    await context.route(`${project}/**`, async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      switch (path) {
        case '/auth/v1/token':
          expect(request.postDataJSON()).toEqual({ email: 'account@example.test', password: 'a-fixture-password' });
          await route.fulfill({ json: { access_token: 'fixture-login-bearer', user: { email_confirmed_at: 'fixture' } } });
          break;
        case '/rest/v1/rpc/mcp_consent_clients':
          expect(request.headers().authorization).toBe('Bearer fixture-login-bearer');
          await route.fulfill({ json: { 'fixture-client': 'antonino' } });
          break;
        case '/auth/v1/oauth/authorizations/fixture-claude':
          await route.fulfill({ json: { client: { id: 'fixture-client' }, redirect_uri: callback } });
          break;
        case '/auth/v1/oauth/authorizations/fixture-claude/consent':
          expect(request.postDataJSON()).toEqual({ action: 'approve' });
          await route.fulfill({ json: { redirect_url: `${callback}?code=fixture-code` } });
          break;
        default:
          throw new Error(`Unexpected Auth request: ${path}`);
      }
    });
    await page.route(`${callback}**`, async (route) => route.fulfill({ body: 'Collegamento completato' }));
    await page.goto('mcp-consent.html?authorization_id=fixture-claude');
    await page.getByRole('textbox', { name: 'Email' }).fill('account@example.test');
    await page.getByLabel('Password', { exact: true }).fill('a-fixture-password');
    await page.getByRole('button', { name: 'Accedi al Ricettario' }).click();
    await expect(page.getByRole('heading', { name: 'Antonino MCP' })).toBeVisible();
    await page.getByRole('button', { name: 'Autorizza', exact: true }).click();
    await expect(page).toHaveURL(`${callback}?code=fixture-code`);
  });

  test('discards an unbound code and token fragment without an Auth request', async ({ page, baseURL }) => {
    let requests = 0;
    await page.route(`${project}/auth/v1/**`, async (route) => {
      requests++;
      await route.abort();
    });
    await page.goto('mcp-consent.html?code=unbound#access_token=unknown');
    await expect(page.getByRole('status')).toContainText('richiedine uno nuovo');
    await expect(page).toHaveURL(new URL('mcp-consent.html', baseURL).href);
    await expect(page.getByLabel('Nuova password', { exact: true })).toBeHidden();
    expect(requests).toBe(0);
  });
});
