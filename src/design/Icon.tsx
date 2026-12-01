const shapes = {
  home: (
    <path d="m3 11 9-8 9 8v9a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>
  ),
  archive: (
    <>
      <rect x="3" y="4" width="18" height="4" rx="1"/>
      <path d="M5 8v12h14V8M10 12h4"/>
    </>
  ),
  categories: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1"/>
      <rect x="14" y="3" width="7" height="7" rx="1"/>
      <rect x="3" y="14" width="7" height="7" rx="1"/>
      <rect x="14" y="14" width="7" height="7" rx="1"/>
    </>
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5"/>
      <path d="m16 16 5 5"/>
    </>
  ),
  heart: (
    <path d="M20.5 4.9c-2.4-2.3-6.1-1.5-8.5 1.4-2.4-2.9-6.1-3.7-8.5-1.4-2.6 2.6-2.2 6.3.6 9.2l7.9 7.1 7.9-7.1c2.8-2.9 3.2-6.6.6-9.2Z"/>
  ),
  timer: (
    <>
      <circle cx="12" cy="14" r="8"/>
      <path d="M10 2h4m-2 0v4m6 2 2-2m-8 4v4l3 2"/>
    </>
  ),
  book: (
    <path d="M3 4c3.5-1 6.5-.4 9 1.4C14.5 3.6 17.5 3 21 4v15c-3.6-.8-6.5 0-9 1.6C9.5 19 6.6 18.2 3 19zm9 1.4v15"/>
  ),
  chef: (
    <path d="M6 14a4.4 4.4 0 1 1 .6-8.8 5.6 5.6 0 0 1 10.8 0A4.4 4.4 0 1 1 18 14v6H6zM6 17h12"/>
  ),
  share: (
    <path d="M12 15V3m-4 4 4-4 4 4M6 11H4v10h16V11h-2"/>
  ),
  back: (
    <path d="m14 6-6 6 6 6"/>
  ),
  next: (
    <path d="m10 6 6 6-6 6"/>
  ),
  plus: (
    <path d="M12 5v14M5 12h14"/>
  ),
  minus: (
    <path d="M5 12h14"/>
  ),
  check: (
    <path d="m4 12 5 5L20 6"/>
  ),
  play: (
    <path d="m7 4 13 8-13 8z"/>
  ),
  pause: (
    <path d="M8 5v14m8-14v14"/>
  ),
  reset: (
    <path d="M4 10a8 8 0 1 1 .6 6M4 4v6h6"/>
  ),
  close: (
    <path d="m6 6 12 12M18 6 6 18"/>
  ),
  portions: (
    <>
      <circle cx="12" cy="8" r="3"/>
      <path d="M5 20a7 7 0 0 1 14 0M6 6a3 3 0 0 0 0 5M3 16a5 5 0 0 1 2-3"/>
    </>
  ),
};

export type IconName = keyof typeof shapes;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className={`icon icon-${name}`} width="21" height="21" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true" focusable="false">
      {shapes[name]}
    </svg>
  );
}
