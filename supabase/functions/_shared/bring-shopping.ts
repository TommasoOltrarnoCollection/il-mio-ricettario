import { ingredientLine, type readPublishedIngredients, scaledMoldServings, str, yieldLabel, type Language, type RecipeMeasures } from './recipe-ingredients.ts'

export const shoppingFunctionPath = '/functions/v1/bring-shopping/'
const canonicalSite = 'https://ricette.oltrarnocollection.it/'
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export interface ShoppingSelection {
  slug: string
  revision: number
  lang: Language
  servings: number | null
  diameter: number | null
}

function positiveInteger(value: string | null): number | null {
  if (!value || !/^[1-9]\d{0,15}$/.test(value)) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : null
}

export function readShoppingSelection(url: URL): ShoppingSelection | null {
  const { pathname, searchParams } = url
  const path = /^\/(?:functions\/v1\/)?bring-shopping\/([^/]+)$/.exec(pathname)
  if (!path || path[1].length > 180 || !slugPattern.test(path[1])) return null
  const lang = searchParams.get('lang')
  const revision = positiveInteger(searchParams.get('revision'))
  const servings = positiveInteger(searchParams.get('servings'))
  const diameter = positiveInteger(searchParams.get('diameter'))
  if ((lang !== 'it' && lang !== 'en') || revision === null || revision > 2147483647 ||
    (searchParams.has('servings') && servings === null) ||
    (searchParams.has('diameter') && (diameter === null || diameter < 10 || diameter > 50)) ||
    (diameter !== null && servings !== null)) return null
  return {slug: path[1], revision, lang, servings, diameter}
}

export function bringShoppingHref(origin: string, selection: ShoppingSelection): string | undefined {
  const {slug, revision, lang, servings, diameter} = selection
  const recipe = new URL(shoppingFunctionPath + encodeURIComponent(slug), origin)
  recipe.searchParams.set('lang', lang)
  recipe.searchParams.set('revision', String(revision))
  if (diameter !== null) recipe.searchParams.set('diameter', String(diameter))
  if (servings !== null) recipe.searchParams.set('servings', String(servings))
  if (!readShoppingSelection(recipe)) return undefined
  const bring = new URL('https://api.getbring.com/rest/bringrecipes/deeplink')
  // The source already contains the selected amounts. Keep the vendor multiplier at one.
  bring.search = new URLSearchParams({url: recipe.href, source: 'web', baseQuantity: '1', requestedQuantity: '1'}).toString()
  return bring.href
}

type Source = NonNullable<ReturnType<typeof readPublishedIngredients>>

function escapeHtml(text: string): string {
  const entities: Record<string, string> = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}
  return text.replace(/[&<>"']/g, char => entities[char])
}

export function renderShoppingRecipe(source: Source, selection: ShoppingSelection): string | null {
  const {lang, slug, servings, diameter} = selection
  const {row, measures, yieldLabels, ingredients, it, en, revision} = source
  if (row.slug !== slug || revision !== selection.revision) return null
  if (diameter !== null && !measures.moldDiameterCm) return null
  if (servings !== null && (measures.moldDiameterCm || (measures.servings === null && !measures.multiplierBase))) return null

  const pan = diameter ?? measures.moldDiameterCm
  const target = pan === undefined ? servings ?? measures.servings ?? measures.multiplierBase ?? null : scaledMoldServings(measures, pan)
  const items = ingredients.flatMap(group => group.items.map(item => ingredientLine(item, measures, target, lang, false))).filter(Boolean)
  if (!items.length) return null
  const title = str((lang === 'it' ? it : en).title)
  const recipeUrl = canonicalSite + '#recipe/' + encodeURIComponent(slug)
  return '<!doctype html><html lang="' + lang + '"><head><meta charset="utf-8"><title>' +
    escapeHtml(title) + '</title><link rel="canonical" href="' + recipeUrl + '"></head>' +
    '<body><main itemscope itemtype="https://schema.org/Recipe"><h1 itemprop="name">' +
    escapeHtml(title) + '</h1><p itemprop="yield"><span itemprop="recipeYield">' +
    escapeHtml(shoppingYield(measures, target, pan, yieldLabels[lang], lang)) + '</span></p><ul>' +
    items.map(item => '<li itemprop="ingredients"><span itemprop="recipeIngredient">' + escapeHtml(item) + '</span></li>').join('') +
    '</ul><a itemprop="url" href="' + recipeUrl + '">' + (lang === 'it' ? 'Apri la ricetta' : 'Open recipe') + '</a></main></body></html>'
}

function shoppingYield(measures: RecipeMeasures, target: number | null, pan: number | undefined, source: string, lang: Language): string {
  if (pan !== undefined) {
    const people = measures.servings !== null && target !== null ? ' · ' +
      (lang === 'it' ? 'circa ' : 'about ') + yieldLabel(measures, Math.max(1, Math.round(target)), lang) : ''
    return pan + ' cm' + people
  }
  if (measures.multiplierBase && target !== null) return [source, yieldLabel(measures, target, lang)].filter(Boolean).join(' · ')
  if (target !== null) return yieldLabel(measures, target, lang)
  return source
}
