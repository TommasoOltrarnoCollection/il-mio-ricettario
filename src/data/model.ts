export type Language = 'it' | 'en'
export interface Localized { it: string; en: string }
export const pair = (it: string, en: string): Localized => ({ it, en })
export interface Category extends Localized {
  /** Slug, used in URLs (#archive/<slug>). Stable unless renamed; old slugs stay as aliases. */
  id: string
  /** Stable database identifier, absent in the static fallback. */
  uuid?: string
  parentId?: string | null
  description?: Localized
  icon?: string
  cover?: { path: string; alt: Localized }
  order?: number
  revision?: number
  /** Placeholder for a published recipe whose category is hidden. */
  unlisted?: boolean
}

export const categories: Category[] = [
  { id: 'antipasti', ...pair('Antipasti', 'Starters') },
  { id: 'zuppe-minestre', ...pair('Zuppe e minestre', 'Soups') },
  { id: 'primi', ...pair('Primi', 'Pasta & first courses') },
  { id: 'secondi', ...pair('Secondi', 'Main courses') },
  { id: 'contorni', ...pair('Contorni', 'Sides') },
  { id: 'pane-schiacciata', ...pair('Pane e schiacciata', 'Bread & focaccia') },
  { id: 'marinature', ...pair('Marinature', 'Marinades') },
  { id: 'dessert', ...pair('Dessert', 'Desserts') },
]

export interface Ingredient {
  id: string
  name: Localized
  amount: number | null
  maxAmount?: number
  unit: Localized
  quantityNote?: Localized
  secondary?: { amount: number; maxAmount?: number; unit: Localized; prefix: Localized; suffix: Localized }
  scalable: boolean
  eggCount?: number
  eggKind?: 'whole' | 'yolk'
}
export interface IngredientGroup { title: Localized; items: Ingredient[] }
export interface Step { title: Localized; text: Localized; timer: number }
export interface Nutrients { kcal?: number; carbs?: number; protein?: number; fat?: number }
export interface Nutrition { per100g?: Nutrients; perServing?: Nutrients; raw?: Localized }
export interface RecipePhoto {
  image: string
  thumbnail?: string
  imageWidth?: number
  imageAlt: Localized
  imageCredit: Localized
}
export interface RecipeMeasures {
  servings: number | null
  moldDiameterCm?: number
  moldScaleBase?: number
  batchUnit?: {singular: Localized; plural: Localized}
  gramBatchSize?: number
  multiplierBase?: number
}

export interface Recipe extends RecipePhoto, RecipeMeasures {
  id: string
  slug: string
  title: Localized
  description: Localized
  category: Category
  /** Ancestors of the category, from the root; used by search and filters. */
  categoryTrail?: Category[]
  additionalPhotos?: RecipePhoto[]
  minutes: number | null
  timeLabel?: Localized
  servings: number | null
  moldDiameterCm?: number
  yieldLabel: Localized
  level: Localized
  nutrition: Nutrition | null
  ingredients: IngredientGroup[]
  ingredientNotes?: Localized
  steps: Step[]
  related: { id: string | null; sourceTitle: string }[]
  notes: Localized
  revision: number
}

function normalized(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').replace(/[’']/g, ' ').toLowerCase()
}

export function searchRecipes(recipes: Recipe[], query: string): Recipe[] {
  const terms = normalized(query.trim()).split(/\s+/).filter(Boolean)
  if (!terms.length) return recipes
  return recipes.filter(recipe => {
    const fields = [recipe.title, recipe.description, ...(recipe.categoryTrail ?? [recipe.category]),
      ...recipe.ingredients.flatMap(group => group.items.map(ingredient => ingredient.name))]
    const index = normalized(fields.map(field => field.it + ' ' + field.en).join(' '))
    return terms.every(term => index.includes(term))
  })
}

export function formatIngredientQuantity(item: Ingredient, base: number | null, target: number | null, lang: Language, useGrouping?: boolean): string {
  if (item.amount === null) return ''
  const quantity = item.scalable && base !== null && base > 0 && target !== null && target > 0 ? item.amount * target / base : item.amount
  const precision = quantity > 0 && quantity < 0.0001
    ? {maximumSignificantDigits: 3}
    : {maximumFractionDigits: item.eggCount !== undefined ? 1 : target !== null && !Number.isInteger(target) ? 2 : 4}
  const number = new Intl.NumberFormat(lang, {...precision, useGrouping}).format(quantity)
  const max = item.maxAmount === undefined ? null : item.scalable && base !== null && base > 0 && target !== null && target > 0 ? item.maxAmount * target / base : item.maxAmount
  const range = max === null ? number : number + '–' + new Intl.NumberFormat(lang, {...precision, useGrouping}).format(max)
  const measured = [range, item.unit[lang]].filter(Boolean).join(' ')
  const secondary = item.secondary
  const factor = item.scalable && base !== null && base > 0 && target !== null && target > 0 ? target / base : 1
  const extra = secondary ? [secondary.prefix[lang],
    new Intl.NumberFormat(lang, {...precision, useGrouping}).format(secondary.amount * factor),
    secondary.maxAmount !== undefined ? '–' + new Intl.NumberFormat(lang, {...precision, useGrouping}).format(secondary.maxAmount * factor) : '',
    ' ' + secondary.unit[lang] + secondary.suffix[lang]].join('') : ''
  const qualified = [measured, extra, item.quantityNote?.[lang] ? '(' + item.quantityNote[lang] + ')' : ''].filter(Boolean).join(' ')
  if (item.eggCount === undefined || base === null || target === null) return qualified
  const count = item.scalable ? item.eggCount * target / base : item.eggCount
  if (!Number.isSafeInteger(Math.round(count)) || Math.abs(count - Math.round(count)) > 1e-9) return qualified
  const whole = item.eggKind === 'whole'
  const label = lang === 'it' ? (whole ? (count === 1 ? 'uovo' : 'uova') : (count === 1 ? 'tuorlo' : 'tuorli'))
    : (whole ? (count === 1 ? 'egg' : 'eggs') : (count === 1 ? 'egg yolk' : 'egg yolks'))
  return `${qualified} (${count} ${label})`
}

export function scaledMoldServings(recipe: RecipeMeasures, diameter: number): number | null {
  const base = recipe.moldScaleBase ?? recipe.servings
  return recipe.moldDiameterCm && base !== null
    ? base * (diameter / recipe.moldDiameterCm) ** 2 : recipe.servings
}


export function yieldLabel(recipe: RecipeMeasures, target: number, lang: Language) {
  const count = target.toLocaleString(lang)
  if (recipe.multiplierBase) return '×' + target.toLocaleString(lang)
  if (recipe.gramBatchSize) return (target * recipe.gramBatchSize).toLocaleString(lang) + ' g'
  const batch = recipe.batchUnit
  if (batch) return count + ' ' + (target === 1 ? batch.singular : batch.plural)[lang]
  const unit = lang === 'it' ? (target === 1 ? 'porzione' : 'porzioni') : (target === 1 ? 'serving' : 'servings')
  return count + ' ' + unit
}

