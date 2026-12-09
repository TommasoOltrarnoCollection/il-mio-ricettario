import { mapPublishedRow } from '../data/published'
import type { Recipe } from '../data/model'

type Row = Record<string, unknown> & { recipe_texts?: Record<string, unknown>[] }

// Reuses the public projection for a private draft. A missing or unreviewed
// English text falls back to the Italian one, so the experimental recipe is
// usable immediately, without photos or a final translation.
export function mapLabRow(input: unknown): Recipe | null {
  if (typeof input !== 'object' || input === null) return null
  const row = input as Row
  const texts = Array.isArray(row.recipe_texts) ? row.recipe_texts : []
  const it = texts.find(text => text.locale === 'it')
  if (!it) return null
  const en = texts.find(text => text.locale === 'en' && String(text.title ?? '').trim())
  const english = en
    ? {...en, translation_state: 'reviewed'}
    : {...it, locale: 'en', translation_state: 'reviewed', translated_markdown: null}
  const mapped = mapPublishedRow({
    ...row,
    status: 'published',
    recipe_texts: [{...it, translation_state: 'original'}, english],
    recipe_ingredients: (Array.isArray(row.recipe_ingredients) ? row.recipe_ingredients : [])
      .map((item: Record<string, unknown>) => ({...item, text_en: String(item.text_en ?? '').trim() || item.text_it})),
    // Private drafts never request Storage objects from the public page code.
    recipe_photos: [],
  })
  return mapped && {...mapped, image: '', thumbnail: undefined, additionalPhotos: []}
}
