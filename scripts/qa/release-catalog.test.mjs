import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyReleaseCatalog } from './release-catalog.mjs';

const complete = id => ({id:String(id), slug:`ricetta-${id}`, status:'published', recipe_texts:[
  {locale:'it', title:`Ricetta ${id}`, translation_state:'original'},
  {locale:'en', title:`Recipe ${id}`, translation_state:'reviewed'},
]});

test('release accepts the 27 originals and later reviewed bilingual recipes', () => {
  assert.deepEqual(verifyReleaseCatalog(Array.from({length:27}, (_, n) => complete(n))), {count:27, ids:27});
  assert.deepEqual(verifyReleaseCatalog(Array.from({length:127}, (_, n) => complete(n)), ['ricetta-0','ricetta-26']), {count:127, ids:127});
});

test('release rejects empty, partial, duplicated, draft and incomplete catalogues', () => {
  const rows = Array.from({length:27}, (_, n) => complete(n));
  for (const invalid of [[], rows.slice(0, 26), [...rows, rows[0]],
    [...rows.slice(0,26), {...complete(26),status:'draft'}],
    [...rows.slice(0,26), {...complete(26),recipe_texts:[complete(26).recipe_texts[0]]}]]) {
    assert.throws(() => verifyReleaseCatalog(invalid));
  }
  assert.throws(() => verifyReleaseCatalog([...rows.slice(0, 26), complete(27)], ['ricetta-26']));
});
