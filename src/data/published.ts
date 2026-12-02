import { categories, pair, type Recipe, type Step, type Nutrition, type Nutrients, type Localized, type RecipePhoto } from './model'
import { approvedPhoto } from './approvedPhotos'

import { readPublishedIngredients, numberValue, sections, sorted, str, tableValue, type Row } from '../../supabase/functions/_shared/recipe-ingredients'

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
function totalMinutes(info: string): number | null {
  const raw = tableValue(info, /^(?:tempo totale|total time)$/i)
  const match = raw.match(/^(?:(\d+)\s*(?:ore?|ora|h|hours?)\s*)?(?:(\d+)\s*(?:min(?:uti|utes?)?|[’']))?$/i)
  if (!match || !(match[1] || match[2])) return null
  return Number(match[1] || 0) * 60 + Number(match[2] || 0)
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
  const source = readPublishedIngredients(input)
  if (!source) return null
  const {row, it, en, items, measures, revision, base, unit} = source
  const category = categories.find(item => item.id === row.category)
  if (!category) return null
  const italian = readSections(it, new Set(items.map(item => str(item.text_it).trim())))
  const english = readSections(en, new Set(items.map(item => str(item.text_en).trim())))
  const sourceYield = str(row.portions_raw) || [base, unit].filter(v => v !== null && v !== '').join(' ')
  const enYield = tableValue(english.notes, /^(?:portions?|servings?|yield)$/i) ||
    (/[A-Za-zÀ-ÿ]/.test(sourceYield) ? 'Original (IT) · ' + sourceYield : sourceYield)
  const difficulty = numberValue(row.difficulty)
  const level = difficulty ? pair(difficulty + '/5', difficulty + '/5') : pair('', '')
  const photos = editorialPhotos(row.recipe_photos)
  const originalPhoto = approvedPhoto(str(row.slug), pair(str(it.title), str(en.title)))
  const photo = originalPhoto ?? photos.shift()
  const related = sorted(row.recipe_links).map(link => ({id: str(link.target_recipe_id) || null, sourceTitle: str(link.target_title_it)}))
  const raw = pair(italian.nutrition || str(row.nutrition_raw), english.nutrition)
  return {
    id: str(row.id), slug: str(row.slug), category, title: pair(str(it.title), str(en.title)),
    description: pair(str(it.description), str(en.description) || str(en.translated_markdown).split(/^#{1,6}\s/m)[0].trim()), ...measures, yieldLabel: pair(sourceYield, enYield),
    minutes: totalMinutes(str(row.info_raw) || italian.notes), level, revision,
    ...(photo ?? {image: '', imageAlt: pair('', ''), imageCredit: pair('', '')}),
    additionalPhotos: photos,
    ingredients: source.ingredients,
    ingredientNotes: pair(italian.ingredientNotes, english.ingredientNotes),
    steps: localizedSteps(italian.steps, english.steps),
    nutrition: readNutrition(raw), notes: pair(italian.notes, english.notes), related,
  }
}
