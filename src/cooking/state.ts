export type Timer = {
  id: string;
  name: string;
  duration: number;
  left: number;
  deadline: number | null;
  createdAt: number;
  recipeId?: string;
  step?: number;
};

export function clock(seconds: number) {
  const value = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(value / 60).toString().padStart(2, '0')}:${(value % 60).toString().padStart(2, '0')}`;
}

export function remaining(timer: Timer, now: number) {
  return timer.deadline === null ? timer.left : Math.max(0, Math.min(timer.left, Math.ceil((timer.deadline - now) / 1000)));
}

export function toggleTimer(timer: Timer, now: number): Timer {
  if (timer.deadline !== null && timer.deadline > now) return { ...timer, left: remaining(timer, now), deadline: null };
  const left = remaining(timer, now) || timer.duration;
  return { ...timer, left, deadline: now + left * 1000 };
}

const namespace = 'ricettario.brace.v1.';
const kitchenLifetime = 30 * 24 * 60 * 60 * 1000;
const timerLifetime = 7 * 24 * 60 * 60 * 1000;
const makeKey = (kind: string, ...identifiers: string[]) => namespace + [kind, ...identifiers.map(encodeURIComponent)].join('/');
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value);
function validTimer(value: unknown): value is Timer {
  if (value === null || typeof value !== 'object') return false;
  const t = value as Partial<Timer>;
  return typeof t.id === 'string' && typeof t.name === 'string' && integer(t.createdAt)
    && integer(t.duration) && t.duration > 0 && integer(t.left) && t.left >= 0 && t.left <= t.duration
    && (t.deadline === null || integer(t.deadline))
    && (t.recipeId === undefined || typeof t.recipeId === 'string') && (t.step === undefined || (integer(t.step) && t.step > 0));
}

export type Snapshot = {
  favorites: string[];
  portions: Map<string, number>;
  molds: Map<string, number>;
  steps: Map<string, number>;
  checked: Set<string>;
  timers: Timer[];
};

function buildSnapshot(entries: Map<string, unknown>): Snapshot {
  const result: Snapshot = { favorites: [], portions: new Map(), molds: new Map(), steps: new Map(), checked: new Set(), timers: [] };
  for (const [key, value] of entries) {
    let parts: string[];
    try { parts = key.slice(namespace.length).split('/').map(decodeURIComponent); } catch { continue; }
    const [kind, id] = parts;
    if (!id) continue;
    const saved = value && typeof value === 'object' && 'savedAt' in value && 'value' in value
      ? value as {savedAt: number; value: unknown} : null;
    const currentValue = saved ? saved.value : value;
    if (kind === 'favorite' && value === true) result.favorites.push(id);
    if (kind === 'portion' && integer(currentValue) && currentValue > 0) result.portions.set(id, currentValue);
    if (kind === 'mold' && integer(currentValue) && currentValue >= 10 && currentValue <= 50) result.molds.set(id, currentValue);
    if (kind === 'step' && integer(currentValue) && currentValue >= 1) result.steps.set(id, currentValue);
    if (kind === 'ingredient' && parts.length === 3 && currentValue === true) result.checked.add(key);
    if (kind === 'timer' && validTimer(value) && value.id === id) result.timers.push(value);
  }
  result.timers.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  return result;
}

export function ingredientKey(recipe: string, ingredient: string) { return makeKey('ingredient', recipe, ingredient); }
export function stepTimerId(recipe: string, step: number) { return `step/${recipe}/${step}`; }

/** Each favorite, checkbox and timer has its own storage key so changes in separate tabs stay independent. */
export class CookbookStore {
  private entries = new Map<string, unknown>();
  private current = buildSnapshot(this.entries);
  private listeners = new Set<() => void>();
  private unsaved = new Set<string>();
  private storage: Storage | undefined;

  constructor(storage?: Storage) {
    this.storage = storage;
    this.reload();
  }
  getSnapshot = () => this.current;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private publish() {
    this.current = buildSnapshot(this.entries);
    this.listeners.forEach(listener => listener());
  }
  reload = () => {
    if (!this.storage) return;
    const entries = new Map<string, unknown>();
    try {
      for (let i = 0; i < this.storage.length; i++) {
        const key = this.storage.key(i);
        if (!key?.startsWith(namespace)) continue;
        try {
          const value: unknown = JSON.parse(this.storage.getItem(key) ?? 'null');
          const kind = key.slice(namespace.length).split('/')[0];
          const saved = value && typeof value === 'object' && 'savedAt' in value ? (value as {savedAt: unknown}).savedAt : null;
          const expiredKitchen = ['portion', 'mold', 'step', 'ingredient'].includes(kind) && (!integer(saved) || Date.now() - saved > kitchenLifetime);
          const expiredTimer = kind === 'timer' && validTimer(value) && Date.now() - value.createdAt > timerLifetime;
          if (expiredKitchen || expiredTimer) { this.storage.removeItem(key); continue; }
          entries.set(key, value);
        } catch { /* Skip one malformed record. */ }
      }
    } catch { return; }
    for (const key of this.unsaved) {
      if (this.entries.has(key)) entries.set(key, this.entries.get(key));
      else entries.delete(key);
    }
    this.entries = entries;
    this.publish();
  };
  onStorage = (event: StorageEvent) => {
    if (event.storageArea === this.storage && (event.key === null || event.key.startsWith(namespace))) this.reload();
  };
  private write(key: string, value: unknown) {
    const kind = key.slice(namespace.length).split('/')[0];
    const stored = value !== null && ['portion', 'mold', 'step', 'ingredient'].includes(kind) ? {value, savedAt: Date.now()} : value;
    if (stored === null) this.entries.delete(key); else this.entries.set(key, stored);
    try {
      if (value === null) this.storage?.removeItem(key);
      else this.storage?.setItem(key, JSON.stringify(stored));
      this.unsaved.delete(key);
    } catch { this.unsaved.add(key); }
    this.publish();
  }
  toggleFavorite = (id: string) => {
    const key = makeKey('favorite', id);
    this.write(key, this.entries.has(key) ? null : true);
  };
  setPortions = (id: string, value: number | null) => {
    if (value === null || (integer(value) && value >= 1)) this.write(makeKey('portion', id), value);
  };
  setMoldDiameter = (id: string, value: number | null) => {
    if (value === null || (integer(value) && value >= 10 && value <= 50)) this.write(makeKey('mold', id), value);
  };
  setStep = (id: string, step: number) => {
    if (!integer(step) || step < 1 || this.current.steps.get(id) === step) return;
    this.write(makeKey('step', id), step);
  };
  setChecked = (recipe: string, ingredient: string, checked: boolean) => this.write(ingredientKey(recipe, ingredient), checked ? true : null);
  addTimer = (duration: number, name: string, now = Date.now(), recipeId?: string, step?: number) => {
    if (!integer(duration) || duration <= 0 || !Number.isSafeInteger(now + duration * 1000)) return;
    const id = recipeId && step ? stepTimerId(recipeId, step) : (crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(36)).join('-'));
    if (this.current.timers.some(t => t.id === id)) return id;
    const timer: Timer = { id, duration, name, createdAt: now, left: duration, deadline: now + duration * 1000, recipeId, step };
    this.write(makeKey('timer', id), timer);
    return id;
  };
  updateTimer = (id: string, action: 'toggle' | 'reset' | 'delete', now = Date.now()) => {
    const timer = this.current.timers.find(t => t.id === id);
    if (!timer) return;
    const key = makeKey('timer', id);
    if (action === 'delete') this.write(key, null);
    else if (action === 'reset') this.write(key, { ...timer, left: timer.duration, deadline: null });
    else this.write(key, toggleTimer(timer, now));
  };
  expire = (now: number) => {
    const ended = this.current.timers.filter(t => t.deadline !== null && t.deadline <= now);
    const notices: Timer[] = [];
    for (const timer of ended) {
      const key = makeKey('timer', timer.id);
      if (this.storage && !this.unsaved.has(key)) {
        // A throttled tab may wake before its queued storage event after another tab paused or deleted the timer.
        try {
          const saved = this.storage.getItem(key);
          const latest: unknown = saved === null ? null : JSON.parse(saved);
          if (!validTimer(latest) || latest.deadline !== timer.deadline) {
            if (validTimer(latest)) {
              this.entries.set(key, latest);
              if (latest.deadline === null && latest.left === 0) notices.push(latest);
            } else this.entries.delete(key);
            this.publish();
            continue;
          }
        } catch { /* Unavailable storage still permits this session's deadline to expire. */ }
      }
      this.write(key, { ...timer, left: 0, deadline: null });
      notices.push(timer);
    }
    return notices;
  };
}
