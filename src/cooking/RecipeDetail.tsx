import './cooking.css';
import { useEffect, useRef, useState } from 'react';
import { formatIngredientQuantity, scaledMoldServings, yieldLabel, type Language, type Recipe } from '../data';
import { Photo } from '../data/Photo';
import { SourceText } from '../data/SourceText';
import { Icon, RecipeCard } from '../design';
import { cookbook, useCookbook } from './hooks';
import { clock, ingredientKey } from './state';
import { ShoppingActions } from './ShoppingActions';

export const recipeHref = (id: string) => `#recipe/${encodeURIComponent(id)}`;
export const kitchenHref = (id: string, step: number | string) => `#kitchen/${encodeURIComponent(id)}/${step}`;
export const tr = (lang: Language, it: string, en: string) => lang === 'it' ? it : en;
const estimatedPeople = (n: number, lang: Language) => `${tr(lang, 'circa', 'about')} ${Math.max(1, Math.round(n))} ${tr(lang, Math.round(n) === 1 ? 'persona' : 'persone', Math.round(n) === 1 ? 'person' : 'people')}`;
export const moldLabel = (diameter: number, servings: number | null, lang: Language) => servings === null ? `${diameter} cm` : `${diameter} cm (${estimatedPeople(servings, lang)})`;

export function BackLink({ href, label }: {href: string; label: string}) {
  return <a className="back-link" href={href}><Icon name="back"/><span>{label}</span></a>;
}

export function Ingredients({recipe, lang}: {recipe: Recipe; lang: Language}) {
  const { portions, molds, checked } = useCookbook();
  const diameter = recipe.moldDiameterCm ? molds.get(recipe.id) ?? recipe.moldDiameterCm : null;
  const selected = diameter === null ? recipe.servings === null ? recipe.multiplierBase ? portions.get(recipe.id) ?? recipe.multiplierBase : null : portions.get(recipe.id) ?? recipe.servings : scaledMoldServings(recipe, diameter);
  const portionLabel = recipe.multiplierBase ? tr(lang, 'Moltiplicatore dosi', 'Batch multiplier') : recipe.gramBatchSize ? tr(lang, 'Quantità totale', 'Total quantity') : recipe.batchUnit?.plural[lang] ?? tr(lang, 'Porzioni', 'Servings');
  return <section className="ingredients-panel">
    <h2 className="section-title">{tr(lang, 'Ingredienti', 'Ingredients')}</h2>
    {diameter !== null && selected !== null && <div className="portion-control"><span>{tr(lang, 'Diametro stampo', 'Pan diameter')}</span>
      <div className="stepper">
        <button className="icon-button" disabled={diameter <= 10} aria-label={tr(lang, 'Riduci diametro', 'Decrease diameter')} onClick={() => cookbook.setMoldDiameter(recipe.id, diameter - 1)}><Icon name="minus"/></button>
        <output aria-live="polite" aria-label={recipe.servings === null ? tr(lang, 'Diametro stampo', 'Pan diameter') : tr(lang, 'Diametro stampo e persone', 'Pan diameter and people')}>{moldLabel(diameter, recipe.servings === null ? null : selected, lang)}</output>
        <button className="icon-button" disabled={diameter >= 50} aria-label={tr(lang, 'Aumenta diametro', 'Increase diameter')} onClick={() => cookbook.setMoldDiameter(recipe.id, diameter + 1)}><Icon name="plus"/></button>
      </div></div>}
    {diameter !== null && diameter !== recipe.moldDiameterCm && <button className="text-link original-portions" onClick={() => cookbook.setMoldDiameter(recipe.id, null)}>{tr(lang, 'Ripristina stampo originale', 'Restore original pan')}</button>}
    {diameter !== null && <p className="muted">{recipe.servings === null ? tr(lang, 'Dosi proporzionali alla superficie, a parità di altezza.', 'Amounts scale with pan area at the same depth.') : tr(lang, 'Dosi proporzionali alla superficie, a parità di altezza. Persone e tempi di cottura indicativi.', 'Amounts scale with pan area at the same depth. People and baking times are estimates.')}</p>}
    {diameter === null && selected !== null && <div className="portion-control"><span>{portionLabel}</span>
      <div className="stepper">
        <button className="icon-button" disabled={selected <= 1} aria-label={tr(lang, 'Riduci porzioni', 'Decrease servings')} onClick={() => cookbook.setPortions(recipe.id, Math.ceil(selected) - 1)}><Icon name="minus"/></button>
        <output aria-live="polite" aria-label={portionLabel}>{recipe.multiplierBase || recipe.gramBatchSize ? yieldLabel(recipe, selected, lang) : selected.toLocaleString(lang)}</output>
        <button className="icon-button" disabled={!Number.isSafeInteger(Math.floor(selected) + 1)} aria-label={tr(lang, 'Aumenta porzioni', 'Increase servings')} onClick={() => cookbook.setPortions(recipe.id, Math.floor(selected) + 1)}><Icon name="plus"/></button>
      </div></div>}
    {diameter === null && selected !== (recipe.servings ?? recipe.multiplierBase ?? null) && <button className="text-link original-portions" onClick={() => cookbook.setPortions(recipe.id, null)}>{tr(lang, 'Ripristina dosi originali', 'Restore original servings')}</button>}
    {(selected === null || recipe.multiplierBase) && recipe.yieldLabel[lang] && <p>{recipe.yieldLabel[lang]}</p>}
    {recipe.ingredients.map((group, g) => <div className="ingredient-group" key={g}>
      {group.title[lang] && <h3 className="group-title">{group.title[lang]}</h3>}
      <ul className="ingredient-list">{group.items.map(item => <li key={item.id}><label className="ingredient-row">
        <input type="checkbox" checked={checked.has(ingredientKey(recipe.id, item.id))} onChange={event => cookbook.setChecked(recipe.id, item.id, event.currentTarget.checked)}/>
        <span className="ingredient-name">{item.name[lang]}</span>
        <span className="ingredient-amount">{formatIngredientQuantity(item, recipe.moldScaleBase ?? recipe.servings ?? recipe.multiplierBase ?? null, selected, lang)}</span>
      </label></li>)}</ul>
    </div>)}
    {recipe.ingredients.some(group => group.items.some(item => item.eggCount !== undefined)) && <p className="muted">{tr(lang, 'Peso indicativo senza guscio: 1 uovo = 50 g; 1 tuorlo = 17 g. Pesa le uova per precisione.', 'Approximate edible weight: 1 egg = 50 g; 1 yolk = 17 g. Weigh eggs for accuracy.')}</p>}
    {recipe.ingredientNotes?.[lang] && <SourceText text={recipe.ingredientNotes[lang]}/>}
    {recipe.ingredients.length > 0 && <ShoppingActions recipe={recipe} lang={lang} target={selected} diameter={diameter} bringAvailable={import.meta.env.VITE_BRING_IMPORT_VERIFIED === '1'}/>}
  </section>;
}

function Nutrition({ recipe, lang }: {recipe: Recipe; lang: Language}) {
  const nutrition = recipe.nutrition;
  const measures = [ ['kcal', tr(lang, 'Energia', 'Energy'), 'kcal'], ['carbs', tr(lang, 'Carboidrati', 'Carbohydrates'), 'g'], ['protein', tr(lang, 'Proteine', 'Protein'), 'g'], ['fat', tr(lang, 'Grassi', 'Fat'), 'g'] ] as const;
  return <section className="nutrition-panel"><h2 className="section-title">{tr(lang, 'Valori nutrizionali', 'Nutrition')}</h2>
    {!nutrition && <p className="muted">{tr(lang, 'Dati originali non disponibili per questa ricetta.', 'Original values are unavailable for this recipe.')}</p>}
    <div className="metric-grid">{(['per100g', 'perServing'] as const).map(basis => {
      const values = nutrition?.[basis];
      const filled = measures.filter(([key]) => values?.[key] != null);
      return <div key={basis}><h3 className="group-title">{basis === 'per100g' ? tr(lang, 'Per 100 g', 'Per 100 g') : tr(lang, 'Per porzione', 'Per serving')}</h3>
        {filled.length ? <dl>{filled.map(([field, name, unit]) => <div key={field}><dt>{name}</dt><dd>{values?.[field]?.toLocaleString(lang)} {unit}</dd></div>)}</dl>
          : <p><span aria-hidden="true">—</span><span className="sr-only">{tr(lang, 'Dato non disponibile', 'Not available')}</span></p>}</div>;
    })}</div>
    {nutrition?.raw?.[lang] && <SourceText text={nutrition.raw[lang]}/>}
  </section>;
}

export function recipeText(recipe: Recipe, lang: Language, servings: number | null, diameter?: number) {
  const amount = diameter !== undefined ? moldLabel(diameter, recipe.servings === null ? null : servings, lang) : servings !== null ? yieldLabel(recipe, servings, lang) : recipe.yieldLabel[lang];
  const facts = [recipe.timeLabel?.[lang] ?? (recipe.minutes !== null ? `${recipe.minutes} min` : ''), amount].filter(Boolean).join(' · ');
  const ingredients = recipe.ingredients.flatMap(group => [group.title[lang], ...group.items.map(item => [formatIngredientQuantity(item, recipe.moldScaleBase ?? recipe.servings ?? recipe.multiplierBase ?? null, servings, lang), item.name[lang]].filter(Boolean).join(' '))]);
  const method = recipe.steps.filter(step => step.text[lang].trim()).map((step, i) => `${i + 1}. ${[step.title[lang], step.text[lang]].filter(Boolean).join(' — ')}`);
  return [recipe.title[lang], recipe.description[lang], facts, '', ...ingredients, recipe.ingredientNotes?.[lang] || '', '', ...method, recipe.notes[lang]].join('\n').trim();
}

function Share({ recipe, lang, servings, diameter }: { recipe: Recipe; lang: Language; servings: number | null; diameter?: number }) {
  const box = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [message, setMessage] = useState('');
  const page = new URL(location.href);
  page.search = '';
  page.hash = recipeHref(recipe.id);
  const content = recipeText(recipe, lang, servings, diameter);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(page.hostname) || page.protocol === 'file:';
  async function open() {
    setMessage('');
    if (navigator.share) {
      try { await navigator.share({ title: recipe.title[lang], text: content, ...(local ? {} : {url: page.href}) }); return; }
      catch (e) { if (e instanceof Error && e.name === 'AbortError') return; }
    }
    box.current?.showModal();
  }
  async function copy() {
    if (!field.current) return;
    field.current.select();
    try {
      await navigator.clipboard.writeText(field.current.value);
      setMessage(tr(lang, 'Ricetta copiata.', 'Recipe copied.'));
    } catch {
      field.current.focus();
      let copied = false;
      try { copied = document.execCommand('copy'); } catch { /* Keep the text selected for manual copying. */ }
      setMessage(copied ? tr(lang, 'Ricetta copiata.', 'Recipe copied.') : tr(lang, 'Testo selezionato. Usa Copia sul dispositivo.', 'Text selected. Use Copy on your device.'));
    }
  }
  useEffect(() => { const dialog = box.current; return () => { if (dialog?.open) dialog.close(); }; }, [recipe.id]);
  return <><button className="action secondary" ref={trigger} onClick={() => void open()}><Icon name="share"/>{tr(lang, 'Condividi', 'Share')}</button>
    <dialog className="share-dialog" ref={box} aria-labelledby="share-title" onClose={() => trigger.current?.focus()}>
      <h2 id="share-title">{tr(lang, 'Condividi ricetta', 'Share recipe')}</h2>
      <p>{tr(lang, 'Copia ingredienti e procedimento con le dosi selezionate.', 'Copy the ingredients and method for the selected servings.')}</p>
      <textarea ref={field} readOnly rows={6} aria-label={tr(lang, 'Ricetta da condividere', 'Recipe to share')} value={local ? content : `${content}\n\n${page.href}`}/>
      <div className="recipe-actions"><button className="action primary" onClick={() => void copy()}>{tr(lang, 'Copia', 'Copy')}</button><button className="action secondary" onClick={() => box.current?.close()}>{tr(lang, 'Chiudi', 'Close')}</button></div>
      <p role="status">{message}</p>
    </dialog></>;
}

export function RecipeDetail({recipe, recipes, lang, backHref}: {recipe: Recipe; recipes: readonly Recipe[]; lang: Language; backHref?: string | undefined}) {
  const { portions, molds, favorites, toggleFavorite, steps } = useCookbook();
  const saved = favorites.includes(recipe.id);
  const method = recipe.steps.filter(step => step.text[lang].trim());
  const diameter = recipe.moldDiameterCm ? molds.get(recipe.id) ?? recipe.moldDiameterCm : undefined;
  const servings = diameter === undefined ? recipe.servings === null ? recipe.multiplierBase ? portions.get(recipe.id) ?? recipe.multiplierBase : null : portions.get(recipe.id) ?? recipe.servings : scaledMoldServings(recipe, diameter);
  const relatedIds = new Set(recipe.related.map(link => link.id).filter(Boolean));
  const related = [...relatedIds].flatMap(id => recipes.find(other => other.id === id) ?? []);
  const citations = [...new Set(recipe.related.filter(link => !link.id).map(link => link.sourceTitle).filter(Boolean))];
  return <article className="page-wrap recipe-page"><BackLink href={backHref || '#archive'} label={tr(lang, 'Torna alla raccolta', 'Back to collection')}/>
    <div className="recipe-hero"><figure className="recipe-photo"><Photo recipe={recipe} lang={lang} alt={recipe.imageAlt[lang]} className="card-photo"/></figure>
      <div className="recipe-intro"><a className="eyebrow" href={`#archive/${encodeURIComponent(recipe.category.id)}`}>{recipe.category[lang]}</a>
        <h1>{recipe.title[lang]}</h1><p className="recipe-deck">{recipe.description[lang]}</p>
        <div className="recipe-facts">{recipe.level[lang] && <span>{recipe.level[lang]}</span>}{(recipe.timeLabel?.[lang] || recipe.minutes !== null) && <span><Icon name="timer"/> {recipe.timeLabel?.[lang] ?? `${recipe.minutes} min`}</span>}
          {diameter !== undefined ? <span><Icon name="portions"/> {moldLabel(diameter, recipe.servings === null ? null : servings, lang)}</span> : servings !== null ? <span><Icon name="portions"/> {yieldLabel(recipe, servings, lang)}</span> : recipe.yieldLabel[lang] && <span>{recipe.yieldLabel[lang]}</span>}</div>
        <div className="recipe-actions">{method.length > 0 && <a className="action primary" href={kitchenHref(recipe.id, Math.min(steps.get(recipe.id) ?? 1, method.length))}><Icon name="chef"/>{tr(lang, 'Modalità cucina', 'Kitchen mode')}</a>}
          <button className="action secondary save-action" aria-pressed={saved} aria-label={saved ? tr(lang, 'Salvata · Rimuovi dai preferiti', 'Saved · Remove from favorites') : tr(lang, 'Salva nei preferiti', 'Save to favorites')} onClick={() => toggleFavorite(recipe.id)}><Icon name="heart"/>{saved ? tr(lang, 'Salvata', 'Saved') : tr(lang, 'Salva', 'Save')}</button>
          <Share recipe={recipe} lang={lang} servings={servings} diameter={diameter}/></div>
      </div></div>
    <div className="recipe-layout"><Ingredients recipe={recipe} lang={lang}/><section className="method-panel"><h2 className="section-title">{tr(lang, 'Preparazione', 'Method')}</h2>
      {method.length === 0 && <p>{tr(lang, 'Il procedimento non è disponibile in italiano.', 'The method is unavailable in English.')}</p>}
      <ol className="step-list">{method.map((step, i) => <li key={i}>{step.title[lang] && <h3>{step.title[lang]}</h3>}<p className="source-notes">{step.text[lang]}</p>{step.timer > 0 && <span className="step-duration"><Icon name="timer"/> {clock(step.timer)}</span>}</li>)}</ol>
      {recipe.notes[lang] && <div className="recipe-notes"><h3>{tr(lang, 'Note', 'Notes')}</h3><SourceText text={recipe.notes[lang]}/></div>}
    </section></div><Nutrition recipe={recipe} lang={lang}/>
    {!!recipe.additionalPhotos?.length && <section className="related-section"><h2 className="section-title">{tr(lang, 'Foto della ricetta', 'Recipe photos')}</h2>
      <div className="recipe-grid">{recipe.additionalPhotos.map(photo => <figure key={photo.image} className="recipe-photo">
        <Photo recipe={{id: recipe.id, revision: recipe.revision, image: photo.image}} lang={lang} alt={photo.imageAlt[lang]} loading="lazy" className="card-photo"/></figure>)}</div></section>}
    {(related.length > 0 || citations.length > 0) && <section className="related-section"><h2 className="section-title">{tr(lang, 'Ricette collegate', 'Related recipes')}</h2>
      <div className="recipe-grid">{related.map(other => <RecipeCard key={other.id} recipe={other} lang={lang} favorite={favorites.includes(other.id)} onToggleFavorite={toggleFavorite} headingLevel={3}/>)}</div>
      {citations.length > 0 && <ul>{citations.map(title => <li key={title}><span lang="it">{title}</span> · {tr(lang, 'scheda non disponibile', 'recipe unavailable')}</li>)}</ul>}</section>}
  </article>;
}
