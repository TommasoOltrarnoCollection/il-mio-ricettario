import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Language, Recipe } from '../data';
import { Icon } from '../design/Icon';
import { BackLink, tr } from './RecipeDetail';
import { cookbook, useClock, useCookbook } from './hooks';
import { clock, remaining, type Timer } from './state';

function timerTitle(timer: Timer, recipes: readonly Recipe[], lang: Language) {
  if (timer.recipeId && timer.step) {
    const recipe = recipes.find(item => item.id === timer.recipeId);
    return `${recipe?.title[lang] || tr(lang, 'Ricetta', 'Recipe')} · ${tr(lang, 'Passaggio', 'Step')} ${timer.step}`;
  }
  return timer.name || tr(lang, 'Timer di cucina', 'Kitchen timer');
}

export function TimerCard({timer, label, lang, now, compact = false, onDelete}: {timer: Timer; label: string; lang: Language; now: number; compact?: boolean; onDelete?: () => void}) {
  const left = remaining(timer, now);
  const active = timer.deadline !== null && left > 0;
  const action = active ? tr(lang, 'Pausa', 'Pause') : left === 0 || left === timer.duration ? tr(lang, 'Avvia', 'Start') : tr(lang, 'Riprendi', 'Resume');
  return <article className={`timer-card${compact ? ' compact' : ''}`} aria-label={label}>
    <div className="timer-info">{!compact && <h3>{label}</h3>}
      <p className="timer-status">{active ? tr(lang, 'In corso', 'Running') : left === 0 ? tr(lang, 'Terminato', 'Finished') : tr(lang, 'In pausa', 'Paused')}</p></div>
    <strong className="timer-value" role="timer" aria-label={label}>{clock(left)}</strong>
    <div className="timer-actions"><button className="action primary" aria-label={`${action} · ${label}`} onClick={() => cookbook.updateTimer(timer.id, 'toggle')}><Icon name={active ? 'pause' : 'play'}/> {action}</button>
      <button className="action secondary" aria-label={`${tr(lang, 'Reimposta', 'Reset')} · ${label}`} onClick={() => cookbook.updateTimer(timer.id, 'reset')}><Icon name="reset"/>{tr(lang, 'Reimposta', 'Reset')}</button>
      {!compact && <button className="icon-button" aria-label={`${tr(lang, 'Elimina timer', 'Delete timer')} · ${label}`} onClick={onDelete}><Icon name="close"/></button>}</div>
  </article>;
}

export function Timers({ lang, recipes, backHref }: {lang: Language; recipes: readonly Recipe[]; backHref?: string | undefined}) {
  const { timers } = useCookbook();
  const now = useClock(timers.some(timer => timer.deadline !== null));
  const [error, setError] = useState(false);
  const composer = useRef<HTMLFormElement>(null);
  const list = useRef<HTMLElement>(null);
  function removeTimer(id: string) {
    cookbook.updateTimer(id, 'delete');
    requestAnimationFrame(() => (list.current?.querySelector<HTMLButtonElement>('button') || composer.current?.querySelector<HTMLInputElement>('[name="name"]'))?.focus());
  }
  const [announcement, setAnnouncement] = useState('');
  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const name = String(values.get('name') ?? '').trim();
    const seconds = Number(values.get('minutes')) * 60 + Number(values.get('seconds'));
    if (!Number.isSafeInteger(seconds) || seconds <= 0) {
      setError(true);
      form.querySelector<HTMLInputElement>('[name="minutes"]')?.focus();
      return;
    }
    cookbook.addTimer(seconds, name);
    setAnnouncement(`${tr(lang, 'Timer avviato', 'Timer started')} · ${name || tr(lang, 'Timer di cucina', 'Kitchen timer')}`);
    setError(false);
  }
  return <section className="page-wrap timers-page">{backHref && <BackLink href={backHref} label={tr(lang, 'Torna in cucina', 'Back to kitchen mode')}/>}
    <header className="page-heading"><h1>{tr(lang, 'Timer', 'Timers')}</h1></header>
    <div className="timer-layout"><form ref={composer} className="timer-composer" onSubmit={start} onChange={() => setError(false)}>
      <h2 className="section-title">{tr(lang, 'Imposta un timer', 'Set a timer')}</h2>
      <label className="field">{tr(lang, 'Nome', 'Name')}<input name="name" type="text" maxLength={60} placeholder={tr(lang, 'Es. Cottura della pasta', 'e.g. Cooking pasta')}/></label>
      <div className="timer-fields"><label className="field">{tr(lang, 'Minuti', 'Minutes')}<input name="minutes" type="number" defaultValue={5} min={0} max={1440} step={1} inputMode="numeric" required aria-invalid={error || undefined} aria-describedby={error ? 'timer-error' : undefined}/></label>
        <label className="field">{tr(lang, 'Secondi', 'Seconds')}<input name="seconds" type="number" defaultValue={0} min={0} max={59} step={1} inputMode="numeric" required/></label></div>
      {error && <p id="timer-error" role="alert">{tr(lang, 'Inserisci una durata maggiore di zero.', 'Enter a duration above zero.')}</p>}
      <button type="submit" className="action primary"><Icon name="play"/>{tr(lang, 'Avvia timer', 'Start timer')}</button>
      <span className="sr-only" role="status">{announcement}</span>
    </form><section className="timer-list" ref={list}><h2 className="section-title">{tr(lang, 'I miei timer', 'My timers')}</h2>
      {timers.length ? timers.map(timer => <TimerCard key={timer.id} timer={timer} label={timerTitle(timer, recipes, lang)} lang={lang} now={now} onDelete={() => removeTimer(timer.id)}/>) : <div className="empty-state"><p>{tr(lang, 'I timer che avvii qui o in modalità cucina appariranno in questo elenco.', 'Timers you start here or in kitchen mode will appear in this list.')}</p></div>}
    </section></div></section>;
}

export function TimerNotice({lang, recipes}: {lang: Language; recipes: readonly Recipe[]}) {
  const { timers } = useCookbook();
  const [notices, setNotices] = useState<Timer[]>([]);
  const nearest = timers.reduce((soonest, timer) => Math.min(soonest, timer.deadline ?? Infinity), Infinity);
  const showFinished = useCallback((finished: Timer[]) => {
    if (finished.length) setNotices(previous => [...previous.filter(item => !finished.some(timer => timer.id === item.id)), ...finished]);
  }, []);
  useEffect(() => {
    function sync(event: StorageEvent) {
      const previous = cookbook.getSnapshot().timers;
      cookbook.onStorage(event);
      const current = cookbook.getSnapshot().timers;
      if (current !== previous) showFinished(current.filter(timer => timer.left === 0 && timer.deadline === null
        && previous.some(old => old.id === timer.id && old.deadline !== null)));
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [showFinished]);
  useEffect(() => {
    if (!Number.isFinite(nearest)) return;
    let alarm: number;
    function check() {
      window.clearTimeout(alarm);
      const now = Date.now();
      showFinished(cookbook.expire(now));
      // Re-arm when the clock moved backwards or a timeout exceeded the browser's maximum delay.
      if (nearest > now) alarm = window.setTimeout(check, Math.min(nearest - now, 2147483647));
    }
    check();
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    return () => {
      window.clearTimeout(alarm);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
    };
  }, [nearest, showFinished]);
  const message = notices.map(timer => `${tr(lang, 'Timer terminato', 'Timer finished')} · ${timerTitle(timer, recipes, lang)}`).join('. ');
  return <><span role="alert" className="sr-only">{message}</span>{message && <aside className="timer-notice" aria-label={tr(lang, 'Avviso timer', 'Timer notification')}>
    <span>{message}</span><a className="text-link" href="#timers" onClick={() => setNotices([])}>{tr(lang, 'Apri timer', 'View timers')}</a>
    <button className="icon-button" aria-label={tr(lang, 'Chiudi avviso', 'Dismiss notification')} onClick={() => {setNotices([]); document.querySelector<HTMLElement>('main')?.focus({preventScroll: true});}}><Icon name="close"/></button>
  </aside>}</>;
}
