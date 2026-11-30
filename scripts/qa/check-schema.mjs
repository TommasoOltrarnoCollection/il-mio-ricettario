// Run from the project root after generating database.ts in the disposable stack directory.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'vite';

const directory = process.argv[2];
// Public projection columns and their expected SQL-generated TypeScript types.
// PostgREST decodes ->> metadata fields as text independently of their JSON storage types.
const columns = {
  recipes: {
    id:'string', slug:'string', revision:'number', status:'string', created_at:'string', category:'string',
    base_yield:'number | null', yield_unit:'string | null', difficulty:'number | null', metadata:'NonNullable<Json>',
  },
  recipe_texts: {
    locale:'string', title:'string', description:'string', translation_state:'string', sections:'NonNullable<Json>', translated_markdown:'string | null',
  },
  recipe_ingredients: {
    ordinal:'number', group_it:'string', group_en:'string', text_it:'string', text_en:'string', quantity:'number | null',
    unit:'string | null', scalable:'boolean',
  },
  recipe_links: {ordinal:'number', target_recipe_id:'string | null', target_title_it:'string'},
  recipe_photos: {ordinal:'number', object_path:'string', provenance:'string', alt_it:'string', alt_en:'string'},
};

// Capture the real adapter's SELECT with an injected empty response, without network I/O.
const vite = await createServer({configFile:false, appType:'custom', cacheDir:join(directory, '.vite'), logLevel:'error',
  optimizeDeps:{noDiscovery:true}, server:{middlewareMode:true, hmr:false, watch:null}});
let selected;
try {
  const {loadPublished} = await vite.ssrLoadModule('/src/data/catalog.ts');
  await loadPublished({url:'https://catalog.invalid', key:'sb_publishable_fixture'}, undefined, async url => {
    selected = url.searchParams.get('select');
    return Response.json([]);
  }, null);
} finally { await vite.close(); }

const expected = Object.keys(columns.recipes).filter(field => field !== 'metadata');
for (const field of ['nutrition_raw', 'info_raw', 'portions_raw']) expected.push(field + ':metadata->>' + field);
for (const [table, fields] of Object.entries(columns).slice(1)) {
  const relation = table === 'recipe_links' ? table + '!recipe_links_recipe_id_fkey' : table;
  expected.push(relation + '(' + Object.keys(fields).join(',') + ')');
}
assert.equal(selected, expected.join(','), 'Update the schema check when changing the anonymous projection.');

const probe = [
  "import type { Database, Json } from './database'",
  "type Tables = Database['public']['Tables']",
  "type Same<A,B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false",
  "type Check<B extends true> = B",
];
for (const [table, fields] of Object.entries(columns)) {
  for (const [field, expectedType] of Object.entries(fields)) {
    probe.push(`type ${table}_${field} = Check<Same<Tables['${table}']['Row']['${field}'], ${expectedType}>>`);
  }
}
// Each nested collection must remain a one-to-many relationship from the parent recipe.
for (const table of Object.keys(columns).filter(name => name !== 'recipes')) {
  const edge = `{ foreignKeyName:'${table}_recipe_id_fkey'; columns:['recipe_id']; referencedRelation:'recipes'; referencedColumns:['id']; isOneToOne:false }`;
  probe.push(`type ${table}_join = Check<Same<Extract<Tables['${table}']['Relationships'][number], {foreignKeyName:'${table}_recipe_id_fkey'}>, ${edge}>>`);
}
const path = join(directory, 'anonymous-projection.ts');
await writeFile(path, probe.join('\n') + '\n');
execFileSync('node_modules/.bin/tsc', ['--ignoreConfig', '--strict', '--noEmit', '--skipLibCheck', '--target', 'ES2022',
  '--module', 'ESNext', '--moduleResolution', 'Bundler', path], {stdio:'inherit'});
console.log('PASS: anonymous SELECT and its column types, nullability and nested relationships match the generated local schema.');
