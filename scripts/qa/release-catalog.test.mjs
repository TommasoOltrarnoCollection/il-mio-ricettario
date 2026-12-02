import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyReleaseCatalog } from './release-catalog.mjs';

const complete = id => ({id:String(id), slug:`ricetta-${id}`, status:'published', recipe_texts:[
  {locale:'it', title:`Ricetta ${id}`, translation_state:'original'},
  {locale:'en', title:`Recipe ${id}`, translation_state:'reviewed'},
]});

const rows = Array.from({length:27}, (_, n) => complete(n));
const required = rows.map(row => row.slug);

test('release accepts the 27 originals and later distinct, reviewed bilingual publications', () => {
  assert.deepEqual(verifyReleaseCatalog(rows, required), {count:27, ids:27});
  assert.deepEqual(verifyReleaseCatalog([...rows, complete(27)], required), {count:28, ids:28});
});

test('release rejects missing originals, duplicated, draft and incomplete publications', () => {
  for (const invalid of [[], rows.slice(0, 26), [...rows.slice(0,26), complete(27)], [...rows, rows[0]],
    [...rows, {...complete(27),status:'draft'}],
    [...rows, {...complete(27),recipe_texts:[complete(27).recipe_texts[0]]}]]) {
    assert.throws(() => verifyReleaseCatalog(invalid, required));
  }
});
