import { describe, expect, it, vi } from 'vitest'

// Simulates the old site bug (thousands read as decimals) to prove that the
// value comparison of nutrizione.sito reports it.
vi.mock('./published.ts', async importOriginal => {
  const real = await importOriginal<typeof import('./published.ts')>()
  return {
    ...real,
    mapPublishedRow: (...args: Parameters<typeof real.mapPublishedRow>) => {
      const mapped = real.mapPublishedRow(...args)
      if (mapped?.nutrition?.perServing?.kcal) mapped.nutrition.perServing.kcal /= 1000
      return mapped
    },
  }
})

const { checkRecipe } = await import('./recipeCheck.ts')

const it100 = '## VALORI NUTRIZIONALI\n\n|Nutriente|x 100 g|x porzione|\n|---|---|---|\n|Pro|10,0 g|40,0 g|\n|Cho|20,0 g|80,0 g|\n|Fat|10,0 g|40,0 g|\n|Kcal|210|1.040|\n'
const en100 = '## NUTRITIONAL VALUES\n\n|Nutrient|per 100 g|per serving|\n|---|---|---|\n|Protein|10.0 g|40.0 g|\n|Carbohydrates|20.0 g|80.0 g|\n|Fat|10.0 g|40.0 g|\n|Kcal|210|1,040|\n'
const section = (raw: string, heading: string) => ({ heading, level: 2, raw })

describe('nutrizione.sito', () => {
  it('reports a site value that differs from the table', () => {
    const findings = checkRecipe({
      id: '00000000-0000-4000-8000-000000000009', slug: 'prova-sito', category: 'primi', status: 'published', revision: 1,
      base_yield: 4, yield_unit: 'porzioni', metadata: { nutrition_raw: it100 },
      recipe_texts: [
        { locale: 'it', translation_state: 'original', title: 'Prova', description: '', sections: [section(it100, 'VALORI NUTRIZIONALI')] },
        { locale: 'en', translation_state: 'reviewed', title: 'Test', description: '', sections: [section(en100, 'NUTRITIONAL VALUES')] },
      ],
      recipe_ingredients: [], recipe_links: [], recipe_photos: [],
    })
    expect(findings).toContainEqual({ livello: 'errore', campo: 'nutrizione.sito', messaggio: 'Il sito mostra kcal per porzione 1,04 invece di 1040' })
  })
  it('reads nested metadata like the site projection does', () => {
    // Nutrition only in metadata.nutrition_raw, as an MCP row returns it: the site reads it there.
    const findings = checkRecipe({
      id: '00000000-0000-4000-8000-000000000010', slug: 'prova-metadati', category: 'primi', status: 'published', revision: 1,
      base_yield: 4, yield_unit: 'porzioni', metadata: { nutrition_raw: it100 },
      recipe_texts: [
        { locale: 'it', translation_state: 'original', title: 'Prova', description: '', sections: [] },
        { locale: 'en', translation_state: 'reviewed', title: 'Test', description: '', sections: [] },
      ],
      recipe_ingredients: [], recipe_links: [], recipe_photos: [],
    })
    expect(findings).toContainEqual({ livello: 'errore', campo: 'nutrizione.sito', messaggio: 'Il sito mostra kcal per porzione 1,04 invece di 1040' })
  })
})
