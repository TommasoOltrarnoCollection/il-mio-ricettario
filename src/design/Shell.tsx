import type { ReactNode } from 'react';
import type { Language } from '../data';
import { Icon, type IconName } from './Icon';
import '../styles/brace.css';

const navigation = {
  home: { it: 'Home', en: 'Home', icon: 'home' },
  archive: { it: 'Archivio', en: 'Archive', icon: 'archive' },
  categories: { it: 'Categorie', en: 'Categories', icon: 'categories' },
  search: { it: 'Cerca', en: 'Search', icon: 'search' },
  favorites: { it: 'Preferiti', en: 'Favorites', icon: 'heart' },
  timers: { it: 'Timer', en: 'Timers', icon: 'timer' },
} as const satisfies Record<string, { it: string; en: string; icon: IconName }>;

type Destination = keyof typeof navigation;
type ShellProps = {
  lang: Language;
  page: string;
  onToggleLanguage: () => void;
  activeTimers?: number;
  sampleCatalogue?: boolean;
  footerActions?: ReactNode;
  children: ReactNode;
};

function Navigation({ mobile, lang, page, activeTimers }: Pick<ShellProps, 'lang' | 'page' | 'activeTimers'> & { mobile?: boolean }) {
  const it = lang === 'it';
  const destinations: Destination[] = mobile
    ? ['home', 'archive', 'search', 'favorites', 'timers']
    : ['archive', 'categories', 'search', 'favorites', 'timers'];
  return (
    <nav className={mobile ? 'mobile-nav' : 'primary-nav'} aria-label={it ? 'Navigazione principale' : 'Main navigation'}>
      {destinations.map((to) => {
        const item = navigation[to];
        const inArchive = to === 'archive' && (page === 'recipe' || (mobile && page === 'categories'));
        const current = page === to ? 'page' : inArchive ? 'location' : undefined;
        return (
          <a key={to} className="nav-link" href={`#${to}`} aria-current={current}>
            <Icon name={item.icon} /><span>{item[lang]}</span>
            {to === 'timers' && Boolean(activeTimers) && (
              <small className="timer-badge" aria-label={it ? `${activeTimers} in corso` : `${activeTimers} running`}>{activeTimers}</small>
            )}
          </a>
        );
      })}
    </nav>
  );
}

function Credits({ lang }: { lang: Language }) {
  const it = lang === 'it';
  return (
    <details className="credits">
      <summary>{it ? 'Crediti' : 'Credits'}</summary>
      <div className="credits-content">
        <p>{it ? 'Fotografie illustrative ridimensionate e ritagliate' : 'Illustrative photographs, resized and cropped'} · <a href="https://creativecommons.org/licenses/by/2.0/">CC BY 2.0</a></p>
        <ul>
          <li><a href="https://commons.wikimedia.org/wiki/File:Pasta_Bolognese_%28CC%29_%2810140854694%29.jpg">Pasta Bolognese</a> · D. Sharon Pruitt (Pink Sherbet Photography)</li>
          <li><a href="https://commons.wikimedia.org/wiki/File:Rosemary_Focaccia.jpg">Rosemary Focaccia</a> · Parkerman &amp; Christie</li>
          <li><a href="https://commons.wikimedia.org/wiki/File:Tiramisu_-_Raffaele_Diomede.jpg">Tiramisù</a> · Raffaele Diomede</li>
        </ul>
        <p>Barlow Condensed · <a href={`${import.meta.env.BASE_URL}assets/fonts/BarlowCondensed-OFL.txt`}>SIL Open Font License</a></p>
      </div>
    </details>
  );
}

export function Shell({ lang, page, onToggleLanguage, activeTimers = 0, sampleCatalogue, footerActions, children }: ShellProps) {
  const it = lang === 'it';
  const languageLabel = it ? 'EN · Switch to English' : 'IT · Passa all’italiano';
  return (
    <>
      <a className="skip-link" href="#main" onClick={(event) => {
        event.preventDefault();
        document.getElementById('main')?.focus();
      }}>{it ? 'Vai al contenuto' : 'Skip to content'}</a>
      <header className="site-header">
        <div className="header-inner">
          <a className="wordmark" href="#home" aria-label="Il mio ricettario, home">
            <span className="brand-mark"><Icon name="book" /></span>
            <span className="brand-name">Il mio ricettario</span>
          </a>
          <Navigation lang={lang} page={page} activeTimers={activeTimers} />
          <div className="header-tools">
            <button className="language-switch" type="button" lang={it ? 'en' : 'it'} title={languageLabel}
              aria-label={languageLabel} onClick={onToggleLanguage}>{it ? 'EN' : 'IT'}</button>
          </div>
        </div>
      </header>
      <main className="site-main" id="main" tabIndex={-1} data-page={page}>{children}</main>
      <footer className="site-footer">
        <a className="footer-title" href="#home">Il mio ricettario</a>
        {sampleCatalogue && <span className="footer-note">{it ? 'Ricette dimostrative · Fotografie illustrative' : 'Sample recipes · Illustrative photographs'}</span>}
        {footerActions}
        <a href="#privacy">{it ? 'Privacy e cookie' : 'Privacy and cookies'}</a>
        <Credits lang={lang} />
      </footer>
      <Navigation mobile lang={lang} page={page} activeTimers={activeTimers} />
    </>
  );
}
