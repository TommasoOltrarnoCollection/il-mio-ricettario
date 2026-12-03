import type { Language, Recipe } from '../data';
import { Photo } from '../data/Photo';
import { Icon } from './Icon';

export type RecipeCardProps = {
  recipe: Recipe;
  lang: Language;
  favorite: boolean;
  onToggleFavorite: (id: string) => void;
  headingLevel?: 2 | 3;
};

export function RecipeCard({ recipe, lang, favorite, onToggleFavorite, headingLevel = 2 }: RecipeCardProps) {
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  const time = recipe.timeLabel?.[lang] ?? (recipe.minutes == null ? '' : `${recipe.minutes} min`);
  const label = lang === 'it'
    ? (favorite ? 'Rimuovi dai preferiti' : 'Salva nei preferiti')
    : (favorite ? 'Remove from favorites' : 'Save to favorites');
  return (
    <article className="recipe-card">
      <a className="card-link" href={`#recipe/${encodeURIComponent(recipe.slug)}`}>
        <div className="card-image"><Photo recipe={recipe} className="card-photo" alt="" loading="lazy" /></div>
        <div className="card-content">
          <p className="card-meta"><span>{recipe.category[lang]}</span><span>{[time, recipe.level[lang]].filter(Boolean).join(' · ')}</span></p>
          <Heading className="card-title">{recipe.title[lang]}</Heading>
        </div>
      </a>
      <button type="button" className="icon-button card-save" aria-pressed={favorite}
        aria-label={`${label} · ${recipe.title[lang]}`} title={label} onClick={() => onToggleFavorite(recipe.id)}>
        <Icon name="heart" />
      </button>
    </article>
  );
}
