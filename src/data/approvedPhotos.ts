import { pair, type RecipePhoto } from './model.ts'
import manifest from './approved-photos.json' with { type: 'json' }

// Only files explicitly approved and present in the Ricettario / Foto Drive folder.
// These public derivatives are generated from the approved originals, which remain on Drive.
const approved: Record<string, string> = Object.fromEntries(Object.entries(manifest).map(([slug, photo]) => [slug, photo.sourceSha256.slice(0, 8)]))

export const approvedPhotoPaths = Object.entries(approved).flatMap(([slug, version]) =>
  [`assets/approved/${slug}-${version}.webp`, `assets/approved/${slug}-${version}-thumb.webp`])

export function approvedPhoto(slug: string, title: {it: string; en: string}): RecipePhoto | null {
  const version = approved[slug]
  if (!version) return null
  const width = (manifest as Record<string, {width: number}>)[slug]?.width
  const path = `${(import.meta as ImportMeta & { env?: { BASE_URL: string } }).env?.BASE_URL ?? '/'}assets/approved/${slug}-${version}`
  return {
    image: `${path}.webp`, thumbnail: `${path}-thumb.webp`, imageWidth: width,
    imageAlt: title,
    imageCredit: pair('', ''),
  }
}
