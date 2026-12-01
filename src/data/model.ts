export type Language = 'it' | 'en'
export interface Localized { it: string; en: string }
export const pair = (it: string, en: string): Localized => ({ it, en })
export interface Category extends Localized { id: string }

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
  unit: Localized
  scalable: boolean
}
export interface IngredientGroup { title: Localized; items: Ingredient[] }
export interface Step { title: Localized; text: Localized; timer: number }
export interface Nutrients { kcal?: number; carbs?: number; protein?: number; fat?: number }
export interface Nutrition { per100g?: Nutrients; perServing?: Nutrients; raw?: Localized }
export interface RecipePhoto {
  image: string
  thumbnail?: string
  imageAlt: Localized
  imageCredit: Localized
}
export interface Recipe extends RecipePhoto {
  id: string
  slug: string
  title: Localized
  description: Localized
  category: Category
  additionalPhotos?: RecipePhoto[]
  minutes: number | null
  servings: number | null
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
    const fields = [recipe.title, recipe.description, recipe.category,
      ...recipe.ingredients.flatMap(group => group.items.map(ingredient => ingredient.name))]
    const index = normalized(fields.map(field => field.it + ' ' + field.en).join(' '))
    return terms.every(term => index.includes(term))
  })
}

export function formatIngredientQuantity(item: Ingredient, base: number | null, target: number | null, lang: Language): string {
  if (item.amount === null) return ''
  const quantity = item.scalable && base !== null && base > 0 && target !== null && target > 0 ? item.amount * target / base : item.amount
  const precision = quantity > 0 && quantity < 0.0001
    ? {maximumSignificantDigits: 3}
    : {maximumFractionDigits: 4}
  const number = new Intl.NumberFormat(lang, precision).format(quantity)
  return [number, item.unit[lang]].filter(Boolean).join(' ')
}
