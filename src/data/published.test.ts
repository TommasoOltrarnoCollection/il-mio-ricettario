import { describe, expect, it } from 'vitest'
import { mapPublishedRow } from './published'

// Nutrition tables as written by the recipe template (Pro, Cho, Fat, Kcal).
function row(table: string) {
  const text = (locale: string, state: string) => ({
    locale, translation_state: state, title: locale === 'it' ? 'Prova' : 'Test', description: '',
    sections: [{ heading: locale === 'it' ? 'VALORI NUTRIZIONALI' : 'NUTRITIONAL VALUES', level: 2, raw: table }],
  })
  return {
    id: '11111111-1111-4111-8111-111111111111', slug: 'prova', status: 'published', category: 'primi', revision: 3,
    base_yield: 2, yield_unit: 'porzioni', recipe_texts: [text('it', 'original'), text('en', 'reviewed')],
    recipe_ingredients: [], recipe_links: [], recipe_photos: [],
  }
}

describe('nutrition table', () => {
  it('reads Pro/Cho/Fat/Kcal with grams written in the cells', () => {
    const table = '## VALORI NUTRIZIONALI\n\n|      | x 100g | x porzione |\n| ---- | ------ | ---------- |\n' +
      '| Pro  | 11,3g  | 38,3g      |\n| Cho  | 21,1g  | 71,5g      |\n| Fat  | 15,5g  | 52,6g      |\n| Kcal | 271    | 919        |\n'
    const nutrition = mapPublishedRow(row(table))?.nutrition
    expect(nutrition?.per100g).toEqual({ protein: 11.3, carbs: 21.1, fat: 15.5, kcal: 271 })
    expect(nutrition?.perServing).toEqual({ protein: 38.3, carbs: 71.5, fat: 52.6, kcal: 919 })
  })
  it('reads Pro/Cho/Fat as grams when the cells have no unit', () => {
    const table = '## VALORI NUTRIZIONALI\n\n|      | x 100g | x porzione (1/8) |\n| ---- | ------ | ---------------- |\n' +
      '| Pro  | 5,8    | 12,2             |\n| Cho  | 22,9   | 47,8             |\n| Fat  | 27,2   | 56,8             |\n| Kcal | 359    | 749              |\n'
    const nutrition = mapPublishedRow(row(table))?.nutrition
    expect(nutrition?.per100g).toEqual({ protein: 5.8, carbs: 22.9, fat: 27.2, kcal: 359 })
    expect(nutrition?.perServing).toEqual({ protein: 12.2, carbs: 47.8, fat: 56.8, kcal: 749 })
  })
  it('still ignores a unitless value whose label does not state grams', () => {
    const table = '## VALORI NUTRIZIONALI\n\n|      | x 100g |\n| ---- | ------ |\n| Proteine | 5,8 |\n| Kcal | 359 |\n'
    expect(mapPublishedRow(row(table))?.nutrition?.per100g).toEqual({ kcal: 359 })
  })
})

describe('nutrition table: thousands and sub-items', () => {
  it('reads an Italian thousands separator as thousands, not as a decimal', () => {
    const table = '## VALORI NUTRIZIONALI\n\n|      | x 100g | x porzione |\n| ---- | ------ | ---------- |\n' +
      '| Pro  | 20,1   | 70,3       |\n| Kcal | 303    | 1.061      |\n'
    expect(mapPublishedRow(row(table))?.nutrition?.perServing).toEqual({ protein: 70.3, kcal: 1061 })
  })
  it('reads a main nutrient whose label mentions sub-items in brackets', () => {
    const table = '## VALORI NUTRIZIONALI\n\n|      | x 100g |\n| ---- | ------ |\n' +
      '| Carboidrati (di cui zuccheri 5 g) | 30 g |\n| Grassi (di cui saturi 3 g) | 10 g |\n| Energia kcal (kJ) | 270 |\n'
    expect(mapPublishedRow(row(table))?.nutrition?.per100g).toEqual({ carbs: 30, fat: 10, kcal: 270 })
  })
  it('ignores an energy row in kJ, also with a unit in brackets', () => {
    const table = '## VALORI NUTRIZIONALI\n\n|      | x 100g |\n| ---- | ------ |\n| Energia (kJ) | 1255 kcal |\n| Energia (kcal) | 300 |\n'
    expect(mapPublishedRow(row(table))?.nutrition?.per100g).toEqual({ kcal: 300 })
  })
  it('keeps the main nutrient when sub-items follow it', () => {
    const table = '## VALORI NUTRIZIONALI\n\n|      | x 100g |\n| ---- | ------ |\n' +
      '| Grassi | 20 g |\n| Grassi saturi | 8 g |\n| Carboidrati | 30 g |\n| di cui zuccheri | 5 g |\n| Kcal | 380 |\n'
    expect(mapPublishedRow(row(table))?.nutrition?.per100g).toEqual({ fat: 20, carbs: 30, kcal: 380 })
  })
})
