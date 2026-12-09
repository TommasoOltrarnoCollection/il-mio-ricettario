// Dynamic recipe categories (F2). The public site reads them from Supabase
// (`recipe_categories`); the static list below is only the fallback used
// before the migration, in demo mode and when an older offline copy lacks them.
import { categories, pair, type Category, type Localized } from './model.ts'

export interface Taxonomy {
  categories: Category[]
  /** Former slugs (renames, merges) → current slug. */
  aliases: Record<string, string>
}

export const fallbackCategories: Category[] = categories.map((category, index) => ({
  ...category, parentId: null, order: (index + 1) * 10,
}))

export const fallbackTaxonomy: Taxonomy = { categories: fallbackCategories, aliases: {} }

const slugPattern = /^[a-z0-9]+(-[a-z0-9]+)*$/
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const coverPattern = /^[a-z0-9_-]+(\/[a-z0-9_-]+)+\.(jpg|jpeg|png|webp|avif)$/
const text = (value: unknown) => typeof value === 'string' ? value : ''

/**
 * Builds the public taxonomy from PostgREST rows. Rows are untrusted: invalid
 * entries and orphans (whose parent is not public) are dropped, so a hidden
 * parent always hides its subtree.
 */
export function buildTaxonomy(rows: unknown, aliasRows: unknown = []): Taxonomy | null {
  if (!Array.isArray(rows)) return null
  const parsed: Category[] = []
  const seen = new Set<string>()
  for (const raw of rows) {
    if (typeof raw !== 'object' || raw === null) continue
    const row = raw as Record<string, unknown>
    const slug = text(row.slug), uuid = text(row.id)
    if (!slugPattern.test(slug) || !uuidPattern.test(uuid) || seen.has(slug) || row.visible === false) continue
    const it = text(row.name_it).trim(), en = text(row.name_en).trim()
    if (it.length < 2 || en.length < 2) continue
    seen.add(slug)
    const cover = text(row.cover_photo_path)
    parsed.push({
      id: slug, uuid, ...pair(it, en),
      parentId: uuidPattern.test(text(row.parent_id)) ? text(row.parent_id) : null,
      description: pair(text(row.description_it), text(row.description_en)),
      icon: /^[a-z0-9-]{1,40}$/.test(text(row.icon)) ? text(row.icon) : undefined,
      cover: coverPattern.test(cover) ? {path: cover, alt: pair(text(row.cover_alt_it), text(row.cover_alt_en))} : undefined,
      order: typeof row.sort_order === 'number' ? row.sort_order : 0,
      revision: typeof row.revision === 'number' ? row.revision : 1,
    })
  }
  const byUuid = new Map(parsed.map(category => [category.uuid!, category]))
  // Keep only categories whose whole chain of ancestors is public (and acyclic).
  const reachable = parsed.filter(category => {
    const visited = new Set<string>()
    let current: Category | undefined = category
    while (current?.parentId) {
      if (visited.has(current.uuid!)) return false
      visited.add(current.uuid!)
      current = byUuid.get(current.parentId)
      if (!current) return false
    }
    return true
  })
  const kept = new Set(reachable.map(category => category.uuid))
  const ordered: Category[] = []
  const place = (parent: string | null) => reachable
    .filter(category => (category.parentId ?? null) === parent)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.it.localeCompare(b.it, 'it'))
    .forEach(category => { ordered.push(category); place(category.uuid!) })
  place(null)
  const aliases: Record<string, string> = {}
  if (Array.isArray(aliasRows)) for (const raw of aliasRows) {
    if (typeof raw !== 'object' || raw === null) continue
    const row = raw as Record<string, unknown>
    const target = byUuid.get(text(row.category_id))
    if (slugPattern.test(text(row.slug)) && target && kept.has(target.uuid)) aliases[text(row.slug)] = target.id
  }
  return { categories: ordered, aliases }
}

export function rootCategories(taxonomy: Taxonomy): Category[] {
  return taxonomy.categories.filter(category => !category.parentId)
}

export function childCategories(taxonomy: Taxonomy, parent: Category): Category[] {
  return parent.uuid ? taxonomy.categories.filter(category => category.parentId === parent.uuid) : []
}

export function parentCategory(taxonomy: Taxonomy, category: Category): Category | undefined {
  return category.parentId ? taxonomy.categories.find(item => item.uuid === category.parentId) : undefined
}

/** The category and its ancestors, from the root down. */
export function categoryTrail(taxonomy: Taxonomy, category: Category): Category[] {
  const trail: Category[] = []
  let current: Category | undefined = category
  while (current && trail.length < 10) { trail.unshift(current); current = parentCategory(taxonomy, current) }
  return trail
}

/** Slugs of the category and all its descendants. */
export function subtreeIds(taxonomy: Taxonomy, category: Category): Set<string> {
  const result = new Set([category.id])
  const queue = [category]
  while (queue.length) {
    for (const child of childCategories(taxonomy, queue.shift()!)) {
      if (!result.has(child.id)) { result.add(child.id); queue.push(child) }
    }
  }
  return result
}

/** Finds a category by slug, former slug, UUID or Italian name (old links). */
export function findCategory(taxonomy: Taxonomy, key: string | undefined): Category | undefined {
  if (!key) return undefined
  const slug = taxonomy.aliases[key] ?? key
  return taxonomy.categories.find(category => category.id === slug || category.uuid === key || category.it === key)
}

/** Category for a recipe row: by ID, then by slug, then a neutral placeholder. */
export function recipeCategory(taxonomy: Taxonomy, uuid: unknown, slug: unknown): Category {
  const byId = typeof uuid === 'string' ? taxonomy.categories.find(category => category.uuid === uuid) : undefined
  const found = byId ?? findCategory(taxonomy, typeof slug === 'string' ? slug : undefined)
  if (found) return found
  // A published recipe in a hidden category stays in the archive and in search.
  return { id: typeof slug === 'string' && slugPattern.test(slug) ? slug : 'altre', ...otherRecipes, unlisted: true }
}

const otherRecipes: Localized = pair('Altre ricette', 'Other recipes')
