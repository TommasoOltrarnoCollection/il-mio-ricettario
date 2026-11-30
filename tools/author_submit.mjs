#!/usr/bin/env node
// Run only in a trusted private environment with a short-lived author session.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const [file, action = 'draft'] = process.argv.slice(2);
if (!file || !['draft', 'publish'].includes(action)) {
  console.error('Usage: node tools/author_submit.mjs /private/recipe.json draft|publish');
  process.exit(2);
}
const root = process.env.RECIPE_SUPABASE_URL;
const key = process.env.RECIPE_SUPABASE_PUBLISHABLE_KEY;
const token = process.env.RECIPE_AUTHOR_ACCESS_TOKEN;
// Plain HTTP is permitted solely for the disposable loopback Supabase stack.
if (!root || !key || !token || !(/^https:\/\//.test(root) ||
    /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(root))) {
  throw new Error('Missing trusted URL, publishable key or author session');
}
const payload = JSON.parse(await readFile(file, 'utf8'));
if (Array.isArray(payload)) throw new Error('Submit one recipe at a time');
if (action === 'publish' && (
  payload.en?.translation_state !== 'reviewed' ||
  !payload.en.markdown || !payload.ingredients?.every(x => x.text_en)
)) throw new Error('English text must be complete and reviewed before publishing');
const expected = payload.id ? payload.revision : null;
if (payload.id && !Number.isInteger(expected)) throw new Error('Expected revision is required');
const endpoint = new URL('/rest/v1/', root);
const headers = { apikey: key, authorization: `Bearer ${token}` };
async function get(path) {
  const response = await fetch(new URL(path, endpoint), { headers });
  if (!response.ok) throw new Error(`Read failed: HTTP ${response.status}`);
  return response.json();
}
const existing = await get(`recipes?select=id,revision,status&slug=eq.${encodeURIComponent(payload.slug)}&limit=2`);
if (existing.length && (!payload.id || existing[0].id !== payload.id)) {
  throw new Error('Duplicate slug: review existing recipe before updating');
}
const clean = Object.fromEntries(Object.entries(payload).filter(([k]) => !k.startsWith('_') && k !== 'revision'));
const body = { p_document: clean, p_expected_revision: expected, p_publish: action === 'publish' };
const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex');
body.p_request_id = `${digest.slice(0,8)}-${digest.slice(8,12)}-5${digest.slice(13,16)}-a${digest.slice(17,20)}-${digest.slice(20,32)}`;
const response = await fetch(new URL('rpc/save_recipe', endpoint), {
  method: 'POST',
  headers: { ...headers, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
if (!response.ok) {
  const error = await response.json().catch(() => ({}));
  throw new Error(`Save failed: HTTP ${response.status} ${error.code || ''}`);
}
const saved = await response.json();
if (saved.length !== 1) throw new Error('Save returned unexpected result');
const row = saved[0];
const check = await get(`recipes?select=id,revision,status,source_sha256&id=eq.${row.saved_id}`);
if (check.length !== 1 || check[0].revision !== row.saved_revision ||
    check[0].status !== row.saved_status ||
    check[0].source_sha256 !== (clean.source_sha256 || null)) {
  throw new Error('Save was not verified by readback; investigate before retry');
}
console.log(JSON.stringify({ id: row.saved_id, revision: row.saved_revision,
                             status: row.saved_status, verified: true }));
