import { childCategories, rootCategories, subtreeIds, type Category, type Language, type Recipe, type Taxonomy } from '../data';
import { Photo } from '../data/Photo';
import { Icon } from './Icon';

import { countLabel } from './countLabel';

function inCategory(recipes: readonly Recipe[], taxonomy: Taxonomy, category: Category) {
  const ids = subtreeIds(taxonomy, category);
  return recipes.filter(recipe => ids.has(recipe.category.id));
}

function Cover({ category, matches }: { category: Category; matches: readonly Recipe[] }) {
  // An explicit cover wins; otherwise the first recipe with a photo, as before.
  if (category.cover) return <Photo recipe={{ id: 'category-' + (category.uuid ?? category.id), revision: category.revision ?? 1, image: category.cover.path }}
    className="card-photo" alt="" loading="lazy" />;
  const first = matches.find(recipe => recipe.image) ?? matches[0];
  return first ? <Photo recipe={first} className="card-photo" alt="" thumbnail loading="lazy" /> : <Icon name="book" />;
}

export function CategoriesPage({ lang, recipes, taxonomy }: { lang: Language; recipes: readonly Recipe[]; taxonomy: Taxonomy }) {
  const it = lang === 'it';
  return (
    <section className="page-wrap categories-page">
      <header className="page-heading"><h1>{it ? 'Categorie' : 'Categories'}</h1></header>
      <div className="category-grid">{rootCategories(taxonomy).map(category => {
        const matches = inCategory(recipes, taxonomy, category);
        const children = childCategories(taxonomy, category);
        const description = category.description?.[lang].trim();
        return (
          <article className="category-card" key={category.id}>
            <a className="category-link" href={`#archive/${encodeURIComponent(category.id)}`}>
              <div className="category-image"><Cover category={category} matches={matches} /></div>
              <div className="category-copy"><h2>{category[lang]}</h2><span>{countLabel(matches.length, lang)}</span>
                {description && <p className="category-description">{description}</p>}</div>
            </a>
            {children.length > 0 && <nav className="subcategory-list" aria-label={(it ? 'Sottocategorie di ' : 'Subcategories of ') + category[lang]}>
              {children.map(child => <a className="chip" key={child.id} href={`#archive/${encodeURIComponent(child.id)}`}>
                {child[lang]} <span className="chip-count">{inCategory(recipes, taxonomy, child).length}</span></a>)}
            </nav>}
          </article>
        );
      })}</div>
    </section>
  );
}
