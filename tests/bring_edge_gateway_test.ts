import { createShoppingHandler } from '../supabase/functions/bring-shopping/index.ts'

Deno.test('the Edge entry point uses the internal gateway and never forwards caller credentials', async () => {
  const env = new Map([
    ['SUPABASE_URL', 'http://kong:8000'],
    ['SUPABASE_PUBLISHABLE_KEYS', '{"default":"sb_publishable_contract"}'],
  ])
  const handler = createShoppingHandler(env, async (input, options) => {
    const url = new URL(String(input))
    const headers = new Headers(options?.headers)
    if (url.origin !== 'http://kong:8000' || url.pathname !== '/rest/v1/recipes' ||
        url.searchParams.get('status') !== 'eq.published' ||
        headers.get('apikey') !== 'sb_publishable_contract' || headers.has('authorization')) {
      throw new Error('Unexpected public upstream request')
    }
    return Response.json([])
  })
  const response = await handler(new Request('https://local.test/functions/v1/bring-shopping/a?lang=it&revision=1',
    {headers: {Authorization: 'Bearer fixture-caller'}}))
  if (response.status !== 404) throw new Error('Expected the gateway to return no published recipe, got ' + response.status)
})
