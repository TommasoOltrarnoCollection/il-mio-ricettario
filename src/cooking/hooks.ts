import { useEffect, useState, useSyncExternalStore } from 'react';
import { CookbookStore } from './state';

function browserStorage() { try { return window.localStorage; } catch { return undefined; } }
export const cookbook = new CookbookStore(browserStorage());

export function useCookbook() {
  const state = useSyncExternalStore(cookbook.subscribe, cookbook.getSnapshot, cookbook.getSnapshot);
  return { ...state, toggleFavorite: cookbook.toggleFavorite };
}

export function useRunningTimers() {
  return useCookbook().timers.filter(timer => timer.deadline !== null).length;
}

export function useClock(active: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const update = () => setNow(Date.now());
    update();
    const interval = window.setInterval(update, 500);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', update);
    };
  }, [active]);
  return now;
}
