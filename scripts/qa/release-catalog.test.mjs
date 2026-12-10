import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyReleaseCatalog } from './release-catalog.mjs';

const complete = id => ({id:String(id), slug:`ricetta-${id}`, status:'published', recipe_texts:[
  {locale:'it', title:`Ricetta ${id}`, translation_state:'original'},
  {locale:'en', title:`Recipe ${id}`, translation_state:'reviewed'},
]});

const rows = Array.from({length:31}, (_, n) => complete(n));

test('release accepts exactly 31 distinct, reviewed bilingual public recipes', () => {
  assert.deepEqual(verifyReleaseCatalog(rows), {count:31, ids:31});
});

test('release rejects empty, partial, duplicated, draft and incomplete catalogues', () => {
  const firstThirty = rows.slice(0, 30);
  const last = rows[30];
  assert.throws(() => verifyReleaseCatalog([]), /Expected 31/);
  assert.throws(() => verifyReleaseCatalog(firstThirty), /Expected 31/);
  assert.throws(() => verifyReleaseCatalog([...rows, complete(31)]), /Expected 31/);
  assert.throws(() => verifyReleaseCatalog([...firstThirty, {...last, id:rows[0].id}]), /Duplicate/);
  assert.throws(() => verifyReleaseCatalog([...firstThirty, {...last, slug:rows[0].slug}]), /Duplicate/);
  assert.throws(() => verifyReleaseCatalog([...firstThirty, {...last, status:'draft'}]), /Invalid/);
  assert.throws(() => verifyReleaseCatalog([...firstThirty, {...last, recipe_texts:[last.recipe_texts[0]]}]), /Incomplete/);
  const unreviewed = {...last.recipe_texts[1], translation_state:'draft'};
  assert.throws(() => verifyReleaseCatalog([...firstThirty, {...last, recipe_texts:[last.recipe_texts[0], unreviewed]}]), /Incomplete/);
});
