import type { Language, Recipe } from '../data';
import { Photo } from '../data/Photo';
import { Icon } from './Icon';

export function HomePage({ recipes, lang }: { recipes: readonly Recipe[]; lang: Language }) {
  const it = lang === 'it';
  const feature = recipes.find(recipe => recipe.slug === 'schiacciata-croccante-ad-alta-idratazione-75-metodo-lungo-24h')
    ?? recipes.find(recipe => recipe.slug === 'schiacciata-al-rosmarino' || recipe.title.it.toLowerCase() === 'schiacciata al rosmarino')
    ?? recipes.find(recipe => recipe.category.id === 'pane-schiacciata' && /^schiacciata\b/i.test(recipe.title.it))
    ?? recipes[0];
  if (!feature) return (
    <section className="page-wrap"><header className="page-heading"><h1>Il mio ricettario</h1></header>
      <p>{it ? 'Nessuna ricetta pubblicata.' : 'No recipes have been published.'}</p>
    </section>
  );
  const title = feature.title[lang];
  const parts = /^(.+?)\s+((?:al|con|with)\s+.+)$/iu.exec(title);
  const featuredRoute = encodeURIComponent(feature.slug);
  const others = recipes.filter(recipe => recipe.id !== feature.id).slice(0, 6);
  return (
    <div className="brace-home">
      <section className="brace-stage" aria-labelledby="cover-title">
        <div className="brace-image"><Photo recipe={feature} alt="" className="card-photo" fetchPriority="high" /></div>
        <div className="brace-copy">
          <h1 id="cover-title">{parts ? <>{parts[1]} <em>{parts[2]}</em></> : title}</h1>
          <div className="home-facts">
            <span>{feature.category[lang]}</span>
            {feature.minutes != null && <span>{feature.minutes} min</span>}
            {feature.servings != null && <span>{feature.servings.toLocaleString(lang)} {it ? (feature.servings === 1 ? 'porzione' : 'porzioni') : (feature.servings === 1 ? 'serving' : 'servings')}</span>}
          </div>
          <p className="cover-description">{feature.description[lang]}</p>
          <div className="brace-actions">
            {feature.steps.some(step => step.text[lang].trim()) && <a href={`#kitchen/${featuredRoute}/1`} className="action primary home-primary"><Icon name="chef" />{it ? 'Inizia a cucinare' : 'Start cooking'}</a>}
            <a href={`#recipe/${featuredRoute}`} className="quiet-link">{it ? 'Leggi la ricetta' : 'Read the recipe'}</a>
          </div>
        </div>
      </section>
      {others.length > 0 && <section className="brace-menu" aria-labelledby="menu-title">
        <div className="home-section-head"><h2 id="menu-title">{it ? 'In carta' : 'On the menu'}</h2>
          <a href="#archive" className="quiet-link">{it ? 'Tutto l’archivio' : 'Browse the archive'}</a>
        </div>
        <div className="menu-items">{others.map(recipe => (
          <a className="menu-item" key={recipe.id} href={`#recipe/${encodeURIComponent(recipe.slug)}`}>
            <div className="menu-image"><Photo recipe={recipe} alt="" className="card-photo" thumbnail loading="lazy" /></div>
            <div className="menu-text"><small>{recipe.category[lang]}</small><h3>{recipe.title[lang]}</h3></div>
            {recipe.minutes != null && <span className="menu-minutes">{recipe.minutes} min</span>}
          </a>
        ))}</div>
      </section>}
    </div>
  );
}
