import assert from 'node:assert/strict'
import { chromium, devices, expect, webkit } from '@playwright/test'
import { createServer } from 'vite'

const catalog = 'https://catalog.example'
process.env.VITE_SUPABASE_URL = catalog
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_shoppingfixture'
process.env.VITE_BRING_IMPORT_VERIFIED = '1'

const recipe = {
  id: '6012913e-25df-40d1-a871-c1f825613a63',
  slug: 'fixture-lista',
  status: 'published',
  revision: 3,
  category: 'dessert',
  base_yield: 4,
  yield_unit: 'porzioni',
  recipe_texts: [
    {locale: 'it', translation_state: 'original', title: 'Ricetta di prova'},
    {locale: 'en', translation_state: 'reviewed', title: 'Test recipe'},
  ],
  recipe_ingredients: [
    {ordinal: 0, text_it: 'Farina 00', text_en: '00 flour', quantity: '350', unit: 'g', scalable: true},
    {ordinal: 1, text_it: 'Sale – q.b.', text_en: 'Salt – to taste', scalable: false},
  ],
}
const editorClient = '11c7d09f-7c32-4e51-94cd-e45eacca8500'

const server = await createServer({server: {host: '127.0.0.1', port: 0}})
try {
  await server.listen()
  const address = server.httpServer.address()
  const origin = 'http://127.0.0.1:' + address.port

  for (const [engine, device] of [
    [chromium, 'Desktop Chrome'], [webkit, 'iPhone 15'], [webkit, 'iPad (gen 7)'],
  ]) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext(devices[device])
      const page = await context.newPage()
      const bringRequests = []
      const revocations = []
      await context.route('https://api.getbring.com/**', async route => {
        bringRequests.push(new URL(route.request().url()))
        await route.fulfill({body: 'Synthetic Bring! destination'})
      })
      await context.route(catalog + '/**', async route => {
        const {pathname, searchParams} = new URL(route.request().url())
        const method = route.request().method()
        const headers = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS'}
        const answer = (value) => route.fulfill({json: value, headers})
        if (method === 'OPTIONS') return route.fulfill({status: 204, headers})
        if (pathname === '/rest/v1/recipes') return answer(searchParams.has('id') ? [] : [recipe])
        if (pathname === '/auth/v1/token') return answer({
          access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_in: 3600,
          token_type: 'bearer', user: {id: recipe.id, email_confirmed_at: '2026-01-01T00:00:00Z'},
        })
        if (pathname === '/rest/v1/rpc/editorial_consent') return answer(null)
        if (pathname === '/rest/v1/rpc/editorial_revoke_client') return answer(editorClient)
        if (pathname === '/auth/v1/user/oauth/grants' && method === 'DELETE') {
          revocations.push(searchParams.get('client_id'))
          return route.fulfill({status: 204, headers})
        }
        if (pathname === '/auth/v1/logout') return route.fulfill({status: 204, headers})
        throw new Error('Unexpected public or OAuth request ' + method + ' ' + pathname)
      })
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {value: {
          writeText: async value => { window.shoppingClipboard = value },
        }})
      })
      await page.goto(origin + '/#recipe/' + recipe.slug)
      const bring = page.getByRole('link', {name: /lista della spesa.*Bring!/})
      await expect(bring).toBeVisible()
      await page.getByRole('button', {name: 'Aumenta porzioni'}).click()
      await expect(page.getByText('437,5 g', {exact: true})).toBeVisible()
      const deeplink = new URL(await bring.getAttribute('href'))
      assert.equal(deeplink.searchParams.get('baseQuantity'), '1')
      assert.equal(deeplink.searchParams.get('requestedQuantity'), '1')
      const target = new URL(deeplink.searchParams.get('url'))
      assert.equal(target.searchParams.get('revision'), '3')
      assert.equal(target.searchParams.get('servings'), '5')
      assert.equal(target.searchParams.get('lang'), 'it')
      assert.equal(bringRequests.length, 0)
      await expect(page.getByRole('link', {name: /lista della spesa/})).toHaveAttribute('rel', 'noopener noreferrer')

      const popupEvent = context.waitForEvent('page')
      await bring.click()
      const popup = await popupEvent
      await popup.waitForLoadState()
      assert.equal(bringRequests.length, 1)
      assert.equal(bringRequests[0].href, deeplink.href)
      await popup.close()

      await context.setOffline(true)
      await expect(bring).toHaveCount(0)
      await page.getByRole('button', {name: 'Copia ingredienti'}).click()
      await expect(page.getByText('Ingredienti copiati.')).toBeVisible()
      assert.equal(await page.evaluate(() => window.shoppingClipboard), '437,5 g Farina 00\nSale – q.b.')
      assert.equal(bringRequests.length, 1)
      await context.setOffline(false)

      await page.goto(origin + '/oauth/consent/?revoke=1')
      await page.getByLabel('Email').fill('editor@example.test')
      await page.getByLabel('Password').fill('synthetic-password')
      await page.getByRole('button', {name: 'Accedi'}).click()
      const revoke = page.getByRole('button', {name: 'Revoca collegamento'})
      await expect(revoke).toBeVisible()
      assert.deepEqual(revocations, [])
      await revoke.click()
      await expect(page.getByRole('status')).toHaveText('Collegamento revocato. Puoi chiudere questa pagina.')
      assert.deepEqual(revocations, [editorClient])
      console.log(device + ': public shopping selection, offline clipboard and explicit grant revocation')
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}
