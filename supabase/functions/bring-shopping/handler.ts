import { readShoppingSelection, renderShoppingRecipe } from '../_shared/bring-shopping.ts'
import type { PublicConfig } from '../_shared/public-config.ts'
import { readPublishedIngredients } from '../_shared/recipe-ingredients.ts'

const projection = [
  'id,slug,revision,status,base_yield,yield_unit',
  'info_raw:metadata->>info_raw,portions_raw:metadata->>portions_raw',
  'recipe_texts(locale,title,translation_state,sections,translated_markdown)',
  'recipe_ingredients(ordinal,group_it,group_en,text_it,text_en,quantity,unit,scalable)',
].join(',')

const responseHeaders = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
}

export async function serveShoppingRecipe(incoming: Request, config: PublicConfig | null, request: typeof fetch = fetch) {
  const head = incoming.method === 'HEAD'
  const reply = (status: number, body: string, headers?: Record<string, string>) =>
    new Response(head ? null : body, {status, headers: {...responseHeaders, ...headers}})
  if (!head && incoming.method !== 'GET') return reply(405, 'Method not allowed', {Allow: 'GET, HEAD'})
  const selected = readShoppingSelection(new URL(incoming.url))
  if (!selected) return reply(404, 'Recipe not available')
  if (!config) return reply(503, 'Recipe temporarily unavailable')

  try {
    const url = new URL('/rest/v1/recipes', config.url)
    url.search = new URLSearchParams({
      select: projection, status: 'eq.published', slug: 'eq.' + selected.slug, revision: 'eq.' + selected.revision, limit: '1',
    }).toString()
    // Start from the configured public key and discard the caller's cookies, JWT and headers.
    const headers: Record<string, string> = {apikey: config.key}
    if (!config.key.startsWith('sb_publishable_')) headers.Authorization = 'Bearer ' + config.key
    const response = await request(url, {method: 'GET', headers, credentials: 'omit', redirect: 'error',
      cache: 'no-store', signal: AbortSignal.timeout(8000)})
    if (!response.ok) return reply(503, 'Recipe temporarily unavailable')
    const rows: unknown = await response.json()
    const source = Array.isArray(rows) ? readPublishedIngredients(rows[0]) : null
    const html = source && renderShoppingRecipe(source, selected)
    return html ? reply(200, html, {'Content-Type': 'text/html; charset=utf-8'}) : reply(404, 'Recipe not available')
  } catch {
    return reply(503, 'Recipe temporarily unavailable')
  }
}
