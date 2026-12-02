import { useEffect, useRef, useState } from 'react';
import { categories, loadCatalog, type Catalog, type Language } from './data';
import { CategoriesPage, CollectionPage, HomePage, Shell } from './design';
import { Kitchen, RecipeDetail, TimerNotice, Timers, useCookbook, useRunningTimers } from './cooking';
import { OfflineTools } from './pwa/OfflineTools';
import { parseRoute } from './router';
import { PrivacyPage } from './pwa/PrivacyPage';

const langKey = 'ricettario.language.v1';
function initialLanguage(): Language {
  try { return localStorage.getItem(langKey) === 'en' ? 'en' : 'it'; } catch { return 'it'; }
}
const listings = ['home', 'archive', 'categories', 'search', 'favorites'];

export function App() {
  const [lang, setLang] = useState<Language>(initialLanguage);
  const [hash, setHash] = useState(location.hash);
  const listing = useRef('#archive');
  const lastKitchen = useRef('');
  const previousHash = useRef(hash);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [online, setOnline] = useState(navigator.onLine);
  const {favorites, toggleFavorite} = useCookbook();
  const activeTimers = useRunningTimers();
  const it = lang === 'it';
  const {page, key, step} = parseRoute(hash);
  const recipes = catalog?.recipes ?? [];
  const recipe = recipes.find(item => item.id === key || item.slug === key);

  useEffect(() => {
    function navigate(event: HashChangeEvent) {
      const oldHash = new URL(event.oldURL).hash;
      const old = parseRoute(oldHash);
      if (listings.includes(old.page)) listing.current = oldHash || '#home';
      if (old.page === 'kitchen') lastKitchen.current = oldHash;
      if (parseRoute(location.hash).page !== 'timers') lastKitchen.current = '';
      setHash(location.hash);
    }
    window.addEventListener('hashchange', navigate);
    const connectionChanged = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) setAttempt(current => current + 1);
    };
    window.addEventListener('online', connectionChanged);
    window.addEventListener('offline', connectionChanged);
    return () => {
      window.removeEventListener('hashchange', navigate);
      window.removeEventListener('online', connectionChanged);
      window.removeEventListener('offline', connectionChanged);
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    loadCatalog(controller.signal).then(result => {
      if (!controller.signal.aborted) {setCatalog(result); setFailed(false);}
    }).catch(() => {
      if (!controller.signal.aborted) {setFailed(true); setCatalog(null);}
    });
    return () => controller.abort();
  }, [attempt]);
  useEffect(() => {
    document.documentElement.lang = lang;
    const names: Record<string, string> = {home: 'Il mio ricettario', archive: it ? 'Archivio' : 'Archive', categories: it ? 'Categorie' : 'Categories', favorites: it ? 'Preferiti' : 'Favorites', search: it ? 'Cerca' : 'Search', kitchen: it ? 'Modalità cucina' : 'Kitchen mode', timers: it ? 'Timer' : 'Timers', privacy: it ? 'Privacy e cookie' : 'Privacy and cookies'};
    const title = page === 'recipe' ? recipe?.title[lang] : names[page];
    document.title = title && page !== 'home' ? `${title} · Il mio ricettario` : 'Il mio ricettario';
  }, [lang, it, page, recipe]);
  useEffect(() => {
    if (hash === previousHash.current) return;
    const sameArchive = parseRoute(previousHash.current).page === 'archive' && parseRoute(hash).page === 'archive';
    previousHash.current = hash;
    if (sameArchive && document.activeElement?.closest('.toolbar')) return;
    window.scrollTo(0, 0);
    document.getElementById('main')?.focus({preventScroll: true});
  }, [hash]);
  const changeLanguage = () => {
    const next = it ? 'en' : 'it';
    setLang(next);
    try { localStorage.setItem(langKey, next); } catch { /* Language changes also work without storage. */ }
  };
  function screen() {
    if (page === 'privacy') return <PrivacyPage lang={lang}/>;
    if (page === 'timers') return <Timers recipes={recipes} lang={lang} backHref={lastKitchen.current || undefined}/>;
    if (failed) return <section className="page-wrap"><h1>{it ? 'Raccolta non disponibile' : 'Collection unavailable'}</h1>
      <p>{online ? (it ? 'Il catalogo non risponde. Riprova tra poco.' : 'The catalog is unavailable. Try again shortly.') : (it ? 'Sul dispositivo manca una copia della raccolta. Collegati a Internet per aprirla.' : 'There is no saved collection on this device. Connect to the internet to open it.')}</p>
      <button className="action primary" onClick={() => {setFailed(false); setAttempt(n => n + 1);}}>{it ? 'Riprova' : 'Retry'}</button></section>;
    if (!catalog) return <p className="page-wrap" role="status">{it ? 'Caricamento del ricettario…' : 'Loading the recipe book…'}</p>;
    if (page === 'home') return <HomePage recipes={recipes} lang={lang}/>;
    if (page === 'categories') return <CategoriesPage recipes={recipes} categories={categories} lang={lang}/>;
    if (page === 'archive' || page === 'search' || page === 'favorites') return <CollectionPage page={page} lang={lang} recipes={recipes} categories={categories} favorites={favorites} onToggleFavorite={toggleFavorite} categoryKey={page === 'archive' ? key : undefined} query={page === 'search' ? key : undefined}/>;
    if (recipe && page === 'recipe') return <RecipeDetail key={recipe.id} recipe={recipe} recipes={recipes} lang={lang} backHref={listing.current}/>;
    if (recipe && page === 'kitchen') return <Kitchen key={recipe.id} recipe={recipe} lang={lang} part={step}/>;
    return <section className="page-wrap"><h1>{it ? 'Pagina non trovata' : 'Page not found'}</h1><a className="action secondary" href="#archive">{it ? 'Vai all’archivio' : 'Browse the archive'}</a></section>;
  }
  return <Shell lang={lang} page={page} onToggleLanguage={changeLanguage} activeTimers={activeTimers} sampleCatalogue={catalog?.source === 'demo'} footerActions={<OfflineTools lang={lang} collectionReady={catalog?.offlineAvailable ?? false} publishedRecipes={catalog?.source === 'published' ? catalog.recipes : undefined} onCatalogChange={() => setAttempt(n => n + 1)}/>}>
    {catalog?.source === 'offline' ? <p className="cached-note" role="status">{it ? 'Stai consultando la copia salvata sul dispositivo.' : 'You are reading the copy saved on this device.'}</p> :
      !online && <p className="cached-note" role="status">{it ? 'Sei offline' : 'You are offline'}</p>}
    {screen()}
    <TimerNotice lang={lang} recipes={recipes}/>
  </Shell>;
}
