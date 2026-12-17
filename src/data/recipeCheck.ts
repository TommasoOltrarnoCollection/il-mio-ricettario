// Pure consistency checker for recipe rows (same shape as the public PostgREST projection).
// It never throws and degrades quietly on missing or legacy data (revision <= 2 imports).
import { mapPublishedRow, readSections, tableValue } from './published.ts'
import { approvedPhoto } from './approvedPhotos.ts'

export interface Finding { livello: 'errore' | 'avviso'; campo: string; messaggio: string }

type Row = Record<string, unknown>
type Lang = 'it' | 'en'
const object = (value: unknown): Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Row : {}
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(object) : []
const str = (value: unknown): string => typeof value === 'string' ? value : ''
const num = (value: unknown): number | null => {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}
const sortedRows = (value: unknown) => rows(value).sort((a, b) => Number(a.ordinal) - Number(b.ordinal))

// ---------------------------------------------------------------- numbers

export interface NumberToken { value: number; text: string; imperial: boolean }

const FRACTIONS: Record<string, number> = { '¼': 0.25, '½': 0.5, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 }
const imperialUnit = /^\s*(?:°\s*F\b|oz\b|ounces?\b|lbs?\b|pounds?\b|inch(?:es)?\b|fl\.?\s*oz\b|cups?\b|quarts?\b|pints?\b)/i
// «in» is an inch only in English: in Italian it is a preposition («3 in padella»).
const englishInch = /^\s*(?:in\b|")/i
const tokenPattern = /(\d+)\s+(\d+)\/(\d+)|(\d+)\/(\d+)|(\d+(?:[.,]\d+)*)\s*([¼½¾⅓⅔⅛])?|([¼½¾⅓⅔⅛])/g

function localizedNumber(raw: string, lang: Lang): number {
  // IT "1.100" and EN "1,100" are thousands separators; the other sign is the decimal one.
  const thousands = lang === 'it' ? /^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/ : /^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/
  const clean = thousands.test(raw) ? raw.replace(lang === 'it' ? /\./g : /,/g, '') : raw
  return Number(clean.replace(',', '.'))
}

const isImperial = (tail: string, lang: Lang) => imperialUnit.test(tail) || (lang === 'en' && englishInch.test(tail))

/** Every numeric value in a text: decimals with either separator, fractions, ranges (both ends). */
export function extractNumbers(input: string, lang: Lang): NumberToken[] {
  const text = input.replace(/[*_`]/g, '').replace(/^\s*\d+[.)]\s+/gm, '')
  const result: NumberToken[] = []
  for (const m of text.matchAll(tokenPattern)) {
    let value: number
    if (m[1]) value = Number(m[1]) + Number(m[2]) / Number(m[3])
    else if (m[4]) value = Number(m[4]) / Number(m[5])
    else if (m[6]) value = localizedNumber(m[6], lang) + (m[7] ? FRACTIONS[m[7]] : 0)
    else value = FRACTIONS[m[8]]
    if (!Number.isFinite(value)) continue
    const end = (m.index ?? 0) + m[0].length
    const tail = text.slice(end)
    const unit = tail.match(/^\s*([A-Za-zÀ-ÿ°%’']{1,12})/)?.[1] ?? ''
    result.push({ value, text: (m[0].trim() + (unit ? ' ' + unit : '')).replace(/\s+/g, ' '), imperial: isImperial(tail.replace(/^\s*(?:[–-]|to)\s*\d+(?:[.,]\d+)*/i, ''), lang) })
  }
  return result
}

const round = (value: number) => Math.round(value * 1000) / 1000
const fmt = (value: number) => String(round(value)).replace('.', ',')

interface NumberDiff { onlyIt: NumberToken[]; onlyEn: NumberToken[]; imperial: NumberToken[] }
function diffNumbers(it: string, en: string, multiset: boolean): NumberDiff {
  const a = extractNumbers(it, 'it'), b = extractNumbers(en, 'en')
  const imperial = [...a, ...b].filter(n => n.imperial)
  const left = a.filter(n => !n.imperial), right = b.filter(n => !n.imperial)
  if (!multiset) {
    const rightSet = new Set(right.map(n => round(n.value))), leftSet = new Set(left.map(n => round(n.value)))
    return {
      onlyIt: dedupe(left.filter(n => !rightSet.has(round(n.value)))),
      onlyEn: dedupe(right.filter(n => !leftSet.has(round(n.value)))), imperial,
    }
  }
  // Multiset difference with counters: linear, also on very long texts.
  const unmatched = (from: NumberToken[], against: NumberToken[]) => {
    const pool = new Map<number, number>()
    for (const n of against) pool.set(round(n.value), (pool.get(round(n.value)) ?? 0) + 1)
    return from.filter(n => {
      const count = pool.get(round(n.value)) ?? 0
      if (count) pool.set(round(n.value), count - 1)
      return !count
    })
  }
  return { onlyIt: unmatched(left, right), onlyEn: unmatched(right, left), imperial }
}
const dedupe = (tokens: NumberToken[]) => {
  const seen = new Set<number>()
  return tokens.filter(n => !seen.has(round(n.value)) && Boolean(seen.add(round(n.value))))
}

/** Turns a number diff into at most one finding: a substituted value is an error, a lone extra number only a warning. */
function numberFindings(field: string, label: string, it: string, en: string, multiset: boolean): Finding[] {
  const diff = diffNumbers(it, en, multiset)
  const out: Finding[] = []
  // At most 10 values per message: the finding stays readable on any text.
  const list = (tokens: NumberToken[]) => tokens.slice(0, 10).map(n => n.text).join(', ') + (tokens.length > 10 ? `, … (${tokens.length - 10} altri)` : '')
  if (diff.onlyIt.length || diff.onlyEn.length) {
    const substituted = diff.onlyIt.length === diff.onlyEn.length
    const parts = [
      diff.onlyIt.length ? list(diff.onlyIt) + ' in italiano' : '',
      diff.onlyEn.length ? list(diff.onlyEn) + ' in inglese' : '',
    ].filter(Boolean)
    out.push({
      livello: substituted ? 'errore' : 'avviso', campo: field,
      messaggio: `${label}: ${substituted ? parts.join(', ') : 'numeri non corrispondenti (' + parts.join('; ') + ')'}`,
    })
  } else if (diff.imperial.length) {
    out.push({ livello: 'avviso', campo: field, messaggio: `${label}: unità non metriche (${list(diff.imperial)}), verificare la conversione` })
  }
  return out
}

// ---------------------------------------------------------------- markdown tables

function tableRows(markdown: string): string[][] {
  return markdown.split('\n').filter(line => line.trim().startsWith('|'))
    .map(line => line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.replace(/[*_]/g, '').trim()))
    .filter(cells => !cells.every(cell => /^:?-{2,}:?$/.test(cell) || cell === ''))
}

// ---------------------------------------------------------------- nutrition

interface Macros { kcal?: number; protein?: number; carbs?: number; fat?: number }
type Field = keyof Macros
const FIELDS: Field[] = ['kcal', 'protein', 'carbs', 'fat']
const FIELD_NAME: Record<Field, string> = { kcal: 'kcal', protein: 'proteine', carbs: 'carboidrati', fat: 'grassi' }
interface NutritionTable { per100?: Macros; serving?: Macros; servingLabel: string }

// Sub-items («Grassi saturi», «di cui zuccheri», «Energia (kJ)», fibre) are not main nutrients.
const subItem = /satur|zuccher|sugar|di cui|of which|\bkj\b|fibr|insatur|unsatur|trans\b/i
function fieldOf(label: string): Field | null {
  // Words in brackets only qualify the row: «Carboidrati (di cui zuccheri 5 g)» is still carbohydrates.
  // «Energia (kJ)» is never the kcal row; «Energia kcal (kJ)» still is.
  const plain = label.replace(/\([^)]*\)/g, '')
  if ((/\bkj\b/i.test(label) && !/\bkcal\b/i.test(plain)) || subItem.test(plain)) return null
  if (/^(?:kcal|energi|calori)/i.test(label)) return 'kcal'
  if (/^(?:pro\b|protein)/i.test(label)) return 'protein'
  if (/^(?:cho\b|carb)/i.test(label)) return 'carbs'
  if (/^(?:fat\b|fats\b|grass|lipid)/i.test(label)) return 'fat'
  return null
}

/** Reads a per-100 g / per-serving nutrition table; labels may be Pro/Cho/Fat/Kcal or full words. */
export function parseNutritionTable(markdown: string, lang: Lang): NutritionTable | null {
  const table = tableRows(markdown)
  const head = table.find(cells => cells.some(c => /100\s*g/i.test(c)))
  if (!head) return null
  const i100 = head.findIndex(c => /100\s*g/i.test(c))
  const iServing = head.findIndex(c => /porzion|serving/i.test(c))
  const read = (index: number): Macros | undefined => {
    if (index < 1) return undefined
    const macros: Macros = {}
    for (const cells of table) {
      const field = fieldOf(cells[0] ?? '')
      const m = (cells[index] ?? '').match(/^~?(\d+(?:[.,]\d+)*)\s*(g|kcal)?$/i)
      // The first row of a nutrient wins: later rows can only be details.
      if (!field || !m || macros[field] !== undefined) continue
      macros[field] = localizedNumber(m[1], lang)
    }
    return Object.keys(macros).length ? macros : undefined
  }
  return { per100: read(i100), serving: read(iServing), servingLabel: iServing >= 0 ? head[iServing] : '' }
}

const atwater = (m: Macros) =>
  m.protein !== undefined && m.carbs !== undefined && m.fat !== undefined ? 4 * m.protein + 4 * m.carbs + 9 * m.fat : null

/**
 * Energy tolerance: Atwater factors ignore fibre (2 kcal/g), alcohol (7 kcal/g) and rounding of each
 * macro to 0.1 g, which together legitimately move the total by up to ~10%. We accept +-15% (or +-25 kcal
 * per 100 g, whichever is larger, so low-calorie dishes are not flagged for noise) and call it an error
 * only beyond twice that.
 */
function energyTolerance(expected: number, grams100: number) {
  return Math.max(0.15 * expected, 25 * grams100)
}

function checkEnergy(label: string, field: string, m: Macros, grams100: number, out: Finding[]) {
  const expected = atwater(m)
  if (expected === null || m.kcal === undefined) return
  const tolerance = energyTolerance(expected, grams100)
  const gap = Math.abs(m.kcal - expected)
  if (gap <= tolerance) return
  out.push({
    livello: gap > 2 * tolerance ? 'errore' : 'avviso', campo: field,
    messaggio: `${label}: ${fmt(m.kcal)} kcal dichiarate, ${fmt(Math.round(expected))} kcal da 4P+4C+9G (scarto ${fmt(Math.round(gap))})`,
  })
}

function checkNutrition(it: NutritionTable | null, en: NutritionTable | null, base: number | null, itMd: string, out: Finding[]) {
  const table = it ?? en
  if (!table) return
  const ratios: { field: Field; low: number; high: number }[] = []
  if (table.per100) checkEnergy('Valori per 100 g', 'nutrizione.kcal', table.per100, 1, out)
  if (table.per100 && table.serving) {
    for (const field of FIELDS) {
      const per100 = table.per100[field], serving = table.serving[field]
      if (per100 === undefined || serving === undefined) continue
      // Values are rounded to 0.1 (kcal: 1), so accept the whole rounding interval.
      const slack = field === 'kcal' ? 0.5 : 0.05
      if (per100 - slack <= 0) continue
      if (per100 < (field === 'kcal' ? 30 : 2)) continue // too small to give a meaningful ratio
      ratios.push({ field, low: (serving - slack) / (per100 + slack), high: (serving + slack) / (per100 - slack) })
    }
    const lowest = Math.max(...ratios.map(r => r.low)), highest = Math.min(...ratios.map(r => r.high))
    if (ratios.length >= 2 && lowest > highest * 1.03) {
      const mid = ratios.map(r => (r.low + r.high) / 2)
      const spread = Math.max(...mid) / Math.min(...mid) - 1
      const detail = ratios.map((r, i) => `${FIELD_NAME[r.field]} ${fmt(Math.round(mid[i] * 100))} g`).join(', ')
      out.push({
        livello: spread > 0.15 ? 'errore' : 'avviso', campo: 'nutrizione.porzione',
        messaggio: `Peso della porzione incoerente tra i macronutrienti (${detail})`,
      })
    } else if (ratios.length) {
      const grams = Math.round(100 * ratios.reduce((s, r) => s + (r.low + r.high) / 2, 0) / ratios.length)
      checkServing(table.servingLabel, grams, base, itMd, out)
      if (table.serving) checkEnergy('Valori per porzione', 'nutrizione.kcal', table.serving, grams / 100, out)
    }
  }
}

function checkServing(label: string, grams: number, base: number | null, itMd: string, out: Finding[]) {
  const fraction = label.match(/\(\s*1\s*\/\s*(\d+)\s*\)/)
  if (fraction && base !== null && Number(fraction[1]) !== base) {
    out.push({ livello: 'avviso', campo: 'nutrizione.porzione', messaggio: `Intestazione «${label}» ma base_yield è ${base}` })
  }
  const explicit = label.match(/~?\s*(\d+(?:[.,]\d+)?)\s*g\s*\)/i)
  if (explicit) {
    const declared = Number(explicit[1].replace(',', '.'))
    if (Math.abs(declared - grams) > 0.12 * declared) {
      out.push({ livello: 'avviso', campo: 'nutrizione.porzione', messaggio: `Porzione dichiarata ${fmt(declared)} g, ma i valori implicano circa ${grams} g` })
    }
  }
  const total = itMd.match(/resa\s+(?:finale\s+)?(?:edibile\s+)?(?:stimata\s+)?(?:di\s+)?(\d{1,3}(?:\.\d{3})+|\d+)\s*g\b/i)
  if (fraction && total) {
    const weight = Number(total[1].replace(/\./g, '')) / Number(fraction[1])
    if (Math.abs(weight - grams) > 0.12 * weight) {
      out.push({ livello: 'avviso', campo: 'nutrizione.porzione', messaggio: `Resa ${total[1]} g divisa in ${fraction[1]} fa circa ${Math.round(weight)} g a porzione, i valori implicano circa ${grams} g` })
    }
  }
}

function compareNutrition(it: NutritionTable, en: NutritionTable, out: Finding[]) {
  for (const [basis, name] of [['per100', 'per 100 g'], ['serving', 'per porzione']] as const) {
    for (const field of FIELDS) {
      const a = it[basis]?.[field], b = en[basis]?.[field]
      if (a === undefined && b === undefined) continue
      if (a === undefined || b === undefined) {
        out.push({ livello: 'avviso', campo: 'nutrizione.' + field, messaggio: `${FIELD_NAME[field]} ${name}: presente solo in ${a === undefined ? 'inglese' : 'italiano'}` })
      } else if (Math.abs(a - b) > 1e-9) {
        out.push({ livello: 'errore', campo: 'nutrizione.' + field, messaggio: `${FIELD_NAME[field]} ${name}: ${fmt(a)} in italiano, ${fmt(b)} in inglese` })
      }
    }
  }
}

// ---------------------------------------------------------------- ingredients

const countableUnit = /^(?:g|kg|ml|l|cl|dl)$/i
function unitFindings(index: number, unit: string, quantity: number, textIt: string, out: Finding[]) {
  const label = `Ingrediente ${index}`
  // Native authoring: a plain name («Farina») with quantity and unit only in the
  // structured fields. The site shows the structured amount (parseIngredient).
  if (!extractNumbers(textIt.replace(/\b00\b|\b\d+(?:[.,]\d+)?\s*%/g, ''), 'it').length) return
  const numbers = extractNumbers(textIt, 'it')
  // 0.005 covers two-decimal rounding («⅓» is stored as 0.33) and nothing more.
  const same = (value: number) => Math.abs(value - quantity) <= 0.005
  if (!numbers.some(n => same(n.value))) {
    out.push({ livello: 'errore', campo: `ingredienti.${index}.quantity`, messaggio: `${label}: quantity ${fmt(quantity)} non compare nel testo italiano «${textIt}»` })
    return
  }
  if (!unit) {
    out.push({ livello: 'avviso', campo: `ingredienti.${index}.unit`, messaggio: `${label}: quantity ${fmt(quantity)} senza unità` })
    return
  }
  if (countableUnit.test(unit)) {
    // The unit must follow the same number (values compared, so «1.500 g» matches 1500).
    const unitAfter = new RegExp('^\\s*' + unit + '\\b', 'i')
    const near = numbers.some(n => same(n.value) && unitAfter.test(n.text.replace(/^\S+\s*/, '')))
    if (!near) {
      const other = textIt.match(/\d\s*(kg|g|ml|cl|dl|l)\b/i)?.[1]
      out.push({
        livello: other && other.toLowerCase() !== unit.toLowerCase() ? 'errore' : 'avviso', campo: `ingredienti.${index}.unit`,
        messaggio: `${label}: unità «${unit}» non coerente con il testo «${textIt}»`,
      })
    }
  } else {
    const stem = unit.toLowerCase().slice(0, Math.max(3, unit.length - 1))
    if (!textIt.toLowerCase().includes(stem)) {
      out.push({ livello: 'avviso', campo: `ingredienti.${index}.unit`, messaggio: `${label}: unità «${unit}» non compare nel testo «${textIt}»` })
    }
  }
}

function checkIngredients(items: Row[], out: Finding[]) {
  const groupMap = new Map<string, string>()
  items.forEach((item, i) => {
    const index = i + 1, label = `Ingrediente ${index}`
    const it = str(item.text_it).trim(), en = str(item.text_en).trim()
    if (!it) out.push({ livello: 'errore', campo: `ingredienti.${index}.text_it`, messaggio: `${label}: testo italiano mancante` })
    if (!en) out.push({ livello: 'errore', campo: `ingredienti.${index}.text_en`, messaggio: `${label}: testo inglese mancante` })
    if (it && en) out.push(...numberFindings(`ingredienti.${index}`, label, it, en, true))
    const quantity = num(item.quantity)
    if (quantity !== null && it) unitFindings(index, str(item.unit).trim(), quantity, it, out)
    if (item.scalable === true && quantity === null) {
      out.push({ livello: 'errore', campo: `ingredienti.${index}.scalable`, messaggio: `${label}: scalabile ma senza quantity` })
    }
    const gi = str(item.group_it).trim(), ge = str(item.group_en).trim()
    if (Boolean(gi) !== Boolean(ge)) {
      out.push({ livello: 'errore', campo: `ingredienti.${index}.gruppo`, messaggio: `${label}: gruppo presente solo in ${gi ? 'italiano' : 'inglese'} («${gi || ge}»)` })
    } else if (gi) {
      const known = groupMap.get(gi)
      if (known !== undefined && known !== ge) {
        out.push({ livello: 'errore', campo: `ingredienti.${index}.gruppo`, messaggio: `${label}: il gruppo «${gi}» ha due traduzioni, «${known}» e «${ge}»` })
      }
      groupMap.set(gi, known ?? ge)
      const nums = numberFindings('x', 'x', gi, ge, false)
      if (nums.length) out.push({ livello: 'avviso', campo: `ingredienti.${index}.gruppo`, messaggio: `${label}: numeri diversi nel nome del gruppo («${gi}» / «${ge}»)` })
    }
  })
}

// ---------------------------------------------------------------- yield and times

const leadingNumber = (value: string): number | null => {
  const m = value.trim().match(/^(\d+(?:[.,]\d+)?)/)
  return m ? Number(m[1].replace(',', '.')) : null
}

function minutes(cell: string): { lo: number; hi: number } | null {
  const m = cell.trim().match(/^(?:circa\s*|about\s*)?(?:(\d+)\s*(?:ore|ora|h|hours?)\s*)?(?:(\d+)(?:\s*[–-]\s*(\d+))?\s*(?:min\w*|['’]))?$/i)
  if (!m || !(m[1] || m[2])) return null
  const base = Number(m[1] || 0) * 60
  return { lo: base + Number(m[2] || 0), hi: base + Number(m[3] || m[2] || 0) }
}

function checkTimes(info: string, out: Finding[]) {
  const get = (label: RegExp) => minutes(tableValue(info, label))
  const prep = get(/^tempo preparazione$/i), cook = get(/^tempo cottura$/i), total = get(/^tempo totale$/i)
  if (!prep || !cook || !total) return
  const rest = get(/^tempo (?:riposo|lievitazione)$/i)
  // A total longer than the listed parts is normal (unlisted rising or resting); a shorter one is not.
  const core = [prep, cook, rest].reduce<{ lo: number; hi: number }>((acc, v) => v ? { lo: acc.lo + v.lo, hi: acc.hi + v.hi } : acc, { lo: 0, hi: 0 })
  if (total.hi + 5 < core.lo) {
    out.push({
      livello: 'avviso', campo: 'informazioni.tempo',
      messaggio: `Tempo totale ${total.lo}${total.hi !== total.lo ? '–' + total.hi : ''} min, ma preparazione+cottura+riposo fanno almeno ${core.lo} min`,
    })
  }
}

// ---------------------------------------------------------------- main

const stripInfo = (markdown: string) =>
  markdown.replace(/^#{1,6}\s*(?:INFORMAZIONI?|INFORMATION)\b[\s\S]*?(?=^#{1,6}\s|(?![\s\S]))/gim, '')

export function checkRecipe(input: unknown): Finding[] {
  const out: Finding[] = []
  try {
    run(object(input), input, out)
  } catch (error) {
    out.push({ livello: 'errore', campo: 'ricetta', messaggio: 'Controllo interrotto da dati inattesi: ' + (error instanceof Error ? error.message : String(error)) })
  }
  return out
}

function run(row: Row, input: unknown, out: Finding[]) {
  // The site projection has metadata at the top level (nutrition_raw, info_raw, portions_raw),
  // while MCP rows keep it nested: flatten it, so the site check sees the same data.
  const nested = row.metadata
  const siteRow = nested && typeof nested === 'object' && !Array.isArray(nested) ? { ...(nested as Row), ...row } : input
  const published = row.status === 'published'
  const slug = str(row.slug)
  if (!slug || !str(row.id)) out.push({ livello: 'errore', campo: 'ricetta', messaggio: 'Ricetta senza id o slug' })

  // ---- bilingual texts
  const texts = rows(row.recipe_texts)
  const it = texts.find(t => t.locale === 'it' && t.translation_state === 'original') ?? texts.find(t => t.locale === 'it')
  const en = texts.find(t => t.locale === 'en' && t.translation_state === 'reviewed') ?? texts.find(t => t.locale === 'en')
  if (!it) out.push({ livello: 'errore', campo: 'recipe_texts.it', messaggio: 'Testo italiano mancante' })
  if (!en) out.push({ livello: 'errore', campo: 'recipe_texts.en', messaggio: 'Testo inglese mancante' })
  if (it && !str(it.title).trim()) out.push({ livello: 'errore', campo: 'titolo.it', messaggio: 'Titolo italiano mancante' })
  if (en && !str(en.title).trim()) out.push({ livello: 'errore', campo: 'titolo.en', messaggio: 'Titolo inglese mancante' })
  if (published && en && en.translation_state !== 'reviewed') {
    out.push({ livello: 'errore', campo: 'recipe_texts.en', messaggio: `Pubblicata ma la traduzione inglese è «${str(en.translation_state) || 'senza stato'}», non «reviewed»` })
  }
  if (!published && en && en.translation_state !== 'reviewed') {
    out.push({ livello: 'avviso', campo: 'recipe_texts.en', messaggio: `Traduzione inglese «${str(en.translation_state) || 'senza stato'}»: va revisionata («reviewed») prima della pubblicazione` })
  }
  if (it && en && Boolean(str(it.description).trim()) !== Boolean(str(en.description).trim())) {
    out.push({ livello: 'avviso', campo: 'descrizione', messaggio: `Descrizione presente solo in ${str(it.description).trim() ? 'italiano' : 'inglese'}` })
  }

  const items = sortedRows(row.recipe_ingredients)
  const ingredientLines = (key: string) => new Set(items.map(item => str(item[key]).trim()))
  const itSec = it ? readSections(it, ingredientLines('text_it')) : null
  const enSec = en ? readSections(en, ingredientLines('text_en')) : null

  // ---- method
  if (itSec && enSec) {
    const a = itSec.steps, b = enSec.steps
    if (!a.length && !b.length) out.push({ livello: 'errore', campo: 'procedimento', messaggio: 'Nessun passaggio del procedimento in italiano né in inglese' })
    else if (a.length !== b.length) {
      out.push({ livello: 'errore', campo: 'procedimento', messaggio: `${a.length} passaggi in italiano, ${b.length} in inglese` })
    }
    for (const [side, list, source] of [['italiano', a, it], ['inglese', b, en]] as const) {
      list.forEach((step, i) => {
        if (step.text.trim().length < 3) out.push({ livello: 'errore', campo: `procedimento.${i + 1}`, messaggio: `Passaggio ${i + 1}: testo vuoto in ${side}` })
      })
      // A numbered heading with no body is read by the site as a one-line step made of its title.
      for (const section of rows(source?.sections)) {
        const heading = str(section.heading).trim(), body = str(section.raw).replace(/^#{1,6}[^\n]*(?:\n|$)/, '').trim()
        const number = heading.match(/^(\d+)[.)]\s/)?.[1]
        if (number && !body) out.push({ livello: 'errore', campo: `procedimento.${number}`, messaggio: `Passaggio ${number}: testo vuoto in ${side}` })
      }
    }
    if (a.length === b.length) {
      a.forEach((step, i) => out.push(...numberFindings(`procedimento.${i + 1}`, `Passaggio ${i + 1}`,
        step.title + ' ' + step.text, b[i].title + ' ' + b[i].text, false)))
    }
    const notesIt = stripInfo(itSec.notes), notesEn = stripInfo(enSec.notes)
    out.push(...numberFindings('consigli', 'Consigli e note', notesIt, notesEn, false))
  }

  // ---- ingredients
  if (!items.length) out.push({ livello: 'avviso', campo: 'ingredienti', messaggio: 'Nessun ingrediente strutturato' })
  checkIngredients(items, out)

  // ---- yield
  const metadata = object(row.metadata)
  const infoIt = str(metadata.info_raw) || (itSec?.notes ?? '')
  const infoEn = enSec ? stripInfoOnly(enSec.notes) : ''
  const base = num(row.base_yield)
  const portionsRaw = str(metadata.portions_raw).trim()
  // "Quantità" is a separate row (total weight) in some recipes: only use it when there is no Porzioni row.
  const tableIt = tableValue(infoIt, /^porzioni$/i) || tableValue(infoIt, /^(?:resa|quantit[àa])$/i)
  const tableEn = tableValue(infoEn, /^(?:portions?|servings?)$/i) || tableValue(infoEn, /^(?:yield|quantity)$/i)
  if (base !== null && base <= 0) out.push({ livello: 'errore', campo: 'porzioni', messaggio: `base_yield non valido (${base})` })
  if (base === null && !portionsRaw && !tableIt) {
    // Legacy imports (revision <= 2) are scaled by the site as a plain multiplier, so this is not blocking for them.
    out.push({ livello: (num(row.revision) ?? 1) <= 2 ? 'avviso' : 'errore', campo: 'porzioni', messaggio: 'Resa non indicata (né base_yield, né portions_raw, né tabella Informazioni)' })
  } else if (base === null && published) {
    out.push({ livello: 'avviso', campo: 'porzioni', messaggio: `base_yield assente (resa «${portionsRaw || tableIt}»): le quantità non si possono scalare` })
  }
  for (const [name, value] of [['portions_raw', portionsRaw], ['tabella Informazioni, Porzioni', tableIt]] as const) {
    const n = leadingNumber(value)
    const range = /^\d+(?:[.,]\d+)?\s*[–-]\s*\d/.test(value.trim())
    if (base !== null && n !== null && !range && Math.abs(n - base) > 1e-9) {
      out.push({ livello: 'errore', campo: 'porzioni', messaggio: `base_yield ${fmt(base)} ma ${name} dice «${value}»` })
    }
  }
  if (tableIt && tableEn) {
    out.push(...numberFindings('porzioni', 'Porzioni nella tabella Informazioni', tableIt, tableEn, true))
  }
  // Legacy tables may lack the "Informazione|Valore" header row, so drop it only when present.
  const body = (md: string) => tableRows(md).filter(cells => !/^(?:informazion[ei]|information)$/i.test(cells[0]))
  const itRows = body(infoIt), enRows = body(infoEn)
  if (itRows.length && enRows.length) {
    if (itRows.length !== enRows.length) {
      out.push({ livello: 'avviso', campo: 'informazioni', messaggio: `Tabella Informazioni: ${itRows.length} righe in italiano, ${enRows.length} in inglese` })
    } else {
      itRows.forEach((cells, i) => {
        out.push(...numberFindings('informazioni', `Informazioni, riga «${cells[0]}»`, cells.slice(1).join(' '), enRows[i].slice(1).join(' '), true))
      })
    }
  }
  const difficulty = num(row.difficulty)
  const declared = tableValue(infoIt, /^difficolt[àa]$/i).match(/^(\d)\s*\/\s*5/)
  if (difficulty !== null && declared && Number(declared[1]) !== difficulty) {
    out.push({ livello: 'avviso', campo: 'informazioni.difficolta', messaggio: `difficulty ${difficulty} ma la tabella dice ${declared[0]}` })
  }
  if (infoIt) checkTimes(infoIt, out)
  else if (published) out.push({ livello: 'avviso', campo: 'informazioni', messaggio: 'Tabella Informazioni assente (tempi, porzioni e difficoltà non indicati)' })

  // ---- nutrition
  const nutritionIt = itSec?.nutrition || str(metadata.nutrition_raw)
  const nutritionEn = enSec?.nutrition ?? ''
  if (!nutritionIt.trim() && !nutritionEn.trim()) {
    out.push({ livello: 'avviso', campo: 'nutrizione', messaggio: 'Valori nutrizionali stimati assenti' })
  } else {
    const a = parseNutritionTable(nutritionIt, 'it'), b = parseNutritionTable(nutritionEn, 'en')
    if (!a && nutritionIt.trim()) out.push({ livello: 'avviso', campo: 'nutrizione', messaggio: 'Tabella nutrizionale italiana senza colonna «x 100 g»: nessun controllo incrociato possibile' })
    if (!b && nutritionEn.trim()) out.push({ livello: 'avviso', campo: 'nutrizione', messaggio: 'Tabella nutrizionale inglese senza colonna «per 100 g»: nessun controllo incrociato possibile' })
    if (!nutritionIt.trim() || !nutritionEn.trim()) {
      out.push({ livello: 'errore', campo: 'nutrizione', messaggio: `Valori nutrizionali presenti solo in ${nutritionIt.trim() ? 'italiano' : 'inglese'}` })
    }
    if (a && b) compareNutrition(a, b, out)
    checkNutrition(a, b, base, nutritionIt, out)
    const detailNums = (md: string) => md.split('\n').filter(l => !l.trim().startsWith('|') && !/^#/.test(l)).join(' ')
    if (nutritionIt.trim() && nutritionEn.trim()) {
      out.push(...numberFindings('nutrizione.note', 'Note nutrizionali', detailNums(nutritionIt), detailNums(nutritionEn), false))
    }
    const mapped0 = published ? mapPublishedRow(siteRow) : null
    const site = mapped0?.nutrition?.per100g
    const wanted = a?.per100
    if (mapped0 && wanted && site) {
      const missing = (['kcal', 'protein', 'carbs', 'fat'] as const).filter(f => wanted[f] !== undefined && site[f] === undefined)
      if (missing.length) {
        out.push({ livello: 'avviso', campo: 'nutrizione.sito', messaggio: `Il sito non estrae ${missing.map(f => FIELD_NAME[f]).join(' e ')} dalla tabella (etichette non riconosciute da readNutrition)` })
      }
      const sitePortion = mapped0?.nutrition?.perServing
      for (const [basis, table, shown] of [['per 100 g', wanted, site], ['per porzione', a?.serving, sitePortion]] as const) {
        for (const f of FIELDS) {
          const value = table?.[f], displayed = shown?.[f]
          if (value !== undefined && displayed !== undefined && Math.abs(value - displayed) > 1e-6) {
            out.push({ livello: 'errore', campo: 'nutrizione.sito', messaggio: `Il sito mostra ${FIELD_NAME[f]} ${basis} ${fmt(displayed)} invece di ${fmt(value)}` })
          }
        }
      }
    }
  }

  // ---- publication and photos
  if (!published && !rows(row.recipe_photos).length && !approvedPhoto(slug, { it: str(it?.title), en: str(en?.title) })) {
    out.push({ livello: 'avviso', campo: 'foto', messaggio: 'Bozza senza foto: cercala con elenca_foto_drive e associala prima o dopo la pubblicazione' })
  }
  if (published) {
    const mapped = mapPublishedRow(siteRow)
    if (!mapped) {
      out.push({ livello: 'errore', campo: 'pubblicazione', messaggio: 'Pubblicata ma il sito non la mostra (mapPublishedRow la scarta: testi it/en, titoli, id o slug)' })
    }
    const photos = rows(row.recipe_photos)
    photos.forEach((photo, i) => {
      for (const lang of ['it', 'en'] as const) {
        if (!str(photo['alt_' + lang]).trim()) out.push({ livello: 'avviso', campo: `foto.${i + 1}.alt_${lang}`, messaggio: `Foto ${i + 1}: testo alternativo ${lang === 'it' ? 'italiano' : 'inglese'} mancante` })
      }
    })
    const approved = approvedPhoto(slug, { it: str(it?.title), en: str(en?.title) })
    const usable = mapped ? [mapped.image, ...(mapped.additionalPhotos ?? []).map(p => p.image)].filter(Boolean).length : photos.length
    if (!photos.length && !approved) out.push({ livello: 'avviso', campo: 'foto', messaggio: 'Pubblicata senza foto (né recipe_photos né foto approvata)' })
    else if (photos.length && mapped && usable < photos.length && !approved) {
      out.push({ livello: 'avviso', campo: 'foto', messaggio: `${photos.length - usable} foto di recipe_photos scartate dal sito (percorso non valido)` })
    }
  }
}

function stripInfoOnly(notes: string): string {
  const m = notes.match(/^#{1,6}\s*(?:INFORMAZIONI?|INFORMATION)\b[\s\S]*?(?=^#{1,6}\s|(?![\s\S]))/im)
  return m ? m[0] : notes
}
