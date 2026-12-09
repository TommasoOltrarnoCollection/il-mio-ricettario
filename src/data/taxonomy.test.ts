import { describe, expect, it, vi } from 'vitest'
import { loadPublished } from './catalog'
import { suggestCategories } from './classify'
import { mapPublishedRow } from './published'
import { buildTaxonomy, categoryTrail, childCategories, fallbackTaxonomy, findCategory, rootCategories, subtreeIds } from './taxonomy'
import { searchRecipes } from './model'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
// Synthetic structure: Sughi (public) › Ragù (public) and Salse (hidden).
const rows = [
  {id: id(1), slug: 'primi', parent_id: null, name_it: 'Primi', name_en: 'First courses', sort_order: 30, visible: true, revision: 1},
  {id: id(2), slug: 'sughi', parent_id: null, name_it: 'Sughi', name_en: 'Sauces', sort_order: 20, visible: true, revision: 3,
    description_it: 'Sughi per la pasta', description_en: 'Pasta sauces', icon: 'pot', cover_photo_path: 'covers/sughi.webp'},
  {id: id(3), slug: 'ragu', parent_id: id(2), name_it: 'Ragù', name_en: 'Ragù', sort_order: 10, visible: true, revision: 1},
  {id: id(4), slug: 'salse', parent_id: id(2), name_it: 'Salse', name_en: 'Dips', sort_order: 20, visible: false, revision: 1},
  {id: id(5), slug: 'orfana', parent_id: id(99), name_it: 'Orfana', name_en: 'Orphan', sort_order: 1, visible: true},
  {id: 'not-a-uuid', slug: 'rotta', name_it: 'Rotta', name_en: 'Broken'},
  {id: id(6), slug: 'ciclo-a', parent_id: id(7), name_it: 'Ciclo A', name_en: 'Cycle A', visible: true},
  {id: id(7), slug: 'ciclo-b', parent_id: id(6), name_it: 'Ciclo B', name_en: 'Cycle B', visible: true},
]
const aliases = [{slug: 'primi-piatti', category_id: id(1)}, {slug: 'nascosta', category_id: id(4)}]

function recipe(slug: string, category: string, title: string) {
  return {
    id: slug, slug, status: 'published', category, revision: 1,
    recipe_texts: [
      {locale: 'it', translation_state: 'original', title, description: '', sections: []},
      {locale: 'en', translation_state: 'reviewed', title: title + ' EN', description: '', sections: []},
    ],
    recipe_ingredients: [], recipe_links: [], recipe_photos: [],
  }
}

describe('dynamic taxonomy', () => {
  const taxonomy = buildTaxonomy(rows, aliases)!
  it('keeps public, valid, acyclic categories in parent-first order', () => {
    expect(taxonomy.categories.map(category => category.id)).toEqual(['sughi', 'ragu', 'primi'])
    expect(rootCategories(taxonomy).map(category => category.id)).toEqual(['sughi', 'primi'])
    expect(childCategories(taxonomy, taxonomy.categories[0]).map(category => category.id)).toEqual(['ragu'])
    expect(taxonomy.categories[0]).toMatchObject({icon: 'pot', description: {it: 'Sughi per la pasta'}, cover: {path: 'covers/sughi.webp'}})
    // Aliases to hidden categories are not exposed.
    expect(taxonomy.aliases).toEqual({'primi-piatti': 'primi'})
  })
  it('resolves slugs, former slugs, UUIDs and subtrees', () => {
    expect(findCategory(taxonomy, 'primi-piatti')?.id).toBe('primi')
    expect(findCategory(taxonomy, id(3))?.id).toBe('ragu')
    expect(findCategory(taxonomy, 'salse')).toBeUndefined()
    const sughi = findCategory(taxonomy, 'sughi')!
    expect([...subtreeIds(taxonomy, sughi)]).toEqual(['sughi', 'ragu'])
    expect(categoryTrail(taxonomy, findCategory(taxonomy, 'ragu')!).map(category => category.id)).toEqual(['sughi', 'ragu'])
  })
  it('keeps recipes of hidden categories readable and searchable by their parent', () => {
    const inRagu = mapPublishedRow(recipe('bolognese', 'ragu', 'Ragù alla bolognese'), taxonomy)!
    expect(inRagu.category.id).toBe('ragu')
    expect(searchRecipes([inRagu], 'sughi').map(item => item.slug)).toEqual(['bolognese'])
    const hidden = mapPublishedRow(recipe('pesto', 'salse', 'Pesto'), taxonomy)!
    expect(hidden.category).toMatchObject({unlisted: true, it: 'Altre ricette'})
    // Without the categories table the historical static list still applies.
    expect(mapPublishedRow(recipe('carbonara', 'primi', 'Carbonara'))!.category.it).toBe('Primi')
    expect(fallbackTaxonomy.categories).toHaveLength(8)
  })
  it('loads categories with the catalog and keeps them in the offline copy', async () => {
    const values = new Map<string, string>([['ricettario.offline.v1', 'enabled']])
    const storage = {getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v) },
      removeItem: (k: string) => { values.delete(k) }}
    const config = {url: 'https://example.invalid', key: 'sb_publishable_example'}
    const request = vi.fn<typeof fetch>(async input => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/recipe_categories')) return Response.json(rows)
      if (url.pathname.endsWith('/recipe_category_aliases')) return Response.json(aliases)
      return Response.json(url.searchParams.has('id') ? [] : [recipe('bolognese', 'ragu', 'Ragù alla bolognese')])
    })
    const live = await loadPublished(config, undefined, request, storage)
    expect(live.taxonomy.categories.map(category => category.id)).toEqual(['sughi', 'ragu', 'primi'])
    expect(live.recipes[0].category.id).toBe('ragu')
    for (const [input, options] of request.mock.calls) {
      expect(options).toMatchObject({method: 'GET', credentials: 'omit', cache: 'no-store'})
      expect(String(input)).not.toMatch(/category_operations|category_audit|recipe_authors/)
    }
    const offline = await loadPublished(config, undefined, vi.fn<typeof fetch>().mockRejectedValue(new TypeError('offline')), storage)
    expect(offline.source).toBe('offline')
    expect(offline.taxonomy.categories.map(category => category.id)).toEqual(['sughi', 'ragu', 'primi'])
    // A copy saved by the previous version (bare array) opens with the static categories.
    values.set('ricettario.public.v1:' + config.url, JSON.stringify([recipe('carbonara', 'primi', 'Carbonara')]))
    const legacy = await loadPublished(config, undefined, vi.fn<typeof fetch>().mockRejectedValue(new TypeError('offline')), storage)
    expect(legacy.taxonomy).toBe(fallbackTaxonomy)
    expect(legacy.recipes[0].category.id).toBe('primi')
  })
})

describe('category suggestion', () => {
  const categories = [
    {slug: 'primi', name_it: 'Primi', name_en: 'First courses', path: 'Primi'},
    {slug: 'sughi', name_it: 'Sughi', name_en: 'Sauces', description_it: 'Sughi e condimenti per la pasta', path: 'Sughi'},
    {slug: 'ragu', name_it: 'Ragù', name_en: 'Ragù', path: 'Sughi › Ragù'},
    {slug: 'dessert', name_it: 'Dessert', name_en: 'Desserts', path: 'Dessert'},
    {slug: 'vecchia', name_it: 'Ragù vecchi', name_en: 'Old', archived: true},
  ]
  const recipes = [
    {slug: 'ragu-bianco', category: 'ragu', text: 'Ragù bianco di vitello sedano carota cipolla vino bianco'},
    {slug: 'cheesecake', category: 'dessert', text: 'Cheesecake formaggio fresco biscotti burro zucchero'},
  ]
  it('ranks by category names and similar recipes, with reasons', () => {
    const result = suggestCategories({title: 'Ragù di manzo', ingredients: ['manzo', 'carota', 'sedano', 'vino rosso']}, categories, recipes)
    expect(result[0]).toMatchObject({slug: 'ragu', path: 'Sughi › Ragù'})
    expect(result[0].reasons.join(' ')).toMatch(/ragu-bianco/)
    expect(result.map(item => item.slug)).not.toContain('vecchia')
    expect(suggestCategories({title: 'Torta al formaggio', ingredients: ['biscotti', 'burro', 'zucchero']}, categories, recipes)[0].slug)
      .toBe('dessert')
    expect(suggestCategories({title: 'Xyz'}, categories, recipes)).toEqual([])
  })
})
