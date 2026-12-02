import { parsePublicConfig, type PublicConfig } from './config'
import type { Recipe } from './model'
import { cachedPhoto, readCompletePhoto } from './photoDownload'
import { mapPublishedRow, storagePhotoPath } from './published'

export interface Catalog { recipes: Recipe[]; source: 'demo' | 'published' | 'offline'; offlineAvailable: boolean }
export function publicConfig(url = import.meta.env.VITE_SUPABASE_URL, key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY): PublicConfig | null {
  return parsePublicConfig(url, key)
}
function headers(config: PublicConfig): Record<string, string> {
  const result: Record<string,string> = { apikey: config.key }
  if (!config.key.startsWith('sb_publishable_')) result.Authorization = 'Bearer ' + config.key
  return result
}

// The source hash, authorship metadata and private archive tables are never requested.
const projection = [
  'id,slug,revision,status,created_at,category,base_yield,yield_unit,difficulty',
  'nutrition_raw:metadata->>nutrition_raw,info_raw:metadata->>info_raw,portions_raw:metadata->>portions_raw',
  'recipe_texts(locale,title,description,translation_state,sections,translated_markdown)',
  'recipe_ingredients(ordinal,group_it,group_en,text_it,text_en,quantity,unit,scalable)',
  'recipe_links!recipe_links_recipe_id_fkey(ordinal,target_recipe_id,target_title_it)',
  'recipe_photos(ordinal,object_path,alt_it,alt_en)',
].join(',')

class ResponseError extends Error {
  status: number
  constructor(status: number) { super('Public catalog read failed'); this.status = status }
}

function browserStorage(): Storage | undefined {
  try { return globalThis.localStorage } catch { return undefined }
}
export const offlineChoiceKey = 'ricettario.offline.v1'
export function offlineSelected(storage: Pick<Storage, 'getItem'> | undefined = browserStorage()): boolean {
  try { return storage?.getItem(offlineChoiceKey) === 'enabled' } catch { return false }
}
export async function removeOfflineCopy(config: PublicConfig | null = publicConfig(), storage: Pick<Storage, 'removeItem'> | undefined = browserStorage()) {
  try {
    storage?.removeItem(offlineChoiceKey)
    if (config) storage?.removeItem('ricettario.public.v1:' + config.url)
  } catch { /* The browser may block storage. */ }
  try { await caches.delete(photoCacheName) } catch { /* Optional photo cache. */ }
}

type SnapshotStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
function unpack(values: unknown[]): Recipe[] {
  const dated = values.flatMap(row => {
    const recipe = mapPublishedRow(row)
    if (!recipe) return []
    const date = typeof row === 'object' && row !== null && 'created_at' in row && typeof row.created_at === 'string'
      ? Date.parse(row.created_at) : NaN
    return [{recipe, created: Number.isFinite(date) ? date : 0}]
  })
  // Page by stable ID, display the latest publications in the catalog's documented creation order.
  dated.sort((a, b) => b.created - a.created)
  const ids = new Set(dated.map(({recipe}) => recipe.id))
  return dated.map(({recipe}) => ({
    ...recipe,
    related: recipe.related.map(link => ({...link, id: link.id && ids.has(link.id) ? link.id : null}))
      .filter(link => link.id || link.sourceTitle),
  }))
}

// AbortController also works on browsers without AbortSignal.timeout/any. Cover body reads as well as headers.
async function boundedRead<T>(parent: AbortSignal | undefined, read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (parent?.aborted) abort()
  else parent?.addEventListener('abort', abort, {once: true})
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; abort() }, 15_000)
  try {
    return await read(controller.signal)
  } catch (error) {
    if (timedOut && !parent?.aborted) throw new DOMException('Public read timed out', 'TimeoutError')
    throw error
  } finally {
    clearTimeout(timer)
    parent?.removeEventListener('abort', abort)
  }
}

function checkCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError')
}

function temporaryFailure(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError') ||
    (error instanceof ResponseError && (error.status >= 500 || error.status === 408 || error.status === 429))
}

const photoCacheName = 'ricettario.public-photos.v1'
const photoPrefix = '/storage/v1/object/authenticated/recipe-photos/'
const photoKey = (origin: string, path: string, revision: number) => origin + photoPrefix + path + '?revision=' + revision

function storagePhotos(recipes: readonly Recipe[]) {
  return recipes.flatMap(({revision, ...recipe}) => [recipe, ...(recipe.additionalPhotos ?? [])]
    .flatMap(photo => [photo.image, photo.thumbnail].filter((path): path is string => !!path && storagePhotoPath(path))
      .map(path => ({path, revision}))))
}

export async function syncStoragePhotos(recipes: readonly Recipe[], signal: AbortSignal): Promise<boolean> {
  const photos = storagePhotos(recipes)
  if (!photos.length) return !signal.aborted && offlineSelected()
  const config = publicConfig()
  if (!config || !offlineSelected() || !globalThis.caches) return false
  const pending = [...new Map(photos.map(photo => [photoKey(config.url, photo.path, photo.revision), photo])).entries()]
  const cache = await caches.open(photoCacheName)
  let next = 0
  let complete = true
  await Promise.all(Array.from({length:Math.min(4, pending.length)}, async () => {
    while (next < pending.length && !signal.aborted && offlineSelected()) {
      const [key, {path, revision}] = pending[next++]
      const webp = path.endsWith('.webp')
      try {
        if (await cachedPhoto(cache, key, webp)) continue
        await readPhoto(config, path, revision, signal)
        if (!await cachedPhoto(cache, key, webp)) complete = false
      } catch {
        complete = false
      }
    }
  }))
  return complete && next === pending.length && !signal.aborted && offlineSelected()
}

async function prunePhotos(config: PublicConfig, recipes: Recipe[]): Promise<void> {
  try {
    if (!await globalThis.caches?.has(photoCacheName)) return
    const cache = await caches.open(photoCacheName)
    const allowed = new Set(storagePhotos(recipes).map(({path, revision}) => photoKey(config.url, path, revision)))
    const prefix = config.url + photoPrefix
    await Promise.all((await cache.keys()).filter(key => key.url.startsWith(prefix) && !allowed.has(key.url)).map(key => cache.delete(key)))
  } catch { /* Optional cache may be unavailable in private browsing. */ }
}

export async function loadPublished(config: PublicConfig, signal?: AbortSignal, request: typeof fetch = fetch,
  storage: SnapshotStorage | undefined = browserStorage()): Promise<Catalog> {
  const snapshotKey = 'ricettario.public.v1:' + config.url
  if (!offlineSelected(storage)) try { storage?.removeItem(snapshotKey) } catch { /* Optional storage. */ }
  const records: unknown[] = []
  let cursor = ''
  try {
    // Keyset pages also work when PostgREST's configured maximum is smaller than our requested page.
    while (true) {
      const endpoint = new URL('/rest/v1/recipes', config.url)
      endpoint.searchParams.set('select', projection)
      endpoint.searchParams.set('status', 'eq.published')
      endpoint.searchParams.set('order', 'id.asc')
      endpoint.searchParams.set('limit', '100')
      if (cursor) endpoint.searchParams.set('id', 'gt.' + cursor)
      const page: unknown = await boundedRead(signal, async readSignal => {
        const response = await request(endpoint, {method: 'GET', credentials:'omit', cache:'no-store', redirect:'error', headers:headers(config), signal:readSignal})
        if (!response.ok) throw new ResponseError(response.status)
        return response.json()
      })
      if (!Array.isArray(page)) throw new Error('Invalid public catalog')
      if (!page.length) break
      const lastId = page.at(-1)?.id
      if (typeof lastId !== 'string' || lastId <= cursor) throw new Error('Invalid public catalog order')
      cursor = lastId
      for (const row of page) if (mapPublishedRow(row)) records.push(row)
    }
    checkCancelled(signal)
    let offlineAvailable = false
    try {
      if (storage && offlineSelected(storage)) {
        storage.setItem(snapshotKey, JSON.stringify(records))
        offlineAvailable = true
      }
    } catch {
      // A stale copy could include a recipe removed on this refresh.
      try { storage?.removeItem(snapshotKey) } catch { /* Storage is inaccessible. */ }
    }
    const recipes = unpack(records)
    if (offlineSelected(storage)) await prunePhotos(config, recipes)
    return {recipes, source:'published', offlineAvailable}
  } catch (error) {
    checkCancelled(signal)
    // Never render a stale grant after an explicit refusal or a schema/configuration error.
    if (!temporaryFailure(error)) {
      try { storage?.removeItem(snapshotKey) } catch { /* Storage may be disabled. */ }
      await prunePhotos(config, [])
      throw error
    }
    try {
      if (!offlineSelected(storage)) throw error
      const saved = storage?.getItem(snapshotKey)
      const value: unknown = saved ? JSON.parse(saved) : null
      if (Array.isArray(value)) return {recipes:unpack(value), source:'offline', offlineAvailable:true}
    } catch { /* A missing or invalid cache is an unavailable catalog. */ }
    throw error
  }
}

export async function loadCatalog(signal?: AbortSignal): Promise<Catalog> {
  const config = publicConfig()
  if (config) return loadPublished(config, signal)
  if (import.meta.env.MODE === 'pages') throw new Error('Public catalog configuration required')
  const {demoRecipes} = await import('./demo')
  return {recipes: demoRecipes, source:'demo', offlineAvailable:true}
}

export async function readPhoto(config: PublicConfig, path: string, revision: number, signal: AbortSignal, request: typeof fetch = fetch): Promise<Blob> {
  if (!storagePhotoPath(path)) throw new Error('Invalid photo path')
  const url = new URL(photoPrefix + path, config.url)
  const key = photoKey(config.url, path, revision)
  let cache: Cache | undefined
  if (offlineSelected()) try { cache = await globalThis.caches?.open(photoCacheName) } catch { /* Optional storage. */ }
  try {
    return await boundedRead(signal, async readSignal => {
      const response = await request(url, {method:'GET', credentials:'omit', redirect:'error', cache:'no-store', headers:headers(config), signal:readSignal})
      if (!response.ok) throw new ResponseError(response.status)
      const blob = await readCompletePhoto(response, path.endsWith('.webp'))
      checkCancelled(readSignal)
      // Store decoded response bytes only, without headers or authorization parameters.
      try { if (offlineSelected()) await cache?.put(key, new Response(blob)) } catch { /* Display even when the cache is full. */ }
      return blob
    })
  } catch (error) {
    checkCancelled(signal)
    if (temporaryFailure(error)) {
      let previous: Blob | undefined
      try { if (cache) previous = await cachedPhoto(cache, key, path.endsWith('.webp')) } catch { /* No usable local copy. */ }
      if (previous) return previous
    } else {
      try { await cache?.delete(key) } catch { /* Optional cache. */ }
    }
    throw error
  }
}
