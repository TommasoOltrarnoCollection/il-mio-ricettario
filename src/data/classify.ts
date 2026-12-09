// Suggests the most suitable categories for a new recipe (F2). Deterministic and
// explainable: it combines the words of the category names and descriptions
// with the categories of the most similar existing recipes. Antonino presents
// the suggestion and the owner decides; nothing is assigned automatically.

export interface ClassifiableCategory {
  slug: string
  name_it: string
  name_en: string
  description_it?: string
  description_en?: string
  path?: string
  archived?: boolean
}
export interface ClassifiedRecipe { slug: string; category: string; text: string }
export interface ClassificationInput { title: string; description?: string; ingredients?: string[] }
export interface Suggestion { slug: string; path: string; score: number; reasons: string[] }

const stop = new Set(('di da del della dei degli delle al alla allo ai agli alle con per in e o il lo la i gli le un una uno ' +
  'the and or of with for to in a an on q b qb g kg ml l cl dl cucchiaio cucchiai cucchiaino tsp tbsp pizzico').split(' '))

export function tokens(value: string): string[] {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .split(/[^a-z]+/).filter(word => word.length > 2 && !stop.has(word))
    // Light stemming for Italian and English plurals (ragù/ragu, sughi/sugo).
    .map(word => word.replace(/(?:hi|he|i|e|s)$/, '').replace(/(?:o|a)$/, ''))
    .filter(word => word.length > 2)
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0
  let shared = 0
  for (const word of a) if (b.has(word)) shared++
  return shared / (a.size + b.size - shared)
}

export function suggestCategories(input: ClassificationInput, categories: ClassifiableCategory[],
  recipes: ClassifiedRecipe[], limit = 3): Suggestion[] {
  const titleWords = new Set(tokens(input.title))
  const words = new Set([...titleWords, ...tokens(input.description ?? ''), ...(input.ingredients ?? []).flatMap(tokens)])
  const active = categories.filter(category => !category.archived)
  const scores = new Map<string, {score: number; reasons: string[]}>(active.map(category => [category.slug, {score: 0, reasons: []}]))

  for (const category of active) {
    const entry = scores.get(category.slug)!
    const nameWords = new Set([...tokens(category.name_it), ...tokens(category.name_en)])
    const hits = [...nameWords].filter(word => words.has(word))
    if (hits.length) {
      entry.score += hits.some(word => titleWords.has(word)) ? 5 : 2
      entry.reasons.push('nome della categoria nel testo (' + hits.join(', ') + ')')
    }
    const described = new Set([...tokens(category.description_it ?? ''), ...tokens(category.description_en ?? '')])
    const described_hits = [...described].filter(word => words.has(word) && !nameWords.has(word))
    if (described_hits.length) {
      entry.score += Math.min(2, described_hits.length * 0.5)
      entry.reasons.push('parole della descrizione (' + described_hits.slice(0, 4).join(', ') + ')')
    }
  }

  // The five most similar recipes vote for their category, weighted by similarity.
  const neighbours = recipes.map(recipe => ({recipe, similarity: jaccard(words, new Set(tokens(recipe.text)))}))
    .filter(item => item.similarity > 0.04).sort((a, b) => b.similarity - a.similarity).slice(0, 5)
  for (const {recipe, similarity} of neighbours) {
    const entry = scores.get(recipe.category)
    if (!entry) continue
    entry.score += similarity * 8
    entry.reasons.push('ricetta simile: ' + recipe.slug)
  }

  const bySlug = new Map(active.map(category => [category.slug, category]))
  return [...scores.entries()].filter(([, entry]) => entry.score > 0)
    .sort((a, b) => b[1].score - a[1].score || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([slug, entry]) => ({slug, path: bySlug.get(slug)?.path ?? bySlug.get(slug)!.name_it,
      score: Math.round(entry.score * 100) / 100, reasons: entry.reasons}))
}
