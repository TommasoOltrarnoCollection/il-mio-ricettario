import type { Language, Recipe } from './model'

const number = String.raw`\d+(?:[.,]\d+)?`
const range = String.raw`(${number}(?:\s*[-–—]\s*${number})?|\d+\/\d+)`
// Match quantities, not percentages, temperatures, minutes, dimensions or recipe numbers.
const units = 'kg|g|ml|l|cucchiai|cucchiaio|cucchiaini|cucchiaino|spicchi|spicchio|rametti|rametto|foglie|foglia|bacche|bacca|teglie|focaccine|limon[ei]|lemons?|limes?|mel[ae]|apples?|cipoll[ae]|onions?|tablespoons?|teaspoons?|cloves?|sprigs?|leaves|leaf|berries|berry'
const measured = new RegExp(String.raw`(?<![\d.,/])${range}(\s*)(${units})(?![\p{L}])`, 'giu')

function value(raw: string): number {
  if (raw.includes('/')) { const [a, b] = raw.split('/').map(Number); return a / b }
  return Number(raw.replace(',', '.'))
}
function display(n: number, lang: Language): string {
  return new Intl.NumberFormat(lang, n > 0 && n < 0.0001 ? {maximumSignificantDigits: 3} : {maximumFractionDigits: 4}).format(n)
}
function scaleValue(raw: string, factor: number, lang: Language): string {
  const parts = raw.split(/\s*[-–—]\s*/)
  return parts.map(part => display(value(part) * factor, lang)).join(raw.includes('–') ? '–' : raw.includes('—') ? '—' : '–')
}
const countForms: Record<string, [string, string]> = {
  cucchiaio:['cucchiaio','cucchiai'], cucchiai:['cucchiaio','cucchiai'],
  cucchiaino:['cucchiaino','cucchiaini'], cucchiaini:['cucchiaino','cucchiaini'],
  spicchio:['spicchio','spicchi'], spicchi:['spicchio','spicchi'],
  rametto:['rametto','rametti'], rametti:['rametto','rametti'],
  foglia:['foglia','foglie'], foglie:['foglia','foglie'], bacca:['bacca','bacche'], bacche:['bacca','bacche'],
  limone:['limone','limoni'], limoni:['limone','limoni'], lemon:['lemon','lemons'], lemons:['lemon','lemons'],
  lime:['lime','limes'], limes:['lime','limes'], mela:['mela','mele'], mele:['mela','mele'],
  apple:['apple','apples'], apples:['apple','apples'], cipolla:['cipolla','cipolle'], cipolle:['cipolla','cipolle'],
  onion:['onion','onions'], onions:['onion','onions'],
  tablespoon:['tablespoon','tablespoons'], tablespoons:['tablespoon','tablespoons'],
  teaspoon:['teaspoon','teaspoons'], teaspoons:['teaspoon','teaspoons'],
  clove:['clove','cloves'], cloves:['clove','cloves'], sprig:['sprig','sprigs'], sprigs:['sprig','sprigs'],
  leaf:['leaf','leaves'], leaves:['leaf','leaves'], berry:['berry','berries'], berries:['berry','berries'],
}
function scaledUnit(raw: string, unit: string, factor: number): string {
  const form = countForms[unit.toLowerCase()]
  if (!form) return unit
  const n = value(raw) * factor
  return Math.abs(n - 1) < 1e-10 ? form[0] : n > 1 ? form[1] : unit
}

/** Recalculate quantities in the presentation only; never rewrite source or the database. */
export function scaleIngredientLine(line: string, base: number | null, target: number | null, lang: Language): string {
  if (!base || !target || Math.abs(target - base) < 1e-10) return line
  const separator = line.match(/\s+[–—-]\s+/u)
  if (!separator || separator.index === undefined) return line
  let prefix = line.slice(0, separator.index + separator[0].length)
  let suffix = line.slice(prefix.length)
  const factor = target / base
  const measuredAtStart = new RegExp(String.raw`^${range}\s*(?:${units})\b`, 'iu').test(suffix)
  suffix = suffix.replace(measured, (_all, raw: string, space: string, unit: string) => `${scaleValue(raw, factor, lang)}${space}${scaledUnit(raw, unit, factor)}`)
  // Bare head counts and parentheses with weights are kept as estimates; only eggs use the dedicated gram rule.
  if (!measuredAtStart) suffix = suffix.replace(new RegExp(String.raw`^${range}(?![\d.,/])`, 'u'), (_all, raw: string) => scaleValue(raw, factor, lang))
  const originalCount = line.slice(prefix.length).match(/^1(?:\s|$)/u)
  if (originalCount && factor > 1) {
    const newCount = display(factor, lang)
    if (newCount !== '1') {
      suffix = suffix.replace(/^(\S+\s+)(grande|piccola|piccolo|costa|stalk|small clove|level teaspoon)(?=\s|\(|$)/iu,
          (_all, count: string, word: string) => `${count}${({grande:'grandi',piccola:'piccole',piccolo:'piccoli',costa:'coste',stalk:'stalks','small clove':'small cloves','level teaspoon':'level teaspoons'} as Record<string,string>)[word.toLowerCase()] ?? word}`)
    }
    // The source also contains an adjective before a clove and after a teaspoon.
    suffix = suffix.replace(/^(\S+\s+piccoli\s+)spicchio\b/iu, '$1spicchi')
      .replace(/^(\S+\s+cucchiaini\s+)raso\b/iu, '$1rasi')
  }
  const names: Record<string, [string,string]> = {Scalogno:['Scalogno','Scalogni'],Carota:['Carota','Carote'],Limone:['Limone','Limoni'],Mela:['Mela','Mele'],Cipolla:['Cipolla','Cipolle'],Shallot:['Shallot','Shallots'],Carrot:['Carrot','Carrots'],Lemon:['Lemon','Lemons'],Apple:['Apple','Apples'],Onion:['Onion','Onions'],'Bay leaves':['Bay leaf','Bay leaves']}
  const originalName = line.slice(0, separator.index)
  const form = names[originalName]
  if (form && originalCount) prefix = (Math.abs(factor - 1) < 1e-10 ? form[0] : factor > 1 ? form[1] : originalName) + separator[0]
  if (form && /^2(?:\s|$)/.test(line.slice(prefix.length)) && Math.abs(2 * factor - 1) < 1e-10) prefix = form[0] + separator[0]
  return prefix + suffix
}

const methodAmount = new RegExp(String.raw`(?<![\d.,/])${range}(\s*)(${units})(?![\p{L}])`, 'giu')
const perPiece = /(?:palline|pezzi|panini|balls?|pieces?|buns?)\s+(?:da|of|weighing|around|circa)[^.!?\n]{0,55}$/i

export function scaleMethodText(text: string, recipe: Recipe, target: number | null, lang: Language, diameter?: number): string {
  let rendered = text
  if (diameter && recipe.moldDiameterCm && diameter !== recipe.moldDiameterCm) {
    const pan = lang === 'it' ? /(stampo(?:\s+a\s+cerniera)?\s+da\s+)(\d{2})(\s*cm\s+di\s+diametro)/giu
      : /(^|\b)(\d{2})(\s*cm\s+diameter\s+springform\s+pan)/giu
    rendered = rendered.replace(pan, (_all, before: string, original: string, after: string) => Number(original) === recipe.moldDiameterCm ? `${before}${diameter}${after}` : _all)
  }
  if (!recipe.servings || !target || Math.abs(target - recipe.servings) < 1e-10) return rendered
  const factor = target / recipe.servings
  return rendered.replace(methodAmount, (all, raw: string, space: string, unit: string, offset: number) => {
    const preceding = rendered.slice(Math.max(0, offset - 65), offset)
    // Per-item weights describe the size of one piece, not an ingredient total.
    if (perPiece.test(preceding)) return all
    return `${scaleValue(raw, factor, lang)}${space}${scaledUnit(raw, unit, factor)}`
  })
}

/** Derive quantities in source notes and original information tables for the selected yield. */
export function scaleSourceNotes(text: string, recipe: Recipe, target: number | null, lang: Language, diameter?: number): string {
  // Information tables also contain fixed per-serving weights and cooking times.
  // Scale only the total yield and declared serving count in those tables.
  let rendered = text.split('\n').map(line => /^\s*\|/.test(line)
    ? /^\|\s*(?:Quantità|Quantity)\s*\|/iu.test(line) ? scaleMethodText(line, recipe, target, lang, diameter) : line
    : scaleMethodText(line, recipe, target, lang, diameter)).join('\n')
  if (!recipe.servings || !target || Math.abs(target - recipe.servings) < 1e-10) return rendered
  rendered = rendered.replace(/^(\|\s*(?:Porzioni|Servings)\s*\|\s*)(\d+(?:[.,]\d+)?)(?=\s|\|)/gimu,
    (line, start: string, original: string) => Number(original.replace(',', '.')) === recipe.servings
      ? `${start}${diameter ? (lang === 'it' ? 'circa ' : 'about ') : ''}${new Intl.NumberFormat(lang,{maximumFractionDigits:0}).format(diameter ? Math.max(1, Math.round(target)) : target)}` : line)
  if (diameter && recipe.moldDiameterCm) {
    rendered = rendered.replace(/^(\|\s*(?:Stampo|Cake pan)\s*\|\s*)(\d{2})(\s*cm\s*\|)/gimu,
      (line, start: string, original: string, end: string) => Number(original) === recipe.moldDiameterCm
        ? `${start}${diameter}${end}` : line)
  }
  return rendered
}
