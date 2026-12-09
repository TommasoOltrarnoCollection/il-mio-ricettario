import { describe, expect, it } from 'vitest'
import { mapLabRow } from './mapLab'

const draft = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001', slug: 'torta-prova', status: 'draft', revision: 2,
  category: 'dessert', base_yield: 8, yield_unit: 'porzioni', difficulty: null,
  info_raw: '| Preparazione | 20 min |\n| Cottura | 40 min |\n| Tempo totale | 1 h |',
  recipe_texts: [{locale: 'it', title: 'Torta di prova', description: 'Sperimentale', translation_state: 'original',
    sections: [{heading: 'Preparazione', level: 2, raw: '## Preparazione\nCuoci a 160 °C per 40 minuti.'}]}],
  recipe_ingredients: [{ordinal: 0, group_it: '', group_en: '', text_it: 'Farina – 200 g', text_en: '', quantity: 200, unit: 'g', scalable: true}],
  recipe_links: [],
  recipe_photos: [{object_path: 'x/mcp/y/z.webp', ordinal: 0}],
}

describe('mapLabRow', () => {
  it('shows an Italian-only draft with scaling, total time and kitchen steps', () => {
    const recipe = mapLabRow(draft)!
    expect(recipe.title.it).toBe('Torta di prova')
    expect(recipe.title.en).toBe('Torta di prova')
    expect(recipe.servings).toBe(8)
    expect(recipe.minutes).toBe(60)
    expect(recipe.steps.length).toBeGreaterThan(0)
    expect(recipe.ingredients[0].items[0].scalable).toBe(true)
    expect(recipe.image).toBe('')
  })
  it('rejects rows without Italian text', () => {
    expect(mapLabRow({...draft, recipe_texts: []})).toBeNull()
  })
})
