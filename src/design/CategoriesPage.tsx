import type { Category, Language, Recipe } from '../data';
import { Photo } from '../data/Photo';
import { Icon } from './Icon';

import { countLabel } from './countLabel';

export function CategoriesPage({ lang, recipes, categories }: { lang: Language; recipes: readonly Recipe[]; categories: readonly Category[] }) {
  return (
    <section className="page-wrap categories-page">
      <header className="page-heading"><h1>{lang === 'it' ? 'Categorie' : 'Categories'}</h1></header>
      <div className="category-grid">{categories.map(category => {
        const matches = recipes.filter(recipe => recipe.category.id === category.id);
        return (
          <a className="category-card" key={category.id} href={`#archive/${encodeURIComponent(category.id)}`}>
            <div className="category-image">{matches[0]
              ? <Photo recipe={matches[0]} className="card-photo" alt="" thumbnail loading="lazy" />
              : <Icon name="book" />}</div>
            <div className="category-copy"><h2>{category[lang]}</h2><span>{countLabel(matches.length, lang)}</span></div>
          </a>
        );
      })}</div>
    </section>
  );
}
