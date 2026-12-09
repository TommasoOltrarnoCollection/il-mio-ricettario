import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Kitchen, RecipeDetail, TimerNotice, Timers } from '../cooking'
import type { Recipe } from '../data/model'
import { parseRoute } from '../router'
import { LabClient, LabError, labConfig, stateLabels, type LabHistory, type LabSummary } from './api'
import { mapLabRow } from './mapLab'

const lang = 'it' as const
const active = ['da_provare', 'in_sperimentazione', 'da_revisionare', 'da_riprovare', 'confermata', 'pronta_pubblicazione'] as const

function Stars({value}: {value: number | null}) {
  if (!value) return <span className="lab-muted">senza voto</span>
  return <span aria-label={`${value} stelle su 5`}>{'★'.repeat(value)}{'☆'.repeat(5 - value)}</span>
}

function Login({client, onDone}: {client: LabClient; onDone: () => void}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true); setError('')
    try {
      await client.signIn(String(form.get('email')), String(form.get('password')))
      onDone()
    } catch {
      setError('Accesso non riuscito. Controlla email e password.')
    } finally { setBusy(false) }
  }
  return <main className="page-wrap lab-login" id="main" tabIndex={-1}>
    <h1>Ricette da provare</h1>
    <p>Area privata del ricettario. Accedi con l’account del titolare.</p>
    <form onSubmit={submit} className="lab-form">
      <label>Email <input name="email" type="email" autoComplete="username" required/></label>
      <label>Password <input name="password" type="password" autoComplete="current-password" required/></label>
      <button className="action primary" disabled={busy}>{busy ? 'Accesso…' : 'Accedi'}</button>
      {error && <p role="alert" className="lab-error">{error}</p>}
    </form>
  </main>
}

function LabList({items, closed}: {items: LabSummary[]; closed: boolean}) {
  const groups = closed ? ['pubblicata', 'archiviata'] as const : active
  return <section className="page-wrap">
    <h1>Ricette da provare</h1>
    <p className="lab-badge">Laboratorio privato · non pubblicato</p>
    <nav className="lab-tabs" aria-label="Elenchi">
      <a href="#" aria-current={!closed ? 'page' : undefined}>Attive</a>
      <a href="#chiuse" aria-current={closed ? 'page' : undefined}>Pubblicate e archiviate</a>
    </nav>
    {items.length === 0 && <p>Nessuna ricetta in questo elenco. Chiedi ad Antonino di salvarne una nelle ricette da provare.</p>}
    {groups.map(state => {
      const rows = items.filter(item => item.state === state)
      if (!rows.length) return null
      return <section key={state} className="lab-group" aria-labelledby={'g-' + state}>
        <h2 id={'g-' + state}>{stateLabels[state]} <span className="lab-muted">({rows.length})</span></h2>
        <ul className="lab-cards">{rows.map(item => <li key={item.recipe_id}>
          <a className="lab-card" href={'#recipe/' + encodeURIComponent(item.recipe_id)}>
            <strong>{item.title ?? item.slug}</strong>
            <span>Revisione {item.revision} · {item.trials} {item.trials === 1 ? 'prova' : 'prove'}
              {item.last_tried_on && <> · ultima il {new Date(item.last_tried_on).toLocaleDateString('it-IT')}</>}</span>
            <Stars value={item.last_rating}/>
          </a>
        </li>)}</ul>
      </section>
    })}
  </section>
}

function TrialForm({client, id, onSaved}: {client: LabClient; id: string; onSaved: () => void}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const element = event.currentTarget
    const form = new FormData(element)
    const value = (name: string) => String(form.get(name) ?? '').trim()
    const trial: Record<string, unknown> = {tried_on: value('tried_on') || undefined}
    if (value('rating')) trial.rating = Number(value('rating'))
    for (const name of ['outcome', 'ingredient_changes', 'quantities_used', 'actual_times', 'actual_temperatures', 'problems', 'next_changes']) {
      if (value(name)) trial[name] = value(name)
    }
    setBusy(true); setError('')
    try { await client.recordTrial(id, trial); element.reset(); onSaved() } catch { setError('Prova non salvata. Riprova.') } finally { setBusy(false) }
  }
  const today = new Date().toISOString().slice(0, 10)
  return <form className="lab-form" onSubmit={submit} aria-labelledby="new-trial">
    <h3 id="new-trial">Registra una prova</h3>
    <label>Data <input type="date" name="tried_on" defaultValue={today}/></label>
    <fieldset className="lab-rating"><legend>Valutazione</legend>
      {[1, 2, 3, 4, 5].map(n => <label key={n}><input type="radio" name="rating" value={n}/> {n} ★</label>)}
    </fieldset>
    <label>Risultato ottenuto <textarea name="outcome" rows={2}/></label>
    <label>Ingredienti modificati <textarea name="ingredient_changes" rows={2}/></label>
    <label>Quantità effettivamente usate <textarea name="quantities_used" rows={2}/></label>
    <label>Tempi effettivi <input name="actual_times"/></label>
    <label>Temperature effettive <input name="actual_temperatures"/></label>
    <label>Problemi riscontrati <textarea name="problems" rows={2}/></label>
    <label>Modifiche per la prossima prova <textarea name="next_changes" rows={2}/></label>
    <button className="action primary" disabled={busy}>{busy ? 'Salvataggio…' : 'Salva la prova'}</button>
    {error && <p role="alert" className="lab-error">{error}</p>}
  </form>
}

function TrialPhoto({client, path, caption}: {client: LabClient; path: string; caption: string}) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let current = ''
    client.trialPhoto(path).then(value => { current = value; setUrl(value) }).catch(() => setUrl(''))
    return () => { if (current) URL.revokeObjectURL(current) }
  }, [client, path])
  return url ? <img className="lab-photo" src={url} alt={caption || 'Foto della prova'}/> : <span className="lab-muted">Foto non disponibile</span>
}

function Diary({client, id, history, onChange}: {client: LabClient; id: string; history: LabHistory; onChange: () => void}) {
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const state = history.laboratorio.state
  const closed = state === 'pubblicata' || state === 'archiviata'
  async function move(target: string) {
    setError('')
    try { await client.setState(id, target, ''); onChange() } catch { setError('Cambio di stato non consentito ora.') }
  }
  async function saveNote(event: FormEvent) {
    event.preventDefault()
    if (!note.trim()) return
    try { await client.addNote(id, note.trim(), null); setNote(''); onChange() } catch { setError('Nota non salvata.') }
  }
  return <section className="page-wrap lab-diary" aria-labelledby="diary">
    <h2 id="diary">Diario delle prove</h2>
    {history.prove.length === 0 && <p>Nessuna prova registrata.</p>}
    <ol className="lab-trials">{[...history.prove].reverse().map(trial => <li key={trial.id}>
      <h3>Prova {trial.trial_number} · {new Date(trial.tried_on).toLocaleDateString('it-IT')} · <Stars value={trial.rating}/></h3>
      <p className="lab-muted">Revisione provata: {trial.recipe_revision}</p>
      <dl>
        {([['Risultato', trial.outcome], ['Ingredienti modificati', trial.ingredient_changes], ['Quantità usate', trial.quantities_used],
          ['Tempi effettivi', trial.actual_times], ['Temperature effettive', trial.actual_temperatures], ['Problemi', trial.problems],
          ['Per la prossima prova', trial.next_changes]] as const).filter(([, text]) => text).map(([label, text]) =>
          <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}
      </dl>
      {history.foto_prove.filter(photo => photo.trial_id === trial.id).map(photo =>
        <TrialPhoto key={photo.id} client={client} path={photo.object_path} caption={photo.caption}/>)}
    </li>)}</ol>
    {!closed && <TrialForm client={client} id={id} onSaved={onChange}/>}
    <h2>Annotazioni personali</h2>
    <ul className="lab-notes">{history.note.map(item => <li key={item.id}>
      <span className="lab-muted">{new Date(item.created_at).toLocaleDateString('it-IT')} · rev. {item.recipe_revision}</span> {item.body}
    </li>)}</ul>
    <form className="lab-form" onSubmit={saveNote}>
      <label>Nuova annotazione <textarea value={note} onChange={event => setNote(event.target.value)} rows={2}/></label>
      <button className="action secondary">Aggiungi nota</button>
    </form>
    <h2>Stato</h2>
    <p>Stato attuale: <strong>{stateLabels[state]}</strong>. Conferma, preparazione e pubblicazione si fanno con Antonino.</p>
    <div className="recipe-actions">
      {!closed && state !== 'da_revisionare' && <button className="action secondary" onClick={() => void move('da_revisionare')}>Da revisionare</button>}
      {!closed && state !== 'da_riprovare' && <button className="action secondary" onClick={() => void move('da_riprovare')}>Da riprovare</button>}
      {!closed && <button className="action secondary" onClick={() => void move('archiviata')}>Archivia</button>}
      {state === 'archiviata' && <button className="action secondary" onClick={() => void move('ripristina')}>Ripristina</button>}
    </div>
    {error && <p role="alert" className="lab-error">{error}</p>}
    <details className="lab-events"><summary>Storico delle modifiche ({history.eventi.length})</summary>
      <ol>{history.eventi.map(event => <li key={event.id}>
        {new Date(event.recorded_at).toLocaleString('it-IT')} · rev. {event.recipe_revision} · {event.event}
        {event.to_state && event.from_state !== event.to_state && <> → {stateLabels[event.to_state as keyof typeof stateLabels] ?? event.to_state}</>}
      </li>)}</ol>
    </details>
  </section>
}

export function LabApp() {
  const config = useMemo(() => { try { return labConfig() } catch { return null } }, [])
  const client = useMemo(() => config && new LabClient(config), [config])
  const [signedIn, setSignedIn] = useState(() => client?.signedIn ?? false)
  const [hash, setHash] = useState(location.hash)
  const [items, setItems] = useState<LabSummary[] | null>(null)
  const [recipe, setRecipe] = useState<Recipe | null>(null)
  const [history, setHistory] = useState<LabHistory | null>(null)
  const [problem, setProblem] = useState('')
  const [version, setVersion] = useState(0)
  const {page, key, step} = parseRoute(hash)
  const closed = page === 'chiuse'

  useEffect(() => {
    const changed = () => setHash(location.hash)
    window.addEventListener('hashchange', changed)
    return () => window.removeEventListener('hashchange', changed)
  }, [])
  const failed = useCallback((error: unknown) => {
    if (error instanceof LabError && error.status === 401) { setSignedIn(false); return }
    setProblem(error instanceof LabError && error.status === 403
      ? 'Questo account non ha accesso al laboratorio.'
      : 'Il laboratorio non risponde. Riprova tra poco.')
  }, [])
  useEffect(() => {
    if (!client || !signedIn) return
    setProblem('')
    if (page === 'recipe' || page === 'kitchen') {
      Promise.all([client.recipe(key), client.history(key)]).then(([row, log]) => {
        setRecipe(mapLabRow(row)); setHistory(log)
      }).catch(failed)
    } else {
      client.list(closed).then(setItems).catch(failed)
    }
  }, [client, signedIn, page, key, closed, version, failed])
  useEffect(() => { document.documentElement.lang = 'it' }, [])

  if (!client) return <main className="page-wrap"><h1>Ricette da provare</h1><p>Configurazione non disponibile.</p></main>
  if (!signedIn) return <Login client={client} onDone={() => setSignedIn(true)}/>
  const recipes = recipe ? [recipe] : []
  function screen() {
    if (problem) return <section className="page-wrap"><h1>Ricette da provare</h1><p role="alert">{problem}</p></section>
    if (page === 'timers') return <Timers recipes={recipes} lang={lang}/>
    if (page === 'recipe' || page === 'kitchen') {
      if (!recipe || !history || recipe.id !== key) return <p className="page-wrap" role="status">Caricamento della ricetta…</p>
      if (page === 'kitchen') return <Kitchen key={recipe.id} recipe={recipe} lang={lang} part={step}/>
      return <>
        <p className="page-wrap lab-badge" role="note">Ricetta sperimentale · {stateLabels[history.laboratorio.state]} · revisione {history.revisione_attuale}</p>
        <RecipeDetail key={recipe.id} recipe={recipe} recipes={recipes} lang={lang} backHref="#"/>
        <Diary client={client!} id={recipe.id} history={history} onChange={() => setVersion(n => n + 1)}/>
      </>
    }
    if (!items) return <p className="page-wrap" role="status">Caricamento…</p>
    return <LabList items={items} closed={closed}/>
  }
  return <div className="lab-shell">
    <header className="lab-header">
      <a className="wordmark" href="#">Ricette da provare</a>
      <span className="lab-badge">Privato</span>
      <a className="text-link" href="#timers">Timer</a>
      <button className="action secondary" onClick={() => { void client.signOut().then(() => setSignedIn(false)) }}>Esci</button>
    </header>
    <main id="main" tabIndex={-1}>{screen()}</main>
    <TimerNotice lang={lang} recipes={recipes}/>
  </div>
}
