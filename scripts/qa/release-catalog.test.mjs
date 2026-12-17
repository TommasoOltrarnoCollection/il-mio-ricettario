import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyReleaseCatalog } from './release-catalog.mjs';

const complete = id => ({id:String(id), slug:`ricetta-${id}`, status:'published', recipe_texts:[
  {locale:'it', title:`Ricetta ${id}`, translation_state:'original'},
  {locale:'en', title:`Recipe ${id}`, translation_state:'reviewed'},
]});

const rows = Array.from({length:32}, (_, n) => complete(n));

test('release accepts exactly 32 distinct, reviewed bilingual public recipes', () => {
  assert.deepEqual(verifyReleaseCatalog(rows), {count:32, ids:32});
});

test('release rejects empty, partial, duplicated, draft and incomplete catalogues', () => {
  const firstThirtyOne = rows.slice(0, 31);
  const last = rows[31];
  assert.throws(() => verifyReleaseCatalog([]), /Expected 32/);
  assert.throws(() => verifyReleaseCatalog(firstThirtyOne), /Expected 32/);
  assert.throws(() => verifyReleaseCatalog([...rows, complete(32)]), /Expected 32/);
  assert.throws(() => verifyReleaseCatalog([...firstThirtyOne, {...last, id:rows[0].id}]), /Duplicate/);
  assert.throws(() => verifyReleaseCatalog([...firstThirtyOne, {...last, slug:rows[0].slug}]), /Duplicate/);
  assert.throws(() => verifyReleaseCatalog([...firstThirtyOne, {...last, status:'draft'}]), /Invalid/);
  assert.throws(() => verifyReleaseCatalog([...firstThirtyOne, {...last, recipe_texts:[last.recipe_texts[0]]}]), /Incomplete/);
  const unreviewed = {...last.recipe_texts[1], translation_state:'draft'};
  assert.throws(() => verifyReleaseCatalog([...firstThirtyOne, {...last, recipe_texts:[last.recipe_texts[0], unreviewed]}]), /Incomplete/);
});
