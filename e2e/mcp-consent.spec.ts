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
    let returnUrl!: URL;
    let passwordUpdated = false;
    let signedOut = false;
    await context.route(`${project}/auth/v1/**`, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/auth/v1/recover') {
        expect(request.method()).toBe('POST');
        returnUrl = new URL(url.searchParams.get('redirect_to')!);
        const requestId = returnUrl.searchParams.get('recovery_request');
        expect(requestId).toMatch(/^[a-zA-Z0-9_-]{22}$/);
        const expectedReturn = new URL('mcp-consent.html', baseURL);
        expectedReturn.searchParams.set('recovery_request', requestId!);
        expect(returnUrl.href).toBe(expectedReturn.href);
        const data = request.postDataJSON();
        expect(data).toMatchObject({ email: 'account@example.test', code_challenge_method: 's256' });
        expect(data.code_challenge).toMatch(/^[a-zA-Z0-9_-]{43}$/);
        verifier = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).verifier,
          `ricettario:password-recovery:${project}:${requestId}`);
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
    returnUrl.searchParams.set('code', 'recovery-code');
    await recovered.goto(returnUrl.href);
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

  test('keeps requests from two tabs separate and rejects a changed verifier before asking for a password', async ({ context, page, baseURL }) => {
    const links: URL[] = [];
    const exchanges: unknown[] = [];
    let replyToFirst!: () => void;
    const firstReply = new Promise<void>((resolve) => { replyToFirst = resolve; });
    await context.route(`${project}/auth/v1/**`, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/auth/v1/recover') {
        links.push(new URL(url.searchParams.get('redirect_to')!));
        if (links.length === 1) {
          await firstReply;
          await route.fulfill({ json: {} });
        } else {
          // The server accepted this request, but the browser lost the response.
          await route.abort();
        }
      } else {
        const data = request.postDataJSON();
        exchanges.push(data);
        if (data.auth_code === 'current-code') {
          await route.fulfill({ json: { access_token: 'fixture-recovery-bearer' } });
        } else {
          await route.fulfill({ status: 400, json: { error_code: 'bad_code_verifier' } });
        }
      }
    });
    await page.goto('mcp-consent.html');
    await page.getByRole('button', { name: 'Password dimenticata?' }).click();
    await page.getByRole('textbox', { name: 'Email' }).fill('account@example.test');
    await page.getByRole('button', { name: 'Invia il link di recupero' }).click();
    await expect.poll(() => links.length).toBe(1);
    const other = await context.newPage();
    await other.goto('mcp-consent.html');
    await other.getByRole('button', { name: 'Password dimenticata?' }).click();
    await other.getByRole('textbox', { name: 'Email' }).fill('account@example.test');
    await other.getByRole('button', { name: 'Invia il link di recupero' }).click();
    await expect.poll(() => links.length).toBe(2);
    await expect(other.getByRole('status')).toContainText('Se l’indirizzo è abilitato');
    replyToFirst();
    expect(links[0].href).not.toBe(links[1].href);

    const keys = links.map((url) => `ricettario:password-recovery:${project}:${url.searchParams.get('recovery_request')}`);
    const [older, newer] = await page.evaluate((keys) => keys.map((key) => localStorage.getItem(key)!), keys);
    expect(JSON.parse(older).verifier).not.toBe(JSON.parse(newer).verifier);
    await page.evaluate(({ key, value }) => {
      const record = JSON.parse(value);
      record.verifier = (record.verifier[0] === 'A' ? 'B' : 'A') + record.verifier.slice(1);
      localStorage.setItem(key, JSON.stringify(record));
    }, { key: keys[1], value: newer });

    const recovered = await context.newPage();
    links[1].searchParams.set('code', 'current-code');
    await recovered.goto(links[1].href);
    await expect(recovered.getByRole('status')).toContainText('link più recente');
    await expect(recovered.getByLabel('Nuova password', { exact: true })).toBeHidden();
    expect(exchanges).toHaveLength(0);

    links[0].searchParams.set('code', 'old-code');
    await recovered.goto(links[0].href);
    await expect(recovered.getByRole('status')).toContainText('link più recente');
    await expect(recovered.getByLabel('Nuova password', { exact: true })).toBeHidden();
    expect(exchanges).toEqual([{ auth_code: 'old-code', code_verifier: JSON.parse(older).verifier }]);

    await page.evaluate(({ key, value }) => localStorage.setItem(key, value), { key: keys[1], value: newer });
    await recovered.goto(links[1].href);
    await expect(recovered.getByLabel('Nuova password', { exact: true })).toBeVisible();
    await expect(recovered).toHaveURL(new URL('mcp-consent.html', baseURL).href);
    expect(exchanges[1]).toEqual({ auth_code: 'current-code', code_verifier: JSON.parse(newer).verifier });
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
