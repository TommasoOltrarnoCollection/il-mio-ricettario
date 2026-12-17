import { pair, type Ingredient, type IngredientGroup, type Recipe, type Step, type Nutrition, type Nutrients, type Localized } from './model.ts'
import { categoryTrail, fallbackTaxonomy, recipeCategory, type Taxonomy } from './taxonomy.ts'
import { approvedPhoto } from './approvedPhotos.ts'

type Row = Record<string, unknown>
const object = (value: unknown): Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Row : {}
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(object) : []
const str = (value: unknown): string => typeof value === 'string' ? value : ''
function numberValue(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : null
}
const sorted = (value: unknown) => rows(value).sort((a, b) => Number(a.ordinal) - Number(b.ordinal))

interface Section { heading: string; level: number; raw: string }
function sections(text: Row): Section[] {
  const structured = rows(text.sections).map(s => ({heading: str(s.heading), level: Number(s.level), raw: str(s.raw)}))
  if (structured.length) return structured
  const markdown = str(text.translated_markdown)
  return Array.from(markdown.matchAll(/^(#{1,6})[ \t]+(.+?)[ \t]*\r?\n([\s\S]*?)(?=^#{1,6}[ \t]+|(?![\s\S]))/gm),
    match => ({level: match[1].length, heading: match[2], raw: match[0]}))
}

const method = /^(?:preparazion[ei]|procediment[oi]|metodo|passaggi|istruzioni|preparation|method|directions|instructions|steps)\b/i
const nutrition = /nutri(?:zion|tion)/i
const ingredients = /^(?:ingredienti|ingredients)\b/i

export function readSections(text: Row, ingredientLines: Set<string>) {
  const parts = sections(text)
  const steps: {title: string; text: string}[] = []
  const notes: string[] = []
  const values: string[] = []
  const ingredientNotes: string[] = []
  let area: 'method' | 'nutrition' | 'ingredients' | 'other' = 'other'
  let depth = 0
  for (const part of parts) {
    const heading = part.heading.replace(/[*_]/g, '').trim()
    const body = part.raw.replace(/^#{1,6}[^\n]*(?:\n|$)/, '').trim()
    const kind = method.test(heading) ? 'method' : nutrition.test(heading) ? 'nutrition' : ingredients.test(heading) ? 'ingredients' : 'other'
    const newArea = depth === 0 || part.level <= depth || (area === 'other' && kind !== 'other')
    if (newArea) {
      depth = part.level
      area = kind
    }
    if (area === 'method') {
      const stepHeading = heading.replace(/^\d+[.):\s-]+/, '')
      if (!body) {
        if (!newArea) steps.push({title:'', text:stepHeading})
      } else if (newArea && /^\d+[.)]\s/m.test(body)) {
        for (const paragraph of body.split(/^(?=\d+[.)]\s)/m).filter(line => line.trim())) {
          steps.push({title: '', text: paragraph.trim().replace(/^\d+[.)]\s*/, '')})
        }
      } else steps.push({title: newArea ? '' : stepHeading, text: body})
    } else if (area === 'nutrition') values.push(part.raw.trim())
    else if (area === 'other') notes.push(part.raw.trim())
    else {
      // The importer keeps substitutions and ingredient tables in the source sections.
      // Suppress only lines already represented by the interactive ingredient checklist.
      const extra = body.split(/\r?\n/).filter(line =>
        !ingredientLines.has(line.trim().replace(/^[-*]\s+/, '').trim())).join('\n').trim()
      if (extra && !/^[-*\s]+$/.test(extra)) {
        ingredientNotes.push(ingredients.test(heading) ? extra : '### ' + heading + '\n' + extra)
      }
    }
  }
  return {steps, notes: notes.join('\n\n'), nutrition: values.join('\n\n'), ingredientNotes: ingredientNotes.join('\n\n')}
}

function parseIngredient(text: string, amount: number, storedUnit: string) {
  // Native authoring may provide a simple name alongside the numeric quantity/unit.
  // Structured imports carry the full original line, including any qualifications.
  const nameWithoutGrades = text.replace(/\b00\b|\b\d+(?:[.,]\d+)?\s*%/gu, '')
  const hasAmount = /[0-9–—~±]|\s-\s|\b(?:circa|about|approx(?:imately)?|quanto basta|to taste)\b|q\.b\./iu
  if (text.trim() && !hasAmount.test(nameWithoutGrades)) {
    return {name: text, unit: storedUnit, separate: true}
  }
  const match = text.match(/^(.+?)\s+[–—-]\s+(\d+(?:[.,]\d+)?)\s+([^\s,;]+)(.*)$/u)
  if (!match || Number(match[2].replace(',', '.')) !== amount || /[0-9~±]|\b(?:circa|about|approx(?:imately)?)\b/i.test(match[4])) return null
  return {name: match[1].trim() + match[4].trimEnd(), unit: match[3], separate: false}
}

function eggIngredient(original: Localized) {
  const it = original.it.trim().match(/^(Uova?|Tuorl[oi])\s+[–—-]\s+(\d+)$/i)
  const en = original.en.trim().match(/^(Eggs?|Egg yolks?)\s+[–—-]\s+(\d+)$/i)
  if (!it || !en || it[2] !== en[2]) return null
  const count = Number(it[2])
  if (!Number.isSafeInteger(count) || count < 1 || count > 100) return null
  const whole = /^Uov/i.test(it[1]) && /^Eggs?$/i.test(en[1])
  const yolk = /^Tuorl/i.test(it[1]) && /^Egg yolks?$/i.test(en[1])
  if (!whole && !yolk) return null
  return {count, kind: whole ? 'whole' as const : 'yolk' as const,
    name: pair(whole ? 'Uova' : 'Tuorli', whole ? 'Eggs' : 'Egg yolks'), grams: count * (whole ? 50 : 17)}
}

function singleMeasuredQuantity(original: Localized) {
  const pattern = /^(.+?)\s+[–—-]\s+(\d+(?:[.,]\d+)?)\s*(g|kg|ml|l)\s*(\([^()0-9]*\)|,?\s*(?:circa|about|approximately|facoltativ[aoie]|optional))?\s*$/iu
  const it = original.it.trim().match(pattern)
  const en = original.en.trim().match(pattern)
  if (!it || !en) return null
  const amount = Number(it[2].replace(',', '.'))
  if (!Number.isFinite(amount) || amount <= 0 || amount !== Number(en[2].replace(',', '.')) || it[3].toLowerCase() !== en[3].toLowerCase()) return null
  return {
    amount,
    it: {name: (it[1] + ' ' + (it[4] ?? '')).trim(), unit: it[3], separate: false},
    en: {name: (en[1] + ' ' + (en[4] ?? '')).trim(), unit: en[3], separate: false},
  }
}

function measuredRange(original: Localized) {
  const pattern = /^(.+?)\s+[–—-]\s+(\d+(?:[.,]\d+)?)\s*[–-]\s*(\d+(?:[.,]\d+)?)\s*(g|kg|ml|l)\s*(\([^()0-9]*\)|,?\s*(?:circa|about|approximately|optional|facoltativ[aoie]))?\s*$/iu
  const it = original.it.trim().match(pattern)
  const en = original.en.trim().match(pattern)
  if (!it || !en) return null
  const min = Number(it[2].replace(',', '.')), max = Number(it[3].replace(',', '.'))
  if (!(min > 0 && max > min) || min !== Number(en[2].replace(',', '.')) || max !== Number(en[3].replace(',', '.')) || it[4].toLowerCase() !== en[4].toLowerCase()) return null
  return {
    min, max,
    it: {name: (it[1] + ' ' + (it[5] ?? '')).trim(),unit:it[4],separate:false},
    en: {name: (en[1] + ' ' + (en[5] ?? '')).trim(),unit:en[4],separate:false},
  }
}

// Conservative recovery only for the original bilingual import. New editorial
// revisions may intentionally leave quantities unstructured.
interface LegacyAmount {
  amount: number
  maxAmount?: number
  it: {name: string; unit: string; separate: false}
  en: {name: string; unit: string; separate: false}
  quantityNote?: Localized
  secondary?: Ingredient['secondary']
}
function legacyNumber(value: string) {
  const special: Record<string, number> = {'¼':0.25, '½':0.5, '¾':0.75}
  if (value in special) return special[value]
  if (/^\d+\/\d+$/.test(value)) {
    const [numerator, denominator] = value.split('/').map(Number)
    return denominator > 0 ? numerator / denominator : NaN
  }
  return Number(value.replace(',', '.'))
}
function bilingualLegacy(original: Localized): LegacyAmount | null {
  const it = original.it.trim().match(/^(.+?)\s+[–—-]\s+(.+)$/u)
  const en = original.en.trim().match(/^(.+?)\s+[–—-]\s+(.+)$/u)
  if (!it || !en) return null
  const itRaw = it[2].trim(), enRaw = en[2].trim()
  const measured = /^\s*(?:(circa|about|approximately)\s+)?(\d+(?:[.,]\d+)?)(?:\s*[–-]\s*(\d+(?:[.,]\d+)?))?\s*(g|kg|ml|l)\b(.*)$/iu
  const im = itRaw.match(measured), em = enRaw.match(measured)
  if (im && em) {
    const low=legacyNumber(im[2]), high=im[3]?legacyNumber(im[3]):undefined
    if (!(low>0) || low!==legacyNumber(em[2]) || high!==(em[3]?legacyNumber(em[3]):undefined)
      || (high!==undefined && high<=low) || im[4].toLowerCase()!==em[4].toLowerCase()) return null
    const extra = /^\s*\(\s*(?:(circa|about|approximately)\s+)?(\d+(?:[.,]\d+)?)\s*(g|kg|ml|l)\s*([^()]*)\)\s*$/iu
    const ie=im[5].match(extra), ee=em[5].match(extra)
    if (Boolean(ie)!==Boolean(ee)) return null
    if ((ie && ee && (legacyNumber(ie[2])!==legacyNumber(ee[2]) || ie[3].toLowerCase()!==ee[3].toLowerCase()))
      || (!ie && /[0-9]/.test(im[5]+em[5]))) return null
    const secondary = ie && ee ? {
      amount:legacyNumber(ie[2]), unit:pair(ie[3],ee[3]),
      prefix:pair('('+(ie[1]?ie[1]+' ':''),'('+(ee[1]?ee[1]+' ':'')),
      suffix:pair((ie[4].trim()?' '+ie[4].trim():'')+')',(ee[4].trim()?' '+ee[4].trim():'')+')'),
    } : undefined
    const notes=secondary?undefined:pair([im[1],im[5].trim()].filter(Boolean).join(' '),[em[1],em[5].trim()].filter(Boolean).join(' '))
    return {amount:low, ...(high!==undefined?{maxAmount:high}:{}),
      it:{name:it[1].trim(),unit:im[4],separate:false},
      en:{name:en[1].trim(),unit:em[4],separate:false},
      ...(secondary?{secondary}:{}), ...(notes?.it || notes?.en?{quantityNote:notes}:{})}
  }
  // Whole items with an optional secondary weight, such as 2 shallots (80 g).
  const counted = /^\s*(\d+(?:[.,]\d+)?)\s*(.*?)\s*\(\s*(?:(circa|about|approximately)\s+)?(\d+(?:[.,]\d+)?)(?:\s*[–-]\s*(\d+(?:[.,]\d+)?))?\s*(g|kg|ml|l)\s*([^()]*)\)\s*$/iu
  const ic=itRaw.match(counted), ec=enRaw.match(counted)
  if (ic && ec) {
    const count=legacyNumber(ic[1]), low=legacyNumber(ic[4]), high=ic[5]?legacyNumber(ic[5]):undefined
    if (!(count>0 && low>0) || count!==legacyNumber(ec[1]) || low!==legacyNumber(ec[4])
      || high!==(ec[5]?legacyNumber(ec[5]):undefined) ||
      (high!==undefined && high<=low) || ic[6].toLowerCase()!==ec[6].toLowerCase()) return null
    return {amount:count,
      it:{name:it[1].trim(),unit:ic[2].trim(),separate:false},
      en:{name:en[1].trim(),unit:ec[2].trim(),separate:false},
      secondary:{
        amount:low, ...(high!==undefined?{maxAmount:high}:{}), unit:pair(ic[6],ec[6]),
        prefix:pair('('+(ic[3]?ic[3]+' ':''),'('+(ec[3]?ec[3]+' ':'')),
        suffix:pair((ic[7].trim()?' '+ic[7].trim():'')+')',(ec[7].trim()?' '+ec[7].trim():'')+')'),
      }}
  }
  // "As needed (about 20 g)" carries an explicit approximate baseline;
  // scale that estimate but retain the q.b. instruction and uncertainty.
  const estimated = /^(q\.b\.|quanto basta|as needed|to taste)\s*\(\s*(circa|about|approximately)\s+(\d+(?:[.,]\d+)?)\s*(g|kg|ml|l)\s*\)$/iu
  const ie=itRaw.match(estimated), ee=enRaw.match(estimated)
  if (ie && ee && legacyNumber(ie[3]) > 0 && legacyNumber(ie[3]) === legacyNumber(ee[3])
    && ie[4].toLowerCase()===ee[4].toLowerCase()) {
    return {amount:legacyNumber(ie[3]),
      it:{name:it[1].trim(),unit:ie[4],separate:false},
      en:{name:en[1].trim(),unit:ee[4],separate:false},
      quantityNote:pair(ie[1]+', '+ie[2],ee[1]+', '+ee[2])}
  }
  // Counts, fractions and ranges with original bilingual unit wording. Never
  // reinterpret q.b., "to taste", or a conflicting translated quantity.
  const countedUnits = /^(\d+(?:[.,]\d+)?|\d+\/\d+|[¼½¾])(?:\s*[–-]\s*(\d+(?:[.,]\d+)?))?\s*(.*)$/u
  const il=itRaw.match(countedUnits), el=enRaw.match(countedUnits)
  if (!il || !el) return null
  const low=legacyNumber(il[1]), high=il[2]?legacyNumber(il[2]):undefined
  if (!(low>0) || low!==legacyNumber(el[1]) || high!==(el[2]?legacyNumber(el[2]):undefined)
    || (high!==undefined && high<=low) || /[0-9]/.test(il[3]+el[3])) return null
  return {amount:low,...(high!==undefined?{maxAmount:high}:{}),
    it:{name:it[1].trim(),unit:il[3].trim(),separate:false},
    en:{name:en[1].trim(),unit:el[3].trim(),separate:false}}
}

function groups(items: Row[], canScale: boolean, revision: number, slug: string, multiplier = false): IngredientGroup[] {
  const result: IngredientGroup[] = []
  for (const item of items) {
    const group = pair(str(item.group_it), str(item.group_en))
    let target = result.at(-1)
    if (!target || target.title.it !== group.it || target.title.en !== group.en) {
      target = {title: group, items: []}
      result.push(target)
    }
    const original = pair(str(item.text_it), str(item.text_en))
    // The original apple cake import leaves this exact whole weight in the text.
    const appleWeight = slug === 'torta-di-mele-cremosa-al-burro-e-vaniglia-con-crumble-croccante-alle-noci' &&
      /^Mele(?: Golden o Renette)?\s+[–—-]\s+900\s+g\s+\(peso intero\)\.?$/iu.test(original.it.trim()) &&
      /^(?:Golden Delicious or Reinette apples|Golden apples|Apples(?:,? Golden or Renette)?)\s+[–—-]\s+900\s+g\s+\(whole weight\)\.?$/iu.test(original.en.trim())
    const storedAmount = numberValue(item.quantity)
    const inferred = canScale && revision <= 2 && storedAmount === null ? singleMeasuredQuantity(original) : null
    const ranged = canScale && revision <= 2 && storedAmount === null && !inferred ? measuredRange(original) : null
    const egg = canScale && storedAmount === null ? eggIngredient(original) : null
    const legacy = canScale && revision <= 2 && storedAmount === null && !inferred && !ranged && !egg ? bilingualLegacy(original) : null
    const legacyAppleWeight = appleWeight && revision <= 2 && storedAmount === null && !inferred && !legacy
    const amount = storedAmount ?? inferred?.amount ?? ranged?.min ?? legacy?.amount ?? (legacyAppleWeight ? 900 : null)
    const it = inferred?.it ?? ranged?.it ?? legacy?.it ?? (amount !== null && parseIngredient(original.it, amount, str(item.unit)))
    const en = inferred?.en ?? ranged?.en ?? legacy?.en ?? (amount !== null && parseIngredient(original.en, amount, str(item.unit)))
    const scalable = Boolean(canScale && (item.scalable === true || legacyAppleWeight || inferred || ranged || legacy || (multiplier && storedAmount !== null)) && it && en)
    // An author's name-only fields still need their measured amount at the source yield.
    const showAmount = it && en && (scalable || (it.separate && en.separate))
    target.items.push({
      id: revision + '/' + item.ordinal,
      name: egg?.name ?? (showAmount ? pair(it.name, en.name) : original),
      amount: egg?.grams ?? (showAmount ? amount : null),
      ...(ranged ? {maxAmount: ranged.max} : {}),
      ...(legacy?.maxAmount !== undefined ? {maxAmount: legacy.maxAmount} : {}),
      ...(legacy?.quantityNote ? {quantityNote: legacy.quantityNote} : {}),
      ...(legacy?.secondary ? {secondary: legacy.secondary} : {}),
      unit: egg ? pair('g', 'g') : showAmount ? pair(it.unit, en.unit) : pair('', ''),
      scalable: egg ? true : scalable,
      ...(egg ? {eggCount: egg.count, eggKind: egg.kind} : {}),
    })
  }
  return result
}

const batchUnits = new Map([
  ['focaccine', {singular: pair('focaccina', 'small focaccia'), plural: pair('focaccine', 'small focaccias')}],
  ['teglie 20x30', {singular: pair('teglia 20 × 30 cm', '20 × 30 cm tray'), plural: pair('teglie 20 × 30 cm', '20 × 30 cm trays')}],
  ['da 50 g', {singular: pair('porzione da 50 g', '50 g serving'), plural: pair('porzioni da 50 g', '50 g servings')}],
])


function localizedSteps(it: ReturnType<typeof readSections>['steps'], en: ReturnType<typeof readSections>['steps']): Step[] {
  return Array.from({length: Math.max(it.length, en.length)}, (_, index) => ({
    title: pair(it[index]?.title || 'Passaggio ' + (index + 1), en[index]?.title || 'Step ' + (index + 1)),
    text: pair(it[index]?.text ?? '', en[index]?.text ?? ''),
    timer: 0,
  }))
}

const validPhotoPath = /^[a-z0-9/_-]+\.(?:jpe?g|png|webp|avif)$/
export function storagePhotoPath(path: string): boolean {
  return validPhotoPath.test(path) && path.split('/').every(Boolean)
}
export function tableValue(markdown: string, label: RegExp): string {
  for (const line of markdown.split('\n')) {
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.replace(/[*_]/g, '').trim())
    if (cells.length >= 2 && label.test(cells[0])) return cells[1]
  }
  return ''
}
function totalMinutes(info: string): number | null {
  const raw = tableValue(info, /^(?:tempo totale|total time)$/i)
  const match = raw.match(/^(?:(\d+)\s*(?:ore?|ora|h|hours?)\s*)?(?:(\d+)\s*(?:min(?:uti|utes?)?|[’']))?$/i)
  if (!match || !(match[1] || match[2])) return null
  return Number(match[1] || 0) * 60 + Number(match[2] || 0)
}

function totalTimeLabel(info: string): Localized {
  const raw = tableValue(info, /^tempo totale$/i).trim()
  if (!raw) return pair('Tempo non indicato', 'Time not specified')
  const format = (text: string) => text.replace(/(\d+)\s*[’']/g, '$1 min').replace(/\b(?:ora|ore)\b/gi, 'h')
  const it = format(raw)
  const en = format(raw)
    .replace(/\bcirca\b/gi, 'approx.')
    .replace(/\bcompreso il riposo\b/gi, 'including resting')
    .replace(/\bescluso ammollo\b/gi, 'excluding soaking')
    .replace(/\bmarinatura\b/gi, 'marinating')
    .replace(/\s+e\s+/gi, ' and ')
  return pair(it, en)
}


function moldDiameter(info: string, italian: Row): number | undefined {
  const declared = tableValue(info, /^stampo$/i).match(/^(\d{2})\s*cm$/i)
  const method = [str(italian.translated_markdown), ...sections(italian).map(section => section.raw)].join('\n')
  const mentioned = method.match(/\bstampo\s+(?:a\s+cerniera\s+)?da\s+(\d{2})\s*cm\s+di\s+diametro\b/i)
  const diameter = Number(declared?.[1] ?? mentioned?.[1])
  return diameter >= 10 && diameter <= 50 && (!declared || !mentioned || declared[1] === mentioned[1]) ? diameter : undefined
}

/** IT «1.061» and EN «1,061» are thousands; the other sign is the decimal separator. */
function tableNumber(text: string, lang: 'it' | 'en'): number {
  const thousands = lang === 'it' ? /^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/ : /^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/
  const clean = thousands.test(text) ? text.replace(lang === 'it' ? /\./g : /,/g, '') : text
  return /^\d+(?:[.,]\d+)?$/.test(clean) ? Number(clean.replace(',', '.')) : NaN
}

function readNutrition(raw: Localized): Nutrition | null {
  if (!raw.it && !raw.en) return null
  const result: Nutrition = {raw}
  const names: [RegExp, keyof Nutrients][] = [
    // Pro/Cho are the abbreviations used by the recipe template (Pro, Cho, Fat, Kcal).
    [/\bkcal\b|energia|energy/i, 'kcal'], [/carboidrat|carbohydrat|^carbs|^cho\b/i, 'carbs'],
    [/protein|^pro\b/i, 'protein'], [/^grassi\b|^fat(?:s)?\b/i, 'fat'],
  ]
  // Keep every unrecognized source field in raw; extract only explicitly headed columns and units.
  // Sub-items («Grassi saturi», «di cui zuccheri», kJ) never replace the main nutrient.
  const subItem = /satur|zuccher|sugar|di cui|of which|\bkj\b|fibr|insatur|unsatur|trans\b/i
  const lang = raw.it ? 'it' : 'en'
  const table = (raw.it || raw.en).split('\n').filter(line => line.trim().startsWith('|'))
    .map(line => line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim()))
  const columns = table.find(cells => cells.some(cell => /100\s*g\b/i.test(cell)) || cells.some(cell => /porzione|per serving/i.test(cell)))
  if (!columns) return result
  for (const [basis, label] of [['per100g', /100\s*g\b/i], ['perServing', /porzione|per serving/i]] as const) {
    const index = columns.findIndex(cell => label.test(cell))
    if (index < 1) continue
    const nutrients: Nutrients = {}
    for (const row of table) {
      // Words in brackets only qualify the row: «Carboidrati (di cui zuccheri 5 g)» is still carbohydrates.
      const field = (/\bkj\b/i.test(row[0]) && !/\bkcal\b/i.test(row[0].replace(/\([^)]*\)/g, ''))) || subItem.test(row[0].replace(/\([^)]*\)/g, '')) ? undefined : names.find(([expression]) => expression.test(row[0]))?.[1]
      // The first row of a nutrient wins: later rows can only be details.
      if (!field || nutrients[field] !== undefined) continue
      const value = row[index]?.match(/^(\d+(?:[.,]\d+)*)\s*(g|kcal)?$/i)
      const expected = field === 'kcal' ? 'kcal' : 'g'
      if (!value) continue
      // The template rows Pro, Cho and Fat are always in grams, also without a written unit.
      const implicit = expected === 'g' && /^(?:pro|cho|fat)$/i.test(row[0])
      const correctUnit = value[2] ? value[2].toLowerCase() === expected : implicit || new RegExp('\\b' + expected + '\\b', 'i').test(row[0])
      if (!correctUnit) continue
      const amount = tableNumber(value[1], lang)
      if (Number.isFinite(amount)) nutrients[field] = amount
    }
    if (Object.keys(nutrients).length) result[basis] = nutrients
  }
  return result
}

// F2's public projection. Sections remain plain text, including tips, original nutrition tables and timing details.
export function mapPublishedRow(input: unknown, taxonomy: Taxonomy = fallbackTaxonomy): Recipe | null {
  const row = object(input)
  if (row.status !== 'published') return null
  const texts = rows(row.recipe_texts)
  const it = texts.find(entry => entry.locale === 'it' && entry.translation_state === 'original')
  const en = texts.find(entry => entry.locale === 'en' && entry.translation_state === 'reviewed')
  if (!it || !en || !str(it.title).trim() || !str(en.title).trim() || !str(row.id) || !str(row.slug)) return null
  const category = recipeCategory(taxonomy, row.category_id, row.category)
  const items = sorted(row.recipe_ingredients)
  const italian = readSections(it, new Set(items.map(item => str(item.text_it).trim())))
  const english = readSections(en, new Set(items.map(item => str(item.text_en).trim())))
  const revision = numberValue(row.revision) || 1
  const base = numberValue(row.base_yield)
  const unit = str(row.yield_unit)
  const batchUnit = batchUnits.get(unit.trim().toLowerCase())
  const gramBatchSize = /^da (\d+) g$/i.exec(unit.trim())?.[1]
  const numericYield = /^(?:porzion[ei]|person[ae]|servings?|portions?)?$/i.test(unit.trim())
  const servings = base !== null && base > 0 && (numericYield || batchUnit) ? base : null
  const diameter = moldDiameter(str(row.info_raw), it)
  const scaleBase = servings ?? (diameter && base === diameter && /^cm$/i.test(unit.trim()) ? 1 : null)
  const multiplierBase = scaleBase === null && base === null && revision <= 2 ? 1 : undefined
  const measures = {
    servings,
    ...(batchUnit ? {batchUnit} : {}),
    ...(gramBatchSize ? {gramBatchSize: Number(gramBatchSize)} : {}),
    ...(multiplierBase ? {multiplierBase} : {}),
    ...(scaleBase !== null && diameter ? {moldDiameterCm: diameter, moldScaleBase: scaleBase} : {}),
  }
  const sourceYield = str(row.portions_raw) || [base, unit].filter(v => v !== null && v !== '').join(' ')
  const enYield = tableValue(english.notes, /^(?:portions?|servings?|yield)$/i) ||
    (/[A-Za-zÀ-ÿ]/.test(sourceYield) ? 'Original (IT) · ' + sourceYield : sourceYield)
  const difficulty = numberValue(row.difficulty)
  const level = difficulty ? pair(difficulty + '/5', difficulty + '/5') : pair('', '')
  const title = pair(str(it.title), str(en.title))
  const storedPhotos = sorted(row.recipe_photos).flatMap(entry => {
    const path = str(entry.object_path)
    const [folder, source, recipeId, filename, ...extra] = path.split('/')
    // Keep the approved-file policy for legacy Storage rows. The MCP upload
    // path binds explicitly associated editorial photos to their recipe.
    if (!storagePhotoPath(path) || !/^[0-9a-f-]{36}$/.test(folder) ||
      source !== 'mcp' || recipeId !== row.id || !filename || extra.length ||
      !/^[0-9a-f-]{36}-[0-9a-f]{20}\.(?:jpe?g|png|webp|avif)$/.test(filename)) return []
    return [{
      image: path,
      imageAlt: pair(str(entry.alt_it) || title.it, str(entry.alt_en) || title.en),
      imageCredit: pair('', ''),
    }]
  })
  const photo = storedPhotos[0] ?? approvedPhoto(str(row.slug), title)
  const related = sorted(row.recipe_links).map(link => ({id: str(link.target_recipe_id) || null, sourceTitle: str(link.target_title_it)}))
  const raw = pair(italian.nutrition || str(row.nutrition_raw), english.nutrition)
  return {
    id: str(row.id), slug: str(row.slug), category,
    categoryTrail: category.unlisted ? [category] : categoryTrail(taxonomy, category), title,
    description: pair(str(it.description), str(en.description) || str(en.translated_markdown).split(/^#{1,6}\s/m)[0].trim()), ...measures, yieldLabel: pair(sourceYield, enYield),
    minutes: totalMinutes(str(row.info_raw) || italian.notes) ?? (str(row.slug) === 'erbe-miele-rustica' ? 10 : null),
    timeLabel: str(row.slug) === 'erbe-miele-rustica' && !tableValue(str(row.info_raw), /^tempo totale$/i)
      ? pair('circa 10 min (stima)', 'about 10 min (estimate)')
      : totalTimeLabel(str(row.info_raw) || italian.notes), level, revision,
    ...(photo ?? {image: '', imageAlt: pair('', ''), imageCredit: pair('', '')}),
    additionalPhotos: storedPhotos.slice(1),
    ingredients: groups(items, scaleBase !== null || multiplierBase !== undefined, revision, str(row.slug), multiplierBase !== undefined),
    ingredientNotes: pair(italian.ingredientNotes, english.ingredientNotes),
    steps: localizedSteps(italian.steps, english.steps),
    nutrition: readNutrition(raw), notes: pair(italian.notes, english.notes), related,
  }
}
