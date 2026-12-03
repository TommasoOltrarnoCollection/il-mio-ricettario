import { describe, expect, it, vi } from 'vitest'
import { bringShoppingHref, readShoppingSelection } from '../../supabase/functions/_shared/bring-shopping'
import { ingredientLine, readPublishedIngredients, yieldLabel } from '../../supabase/functions/_shared/recipe-ingredients'
import { parsePublicConfig } from './config'
import { serveShoppingRecipe } from '../../supabase/functions/bring-shopping/handler'
import { showSelectedPan } from '../cooking/panText'
import { mapPublishedRow } from './published'

const url = 'https://catalog.example'
const config = {url, key: 'sb_publishable_contract'}
const fixture = {
  id: 'foreign-to-the-export',
  slug: 'fixture-dosi',
  status: 'published',
  revision: 3,
  category: 'dessert',
  base_yield: 4,
  yield_unit: 'porzioni',
  recipe_texts: [
    {locale: 'it', translation_state: 'original', title: 'Torta & <frutta>'},
    {locale: 'en', translation_state: 'reviewed', title: 'Cake & fruit'},
  ],
  recipe_ingredients: [
    {ordinal: 3, text_it: 'Cannella – 1–2 pizzichi', text_en: 'Cinnamon – 1–2 pinches', scalable: false},
    {ordinal: 0, text_it: 'Farina 00', text_en: '00 flour', quantity: '350', unit: 'g', scalable: true},
    {ordinal: 2, text_it: 'Olio o burro', text_en: 'Oil or butter', quantity: 20, unit: 'g', scalable: false},
    {ordinal: 1, text_it: 'Tuorlo – 1', text_en: 'Egg yolk – 1', scalable: false},
    {ordinal: 4, text_it: 'Sale – q.b.', text_en: 'Salt – to taste', scalable: false},
  ],
  private_source: '<script>private</script>',
}

async function exportRecipe(row: object, query = 'lang=it&revision=3&servings=6') {
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json([row]))
  const incoming = new Request(url + '/functions/v1/bring-shopping/' + fixture.slug + '?' + query,
    {headers: {Authorization: 'Bearer supplied-by-caller', Cookie: 'private=1'}})
  const response = await serveShoppingRecipe(incoming, config, request)
  return {response, request, html: await response.text()}
}

describe('Bring! shopping export', () => {
  it('matches the published UI quantities for legacy apples, secondary weights, ranges and q.b.', () => {
    const source = {...fixture,revision:2,base_yield:4,recipe_ingredients:[
      {ordinal:0,group_it:'',group_en:'',text_it:'Mele Golden o Renette – 900 g (peso intero)',text_en:'Golden Delicious or Reinette apples – 900 g (whole weight)',quantity:null,unit:null,scalable:false},
      {ordinal:1,group_it:'',group_en:'',text_it:'Scalogni – 2 (80 g)',text_en:'Shallots – 2 (80 g)',quantity:null,unit:null,scalable:false},
      {ordinal:2,group_it:'',group_en:'',text_it:'Sale – 8–10 g',text_en:'Salt – 8–10 g',quantity:null,unit:null,scalable:false},
      {ordinal:3,group_it:'',group_en:'',text_it:'Pepe – q.b.',text_en:'Pepper – to taste',quantity:null,unit:null,scalable:false},
    ]}
    const frontend=mapPublishedRow(source)!
    const backend=readPublishedIngredients(source)!
    for (const lang of ['it','en'] as const) {
      const shown=frontend.ingredients.flatMap(group => group.items.map(item => ingredientLine(item,frontend,8,lang,false)))
      const sent=backend.ingredients.flatMap(group => group.items.map(item => ingredientLine(item,backend.measures,8,lang,false)))
      expect(sent).toEqual(shown)
      expect(sent[0]).toContain(lang === 'it' ? '1800 g' : '1800 g')
      expect(sent[1]).toContain('160 g')
      expect(sent[2]).toContain(lang === 'it' ? '16–20 g' : '16–20 g')
      expect(sent[3]).toContain(lang === 'it' ? 'q.b.' : 'to taste')
    }
  })
  it('matches the muesli total weight and its ingredient amounts at 500 g and 600 g', () => {
    const source={...fixture,revision:2,base_yield:10,yield_unit:'da 50 g',portions_raw:'10 da 50 g'}
    const frontend=mapPublishedRow(source)!
    const backend=readPublishedIngredients(source)!
    expect(yieldLabel(backend.measures,10,'it')).toBe('500 g')
    expect(yieldLabel(backend.measures,12,'it')).toBe('600 g')
    for (const target of [10,12]) {
      expect(backend.ingredients.flatMap(g => g.items.map(i => ingredientLine(i,backend.measures,target,'it',false))))
        .toEqual(frontend.ingredients.flatMap(g => g.items.map(i => ingredientLine(i,frontend,target,'it',false))))
    }
  })
  it('passes the public URL and selected yield, with a neutral vendor multiplier', () => {
    const href = bringShoppingHref(url, {slug: fixture.slug, revision: 3, lang: 'en', servings: 6, diameter: null})!
    const link = new URL(href)
    expect(link.origin + link.pathname).toBe('https://api.getbring.com/rest/bringrecipes/deeplink')
    expect(Object.fromEntries(link.searchParams)).toMatchObject({source: 'web', baseQuantity: '1', requestedQuantity: '1'})
    const source = new URL(link.searchParams.get('url')!)
    expect(source.origin).toBe(url)
    expect(readShoppingSelection(source)).toEqual({slug: fixture.slug, revision: 3, lang: 'en', servings: 6, diameter: null})
  })

  it('shares the UI quantities for structured Antonino input, eggs, alternatives and fixed items', async () => {
    const {response, request, html} = await exportRecipe(fixture)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    expect(html).toContain('itemtype="https://schema.org/Recipe"')
    expect(html).toContain('Torta &amp; &lt;frutta&gt;')
    const recipe = mapPublishedRow(fixture)!
    const lines = recipe.ingredients.flatMap(group => group.items.map(item => ingredientLine(item, recipe, 6, 'it')))
    expect(lines).toEqual(['525 g Farina 00', '25,5 g Tuorli', '20 g Olio o burro', 'Cannella – 1–2 pizzichi', 'Sale – q.b.'])
    expect([...html.matchAll(/itemprop="recipeIngredient">([^<]+)<\/span>/g)].map(match => match[1])).toEqual(lines)
    expect(html).not.toContain('foreign-to-the-export')
    expect(html).not.toContain('private')
    const [input, options] = request.mock.calls[0]
    const upstream = new URL(String(input))
    expect(upstream.pathname).toBe('/rest/v1/recipes')
    expect(upstream.searchParams.get('status')).toBe('eq.published')
    expect(upstream.searchParams.get('slug')).toBe('eq.fixture-dosi')
    expect(upstream.searchParams.get('revision')).toBe('eq.3')
    expect(upstream.searchParams.get('select')).not.toMatch(/\*|user|author|editorial|source|photos|nutrition/)
    expect(options).toMatchObject({method: 'GET', headers: {apikey: config.key}, credentials: 'omit'})
    expect(options?.headers).toEqual({apikey: config.key})
  })

  it('exports the requested pan area once and keeps real serving counts unavailable for a pan-only recipe', async () => {
    const source = {...fixture, base_yield: 22, yield_unit: 'cm', info_raw: '| Stampo | 22 cm |'}
    const {response, html} = await exportRecipe(source, 'lang=en&revision=3&diameter=33')
    expect(response.status).toBe(200)
    expect(html).toContain('<html lang="en">')
    expect(html).toContain('itemprop="recipeYield">33 cm</span>')
    expect(html).toContain('itemprop="recipeIngredient">787.5 g 00 flour</span>')
    expect(html).toContain('itemprop="recipeIngredient">38.3 g Egg yolks</span>')
    expect(html).toContain('itemprop="recipeIngredient">20 g Oil or butter</span>')
    expect((await exportRecipe(source)).response.status).toBe(404)
  })

  it('retains the original textual yield and unscaled quantity if no numeric selection exists', async () => {
    const {html} = await exportRecipe({...fixture, base_yield: null, portions_raw: '2–3'}, 'lang=it&revision=3')
    expect(html).toContain('itemprop="recipeYield">2–3</span>')
    expect(html).toContain('350 g Farina 00')
    expect(html).toContain('Cannella – 1–2 pizzichi')
    for (const heading of ['Recipe Information and Nutrition', '**General Information and Nutrition**', '**Information and Nutrition**']) {
      const en = {...fixture.recipe_texts[1], sections: [
        {heading: 'Nutritional Information and Yield', level: 2, raw: '## Nutritional Information and Yield\n| Servings | 1 |'},
        {heading, level: 2, raw: '## ' + heading + '\n| Servings | About 2–3 |'},
      ]}
      const english = await exportRecipe({...fixture, base_yield: null, portions_raw: 'Circa 2–3',
        recipe_texts: [fixture.recipe_texts[0], en]}, 'lang=en&revision=3')
      expect(english.html).toContain('itemprop="recipeYield">About 2–3</span>')
    }
  })

  it('keeps decimal precision without ambiguous thousands separators in the import', async () => {
    const row = {...fixture, recipe_ingredients: [{...fixture.recipe_ingredients[1], quantity: 800.6}]}
    const italian = await exportRecipe(row, 'lang=it&revision=3&servings=5')
    const english = await exportRecipe(row, 'lang=en&revision=3&servings=5')
    expect(italian.html).toContain('1000,75 g Farina 00')
    expect(english.html).toContain('1000.75 g 00 flour')
  })

  it('rejects drafts, stale revisions, unreviewed translation, malformed selection and writes', async () => {
    expect((await exportRecipe({...fixture, status: 'draft'})).response.status).toBe(404)
    expect((await exportRecipe({...fixture, revision: 4})).response.status).toBe(404)
    expect((await exportRecipe({...fixture, recipe_texts: [fixture.recipe_texts[0]]})).response.status).toBe(404)
    const malformed = await exportRecipe(fixture, 'lang=it&revision=3&diameter=22&servings=6')
    expect(malformed.response.status).toBe(404)
    expect(malformed.request).not.toHaveBeenCalled()
    const upstream = vi.fn<typeof fetch>()
    const response = await serveShoppingRecipe(new Request(url, {method: 'POST'}), config, upstream)
    expect(response.status).toBe(405)
    expect(upstream).not.toHaveBeenCalled()
  })

  it('restores legacy batch yields and the original apple weight while respecting later editorial choices', () => {
    const batch = mapPublishedRow({...fixture, yield_unit: 'focaccine'})!
    expect(yieldLabel(batch, 1, 'it')).toBe('1 focaccina')
    expect(yieldLabel(batch, 6, 'en')).toBe('6 small focaccias')
    const source = {...fixture, revision: 2, base_yield: 8, slug: 'torta-di-mele-cremosa-al-burro-e-vaniglia-con-crumble-croccante-alle-noci',
      recipe_ingredients: [{ordinal: 0, text_it: 'Mele Golden o Renette – 900 g (peso intero)',
        text_en: 'Golden Delicious or Reinette apples – 900 g (whole weight)', scalable: false}]}
    const recipe = mapPublishedRow(source)!
    expect(ingredientLine(recipe.ingredients[0].items[0], recipe, 10, 'it')).toBe('1125 g Mele Golden o Renette (peso intero)')
    const variant = mapPublishedRow({...source, recipe_ingredients: [
      {...source.recipe_ingredients[0], text_en: 'Golden apples - 900 g (whole weight)'},
    ]})!
    expect(ingredientLine(variant.ingredients[0].items[0], variant, 10, 'en')).toBe('1,125 g Golden apples (whole weight)')
    const later = mapPublishedRow({...source, revision: 3,
      recipe_ingredients: [{...source.recipe_ingredients[0], quantity: null, scalable: false}]})!
    expect(ingredientLine(later.ingredients[0].items[0], later, 10, 'it')).toBe(source.recipe_ingredients[0].text_it)
  })

  it('accepts the local Supabase gateway only for the edge runtime and only with a public key', () => {
    expect(() => parsePublicConfig('http://kong:8000', config.key)).toThrow()
    expect(() => parsePublicConfig('http://kong:8000', 'sb_secret_example', true)).toThrow()
    expect(() => parsePublicConfig('http://kong:8080', config.key, true)).toThrow()
    expect(parsePublicConfig('http://kong:8000', config.key, true)).toEqual({url: 'http://kong:8000', key: config.key})
  })

  it('recovers explicit pan references without changing cooking times and independent weights', () => {
    const recipe = mapPublishedRow({...fixture, info_raw: '| Stampo | 22 cm |'})!
    expect(showSelectedPan('Stampo da 22 cm di diametro. Cuoci 50 min a 180 °C. Porziona in pezzi da 100 g.', recipe, 33, 'it'))
      .toBe('Stampo da 33 cm di diametro. Cuoci 50 min a 180 °C. Porziona in pezzi da 100 g.')
    expect(showSelectedPan('Use an 18–22 cm round pan or an 18 to 22 cm springform pan.', recipe, 33, 'en'))
      .toBe('Use an 18–22 cm round pan or an 18 to 22 cm springform pan.')
    expect(showSelectedPan('Use an 18.22 cm springform pan or a 22 × 22 cm springform pan.', recipe, 33, 'en'))
      .toBe('Use an 18.22 cm springform pan or a 22 × 22 cm springform pan.')
    expect(showSelectedPan('## Equipment for 4\n- 22 cm springform pan', recipe, 33, 'en'))
      .toBe('## Equipment for 4\n- 33 cm springform pan')
    expect(showSelectedPan('2 — Stampo da 22 cm di diametro.', recipe, 33, 'it'))
      .toBe('2 — Stampo da 33 cm di diametro.')
    expect(showSelectedPan('Use an 18 cm to\n**22 cm springform pan**.', recipe, 33, 'en'))
      .toBe('Use an 18 cm to\n**22 cm springform pan**.')
    expect(showSelectedPan('## Equipment for 4 –\n22 cm springform pan', recipe, 33, 'en'))
      .toBe('## Equipment for 4 –\n33 cm springform pan')
    expect(showSelectedPan('- Serves 4\n* **22 cm springform pan**', recipe, 33, 'en'))
      .toBe('- Serves 4\n* **33 cm springform pan**')
    expect(showSelectedPan('Use a 22 cm springform pan.', recipe, 33, 'en')).toBe('Use a 33 cm springform pan.')
    expect(showSelectedPan('| **Stampo** | 22 cm |', recipe, 33, 'it')).toBe('| **Stampo** | 33 cm |')
    expect(showSelectedPan('| Cake pan | 22 cm |\n| Cooking time | 50 min |', recipe, 33, 'en'))
      .toBe('| Cake pan | 33 cm |\n| Cooking time | 50 min |')
  })
})
