import { useEffect, useState } from 'react';
import type { Language } from '../data';
import { tr } from './RecipeDetail';

type LockState = 'requesting' | 'held' | 'released' | 'denied' | 'off';

export function ScreenAwake({lang}: {lang: Language}) {
  const available = typeof navigator.wakeLock?.request === 'function';
  const [enabled, setEnabled] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<LockState>('requesting');

  useEffect(() => {
    if (!available || !enabled) return;
    let mounted = true;
    let pending = false;
    let lock: WakeLockSentinel | undefined;
    async function acquire() {
      if (document.visibilityState !== 'visible' || pending || (lock && !lock.released)) return;
      pending = true;
      setState('requesting');
      try {
        const acquired = await navigator.wakeLock.request('screen');
        if (!mounted) {
          await acquired.release();
          return;
        }
        lock = acquired;
        setState(acquired.released ? 'released' : 'held');
        acquired.addEventListener('release', () => {
          if (mounted && lock === acquired) setState('released');
        }, {once: true});
      } catch {
        if (mounted) setState('denied');
      } finally {
        pending = false;
      }
    }
    void acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      mounted = false;
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release().catch(() => {});
    };
  }, [available, enabled, attempt]);

  const it = lang === 'it';
  if (!available) return <p className="screen-support">{tr(lang,
    'Per tenere acceso lo schermo, regola il blocco automatico del dispositivo.',
    'To keep the screen on, adjust your device’s auto-lock setting.')}</p>;
  const labels = {
    held: it ? 'Attivo' : 'On',
    requesting: it ? 'Attivazione…' : 'Turning on…',
    released: it ? 'Sospeso dal dispositivo. Tocca per riattivare.' : 'Paused by your device. Tap to resume.',
    denied: it ? 'Blocco automatico attivo. Tocca per riprovare.' : 'Auto-lock is on. Tap to retry.',
    off: it ? 'Disattivato' : 'Off',
  };
  function toggle() {
    if (state === 'held') {
      setEnabled(false);
      setState('off');
    } else {
      setState('requesting');
      setEnabled(true);
      setAttempt(n => n + 1);
    }
  }
  return <div className="screen-control">
    <button className="action secondary" aria-pressed={state === 'held'} aria-describedby="screen-state"
      disabled={state === 'requesting'} onClick={toggle}>
      {tr(lang, 'Mantieni lo schermo acceso', 'Keep screen on')}
    </button>
    <span id="screen-state" role="status">{labels[state]}</span>
  </div>;
}
