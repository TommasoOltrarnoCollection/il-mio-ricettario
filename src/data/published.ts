import { categories, pair, type IngredientGroup, type Recipe, type Step, type Nutrition, type Nutrients, type Localized, type RecipePhoto } from './model'
import { approvedPhoto } from './approvedPhotos'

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

function readSections(text: Row, ingredientLines: Set<string>) {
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
  if (text.trim() && !/[0-9–—~±]|\s-\s|\b(?:circa|about|approx(?:imately)?|quanto basta|to taste)\b|q\.b\./i.test(text)) {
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

function groups(items: Row[], canScale: boolean, revision: number): IngredientGroup[] {
  const result: IngredientGroup[] = []
  for (const item of items) {
    const group = pair(str(item.group_it), str(item.group_en))
    let target = result.at(-1)
    if (!target || target.title.it !== group.it || target.title.en !== group.en) {
      target = {title: group, items: []}
      result.push(target)
    }
    const amount = numberValue(item.quantity)
    const original = pair(str(item.text_it), str(item.text_en))
    const egg = canScale && amount === null ? eggIngredient(original) : null
    const it = amount !== null && parseIngredient(original.it, amount, str(item.unit))
    const en = amount !== null && parseIngredient(original.en, amount, str(item.unit))
    const scalable = Boolean(canScale && item.scalable === true && it && en)
    // An author's name-only fields still need their measured amount at the source yield.
    const showAmount = it && en && (scalable || (it.separate && en.separate))
    target.items.push({
      id: revision + '/' + item.ordinal,
      name: egg?.name ?? (showAmount ? pair(it.name, en.name) : original),
      amount: egg?.grams ?? (showAmount ? amount : null),
      unit: egg ? pair('g', 'g') : showAmount ? pair(it.unit, en.unit) : pair('', ''),
      scalable: egg ? true : scalable,
      ...(egg ? {eggCount: egg.count, eggKind: egg.kind} : {}),
    })
  }
  return result
}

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
// A published editorial photograph is a pair of immutable WebP derivatives.
function editorialPhotos(value: unknown): RecipePhoto[] {
  const entries = sorted(value)
  const paths = new Set(entries.map(entry => str(entry.object_path)))
  return entries.flatMap(entry => {
    const image = str(entry.object_path)
    const match = /^([a-f0-9-]{36}\/editorial-[a-f0-9]{64})\/full\.webp$/.exec(image)
    if (!match) return []
    const thumbnail = match[1] + '/thumb.webp'
    const imageAlt = pair(str(entry.alt_it), str(entry.alt_en))
    if (!paths.has(thumbnail) || !imageAlt.it.trim() || !imageAlt.en.trim()) return []
    return [{image, thumbnail, imageAlt, imageCredit:pair('', '')}]
  })
}
function tableValue(markdown: string, label: RegExp): string {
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

function moldDiameter(info: string, italian: Row): number | undefined {
  const declared = tableValue(info, /^stampo$/i).match(/^(\d{2})\s*cm$/i)
  const method = [str(italian.translated_markdown), ...sections(italian).map(section => section.raw)].join('\n')
  const mentioned = method.match(/\bstampo\s+(?:a\s+cerniera\s+)?da\s+(\d{2})\s*cm\s+di\s+diametro\b/i)
  const diameter = Number(declared?.[1] ?? mentioned?.[1])
  return diameter >= 10 && diameter <= 50 && (!declared || !mentioned || declared[1] === mentioned[1]) ? diameter : undefined
}

function readNutrition(raw: Localized): Nutrition | null {
  if (!raw.it && !raw.en) return null
  const result: Nutrition = {raw}
  const names: [RegExp, keyof Nutrients][] = [
    [/\bkcal\b|energia|energy/i, 'kcal'], [/carboidrat|carbohydrat|^carbs/i, 'carbs'],
    [/protein/i, 'protein'], [/^grassi\b|^fat(?:s)?\b/i, 'fat'],
  ]
  // Keep every unrecognized source field in raw; extract only explicitly headed columns and units.
  const table = (raw.it || raw.en).split('\n').filter(line => line.trim().startsWith('|'))
    .map(line => line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim()))
  const columns = table.find(cells => cells.some(cell => /100\s*g\b/i.test(cell)) || cells.some(cell => /porzione|per serving/i.test(cell)))
  if (!columns) return result
  for (const [basis, label] of [['per100g', /100\s*g\b/i], ['perServing', /porzione|per serving/i]] as const) {
    const index = columns.findIndex(cell => label.test(cell))
    if (index < 1) continue
    const nutrients: Nutrients = {}
    for (const row of table) {
      const field = names.find(([expression]) => expression.test(row[0]))?.[1]
      if (!field) continue
      const value = row[index]?.match(/^(\d+(?:[.,]\d+)?)\s*(g|kcal)?$/i)
      const expected = field === 'kcal' ? 'kcal' : 'g'
      if (!value) continue
      const correctUnit = value[2] ? value[2].toLowerCase() === expected : new RegExp('\\b' + expected + '\\b', 'i').test(row[0])
      if (!correctUnit) continue
      nutrients[field] = Number(value[1].replace(',', '.'))
    }
    if (Object.keys(nutrients).length) result[basis] = nutrients
  }
  return result
}

// F2's public projection. Sections remain plain text, including tips, original nutrition tables and timing details.
export function mapPublishedRow(input: unknown): Recipe | null {
  const row = object(input)
  if (row.status !== 'published') return null
  const texts = rows(row.recipe_texts)
  const it = texts.find(entry => entry.locale === 'it' && entry.translation_state === 'original')
  const en = texts.find(entry => entry.locale === 'en' && entry.translation_state === 'reviewed')
  const category = categories.find(item => item.id === row.category)
  if (!it || !en || !str(it.title).trim() || !str(en.title).trim() || !category || !str(row.id) || !str(row.slug)) return null
  const items = sorted(row.recipe_ingredients)
  const italian = readSections(it, new Set(items.map(item => str(item.text_it).trim())))
  const english = readSections(en, new Set(items.map(item => str(item.text_en).trim())))
  const revision = numberValue(row.revision) || 1
  const base = numberValue(row.base_yield)
  const unit = str(row.yield_unit)
  const servings = base !== null && base > 0 && /^(?:porzion[ei]|person[ae]|servings?|portions?)?$/i.test(unit.trim()) ? base : null
  const sourceYield = str(row.portions_raw) || [base, unit].filter(v => v !== null && v !== '').join(' ')
  const enYield = tableValue(english.notes, /^(?:portions?|servings?|yield)$/i) ||
    (/[A-Za-zÀ-ÿ]/.test(sourceYield) ? 'Original (IT) · ' + sourceYield : sourceYield)
  const diameter = moldDiameter(str(row.info_raw), it)
  const scaleBase = servings ?? (diameter && base === diameter && /^cm$/i.test(unit.trim()) ? 1 : null)
  const difficulty = numberValue(row.difficulty)
  const level = difficulty ? pair(difficulty + '/5', difficulty + '/5') : pair('', '')
  const photos = editorialPhotos(row.recipe_photos)
  const originalPhoto = approvedPhoto(str(row.slug), pair(str(it.title), str(en.title)))
  const photo = originalPhoto ?? photos.shift()
  const related = sorted(row.recipe_links).map(link => ({id: str(link.target_recipe_id) || null, sourceTitle: str(link.target_title_it)}))
  const raw = pair(italian.nutrition || str(row.nutrition_raw), english.nutrition)
  return {
    id: str(row.id), slug: str(row.slug), category, title: pair(str(it.title), str(en.title)),
    description: pair(str(it.description), str(en.description) || str(en.translated_markdown).split(/^#{1,6}\s/m)[0].trim()), servings, yieldLabel: pair(sourceYield, enYield),
    ...(scaleBase !== null && diameter ? {moldDiameterCm: diameter, moldScaleBase: scaleBase} : {}),
    minutes: totalMinutes(str(row.info_raw) || italian.notes), level, revision,
    ...(photo ?? {image: '', imageAlt: pair('', ''), imageCredit: pair('', '')}),
    additionalPhotos: photos,
    ingredients: groups(items, scaleBase !== null, revision),
    ingredientNotes: pair(italian.ingredientNotes, english.ingredientNotes),
    steps: localizedSteps(italian.steps, english.steps),
    nutrition: readNutrition(raw), notes: pair(italian.notes, english.notes), related,
  }
}
