import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { parseRoute } from '../router';
import { categoryTrail, childCategories, findCategory, rootCategories, searchRecipes, subtreeIds, type Language, type Recipe, type Taxonomy } from '../data';
import { countLabel } from './countLabel';
import { Icon } from './Icon';
import { RecipeCard } from './RecipeCard';

type CollectionPageProps = {
  page: 'archive' | 'favorites' | 'search';
  lang: Language;
  recipes: Recipe[];
  taxonomy: Taxonomy;
  favorites: readonly string[];
  onToggleFavorite: (id: string) => void;
  categoryKey?: string;
  query?: string;
};

const titles = {
  archive: { it: 'Archivio', en: 'Archive' },
  favorites: { it: 'Preferiti', en: 'Favorites' },
  search: { it: 'Cerca nel ricettario', en: 'Search the recipe book' },
};
const labels = {
  archive: { it: 'Cerca nell’archivio', en: 'Search the archive' },
  favorites: { it: 'Cerca nei preferiti', en: 'Search favorites' },
  search: { it: 'Titolo, ingrediente o categoria', en: 'Title, ingredient or category' },
};

export function CollectionPage(props: CollectionPageProps) {
  // Archive filters share a search field; standalone search URLs start their own query.
  return <CollectionContent key={props.page === 'search' ? `search-${props.query ?? ''}` : props.page} {...props} />;
}

function CollectionContent({ page, recipes, taxonomy, favorites, categoryKey, query = '', onToggleFavorite, lang }: CollectionPageProps) {
  const it = lang === 'it';
  const section = useRef<HTMLElement>(null);
  const removedAt = useRef<number | null>(null);
  const [term, setTerm] = useState(query);
  const [order, setOrder] = useState('featured');
  useEffect(() => {
    if (page !== 'search') return;
    function restoreQuery() {
      const route = parseRoute(window.location.hash);
      if (route.page === 'search') setTerm(route.key);
    }
    window.addEventListener('hashchange', restoreQuery);
    return () => window.removeEventListener('hashchange', restoreQuery);
  }, [page]);
  const saved = new Set(favorites);
  const source = page === 'favorites' ? recipes.filter(recipe => saved.has(recipe.id)) : recipes;
  const activeCategory = page === 'archive' ? findCategory(taxonomy, categoryKey) : undefined;
  // A former slug (renamed or merged category) keeps working and shows the current address.
  useEffect(() => {
    if (activeCategory && categoryKey && categoryKey !== activeCategory.id) {
      window.history.replaceState(null, '', '#archive/' + encodeURIComponent(activeCategory.id));
    }
  }, [activeCategory, categoryKey]);
  const roots = rootCategories(taxonomy);
  const activeRoot = activeCategory ? categoryTrail(taxonomy, activeCategory)[0] : undefined;
  const subcategories = activeRoot ? childCategories(taxonomy, activeRoot) : [];
  const included = activeCategory ? subtreeIds(taxonomy, activeCategory) : null;
  const categoryLabel = it ? 'Categoria' : 'Category';
  const allCategories = it ? 'Tutte' : 'All';
  const matches = searchRecipes(source, term).filter(recipe => !included || included.has(recipe.category.id));
  if (page === 'archive' && order === 'time') matches.sort((a, b) => (a.minutes ?? Infinity) - (b.minutes ?? Infinity));
  if (page === 'archive' && order === 'name') matches.sort((a, b) => a.title[lang].localeCompare(b.title[lang], lang));
  const hasFavorites = page !== 'favorites' || source.length > 0;
  function toggleFavorite(id: string) {
    if (page === 'favorites') removedAt.current = matches.findIndex(recipe => recipe.id === id);
    onToggleFavorite(id);
  }
  useLayoutEffect(() => {
    const index = removedAt.current;
    const container = section.current;
    if (index === null || !container) return;
    removedAt.current = null;
    const hearts = container.querySelectorAll<HTMLButtonElement>('.card-save');
    const next = hearts[Math.min(index, hearts.length - 1)]
      ?? container.querySelector<HTMLElement>('input[type="search"], .empty-state a');
    next?.focus({ preventScroll: true });
  }, [favorites]);
  const updateSearch = (value: string) => {
    setTerm(value);
    if (page === 'search') {
      const hash = value ? `#search/${encodeURIComponent(value)}` : '#search';
      window.history.replaceState(null, '', hash);
    }
  };

  if (page === 'archive' && categoryKey && !activeCategory) return (
    <section className="page-wrap">
      <header className="page-heading"><h1>{it ? 'Categoria non trovata' : 'Category not found'}</h1></header>
      <a className="action secondary" href="#archive">{it ? 'Tutte le ricette' : 'All recipes'}</a>
    </section>
  );
  return (
    <section ref={section} className={`page-wrap ${page}-page`}>
      <header className="page-heading"><h1>{titles[page][lang]}</h1></header>
      {hasFavorites && <form role="search" id="search-form" onSubmit={event => event.preventDefault()}>
        <label htmlFor="recipe-search" className={page === 'search' ? 'field-label' : 'sr-only'}>{labels[page][lang]}</label>
        <div className="search-field"><Icon name="search" />
          <input id="recipe-search" type="search" autoComplete="off" enterKeyHint="search" value={term}
            placeholder={page === 'search' ? (it ? 'Cerca una ricetta…' : 'Search for a recipe…') : labels[page][lang]}
            onChange={event => updateSearch(event.currentTarget.value)} />
        </div>
      </form>}
      {page === 'archive' && <div className="toolbar">
        <div className="filter-stack"><nav className="filter-chips" aria-label={it ? 'Filtra per categoria' : 'Filter by category'}>
          <a className={`chip${activeCategory ? '' : ' is-active'}`} aria-current={activeCategory ? undefined : 'true'} href="#archive">{allCategories}</a>
          {roots.map(category => {
            const selected = category.id === activeRoot?.id;
            return <a className={`chip${selected ? ' is-active' : ''}`} key={category.id} aria-current={selected ? 'true' : undefined}
              href={`#archive/${encodeURIComponent(category.id)}`}>{category[lang]}</a>;
          })}
        </nav>
        {subcategories.length > 0 && activeRoot && <nav className="filter-chips subcategory-chips" aria-label={(it ? 'Sottocategorie di ' : 'Subcategories of ') + activeRoot[lang]}>
          <a className={`chip${activeCategory?.id === activeRoot.id ? ' is-active' : ''}`} aria-current={activeCategory?.id === activeRoot.id ? 'true' : undefined}
            href={`#archive/${encodeURIComponent(activeRoot.id)}`}>{it ? 'Tutte in ' : 'All in '}{activeRoot[lang]}</a>
          {subcategories.map(category => {
            const selected = category.id === activeCategory?.id;
            return <a className={`chip${selected ? ' is-active' : ''}`} key={category.id} aria-current={selected ? 'true' : undefined}
              href={`#archive/${encodeURIComponent(category.id)}`}>{category[lang]}</a>;
          })}
        </nav>}</div>
        <label className="category-select">{categoryLabel}
          <select value={activeCategory?.id ?? ''} onChange={event => {
            const id = event.currentTarget.value;
            window.location.hash = id ? `#archive/${encodeURIComponent(id)}` : '#archive';
          }}>
            <option value="">{allCategories}</option>
            {taxonomy.categories.map(category => <option key={category.id} value={category.id}>
              {category.parentId ? '\u2014 ' : ''}{category[lang]}</option>)}
          </select>
        </label>
        <label className="sort-control">{it ? 'Ordina' : 'Sort'}
          <select value={order} onChange={event => setOrder(event.currentTarget.value)}>
            <option value="featured">{it ? 'In evidenza' : 'Featured'}</option>
            <option value="time">{it ? 'Tempo' : 'Time'}</option>
            <option value="name">{it ? 'Titolo' : 'Title'}</option>
          </select>
        </label>
      </div>}
      {hasFavorites && <div className="section-bar">
        <p className="results-count" role="status">{countLabel(matches.length, lang)}</p>
        {page === 'archive' && <a className="text-link" href="#categories">{it ? 'Esplora le categorie' : 'Explore categories'}</a>}
      </div>}
      {matches.length ? (
        <div className="recipe-grid">{matches.map(recipe => <RecipeCard key={recipe.id} lang={lang} recipe={recipe}
          favorite={saved.has(recipe.id)} onToggleFavorite={toggleFavorite} />)}</div>
      ) : (
        <div className="empty-state">
          {!hasFavorites ? <><p>{it ? 'Le ricette che salvi con il cuore ti aspettano qui.' : 'Recipes you save with the heart will appear here.'}</p>
            <a className="action secondary" href="#archive">{it ? 'Esplora l’archivio' : 'Explore the archive'}</a></>
            : term.trim() ? <><p>{it ? 'Nessuna ricetta trovata. Prova un altro ingrediente o titolo.' : 'No recipes found. Try another ingredient or title.'}</p>
              <button type="button" className="action secondary" onClick={() => { updateSearch(''); document.getElementById('recipe-search')?.focus(); }}>{it ? 'Cancella ricerca' : 'Clear search'}</button></>
            : <><p>{activeCategory ? (it ? 'Nessuna ricetta in questa categoria.' : 'No recipes in this category.') : (it ? 'Nessuna ricetta pubblicata.' : 'No recipes have been published.')}</p>
              {activeCategory && <a className="action secondary" href="#archive">{it ? 'Tutte le ricette' : 'All recipes'}</a>}</>}
        </div>
      )}
    </section>
  );
}
