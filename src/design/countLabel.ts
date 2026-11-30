import type { Language } from '../data';

export function countLabel(count: number, lang: Language) {
  return `${count} ${lang === 'it' ? (count === 1 ? 'ricetta' : 'ricette') : (count === 1 ? 'recipe' : 'recipes')}`;
}
