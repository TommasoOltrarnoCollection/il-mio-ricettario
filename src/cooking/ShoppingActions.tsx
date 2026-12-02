import { useId, useRef, useState } from 'react';
import { bringShoppingHref } from '../../supabase/functions/_shared/bring-shopping';
import { ingredientLine } from '../../supabase/functions/_shared/recipe-ingredients';
import type { Language, Recipe } from '../data';
import { publicConfig } from '../data/catalog';

export function ShoppingActions({recipe, lang, target, diameter, bringAvailable}: {
  recipe: Recipe; lang: Language; target: number | null; diameter: number | null; bringAvailable: boolean;
}) {
  const box = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState('');
  const titleId = useId();
  const it = lang === 'it';
  const label = it ? 'Copia ingredienti' : 'Copy ingredients';
  const groups = recipe.ingredients.map(group => [group.title[lang], ...group.items.map(item => ingredientLine(item, recipe, target, lang))]
    .filter(Boolean).join('\n'));
  const content = [...groups, recipe.ingredientNotes?.[lang]].filter(Boolean).join('\n\n');
  const config = bringAvailable ? publicConfig() : null;
  const href = config && bringShoppingHref(config.url, {
    slug: recipe.slug, revision: recipe.revision, lang,
    servings: diameter === null && target !== recipe.servings ? target : null,
    diameter: diameter === recipe.moldDiameterCm ? null : diameter,
  });

  async function copy() {
    setCopied('');
    try {
      await navigator.clipboard.writeText(content);
      setCopied(content);
    } catch {
      box.current?.showModal();
      field.current?.focus();
      field.current?.select();
    }
  }

  return <>
    <div className="recipe-actions shopping-actions">
      {href && <a className="action secondary" href={href} target="_blank" rel="noopener noreferrer">
        {it ? 'Aggiungi alla lista della spesa' : 'Add to shopping list'} · Bring!
      </a>}
      <button className="action secondary" ref={trigger} onClick={() => void copy()}>{label}</button>
    </div>
    <div role="status">{copied && copied === content ? (it ? 'Ingredienti copiati.' : 'Ingredients copied.') : ''}</div>
    <dialog className="share-dialog" ref={box} aria-labelledby={titleId} onClose={() => trigger.current?.focus()}>
      <h2 id={titleId}>{label}</h2>
      <p>{it ? 'Usa il comando Copia del dispositivo.' : 'Use your device’s Copy command.'}</p>
      <textarea ref={field} readOnly rows={7} aria-label={it ? 'Ingredienti da copiare' : 'Ingredients to copy'} value={content}/>
      <div className="recipe-actions"><button className="action secondary" onClick={() => box.current?.close()}>{it ? 'Chiudi' : 'Close'}</button></div>
    </dialog>
  </>;
}
