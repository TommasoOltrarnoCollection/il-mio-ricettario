import { describe, expect, it, vi } from 'vitest'
import { loadPublished, publicConfig, readPhoto } from './catalog'
import { demoRecipes } from './demo'
import { formatIngredientQuantity, scaledMoldServings, searchRecipes, yieldLabel } from './model'
import { mapPublishedRow, storagePhotoPath } from './published'

const config = {url: 'https://example.invalid', key: 'sb_publishable_example'}
function published(id = 'a') {
  return {
    id, slug: 'pane-' + id, status: 'published', category:'pane-schiacciata', revision:2, base_yield:4,
    yield_unit:'porzioni', portions_raw:'4', difficulty:2, info_raw:'| Tempo totale | 1 ora 5 min |',
    recipe_texts: [
      {locale:'it', translation_state:'original', title:'Pane al rosmarino', description:'Una pagnotta.',
        sections:[
          {level:2, heading:'PREPARAZIONE', raw:'## PREPARAZIONE\n'},
          {level:6, heading:'1. Impasto', raw:'###### 1. Impasto\nImpasta la farina.\n'},
          {level:2, heading:'CONSIGLI', raw:'## CONSIGLI\nFai raffreddare.\n'},
          {level:2, heading:'VALORI NUTRIZIONALI', raw:'## VALORI NUTRIZIONALI\n|Valori|x 100 g|x porzione|\n|---|---|---|\n|Kcal|100|300|'},
        ]},
      {locale:'en', translation_state:'reviewed', title:'Rosemary bread', description:'A loaf.',
        sections:[], translated_markdown:'## Method\n###### 1. Knead\nKnead the flour.\n## Tips\nAllow to cool.\n## Nutrition\n|Nutrient|Per 100 g|Per serving|\n|Energy|100 kcal|300 kcal|'},
    ],
    recipe_ingredients:[
      {ordinal:2, group_it:'Impasto', group_en:'Dough', text_it:'Sale – q.b.', text_en:'Salt — to taste', quantity:null, unit:null, scalable:false},
      {ordinal:0, group_it:'Impasto', group_en:'Dough', text_it:'Farina – 350 g', text_en:'Flour — 350 g', quantity:'350', unit:'g', scalable:true},
    ],
    recipe_links:[{ordinal:0, target_recipe_id:'b'}, {ordinal:1, target_recipe_id:'secret'}],
    recipe_photos:[{ordinal:0, object_path:'author/prova.webp', alt_it:'Una pagnotta', alt_en:'A loaf', provenance:'real'}],
  }
}
const memory = (offline = true) => {
  const values = new Map<string,string>()
  if (offline) values.set('ricettario.offline.v1', 'enabled')
  return {getItem:(k: string) => values.get(k) ?? null, setItem:(k:string,v:string) => {values.set(k,v)}, removeItem:(k:string)=>{values.delete(k)}}
}

describe('Brace catalog', () => {
  it('requires a public frontend key and valid endpoint, and allows a local anonymous test stack', () => {
    expect(publicConfig('', '')).toBeNull()
    expect(() => publicConfig(config.url, 'sb_secret_test')).toThrow()
    expect(() => publicConfig('http://remote.invalid', config.key)).toThrow()
    expect(() => publicConfig('https://user:pw@example.invalid', config.key)).toThrow()
    expect(publicConfig('http://127.0.0.1:54321', config.key)?.url).toBe('http://127.0.0.1:54321')
  })
  it('finds both languages and accentless queries and scales demo ingredients from four to six', () => {
    expect(searchRecipes(demoRecipes,'rosemary farina').map(recipe=>recipe.id)).toEqual(['bread'])
    expect(searchRecipes(demoRecipes,'tiramisu').map(recipe=>recipe.id)).toEqual(['dessert'])
    const flour = demoRecipes[1].ingredients[0].items[0]
    expect(formatIngredientQuantity(flour,4,6,'it')).toBe('750 g')
    expect(formatIngredientQuantity({...flour, amount:0.0001}, 10, 1, 'it')).toBe('0,00001 g')
  })
  it('maps PR #2 section records, reviewed English Markdown, timing, notes, photos and original nutrition', () => {
    const recipe = mapPublishedRow(published())!
    expect(recipe.steps).toEqual([{title:{it:'Impasto',en:'Knead'},text:{it:'Impasta la farina.',en:'Knead the flour.'},timer:0}])
    expect(recipe.minutes).toBe(65)
    expect(recipe.notes.en).toContain('Allow to cool.')
    expect(recipe.nutrition?.raw?.en).toContain('300 kcal')
    expect(recipe.nutrition?.per100g).toEqual({kcal:100})
    expect(recipe.nutrition?.perServing).toEqual({kcal:300})
    expect(recipe.image).toBe('')
    const approved = mapPublishedRow({...published(), slug:'carbonara'})!
    expect(approved.image).toMatch(/assets\/approved\/carbonara-b85a2ca2\.webp$/)
    expect(approved.thumbnail).toMatch(/assets\/approved\/carbonara-b85a2ca2-thumb\.webp$/)
    expect(recipe.ingredients[0].items[0].id).toBe('2/0')
    expect(formatIngredientQuantity(recipe.ingredients[0].items[0],4,6,'en')).toBe('525 g')
    expect(recipe.ingredients[0].items[1].name.en).toBe('Salt — to taste')
    const ambiguous = published()
    ambiguous.recipe_ingredients[1].text_it = 'Farina – 350 g circa'
    expect(mapPublishedRow(ambiguous)?.ingredients[0].items[0].scalable).toBe(false)
    expect(mapPublishedRow({...published(),status:'draft'})).toBeNull()
    const pending = published()
    pending.recipe_texts[1].translation_state = 'pending'
    expect(mapPublishedRow(pending)).toBeNull()
  })
  it('recovers measured legacy weights and shows variable total times without inventing missing values', () => {
    const source = published()
    source.recipe_ingredients = [
      {ordinal:0,group_it:'Per la torta',group_en:'For the cake',text_it:'Mele Golden o Renette – 900 g (peso intero)',text_en:'Golden apples — 900 g (whole weight)',quantity:null,unit:null,scalable:false},
      {ordinal:1,group_it:'Per la torta',group_en:'For the cake',text_it:'Sale – q.b.',text_en:'Salt — to taste',quantity:null,unit:null,scalable:false},
    ]
    source.info_raw = "| Tempo totale | 3 h 30'–4 h 30' |"
    const recipe = mapPublishedRow(source)!
    const apples = recipe.ingredients[0].items[0]
    expect(apples.name.it).toBe('Mele Golden o Renette (peso intero)')
    expect(apples.scalable).toBe(true)
    expect(formatIngredientQuantity(apples,4,8,'it')).toBe('1800 g')
    expect(recipe.ingredients[0].items[1]).toMatchObject({amount:null,scalable:false})
    expect(recipe.timeLabel?.it).toBe('3 h 30 min–4 h 30 min')
    expect(recipe.minutes).toBeNull()
    const missing = mapPublishedRow({...source, info_raw:''})!
    expect(missing.timeLabel).toEqual({it:'Tempo non indicato', en:'Time not specified'})
    const ambiguous = {...source, recipe_ingredients:[{...source.recipe_ingredients[0], text_it:'Mele – 800–900 g',text_en:'Apples – 800–900 g'}]}
    expect(mapPublishedRow(ambiguous)!.ingredients[0].items[0].scalable).toBe(true)
    expect(formatIngredientQuantity(mapPublishedRow(ambiguous)!.ingredients[0].items[0],4,8,'it')).toBe('1600–1800 g')
    ambiguous.recipe_ingredients[0].text_en = 'Apples – 700–900 g'
    expect(mapPublishedRow(ambiguous)!.ingredients[0].items[0].scalable).toBe(false)
  })
  it('scales bilingual legacy piece counts, secondary weights, source notes, and ranges without touching q.b.', () => {
    const source = published()
    source.recipe_ingredients = [
      {ordinal:0,group_it:'',group_en:'',text_it:'Scalogni – 2 (80 g)',text_en:'Shallots – 2 (80 g)',quantity:null,unit:null,scalable:false},
      {ordinal:1,group_it:'',group_en:'',text_it:'Castagne fresche con buccia – 400 g (circa 250 g pulite)',text_en:'Fresh chestnuts in their shells – 400 g (about 250 g peeled)',quantity:null,unit:null,scalable:false},
      {ordinal:2,group_it:'',group_en:'',text_it:'Brodo di carne – 300 ml circa',text_en:'Meat stock – approximately 300 ml',quantity:null,unit:null,scalable:false},
      {ordinal:3,group_it:'',group_en:'',text_it:'Lime – 1',text_en:'Lime – 1',quantity:null,unit:null,scalable:false},
      {ordinal:4,group_it:'',group_en:'',text_it:'Timo fresco – 2–3 rametti',text_en:'Fresh thyme – 2–3 sprigs',quantity:null,unit:null,scalable:false},
      {ordinal:5,group_it:'',group_en:'',text_it:'Sale – q.b.',text_en:'Salt – to taste',quantity:null,unit:null,scalable:false},
      {ordinal:6,group_it:'',group_en:'',text_it:'Uova – 2',text_en:'Eggs – 2',quantity:null,unit:null,scalable:false},
      {ordinal:7,group_it:'',group_en:'',text_it:'Farina – q.b. (circa 20 g)',text_en:'Flour – as needed (approximately 20 g)',quantity:null,unit:null,scalable:false},
    ]
    const items = mapPublishedRow(source)!.ingredients[0].items
    expect(formatIngredientQuantity(items[0],4,8,'it')).toBe('4 (160 g)')
    expect(formatIngredientQuantity(items[1],4,8,'it')).toBe('800 g (circa 500 g pulite)')
    expect(formatIngredientQuantity(items[2],4,8,'en')).toBe('600 ml (approximately)')
    expect(formatIngredientQuantity(items[3],4,8,'it')).toBe('2')
    expect(formatIngredientQuantity(items[4],4,8,'it')).toBe('4–6 rametti')
    expect(items[5]).toMatchObject({scalable:false,amount:null,name:{it:'Sale – q.b.'}})
    expect(formatIngredientQuantity(items[6],4,8,'it')).toBe('200 g (4 uova)')
    expect(formatIngredientQuantity(items[7],4,8,'it')).toBe('40 g (q.b., circa)')
    const corrected = {...source, revision:3}
    const later = mapPublishedRow(corrected)!.ingredients[0].items
    expect(later[0].scalable).toBe(false)
    expect(later[1].amount).toBeNull()
  })
  it('makes no-yield historical marinades scalable only by an explicit batch multiplier', () => {
    const source = published()
    source.recipe_ingredients = [
      {ordinal:0,group_it:'',group_en:'',text_it:'Miele – 2 cucchiai',text_en:'Honey – 2 tablespoons',quantity:'2',unit:'cucchiai',scalable:false},
      {ordinal:1,group_it:'',group_en:'',text_it:'Aglio – 1 spicchio',text_en:'Garlic – 1 clove',quantity:null,unit:null,scalable:false},
      {ordinal:2,group_it:'',group_en:'',text_it:'Sale – q.b.',text_en:'Salt – to taste',quantity:null,unit:null,scalable:false},
    ]
    const original = mapPublishedRow({...source,base_yield:null,yield_unit:'',portions_raw:''})!
    expect(original.servings).toBeNull()
    expect(original.multiplierBase).toBe(1)
    expect(yieldLabel(original,3,'it')).toBe('×3')
    expect(formatIngredientQuantity(original.ingredients[0].items[0],1,3,'it')).toBe('6 cucchiai')
    expect(formatIngredientQuantity(original.ingredients[0].items[1],1,3,'en')).toBe('3 clove')
    expect(original.ingredients[0].items[2].scalable).toBe(false)
    const later = mapPublishedRow({...source,base_yield:null,revision:3})!
    expect(later.multiplierBase).toBeUndefined()
  })
  it('shows a 500 g muesli batch as grams while scaling ingredients once per 50 g step', () => {
    const source = published()
    const batch = mapPublishedRow({...source,base_yield:10,yield_unit:'da 50 g',portions_raw:'10 da 50 g'})!
    expect(batch.gramBatchSize).toBe(50)
    expect(batch.servings).toBe(10)
    expect(yieldLabel(batch,10,'it')).toBe('500 g')
    expect(yieldLabel(batch,12,'en')).toBe('600 g')
    expect(batch.ingredients[0].items[0].amount).toBe(350)
    expect(formatIngredientQuantity(batch.ingredients[0].items[0],10,12,'it')).toBe('420 g')
  })
  it('preserves ranges, non-serving yields, unscalable wording and unsafe photo paths', () => {
    const recipe = mapPublishedRow({...published(), base_yield:null, portions_raw:'2–3',
      recipe_photos:[{ordinal:0,object_path:'../private.jpg',provenance:'real'}]})!
    expect(recipe.servings).toBeNull()
    expect(recipe.yieldLabel.it).toBe('2–3')
    expect(recipe.multiplierBase).toBe(1)
    expect(recipe.ingredients[0].items[0]).toMatchObject({name:{it:'Farina'},scalable:true,amount:350})
    expect(formatIngredientQuantity(recipe.ingredients[0].items[0],1,2,'it')).toBe('700 g')
    expect(recipe.image).toBe('')
    expect(storagePhotoPath('/bad.jpg')).toBe(false)
    const loaves = mapPublishedRow({...published(), base_yield:2, yield_unit:'pagnotte', portions_raw:'2 pagnotte'})!
    expect(loaves.servings).toBeNull()
    expect(loaves.yieldLabel.en).toBe('Original (IT) · 2 pagnotte')
  })
  it('issues only projected, paged GETs; caches published rows and resolves only published links', async () => {
    const storage = memory()
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json([published()]))
      .mockResolvedValueOnce(Response.json([published('b'),{...published('secret'),status:'draft'}]))
      .mockResolvedValueOnce(Response.json([]))
    const live = await loadPublished(config,undefined,request,storage)
    expect(live.source).toBe('published')
    expect(live.recipes[0].related).toEqual([{id:'b', sourceTitle:''}])
    expect(live.recipes).toHaveLength(2)
    for (const [input, options] of request.mock.calls) {
      const url = new URL(String(input))
      expect(url.pathname).toBe('/rest/v1/recipes')
      expect(url.searchParams.get('status')).toBe('eq.published')
      expect(url.searchParams.get('select')).not.toMatch(/source_sha256|created_by|\*/)
      expect(options?.method).toBe('GET')
      expect(options?.headers).toEqual({apikey:config.key})
    }
    const offline = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('disconnected'))
    expect((await loadPublished(config,undefined,offline,storage)).recipes).toEqual(live.recipes)
    expect((await loadPublished(config,undefined,vi.fn<typeof fetch>().mockResolvedValue(Response.json([])),storage)).recipes).toEqual([])
    expect((await loadPublished(config,undefined,offline,storage)).recipes).toEqual([])
  })
  it('keeps unresolved citations as source text without a destination and preserves original photo/creation order', async () => {
    const source = {...published('a'), created_at: '2026-01-01', recipe_links: [
      {ordinal: 0, target_recipe_id: 'b', target_title_it: 'Ricetta disponibile'},
      {ordinal: 1, target_recipe_id: 'private-id', target_title_it: 'Citazione nella fonte'},
      {ordinal: 2, target_recipe_id: null, target_title_it: 'Ancora da collegare'},
    ], recipe_photos: [
      {ordinal: 2, object_path: 'author/a.png', provenance: 'generated', alt_it: 'Altra', alt_en: 'Second'},
      {ordinal: 1, object_path: 'author/b.png', provenance: 'real', alt_it: 'Prima', alt_en: 'First'},
    ]}
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json([source, {...published('b'), created_at: '2026-01-02'}])).mockResolvedValueOnce(Response.json([]))
    const {recipes} = await loadPublished(config, undefined, request, memory())
    expect(recipes.map(recipe => recipe.id)).toEqual(['b', 'a'])
    expect(recipes[1].related).toEqual([{id:'b', sourceTitle:'Ricetta disponibile'}, {id:null, sourceTitle:'Citazione nella fonte'}, {id:null, sourceTitle:'Ancora da collegare'}])
    expect(recipes[1].image).toBe('')
    expect(recipes[1].additionalPhotos).toEqual([])
  })
  it('requires both public WebP variants and keeps the original unscaled pan label', () => {
    const folder = '61234567-aaaa-4aaa-8aaa-aaaaaaaaaaaa/editorial-' + 'a'.repeat(64)
    const photo = {ordinal:0,object_path:folder + '/full.webp',alt_it:'Una pagnotta',alt_en:'A loaf',provenance:'generated'}
    const source = {...published(),base_yield:22,yield_unit:'cm',portions_raw:'22 cm',info_raw:'| Stampo | 22 cm |'}
    expect(mapPublishedRow({...source,recipe_photos:[photo]})?.image).toBe('')
    const recipe = mapPublishedRow({...source, recipe_photos:[photo,{...photo,ordinal:1,object_path:folder + '/thumb.webp'}]})!
    expect(recipe.image).toBe(folder + '/full.webp')
    expect(recipe.thumbnail).toBe(folder + '/thumb.webp')
    expect(recipe.imageAlt.en).toBe('A loaf')
    expect(recipe.servings).toBeNull()
    expect(recipe.moldScaleBase).toBe(1)
    expect(formatIngredientQuantity(recipe.ingredients[0].items[0],recipe.moldScaleBase!,scaledMoldServings(recipe,33),'it')).toBe('787,5 g')
  })
  it('retains substitutions and tables from imported ingredient sections without duplicating checklist lines', () => {
    const source = published()
    source.recipe_texts[0].sections = [{level:2, heading:'INGREDIENTI', raw:'## INGREDIENTI\n'},
      {level:4, heading:'Impasto', raw:'#### Impasto\n- Farina – 350 g\n- Sale – q.b.\nIn alternativa, usa la semola.\n| Farine | Tipo |'}, ...source.recipe_texts[0].sections]
    const recipe = mapPublishedRow(source)!
    expect(recipe.ingredientNotes?.it).toBe('### Impasto\nIn alternativa, usa la semola.\n| Farine | Tipo |')
    expect(recipe.steps).toHaveLength(1)
    expect(recipe.ingredients[0].items).toHaveLength(2)
    expect(mapPublishedRow({...source, revision:3})?.ingredients[0].items[0].id).not.toBe(recipe.ingredients[0].items[0].id)
  })
  it('supports separate structured ingredient names and method headings nested under preparation', () => {
    const source = published()
    source.recipe_ingredients[1].text_it = 'Farina'
    source.recipe_ingredients[1].text_en = 'Flour'
    source.recipe_texts[0].sections = [
      {level:2, heading:'PREPARAZIONE', raw:'## PREPARAZIONE\n'},
      {level:3, heading:'Preparazione del forno', raw:'### Preparazione del forno\nPreriscalda.'},
      {level:3, heading:'Inforna', raw:'### Inforna\n'},
      {level:3, heading:'Servi', raw:'### Servi\nServi caldo.'},
    ]
    const recipe = mapPublishedRow(source)!
    expect(recipe.steps.map(step => step.text.it)).toEqual(['Preriscalda.', 'Inforna', 'Servi caldo.'])
    expect(recipe.ingredients[0].items[0].name).toEqual({it:'Farina', en:'Flour'})
    expect(formatIngredientQuantity(recipe.ingredients[0].items[0],4,6,'it')).toBe('525 g')
    const fixed = mapPublishedRow({...source, base_yield:null})!.ingredients[0].items[0]
    expect(fixed.scalable).toBe(true)
    expect(formatIngredientQuantity(fixed, null, null, 'en')).toBe('350 g')
    expect(formatIngredientQuantity(fixed, 1, 2, 'en')).toBe('700 g')
  })
  it('retains the declared count of author-entered ingredients without a unit', () => {
    const source = published()
    const eggs = {...source.recipe_ingredients[1], text_it:'Uova', text_en:'Eggs', quantity:2, unit:null, scalable:false}
    const item = mapPublishedRow({...source, recipe_ingredients:[eggs]})!.ingredients[0].items[0]
    expect(formatIngredientQuantity(item, 4, 6, 'en')).toBe('2')
    expect(item.name).toEqual({it:'Uova', en:'Eggs'})
  })
  it('converts only matching translated egg counts to edible grams and shows integral counts', () => {
    const source = published()
    const eggs = {...source.recipe_ingredients[1], text_it:'Uova – 2', text_en:'Eggs – 2', quantity:null, unit:null, scalable:false}
    const yolk = {...eggs, ordinal:3, text_it:'Tuorlo – 1', text_en:'Egg yolk – 1'}
    const recipe = mapPublishedRow({...source, recipe_ingredients:[eggs,yolk]})!
    expect(formatIngredientQuantity(recipe.ingredients[0].items[0],4,6,'it')).toBe('150 g (3 uova)')
    expect(formatIngredientQuantity(recipe.ingredients[0].items[1],4,6,'en')).toBe('25.5 g')
    expect(formatIngredientQuantity(recipe.ingredients[0].items[1],4,8,'it')).toBe('34 g (2 tuorli)')
    const mismatch = {...eggs, text_en:'Eggs – 3'}
    expect(mapPublishedRow({...source,recipe_ingredients:[mismatch]})?.ingredients[0].items[0].name.it).toBe('Uova – 2')
  })
  it('scales a declared round pan by area and keeps ambiguous mold sizes unscaled', () => {
    const source = published()
    source.info_raw += '\n|Stampo|22 cm|'
    const recipe = mapPublishedRow(source)!
    expect(recipe.moldDiameterCm).toBe(22)
    expect(scaledMoldServings(recipe, 33)).toBe(9)
    expect(formatIngredientQuantity(recipe.ingredients[0].items[0],4,scaledMoldServings(recipe,33),'it')).toBe('787,5 g')
    source.recipe_texts[0].sections = [{level:2,heading:'PREPARAZIONE',raw:'## PREPARAZIONE\nStampo a cerniera da 28 cm di diametro.'}]
    expect(mapPublishedRow(source)?.moldDiameterCm).toBeUndefined()
  })
  it('keeps a conflicting nutrient unit in its source table without relabelling it', () => {
    const source = published()
    const badNutrition = '## VALORI NUTRIZIONALI\n|Nutriente|100 g|Per porzione|\n|---|---|---|\n|Energia (kcal)|100 g|200|'
    source.recipe_texts[0].sections!.at(-1)!.raw = badNutrition
    const nutrition = mapPublishedRow(source)!.nutrition
    expect(nutrition?.raw?.it).toBe(badNutrition)
    expect(nutrition?.per100g).toBeUndefined()
    expect(nutrition?.perServing?.kcal).toBe(200)
  })
  it('does not silently substitute demo recipes or reuse an explicitly denied catalog', async () => {
    const storage = memory()
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json([published()])).mockResolvedValueOnce(Response.json([]))
    await loadPublished(config,undefined,request,storage)
    const denied = vi.fn<typeof fetch>().mockResolvedValue(new Response(null,{status:403}))
    await expect(loadPublished(config,undefined,denied,storage)).rejects.toThrow()
    const offline = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('offline'))
    await expect(loadPublished(config,undefined,offline,storage)).rejects.toThrow()
  })
})

it('tracks persistence availability without breaking an online read when storage is full', async () => {
  const storage = {getItem: () => null, removeItem: () => {}, setItem: () => { throw new Error('Quota exceeded') }}
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json([]))
  expect((await loadPublished(config, undefined, request, storage)).offlineAvailable).toBe(false)
})

it('does not save or use a catalogue offline before an explicit choice', async () => {
  const storage = memory(false)
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json([published()])).mockResolvedValueOnce(Response.json([]))
  expect((await loadPublished(config, undefined, request, storage)).offlineAvailable).toBe(false)
  await expect(loadPublished(config, undefined, vi.fn<typeof fetch>().mockRejectedValue(new TypeError('offline')), storage)).rejects.toThrow()
  storage.setItem('ricettario.offline.v1', 'enabled')
  const selected = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json([published()])).mockResolvedValueOnce(Response.json([]))
  expect((await loadPublished(config, undefined, selected, storage)).offlineAvailable).toBe(true)
})

it('handles a stalled request using a previous publication and keeps caller cancellation distinct', async () => {
  const storage = memory()
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json([published()])).mockResolvedValueOnce(Response.json([]))
  await loadPublished(config, undefined, request, storage)
  const pending: typeof fetch = (_, options) => new Promise((_resolve, reject) => {
    options?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), {once:true})
  })
  vi.useFakeTimers()
  try {
    const attempt = loadPublished(config, undefined, pending, storage)
    await vi.advanceTimersByTimeAsync(15_000)
    expect((await attempt).source).toBe('offline')
    const controller = new AbortController()
    const cancelled = loadPublished(config, controller.signal, pending, storage)
    controller.abort()
    await expect(cancelled).rejects.toMatchObject({name:'AbortError'})
  } finally { vi.useRealTimers() }
})

it('rechecks photo access, uses the cached revision on disconnection and purges removed publications', async () => {
  vi.stubGlobal('localStorage', memory())
  const responses = new Map<string, Response>()
  const cache = {
    put: async (key: string, value: Response) => { responses.set(key, value) },
    match: async (key: string) => responses.get(key)?.clone(),
    delete: async (key: string | Request) => responses.delete(typeof key === 'string' ? key : key.url),
    keys: async () => [...responses.keys()].map(url => new Request(url)),
  }
  vi.stubGlobal('caches', {open: async () => cache, has: async () => true})
  try {
    const live = vi.fn<typeof fetch>().mockImplementation(async () => new Response('fixture', {headers:{'content-type':'image/jpeg'}}))
    const offline = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('offline'))
    const denied = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, {status:403}))
    const path = 'author/image.jpg', signal = new AbortController().signal
    expect(await (await readPhoto(config, path, 1, signal, live)).text()).toBe('fixture')
    expect(await (await readPhoto(config, path, 1, signal, offline)).text()).toBe('fixture')
    await expect(readPhoto(config, path, 2, signal, offline)).rejects.toThrow()
    await expect(readPhoto(config, path, 1, signal, denied)).rejects.toThrow()
    await expect(readPhoto(config, path, 1, signal, offline)).rejects.toThrow()
    await readPhoto(config, path, 2, signal, live)
    await readPhoto({...config, url:'https://another.invalid'}, path, 2, signal, live)
    await loadPublished(config, undefined, vi.fn<typeof fetch>().mockResolvedValue(Response.json([])), memory())
    expect([...responses.keys()]).toEqual(['https://another.invalid/storage/v1/object/authenticated/recipe-photos/author/image.jpg?revision=2'])
  } finally { vi.unstubAllGlobals() }
})
