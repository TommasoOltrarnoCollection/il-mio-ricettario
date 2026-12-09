import { describe, expect, it, vi } from 'vitest'
import { loadPublished as loadWithTaxonomy, publicConfig, readPhoto } from './catalog'
import { demoRecipes } from './demo'
import { formatIngredientQuantity, scaledMoldServings, searchRecipes, yieldLabel } from './model'
import { mapPublishedRow, storagePhotoPath } from './published'

const config = {url: 'https://example.invalid', key: 'sb_publishable_example'}
// These tests predate dynamic categories: the categories table answers 404 as
// before the migration, so each mock still sees only the recipe requests.
const withoutTaxonomy = (request: typeof fetch): typeof fetch => async (input, init) =>
  /\/rest\/v1\/recipe_categor/.test(String(input)) ? new Response(null, {status: 404}) : request(input, init)
const loadPublished = (...[current, signal, request, storage]: Parameters<typeof loadWithTaxonomy>) =>
  loadWithTaxonomy(current, signal, request ? withoutTaxonomy(request) : request, storage)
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
  it('shows editorial MCP photos only for the published recipe in the upload path', () => {
    const source = published('11111111-1111-4111-8111-111111111111')
    const folder = '22222222-2222-4222-8222-222222222222'
    const request = '33333333-3333-4333-8333-333333333333'
    const filename = request + '-a1234567890123456789.webp'
    const path = folder + '/mcp/' + source.id + '/' + filename
    source.recipe_photos = [
      {ordinal:0, object_path:folder + '/mcp/' + request + '/' + filename, provenance:'real', alt_it:'Altra', alt_en:'Other'},
      {ordinal:1, object_path:path, provenance:'real', alt_it:'Prima', alt_en:'First'},
    ]
    expect(mapPublishedRow(source)).toMatchObject({image:path, imageAlt:{it:'Prima',en:'First'}, additionalPhotos:[]})
    expect(mapPublishedRow({...source, status:'draft'})).toBeNull()
  })
  it('restores legacy apple grams, paired weights, ranges and estimated total time', () => {
    const source = published()
    source.slug = 'torta-di-mele-cremosa-al-burro-e-vaniglia-con-crumble-croccante-alle-noci'
    source.info_raw = "| Tempo totale | 3 h 30'–4 h 30' |\n| Stampo | 22 cm |"
    source.recipe_ingredients = [
      {ordinal:0,group_it:'',group_en:'',text_it:'Mele Golden o Renette – 900 g (peso intero)',text_en:'Golden Delicious or Reinette apples – 900 g (whole weight)',quantity:null,unit:null,scalable:false},
      {ordinal:1,group_it:'',group_en:'',text_it:'Scalogni – 2 (80 g)',text_en:'Shallots – 2 (80 g)',quantity:null,unit:null,scalable:false},
      {ordinal:2,group_it:'',group_en:'',text_it:'Sale – 8–10 g',text_en:'Salt – 8–10 g',quantity:null,unit:null,scalable:false},
    ]
    const recipe=mapPublishedRow(source)!
    expect(recipe.moldDiameterCm).toBe(22)
    expect(recipe.ingredients[0].items[0]).toMatchObject({amount:900,scalable:true})
    expect(formatIngredientQuantity(recipe.ingredients[0].items[0],4,8,'it')).toBe('1800 g')
    expect(formatIngredientQuantity(recipe.ingredients[0].items[1],4,8,'it')).toBe('4 (160 g)')
    expect(formatIngredientQuantity(recipe.ingredients[0].items[2],4,8,'it')).toBe('16–20 g')
    expect(recipe.timeLabel?.it).toBe('3 h 30 min–4 h 30 min')
  })
  it('shows muesli mass as total grams and keeps the original unmeasured recipe time explicitly estimated', () => {
    const source=published()
    const batch=mapPublishedRow({...source,base_yield:10,yield_unit:'da 50 g',portions_raw:'10 da 50 g'})!
    expect(batch.gramBatchSize).toBe(50)
    expect(yieldLabel(batch,10,'it')).toBe('500 g')
    expect(yieldLabel(batch,12,'en')).toBe('600 g')
    const marinade=mapPublishedRow({...source,slug:'erbe-miele-rustica',base_yield:null,info_raw:''})!
    expect(marinade.minutes).toBe(10)
    expect(marinade.timeLabel).toEqual({it:'circa 10 min (stima)',en:'about 10 min (estimate)'})
    expect(marinade.multiplierBase).toBe(1)
    expect(yieldLabel(marinade,3,'it')).toBe('×3')
    const later=mapPublishedRow({...source,base_yield:null,revision:3})!
    expect(later.multiplierBase).toBeUndefined()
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
