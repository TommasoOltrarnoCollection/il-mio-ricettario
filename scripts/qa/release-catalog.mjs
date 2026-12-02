// Fail closed before uploading a Pages artifact. This checks the hosted public API,
// never an editor credential or a local demonstration catalogue.
import { pathToFileURL } from 'node:url';

export function verifyReleaseCatalog(rows, baselineSlugs = []) {
  if (!Array.isArray(rows) || rows.length < 27) throw new Error('The original 27 published recipes must remain available');
  const ids = new Set();
  const slugs = new Set();
  for (const row of rows) {
    if (row?.status !== 'published' || typeof row.id !== 'string' || typeof row.slug !== 'string' || !row.slug) throw new Error('Invalid published recipe');
    if (ids.has(row.id) || slugs.has(row.slug)) throw new Error('Duplicate public recipe');
    ids.add(row.id); slugs.add(row.slug);
    const texts = row.recipe_texts;
    if (!Array.isArray(texts) || texts.length !== 2 ||
        !texts.some(text => text.locale === 'it' && text.translation_state === 'original' && text.title?.trim()) ||
        !texts.some(text => text.locale === 'en' && text.translation_state === 'reviewed' && text.title?.trim())) {
      throw new Error(`Incomplete bilingual publication: ${row.slug}`);
    }
  }
  for (const slug of baselineSlugs) if (!slugs.has(slug)) throw new Error(`Original recipe missing: ${slug}`);
  return {count: rows.length, ids: ids.size};
}

async function main() {
  const origin = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (origin !== 'https://cmcsbartuhsbruzqccfx.supabase.co' || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(key ?? '')) throw new Error('Dedicated public catalogue configuration required');
  const url = new URL('/rest/v1/recipes', origin);
  url.searchParams.set('select', 'id,slug,status,recipe_texts(locale,title,translation_state)');
  url.searchParams.set('status', 'eq.published');
  url.searchParams.set('order', 'id.asc');
  url.searchParams.set('limit', '100');
  const rows = [];
  let cursor = '';
  while (true) {
    if (cursor) url.searchParams.set('id', `gt.${cursor}`);
    const response = await fetch(url, {headers:{apikey:key}, redirect:'error', cache:'no-store', signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw new Error(`Public catalogue unavailable (${response.status})`);
    const page = await response.json();
    if (!Array.isArray(page)) throw new Error('Invalid public catalogue');
    if (!page.length) break;
    const last = page.at(-1)?.id;
    if (typeof last !== 'string' || last <= cursor) throw new Error('Invalid catalogue cursor');
    rows.push(...page); cursor = last;
  }
  const {readFile} = await import('node:fs/promises');
  const baseline = JSON.parse(await readFile(new URL('../../src/data/approved-photos.json', import.meta.url), 'utf8'));
  const result = verifyReleaseCatalog(rows, Object.keys(baseline));
  console.log(`Release catalogue gate: ${result.count} published bilingual recipes.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error.message); process.exitCode = 1; });
