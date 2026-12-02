import type { Language, Recipe } from '../data';

export function showSelectedPan(text: string, recipe: Recipe, diameter: number | undefined, lang: Language) {
  if (diameter === undefined || !recipe.moldDiameterCm || diameter === recipe.moldDiameterCm) return text;
  const mention = lang === 'it'
    ? /(\bstampo(?:\s+a\s+cerniera)?\s+da\s+)(\d{2})(\s*cm\s+di\s+diametro\b)/giu
    : /(\b)(\d{2})(\s*cm\s+(?:diameter\s+(?:springform\s+)?pan|springform\s+pan|round\s+(?:cake\s+)?pan)\b)/giu;
  const table = /^(\|\s*[*_]*(?:Stampo|Cake pan)[*_]*\s*\|\s*)(\d{2})(\s*cm\s*\|)/gimu;
  const change = (full: string, before: string, size: string, after: string, offset: number, original: string) => {
    const lineStart = original.lastIndexOf('\n', offset - 1) + 1;
    const prefix = original.slice(Math.max(lineStart, offset - 30), offset);
    const isPartialSize = !before && /\d(?:[.,]|\s*(?:[-–—/×]|\bx|\bby|\bto|\bor)\s*)$/i.test(prefix);
    return !isPartialSize && Number(size) === recipe.moldDiameterCm ? before + diameter + after : full;
  };
  return text.replace(table, change).replace(mention, change);
}
