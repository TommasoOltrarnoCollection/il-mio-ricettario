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
const endpoint = new URL(root);
const local = ['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname);
if ((endpoint.protocol !== 'https:' && !(local && endpoint.protocol === 'http:')) ||
    endpoint.username || endpoint.password || endpoint.pathname !== '/' || endpoint.search || endpoint.hash) {
  throw new Error('Expected a trusted Supabase origin');
}
function jwtClaims(value) {
  try {
    const parts = value.split('.');
    if (parts.length === 3) return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch { /* The server verifies the JWT signature. */ }
  return {};
}
const publicClaims = jwtClaims(key);
if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key ?? '') && !(publicClaims.role === 'anon' && !publicClaims.sub)) {
  throw new Error('Expected a publishable or legacy anon API key');
}
const authorClaims = jwtClaims(token);
if (authorClaims.role !== 'authenticated' || !authorClaims.sub) throw new Error('Expected a signed-in author session');
const payload = JSON.parse(await readFile(file, 'utf8'));
if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Submit one recipe at a time');
if (action === 'publish' && payload._can_publish === false) throw new Error('Resolve the import review anomalies before publishing');
if (action === 'publish' && (
  payload.en?.translation_state !== 'reviewed' || !payload.en.markdown?.trim() ||
  !payload.ingredients?.length || !payload.ingredients.every(x => x.text_en?.trim() && (!x.group_it?.trim() || x.group_en?.trim()))
)) throw new Error('English text must be complete and reviewed before publishing');
const expected = payload.id ? payload.revision : null;
if (payload.id && !Number.isInteger(expected)) throw new Error('Expected revision is required');
endpoint.pathname = '/rest/v1/';
const headers = { apikey: key, authorization: `Bearer ${token}` };
async function get(path) {
  const response = await fetch(new URL(path, endpoint), { headers, redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`Read failed: HTTP ${response.status}`);
  return response.json();
}
// The database checks duplicates and idempotency in the same transaction. A slug
// preflight would reject a legitimate retry after the first response was lost.
const clean = Object.fromEntries(Object.entries(payload).filter(([k]) => !k.startsWith('_') && k !== 'revision'));
const body = { p_document: clean, p_expected_revision: expected, p_publish: action === 'publish' };
const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex');
body.p_request_id = `${digest.slice(0,8)}-${digest.slice(8,12)}-5${digest.slice(13,16)}-a${digest.slice(17,20)}-${digest.slice(20,32)}`;
const response = await fetch(new URL('rpc/save_recipe', endpoint), {
  method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
  headers: { ...headers, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
if (!response.ok) {
  const error = await response.json().catch(() => ({}));
  throw new Error(`Save failed: HTTP ${response.status} ${error.code || ''}`);
}
const saved = await response.json();
if (!Array.isArray(saved) || saved.length !== 1) throw new Error('Save returned unexpected result');
const row = saved[0];
const check = await get(`recipes?select=id,revision,status&id=eq.${row.saved_id}`);
if (check.length !== 1 || check[0].revision !== row.saved_revision ||
    check[0].status !== row.saved_status ||
    row.saved_source_sha256 !== (clean.source_sha256 || null)) {
  throw new Error(`Save returned ${row.saved_id} revision ${row.saved_revision}, request ${body.p_request_id}; readback differs, review before retry`);
}
console.log(JSON.stringify({ id: row.saved_id, revision: row.saved_revision,
                             status: row.saved_status, request_id: body.p_request_id, verified: true }));
