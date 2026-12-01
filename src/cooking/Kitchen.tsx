import { useEffect, useRef } from 'react';
import type { Language, Recipe } from '../data';
import { scaledMoldServings } from '../data';
import { scaleMethodText } from '../data/scale';
import { Icon } from '../design/Icon';
import { BackLink, Ingredients, kitchenHref, recipeHref, tr } from './RecipeDetail';
import { ScreenAwake } from './ScreenAwake';
import { TimerCard } from './Timers';
import { cookbook, useClock, useCookbook } from './hooks';
import { clock, stepTimerId } from './state';

export function Kitchen({recipe, lang, part}: {recipe: Recipe; lang: Language; part?: string | undefined}) {
  const { steps, timers, portions, molds } = useCookbook();
  const diameter = recipe.moldDiameterCm ? molds.get(recipe.id) ?? recipe.moldDiameterCm : undefined;
  const servings = diameter === undefined ? recipe.servings === null ? null : portions.get(recipe.id) ?? recipe.servings : scaledMoldServings(recipe, diameter);
  const method = recipe.steps.filter(step => step.text[lang].trim());
  const total = method.length;
  const index = part ? Number(part) : steps.get(recipe.id) || 1;
  const current = Math.min(total, Math.max(1, Number.isSafeInteger(index) ? index : 1));
  const step = method[current - 1];
  const done = part === 'done';
  useEffect(() => { cookbook.setStep(recipe.id, done ? 1 : current); }, [recipe.id, current, done]);
  const timer = timers.find(item => item.id === stepTimerId(recipe.id, current));
  const now = useClock(timer?.deadline != null);
  const timerPanel = useRef<HTMLDivElement>(null);
  const requestedFocus = useRef(false);
  useEffect(() => {
    if (timer && requestedFocus.current) {
      timerPanel.current?.querySelector<HTMLButtonElement>('button')?.focus({preventScroll: true});
      requestedFocus.current = false;
    }
  }, [timer]);
  const title = `${tr(lang, 'Passaggio', 'Step')} ${current} / ${total}`;
  const returnHref = recipeHref(recipe.id);
  if (!step) return <section className="page-wrap kitchen-page"><BackLink href={returnHref} label={tr(lang, 'Scheda ricetta', 'Recipe details')}/><h1>{recipe.title[lang]}</h1><p>{tr(lang, 'Non sono disponibili passaggi per questa ricetta.', 'No steps are available for this recipe.')}</p></section>;
  if (done) return <section className="page-wrap kitchen-page kitchen-complete"><BackLink href={returnHref} label={tr(lang, 'Scheda ricetta', 'Recipe details')}/>
    <header className="page-heading"><p className="eyebrow">{recipe.title[lang]}</p><h1>{tr(lang, 'Buon appetito!', 'Enjoy your meal!')}</h1></header>
    <p>{tr(lang, 'Hai completato tutti i passaggi.', 'You have completed all the steps.')}</p><div className="recipe-actions"><a className="action primary" href={returnHref}>{tr(lang, 'Torna alla ricetta', 'Back to recipe')}</a><a className="action secondary" href="#timers">{tr(lang, 'I miei timer', 'My timers')}</a></div></section>;
  function start(duration: number) {
    requestedFocus.current = true;
    cookbook.addTimer(duration, '', Date.now(), recipe.id, current);
  }
  return <section className="page-wrap kitchen-page"><header className="kitchen-header"><BackLink href={returnHref} label={tr(lang, 'Esci dalla cucina', 'Exit kitchen mode')}/><span className="eyebrow">{tr(lang, 'Modalità cucina', 'Kitchen mode')}</span></header>
    <h1 className="kitchen-title">{recipe.title[lang]}</h1>
    <div className="progress-track" role="progressbar" aria-label={tr(lang, 'Avanzamento', 'Progress')} aria-valuemin={0} aria-valuemax={total} aria-valuenow={current} aria-valuetext={title}><span className="progress-bar" style={{width: `${100 * current / total}%`}}/></div>
    <div className="kitchen-layout"><section className="kitchen-main"><p className="step-count">{title}</p>
      {step.title[lang] && <h2 className="step-title">{step.title[lang]}</h2>}<p className="step-copy source-notes">{scaleMethodText(step.text[lang], recipe, servings, lang, diameter)}</p>
      <div className="kitchen-controls">{current === 1 ? <button className="action secondary" disabled>{tr(lang, 'Indietro', 'Previous')}</button> : <a className="action secondary" href={kitchenHref(recipe.id, current - 1)}>{tr(lang, 'Indietro', 'Previous')}</a>}
        <a className="action primary" href={kitchenHref(recipe.id, current === total ? 'done' : current + 1)}>{current === total ? tr(lang, 'Completa ricetta', 'Finish recipe') : tr(lang, 'Passaggio successivo', 'Next step')}</a></div>
      <ScreenAwake lang={lang}/></section>
      <aside className="kitchen-side"><div ref={timerPanel} className="step-timer"><h2 className="group-title">{tr(lang, 'Timer di questo passaggio', 'Step timer')}</h2>
        {timer ? <TimerCard lang={lang} timer={timer} label={`${recipe.title[lang]} · ${title}`} compact now={now}/> : <div className="timer-card compact"><strong className="timer-value">05:00</strong>
          <div className="timer-actions"><button className="action primary" onClick={() => start(300)}><Icon name="play"/>{tr(lang, 'Avvia timer', 'Start timer')}</button>
            {step.timer > 0 && step.timer !== 300 && <button className="action secondary" onClick={() => start(step.timer)}>{tr(lang, 'Tempo ricetta', 'Recipe time')} · {clock(step.timer)}</button>}
          </div></div>}
        <a className="text-link" href="#timers">{tr(lang, 'Gestisci i timer', 'Manage timers')}</a></div>
        <details className="kitchen-ingredients"><summary>{tr(lang, 'Lista ingredienti', 'Ingredient checklist')}</summary><Ingredients recipe={recipe} lang={lang}/></details>
      </aside></div></section>;
}
