import { describe, expect, it } from 'vitest'
import { checkRecipe, extractNumbers, parseNutritionTable, type Finding } from './recipeCheck.ts'

// Fixtures are loosely typed on purpose: tests mutate rows the way PostgREST would return them.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>

const itMethod = '## PREPARAZIONE\n\n###### 1. Cuocere\nCuocere 10 minuti a 180 °C.\n\n###### 2. Servire\nServire subito.'
const enMethod = '## PREPARATION\n\n###### 1. Cook\nCook for 10 minutes at 180 °C.\n\n###### 2. Serve\nServe immediately.'
const itNutrition = '## VALORI NUTRIZIONALI\n\nStima.\n\n|Nutriente|x 100 g|x porzione (1/4)|\n|---|---|---|\n|Pro|10,0 g|40,0 g|\n|Cho|20,0 g|80,0 g|\n|Fat|10,0 g|40,0 g|\n|Kcal|210|840|\n'
const enNutrition = '## NUTRITIONAL VALUES\n\nEstimate.\n\n|Nutrient|per 100 g|per serving (1/4)|\n|---|---|---|\n|Protein|10.0 g|40.0 g|\n|Carbohydrates|20.0 g|80.0 g|\n|Fat|10.0 g|40.0 g|\n|Kcal|210|840|\n'
const itInfo = "## INFORMAZIONI\n\n|Informazione|Valore|\n|---|---|\n|Tempo preparazione|15'|\n|Tempo cottura|30'|\n|Tempo totale|45'|\n|Porzioni|4|\n|Difficoltà|2/5|\n"
const enInfo = '## INFORMATION\n\n|Information|Value|\n|---|---|\n|Preparation time|15 min|\n|Cooking time|30 min|\n|Total time|45 min|\n|Servings|4|\n|Difficulty|2/5|\n'
const itIngredients = '## INGREDIENTI\n\n'
const enIngredients = '## INGREDIENTS\n\n'

function sectionsOf(markdown: string) {
  return Array.from(markdown.matchAll(/^(#{1,6})[ \t]+(.+?)[ \t]*\r?\n([\s\S]*?)(?=^#{1,6}[ \t]+|(?![\s\S]))/gm),
    m => ({ level: m[1].length, heading: m[2], raw: m[0] }))
}

function recipe(over: Row = {}): Row {
  const itBody = [itInfo, itNutrition, itIngredients, itMethod].join('\n')
  const enBody = [enInfo, enNutrition, enIngredients, enMethod].join('\n')
  return {
    id: '00000000-0000-4000-8000-000000000001', slug: 'prova', category: 'primi', status: 'published',
    base_yield: 4, yield_unit: 'porzioni', difficulty: 2, revision: 3,
    metadata: { info_raw: itInfo, portions_raw: '4', nutrition_raw: itNutrition },
    recipe_texts: [
      { locale: 'it', translation_state: 'original', title: 'Pasta', description: 'Buona', sections: sectionsOf(itBody), translated_markdown: '' },
      { locale: 'en', translation_state: 'reviewed', title: 'Pasta', description: 'Good', sections: sectionsOf(enBody), translated_markdown: enBody },
    ],
    recipe_ingredients: [
      { ordinal: 0, text_it: 'Farina 00 – 200 g', text_en: 'Italian 00 flour – 200 g', quantity: 200, unit: 'g', scalable: true, group_it: 'Per la pasta', group_en: 'For the pasta' },
      { ordinal: 1, text_it: 'Olio – 2 cucchiai', text_en: 'Oil – 2 tablespoons', quantity: 2, unit: 'cucchiai', scalable: true, group_it: 'Per la pasta', group_en: 'For the pasta' },
      { ordinal: 2, text_it: 'Sale – q.b.', text_en: 'Salt – to taste', quantity: null, unit: null, scalable: false, group_it: 'Per la pasta', group_en: 'For the pasta' },
    ],
    recipe_photos: [{ ordinal: 0, object_path: 'x', alt_it: 'Un piatto', alt_en: 'A dish' }],
    ...over,
  }
}

/** Replaces text in every stored section of one locale (and in the translated markdown). */
function edit(row: Row, locale: 'it' | 'en', from: string | RegExp, to: string): Row {
  const copy = structuredClone(row)
  const text = copy.recipe_texts.find((t: Row) => t.locale === locale)
  for (const s of text.sections) s.raw = s.raw.replace(from, to)
  text.translated_markdown = text.translated_markdown.replace(from, to)
  if (locale === 'it') {
    copy.metadata.info_raw = copy.metadata.info_raw.replace(from, to)
    copy.metadata.nutrition_raw = copy.metadata.nutrition_raw.replace(from, to)
  }
  return copy
}
const has = (findings: Finding[], campo: RegExp | string, livello?: Finding['livello']) =>
  findings.some(f => (typeof campo === 'string' ? f.campo === campo : campo.test(f.campo)) && (!livello || f.livello === livello))
// The fixture has no approved photo, so the photo warning is ignored here.
const quiet = (row: Row) => checkRecipe(row).filter(f => !/^foto/.test(f.campo))

describe('checkRecipe baseline', () => {
  it('accepts a coherent recipe', () => {
    expect(quiet(recipe())).toEqual([])
  })
  it('never throws on garbage input', () => {
    for (const input of [null, undefined, 42, 'x', [], {}, { status: 'published' }, { recipe_texts: 'x', recipe_ingredients: [null, 3] }]) {
      expect(() => checkRecipe(input)).not.toThrow()
    }
    expect(checkRecipe(null).length).toBeGreaterThan(0)
  })
})

describe('bilinguismo', () => {
  it('flags missing titles', () => {
    const row = recipe(); row.recipe_texts[1].title = ' '
    expect(has(checkRecipe(row), 'titolo.en', 'errore')).toBe(true)
    const row2 = recipe(); row2.recipe_texts[0].title = ''
    expect(has(checkRecipe(row2), 'titolo.it', 'errore')).toBe(true)
  })
  it('flags a published recipe whose English text is not reviewed', () => {
    const row = recipe(); row.recipe_texts[1].translation_state = 'draft'
    expect(has(checkRecipe(row), 'recipe_texts.en', 'errore')).toBe(true)
    const draft = recipe({ status: 'draft' }); draft.recipe_texts[1].translation_state = 'draft'
    expect(has(checkRecipe(draft), 'recipe_texts.en', 'errore')).toBe(false)
  })
  it('flags a different number of steps', () => {
    const row = recipe()
    row.recipe_texts[1].sections = row.recipe_texts[1].sections.filter((s: Row) => !/^2\./.test(s.heading))
    const found = checkRecipe(row).find(f => f.campo === 'procedimento')
    expect(found?.livello).toBe('errore')
    expect(found?.messaggio).toBe('2 passaggi in italiano, 1 in inglese')
  })
  it('flags empty steps and a missing method', () => {
    const row = edit(recipe(), 'it', 'Servire subito.', '')
    expect(checkRecipe(row)).toContainEqual({ livello: 'errore', campo: 'procedimento.2', messaggio: 'Passaggio 2: testo vuoto in italiano' })
    const none = recipe(); for (const t of none.recipe_texts) t.sections = t.sections.filter((s: Row) => !/PREPAR/i.test(s.heading))
    expect(checkRecipe(none).find(f => f.campo === 'procedimento')?.messaggio).toMatch(/Nessun passaggio/)
  })
  it('flags ingredients without English text', () => {
    const row = recipe(); row.recipe_ingredients[2].text_en = ''
    expect(checkRecipe(row)).toContainEqual({ livello: 'errore', campo: 'ingredienti.3.text_en', messaggio: 'Ingrediente 3: testo inglese mancante' })
  })
  it('flags inconsistent groups', () => {
    const missing = recipe(); missing.recipe_ingredients[1].group_en = ''
    expect(has(checkRecipe(missing), 'ingredienti.2.gruppo', 'errore')).toBe(true)
    const split = recipe(); split.recipe_ingredients[2].group_en = 'For the sauce'
    expect(checkRecipe(split).find(f => f.campo === 'ingredienti.3.gruppo')?.messaggio).toMatch(/due traduzioni/)
    // A base list followed by one named group is a normal layout and must stay quiet.
    const mixed = recipe(); mixed.recipe_ingredients[0].group_it = ''; mixed.recipe_ingredients[0].group_en = ''
    expect(quiet(mixed)).toEqual([])
  })
})

describe('numeri IT contro EN', () => {
  it('extracts decimals, thousands, fractions and ranges consistently', () => {
    const values = (text: string, lang: 'it' | 'en') => extractNumbers(text, lang).map(n => n.value)
    expect(values('1,5 l', 'it')).toEqual([1.5])
    expect(values('1.5 l', 'en')).toEqual([1.5])
    expect(values('1.100 g', 'it')).toEqual([1100])
    expect(values('1,100 g', 'en')).toEqual([1100])
    expect(values('½ limone', 'it')).toEqual([0.5])
    expect(values('1 ½ cucchiai', 'it')).toEqual([1.5])
    expect(values('1/4 della scorza', 'it')).toEqual([0.25])
    expect(values('55–58 °C', 'it')).toEqual([55, 58])
    expect(values('1. Cuocere per 3 minuti', 'it')).toEqual([3])
  })
  it('accepts equivalent notations', () => {
    const row = recipe()
    row.recipe_ingredients[0].text_it = 'Latte – 1,5 l'; row.recipe_ingredients[0].text_en = 'Milk – 1.5 l'; row.recipe_ingredients[0].quantity = 1.5; row.recipe_ingredients[0].unit = 'l'
    row.recipe_ingredients[1].text_it = 'Limone – ½'; row.recipe_ingredients[1].text_en = 'Lemon – 1/2'; row.recipe_ingredients[1].quantity = 0.5; row.recipe_ingredients[1].unit = null
    row.recipe_ingredients[2].text_it = 'Uova – 2'; row.recipe_ingredients[2].text_en = 'Eggs – 2'
    const found = quiet(row).filter(f => /^ingredienti/.test(f.campo) && f.campo !== 'ingredienti.2.unit')
    expect(found).toEqual([])
    const range = edit(recipe(), 'it', 'Cuocere 10 minuti a 180 °C.', 'Cuocere 55–58 minuti a 180 °C.')
    expect(has(checkRecipe(edit(range, 'en', 'Cook for 10 minutes', 'Cook for 55–58 minutes')), /^procedimento/)).toBe(false)
  })
  it('flags a changed ingredient quantity as error, with the Italian wording', () => {
    const row = recipe(); row.recipe_ingredients[0].text_en = 'Italian 00 flour – 250 g'
    expect(checkRecipe(row)).toContainEqual({ livello: 'errore', campo: 'ingredienti.1', messaggio: 'Ingrediente 1: 200 g in italiano, 250 g in inglese' })
  })
  it('flags a lone extra number only as warning', () => {
    const row = recipe(); row.recipe_ingredients[2].text_en = 'Salt – 5 g'
    expect(has(checkRecipe(row), 'ingredienti.3', 'avviso')).toBe(true)
    expect(has(checkRecipe(row), 'ingredienti.3', 'errore')).toBe(false)
  })
  it('flags a substituted number in a step, and warns on imperial conversions', () => {
    const wrong = edit(recipe(), 'en', '180 °C', '190 °C')
    expect(checkRecipe(wrong).find(f => f.campo === 'procedimento.1')).toEqual(
      { livello: 'errore', campo: 'procedimento.1', messaggio: 'Passaggio 1: 180 °C in italiano, 190 °C in inglese' })
    const imperial = edit(recipe(), 'en', '180 °C', '180 °C (356 °F)')
    const f = checkRecipe(imperial).find(x => x.campo === 'procedimento.1')
    expect(f?.livello).toBe('avviso')
  })
  it('flags a changed time in the information table', () => {
    const row = edit(recipe(), 'en', '|Cooking time|30 min|', '|Cooking time|35 min|')
    expect(has(checkRecipe(row), 'informazioni', 'errore')).toBe(true)
  })
})

describe('quantità strutturate', () => {
  it('flags a quantity that is not in the Italian text', () => {
    const row = recipe(); row.recipe_ingredients[0].quantity = 250
    expect(has(checkRecipe(row), 'ingredienti.1.quantity', 'errore')).toBe(true)
  })
  it('flags scalable without quantity', () => {
    const row = recipe(); row.recipe_ingredients[2].scalable = true
    expect(has(checkRecipe(row), 'ingredienti.3.scalable', 'errore')).toBe(true)
  })
  it('flags a unit that contradicts the text, and warns on a missing unit', () => {
    const row = recipe(); row.recipe_ingredients[0].unit = 'ml'
    expect(has(checkRecipe(row), 'ingredienti.1.unit', 'errore')).toBe(true)
    const none = recipe(); none.recipe_ingredients[0].unit = null
    expect(has(checkRecipe(none), 'ingredienti.1.unit', 'avviso')).toBe(true)
    const word = recipe(); word.recipe_ingredients[1].unit = 'spicchio'
    expect(has(checkRecipe(word), 'ingredienti.2.unit', 'avviso')).toBe(true)
  })
  it('accepts legacy rows with no structured quantity and plural/singular unit words', () => {
    const row = recipe(); row.recipe_ingredients[1].unit = 'cucchiaio'
    expect(quiet(row)).toEqual([])
    const legacy = recipe(); for (const i of legacy.recipe_ingredients) { i.quantity = null; i.unit = null; i.scalable = false }
    expect(quiet(legacy)).toEqual([])
  })
})

describe('porzioni', () => {
  it('flags a missing yield and an invalid base_yield', () => {
    const none = edit(recipe({ base_yield: null, yield_unit: null }), 'it', '|Porzioni|4|\n', '')
    none.metadata.portions_raw = ''
    expect(has(checkRecipe(none), 'porzioni', 'errore')).toBe(true)
    expect(has(checkRecipe({ ...none, revision: 2 }), 'porzioni', 'avviso')).toBe(true)
    expect(has(checkRecipe({ ...none, revision: 2 }), 'porzioni', 'errore')).toBe(false)
    expect(has(checkRecipe(recipe({ base_yield: 0 })), 'porzioni', 'errore')).toBe(true)
  })
  it('degrades to a warning when only a textual yield exists', () => {
    const row = recipe({ base_yield: null, yield_unit: null }); row.metadata.portions_raw = '2-3'
    const found = checkRecipe(row).filter(f => f.campo === 'porzioni')
    expect(found.map(f => f.livello)).toEqual(['avviso'])
  })
  it('flags portions_raw and the table disagreeing with base_yield', () => {
    expect(has(checkRecipe(recipe({ base_yield: 6 })), 'porzioni', 'errore')).toBe(true)
    const raw = recipe(); raw.metadata.portions_raw = '5'
    expect(checkRecipe(raw).find(f => f.campo === 'porzioni')?.messaggio).toMatch(/portions_raw/)
  })
  it('accepts "10 da 50 g" and prefers the Porzioni row to Quantità', () => {
    const info = "## INFORMAZIONI\n\n|Informazione|Valore|\n|---|---|\n|Tempo totale|30'|\n|Quantità|500 g|\n|Porzioni|10 da 50 g|\n"
    const row = recipe({ base_yield: 10, yield_unit: 'da 50 g' }); row.metadata.info_raw = info; row.metadata.portions_raw = '10 da 50 g'
    expect(checkRecipe(row).some(f => f.campo === 'porzioni' && f.livello === 'errore')).toBe(false)
  })
  it('warns when the information table is missing', () => {
    const row = recipe(); row.metadata.info_raw = ''
    for (const t of row.recipe_texts) t.sections = t.sections.filter((s: Row) => !/INFORM/i.test(s.heading))
    expect(has(checkRecipe(row), 'informazioni', 'avviso')).toBe(true)
    expect(has(checkRecipe(recipe()), 'informazioni')).toBe(false)
  })
  it('flags a total time shorter than its parts', () => {
    const row = edit(recipe(), 'it', "|Tempo totale|45'|", "|Tempo totale|20'|")
    expect(has(checkRecipe(row), 'informazioni.tempo', 'avviso')).toBe(true)
  })
})

describe('valori nutrizionali', () => {
  it('parses Pro/Cho/Fat labels and per-serving columns', () => {
    expect(parseNutritionTable(itNutrition, 'it')).toEqual({
      per100: { protein: 10, carbs: 20, fat: 10, kcal: 210 }, serving: { protein: 40, carbs: 80, fat: 40, kcal: 840 },
      servingLabel: 'x porzione (1/4)',
    })
    expect(parseNutritionTable('no table', 'it')).toBeNull()
  })
  it('warns when nutrition is absent or has no per-100 g column', () => {
    const none = recipe(); none.metadata.nutrition_raw = ''
    for (const t of none.recipe_texts) t.sections = t.sections.filter((s: Row) => !/NUTRI/i.test(s.heading))
    expect(has(checkRecipe(none), 'nutrizione', 'avviso')).toBe(true)
    const servingOnly = edit(edit(recipe(), 'it', /\|Nutriente\|x 100 g\|x porzione \(1\/4\)\|/, '|Nutriente|x porzione (1/4)|'), 'it', /\|(Pro|Cho|Fat|Kcal)\|[^|\n]*\|/g, '|$1|')
    expect(checkRecipe(servingOnly).some(f => f.campo === 'nutrizione' && f.livello === 'avviso')).toBe(true)
  })
  it('flags kcal far from 4P+4C+9G, tolerating small gaps', () => {
    const far = edit(edit(recipe(), 'it', '|Kcal|210|840|', '|Kcal|400|1600|'), 'en', '|Kcal|210|840|', '|Kcal|400|1600|')
    expect(has(checkRecipe(far), 'nutrizione.kcal', 'errore')).toBe(true)
    // 210 expected: 235 is within +-15% (and +-25 kcal), so no finding
    const near = edit(edit(recipe(), 'it', '|Kcal|210|840|', '|Kcal|230|920|'), 'en', '|Kcal|210|840|', '|Kcal|230|920|')
    expect(has(checkRecipe(near), 'nutrizione.kcal')).toBe(false)
    // between the tolerance and twice the tolerance: warning only
    const mid = edit(edit(recipe(), 'it', '|Kcal|210|840|', '|Kcal|260|1040|'), 'en', '|Kcal|210|840|', '|Kcal|260|1040|')
    const found = checkRecipe(mid).filter(f => f.campo === 'nutrizione.kcal')
    expect(found.length).toBeGreaterThan(0)
    expect(found.every(f => f.livello === 'avviso')).toBe(true)
  })
  it('flags an implied serving weight that differs between macronutrients', () => {
    const edited = (row: Row) => edit(edit(row, 'it', '|Fat|10,0 g|40,0 g|', '|Fat|10,0 g|20,0 g|'), 'en', '|Fat|10.0 g|40.0 g|', '|Fat|10.0 g|20.0 g|')
    const found = checkRecipe(edited(recipe())).find(f => f.campo === 'nutrizione.porzione')
    expect(found?.livello).toBe('errore')
    expect(found?.messaggio).toMatch(/Peso della porzione incoerente/)
  })
  it('warns when the (1/N) header disagrees with base_yield or a declared weight', () => {
    expect(has(checkRecipe(recipe({ base_yield: 4 })), 'nutrizione.porzione')).toBe(false)
    const row = edit(edit(recipe(), 'it', '(1/4)', '(1/3)'), 'en', '(1/4)', '(1/3)')
    expect(has(checkRecipe(row), 'nutrizione.porzione', 'avviso')).toBe(true)
    const grams = edit(edit(recipe(), 'it', 'x porzione (1/4)', 'x porzione (100 g)'), 'en', 'per serving (1/4)', 'per serving (100 g)')
    expect(has(checkRecipe(grams), 'nutrizione.porzione', 'avviso')).toBe(true)
  })
  it('flags IT and EN tables that differ', () => {
    const row = edit(recipe(), 'en', '|Protein|10.0 g|40.0 g|', '|Protein|11.0 g|40.0 g|')
    expect(checkRecipe(row)).toContainEqual({ livello: 'errore', campo: 'nutrizione.protein', messaggio: 'proteine per 100 g: 10 in italiano, 11 in inglese' })
  })
  it('the site reads the Pro/Cho/Fat/Kcal labels of the template', () => {
    expect(has(checkRecipe(recipe()), 'nutrizione.sito')).toBe(false)
  })
  it('notes labels that the site does not read', () => {
    const row = edit(recipe(), 'it', /\|Cho\|/, '|Carb|')
    expect(has(checkRecipe(row), 'nutrizione.sito', 'avviso')).toBe(true)
  })
})

describe('foto', () => {
  it('warns on a published recipe without photos', () => {
    const row = recipe({ recipe_photos: [] })
    expect(has(checkRecipe(row), 'foto', 'avviso')).toBe(true)
    expect(has(checkRecipe(recipe({ status: 'draft', recipe_photos: [] })), 'foto', 'errore')).toBe(false)
  })
  it('does not warn when the slug has an approved photo', () => {
    expect(has(checkRecipe(recipe({ slug: 'carbonara', recipe_photos: [] })), 'foto')).toBe(false)
  })
  it('warns on missing alt text', () => {
    const row = recipe(); row.recipe_photos[0].alt_en = ''
    expect(has(checkRecipe(row), 'foto.1.alt_en', 'avviso')).toBe(true)
    row.recipe_photos[0].alt_it = ' '
    expect(has(checkRecipe(row), 'foto.1.alt_it', 'avviso')).toBe(true)
  })
})

describe('bozze e formato nativo', () => {
  it('accepts plain ingredient names with structured quantity and unit', () => {
    const row = recipe()
    row.recipe_ingredients[0].text_it = 'Farina 00'
    row.recipe_ingredients[0].text_en = 'Italian 00 flour'
    expect(has(checkRecipe(row), /^ingredienti\.1\./)).toBe(false)
  })
  it('still flags a written amount that differs from the structured quantity', () => {
    const row = recipe()
    row.recipe_ingredients[0].quantity = 250
    expect(has(checkRecipe(row), 'ingredienti.1.quantity', 'errore')).toBe(true)
  })
  it('warns on a draft whose English text is not reviewed yet', () => {
    const row = recipe({ status: 'draft' })
    row.recipe_texts[1].translation_state = 'pending'
    expect(has(checkRecipe(row), 'recipe_texts.en', 'avviso')).toBe(true)
    expect(has(checkRecipe(recipe({ status: 'draft' })), 'recipe_texts.en')).toBe(false)
  })
})

describe('correzioni della revisione indipendente', () => {
  it('ignores sub-items of a nutrient (saturated fat, sugars)', () => {
    let row = edit(recipe(), 'it', '|Fat|10,0 g|40,0 g|', '|Fat|10,0 g|40,0 g|\n|Grassi saturi|4,0 g|16,0 g|')
    row = edit(row, 'en', '|Fat|10.0 g|40.0 g|', '|Fat|10.0 g|40.0 g|\n|Saturated fat|4.0 g|16.0 g|')
    expect(quiet(row)).toEqual([])
    expect(parseNutritionTable('|x|x 100 g|\n|---|---|\n|Grassi|20 g|\n|Grassi saturi|8 g|', 'it')?.per100?.fat).toBe(20)
  })
  it('does not flag a correct thousands separator on the site', () => {
    const row = edit(recipe(), 'it', '|Kcal|210|840|', '|Kcal|210|1.040|')
    const en = edit(row, 'en', '|Kcal|210|840|', '|Kcal|210|1,040|')
    expect(has(checkRecipe(en), 'nutrizione.sito', 'errore')).toBe(false)
  })
  it('does not read the Italian preposition «in» as inches', () => {
    expect(extractNumbers('Cuoci 3 in padella', 'it')[0].imperial).toBe(false)
    expect(extractNumbers('Cut into 3 in pieces', 'en')[0].imperial).toBe(true)
  })
  it('accepts recurring fractions and thousands in ingredient amounts', () => {
    const row = recipe()
    row.recipe_ingredients[0] = { ...row.recipe_ingredients[0], text_it: 'Farina 00 – 1.500 g', text_en: 'Italian 00 flour – 1,500 g', quantity: 1500 }
    row.recipe_ingredients[1] = { ...row.recipe_ingredients[1], text_it: 'Olio – ⅓ cucchiai', text_en: 'Oil – ⅓ tablespoons', quantity: 0.33 }
    expect(checkRecipe(row).filter(f => /^ingredienti\.[12]\./.test(f.campo))).toEqual([])
  })
  it('still flags a quantity that differs by 1%', () => {
    const row = recipe()
    row.recipe_ingredients[0] = { ...row.recipe_ingredients[0], text_it: 'Farina 00 – 202 g', text_en: 'Italian 00 flour – 202 g' }
    expect(has(checkRecipe(row), 'ingredienti.1.quantity', 'errore')).toBe(true)
  })
  it('warns on a draft without any photo', () => {
    const row = recipe({ status: 'draft', recipe_photos: [] })
    expect(has(checkRecipe(row), 'foto', 'avviso')).toBe(true)
  })
})

describe('rifiniture della revisione 2', () => {
  it('never reads an Energy (kJ) row as kcal, also before the kcal row', () => {
    const table = '|x|x 100 g|\n|---|---|\n|Energia (kJ)|1255|\n|Energia (kcal)|300|\n|Proteine|10 g|\n|Carboidrati|40 g|\n|Grassi|11 g|'
    expect(parseNutritionTable(table, 'it')?.per100?.kcal).toBe(300)
  })
  it('stays fast and short on a long text made only of numbers', () => {
    const numbers = Array.from({ length: 6000 }, (_, i) => String(i)).join(' ')
    const row = edit(recipe(), 'it', 'Servire subito.', numbers)
    const start = performance.now()
    const findings = checkRecipe(row)
    expect(performance.now() - start).toBeLessThan(2000)
    expect(Math.max(...findings.map(f => f.messaggio.length))).toBeLessThan(800)
  })
})
