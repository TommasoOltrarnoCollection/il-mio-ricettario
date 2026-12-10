import { expect, test, type Page } from '@playwright/test';

// Laboratorio privato «Ricette da provare» con Supabase simulato (dati sintetici).
test.describe('Laboratorio privato', () => {
  const project = process.env.VITE_SUPABASE_URL?.replace(/\/$/, '');
  test.skip(!project, 'Serve una build con una configurazione Supabase pubblica sintetica.');

  const id = 'aaaaaaaa-0000-4000-8000-000000000001';
  const row = {
    id, slug: 'torta-prova-sintetica', revision: 2, status: 'draft', category: 'dessert',
    base_yield: 8, yield_unit: 'porzioni', difficulty: null, nutrition_raw: null, portions_raw: null,
    info_raw: '| Preparazione | 20 min |\n| Cottura | 40 min |\n| Tempo totale | 1 h |',
    recipe_texts: [{locale: 'it', title: 'Torta di prova sintetica', description: 'Prova del laboratorio',
      translation_state: 'original', translated_markdown: null, sections: [
        {heading: 'Preparazione', level: 2, raw: '## Preparazione\n1. Mescola farina e zucchero.\n2. Cuoci a 160 °C per 40 minuti.'},
        {heading: 'Consigli', level: 2, raw: '## Consigli\nLascia raffreddare nello stampo.'}]}],
    recipe_ingredients: [
      {ordinal: 0, group_it: '', group_en: '', text_it: 'Farina – 200 g', text_en: '', quantity: 200, unit: 'g', scalable: true},
      {ordinal: 1, group_it: '', group_en: '', text_it: 'Zucchero – 100 g', text_en: '', quantity: 100, unit: 'g', scalable: true}],
    recipe_links: [],
  };
  const history = {
    laboratorio: {recipe_id: id, state: 'in_sperimentazione', confirmed_revision: null, ready_revision: null},
    revisione_attuale: 2,
    prove: [{id: 'bbbbbbbb-0000-4000-8000-000000000001', trial_number: 1, recipe_revision: 1, tried_on: '2026-12-08',
      rating: 3, outcome: 'Un po’ secca', ingredient_changes: '', quantities_used: 'Farina 210 g', actual_times: '45 min',
      actual_temperatures: '170 °C', problems: 'Bordi scuri', next_changes: 'Ridurre a 160 °C', created_at: '2026-12-08T18:00:00Z'}],
    note: [], foto_prove: [],
    eventi: [{id: 'aaaaaaaa-0000-4000-8000-0000000000e1', event: 'creata', from_state: null, to_state: 'da_provare', recipe_revision: 1, recorded_at: '2026-12-08T10:00:00Z', detail: {}}],
  };

  type Seen = {url: string; auth: string | null; body: unknown};
  type Body = {password?: string; refresh_token?: string; p_include_closed?: boolean;
    p_trial?: {tried_on?: string; rating?: number; outcome?: string}};
  type Reply = {status: number; json: unknown};

  function answer(pathname: string, body: Body | null, owner: boolean): Reply {
    const ok = (json: unknown): Reply => ({status: 200, json});
    if (pathname === '/auth/v1/token') {
      if (body?.password === 'corretta' || body?.refresh_token) {
        return ok({access_token: 'synthetic-access', refresh_token: 'synthetic-refresh', expires_in: 3600});
      }
      return {status: 400, json: {message: 'Invalid login credentials'}};
    }
    if (pathname === '/auth/v1/logout') return {status: 204, json: null};
    if (!owner) return {status: 403, json: {code: '42501', message: 'lab owner permission required'}};
    if (pathname === '/rest/v1/rpc/lab_list') {
      return ok(body?.p_include_closed ? [] : [{recipe_id: id, slug: row.slug, title: 'Torta di prova sintetica',
        category: 'dessert', state: 'in_sperimentazione', revision: 2, trials: 1, last_tried_on: '2026-12-08',
        last_rating: 3, best_rating: 3, has_photo: false, updated_at: '2026-12-09T10:00:00Z'}]);
    }
    if (pathname === '/rest/v1/recipes') return ok(row);
    if (pathname === '/rest/v1/rpc/lab_history') return ok(history);
    if (pathname === '/rest/v1/rpc/lab_record_trial') {
      history.prove.push({...history.prove[0], id: 'bbbbbbbb-0000-4000-8000-000000000002', trial_number: 2,
        recipe_revision: 2, tried_on: body?.p_trial?.tried_on ?? '', rating: body?.p_trial?.rating ?? 0, outcome: body?.p_trial?.outcome ?? '',
        problems: '', next_changes: '', quantities_used: '', actual_times: '', actual_temperatures: ''});
      return ok([{trial_id: 'x', trial_number: 2, recipe_revision: 2, state: 'in_sperimentazione'}]);
    }
    return {status: 404, json: {}};
  }

  async function mock(page: Page, {owner = true} = {}) {
    const seen: Seen[] = [];
    await page.context().route(`${project}/**`, async (route) => {
      const request = route.request();
      const body = request.postData() ? JSON.parse(request.postData()!) : null;
      seen.push({url: request.url(), auth: await request.headerValue('authorization'), body});
      const reply = answer(new URL(request.url()).pathname, body, owner);
      return route.fulfill(reply.status === 204 ? {status: 204} : reply);
    });
    return seen;
  }

  // In WebKit, Playwright cannot route requests of a page controlled by a service worker,
  // even when the worker does not answer them. With the public worker active the
  // simulated Supabase is reached through the page's own fetch instead.
  async function mockInPage(page: Page) {
    const seen: Seen[] = [];
    await page.exposeFunction('__labSupabase', (url: string, auth: string | null, text: string | null): Reply => {
      const body = text ? JSON.parse(text) : null;
      seen.push({url, auth, body});
      return answer(new URL(url).pathname, body, true);
    });
    await page.addInitScript(base => {
      const original = window.fetch.bind(window);
      type Bridge = (u: string, a: string | null, b: string | null) => Promise<{status: number; json: unknown}>;
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (!url.startsWith(base + '/')) return original(input, init);
        const auth = new Headers(init?.headers).get('authorization');
        const reply = await (window as unknown as {__labSupabase: Bridge}).__labSupabase(url, auth, typeof init?.body === 'string' ? init.body : null);
        return reply.status === 204 ? new Response(null, {status: 204})
          : new Response(JSON.stringify(reply.json), {status: reply.status, headers: {'content-type': 'application/json'}});
      };
    }, project);
    return seen;
  }

  test('richiede l’accesso, non è indicizzabile e non usa la cache della PWA', async ({page}) => {
    const seen = await mockInPage(page);
    // Il service worker del sito pubblico è già attivo quando si apre il laboratorio.
    await page.goto('./');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.goto('ricettedaprovare/');
    expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await expect(page.getByRole('heading', {name: 'Ricette da provare'})).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(page.getByLabel('Password')).toBeVisible();
    // Prima dell'accesso il laboratorio non interroga il database.
    expect(seen.filter(entry => /\/rpc\/lab_|id=eq\./.test(entry.url))).toHaveLength(0);

    await page.getByLabel('Email').fill('titolare@example.test');
    await page.getByLabel('Password').fill('sbagliata');
    await page.getByRole('button', {name: 'Accedi'}).click();
    await expect(page.getByText('Accesso non riuscito. Controlla email e password.')).toBeVisible();
    // L'errore deve venire dalla risposta simulata, non da una richiesta sfuggita alla simulazione.
    expect(seen.some(entry => entry.url.includes('/auth/v1/token'))).toBe(true);

    await page.getByLabel('Password').fill('corretta');
    await page.getByRole('button', {name: 'Accedi'}).click();
    await expect(page.getByText('Laboratorio privato · non pubblicato')).toBeVisible();
    await expect(page.getByRole('link', {name: /Torta di prova sintetica/})).toBeVisible();
    // Nessuna credenziale negli URL; nessun dato privato nelle cache del browser.
    for (const entry of seen) expect(entry.url).not.toMatch(/corretta|sbagliata|titolare@|synthetic-access|synthetic-refresh/);
    expect(seen.filter(entry => /\/rpc\/lab_/.test(entry.url)).every(entry => entry.auth === 'Bearer synthetic-access')).toBe(true);
    const cached = await page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys()) {
        for (const request of await (await caches.open(name)).keys()) urls.push(request.url);
      }
      return urls;
    });
    expect(cached.filter(url => /ricettedaprovare|\/rest\/|lab-/.test(url))).toEqual([]);
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('synthetic');
  });

  test('scheda sperimentale con porzioni, modalità cucina e diario delle prove', async ({page}) => {
    await mock(page);
    await page.goto('ricettedaprovare/');
    await page.getByLabel('Email').fill('titolare@example.test');
    await page.getByLabel('Password').fill('corretta');
    await page.getByRole('button', {name: 'Accedi'}).click();
    await page.getByRole('link', {name: /Torta di prova sintetica/}).click();
    await expect(page.getByRole('note')).toContainText('Ricetta sperimentale · In sperimentazione · revisione 2');
    await expect(page.getByRole('heading', {level: 1, name: 'Torta di prova sintetica'})).toBeVisible();
    await expect(page.getByText('Farina 210 g')).toBeVisible();
    await expect(page.getByRole('heading', {name: /Prova 1/})).toBeVisible();

    await page.getByLabel('Risultato ottenuto').fill('Morbida e dorata');
    await page.getByRole('radio', {name: '5 ★'}).check();
    await page.getByRole('button', {name: 'Salva la prova'}).click();
    await expect(page.getByRole('heading', {name: /Prova 2/})).toBeVisible();
    await expect(page.getByRole('heading', {name: /Prova 1/})).toBeVisible();

    await page.getByRole('link', {name: 'Modalità cucina'}).first().click();
    await expect(page.getByText('Passaggio 1 / 2')).toBeVisible();
    await expect(page.getByRole('button', {name: 'Avvia timer'})).toBeVisible();
    await page.getByRole('link', {name: 'Passaggio successivo'}).click();
    await expect(page.getByText(/Cuoci a 160 °C per 40 minuti/)).toBeVisible();
  });

  test('nega l’accesso a un account che non è titolare', async ({page}) => {
    await mock(page, {owner: false});
    await page.goto('ricettedaprovare/');
    await page.getByLabel('Email').fill('altro@example.test');
    await page.getByLabel('Password').fill('corretta');
    await page.getByRole('button', {name: 'Accedi'}).click();
    await expect(page.getByText('Questo account non ha accesso al laboratorio.')).toBeVisible();
    await expect(page.getByText('Torta di prova sintetica')).toHaveCount(0);
  });
});
