import { useEffect, useRef, useState } from 'react';
import type { Language } from '../data';
import './pwa.css';

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{outcome: 'accepted' | 'dismissed'}>;
}

export function OfflineTools({lang, collectionReady}: {lang: Language; collectionReady: boolean}) {
  const it = lang === 'it';
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [status, setStatus] = useState<'preparing' | 'ready' | 'unavailable'>('preparing');
  const [installed, setInstalled] = useState(() => matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & {standalone?: boolean}).standalone === true);
  const [update, setUpdate] = useState(false);
  const isAppleTouch = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  useEffect(() => {
    let live = true;
    const listeners = new AbortController();
    const onInstall = (event: Event) => { event.preventDefault(); setPrompt(event as InstallPrompt); };
    const installedHandler = () => { setInstalled(true); setPrompt(null); };
    window.addEventListener('beforeinstallprompt', onInstall);
    window.addEventListener('appinstalled', installedHandler);
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      const url = new URL(`${import.meta.env.BASE_URL}sw.js`, document.baseURI);
      navigator.serviceWorker.register(url, {updateViaCache: 'none'}).then(async registration => {
        if (!live) return;
        const watchInstallation = () => {
          const worker = registration.installing;
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'redundant' && !registration.active) setStatus('unavailable');
            if (worker.state === 'installed' && registration.active) setUpdate(true);
          }, {signal: listeners.signal});
        };
        watchInstallation();
        registration.addEventListener('updatefound', watchInstallation, {signal: listeners.signal});
        if (registration.waiting) setUpdate(true);
        await navigator.serviceWorker.ready;
        if (live) setStatus('ready');
      }).catch(() => { if (live) setStatus('unavailable'); });
    } else setStatus('unavailable');
    return () => {
      live = false;
      listeners.abort();
      window.removeEventListener('beforeinstallprompt', onInstall);
      window.removeEventListener('appinstalled', installedHandler);
    };
  }, []);
  const offlineStatus = status === 'ready' && collectionReady ? (it ? 'Pronto per l’uso offline' : 'Ready for offline use') : status === 'preparing' ? (it ? 'Preparazione offline in corso' : 'Preparing offline access') : (it ? 'Accesso offline non disponibile in questa sessione' : 'Offline access is unavailable in this session');
  async function askToInstall() {
    if (!prompt) return;
    setPrompt(null);
    try { await prompt.prompt(); await prompt.userChoice; } catch { /* Keep platform instructions available after dismissal. */ }
  }
  return <div className="pwa-tools">
    <button type="button" className="pwa-open" ref={trigger} aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>{it ? 'App e uso offline' : 'App and offline use'}</button>
    <dialog className="install-dialog" ref={dialog} aria-labelledby="install-title" onClose={() => trigger.current?.focus()}>
      <h2 id="install-title">{it ? 'Il ricettario sul dispositivo' : 'The recipe book on your device'}</h2>
      <h3>{it ? 'Consultazione offline' : 'Offline reading'}</h3><p role="status">{offlineStatus}</p>
      <p>{it ? 'Per consultare le ricette senza connessione, apri la raccolta online almeno una volta su questo dispositivo.' : 'To read recipes without a connection, open the collection online at least once on this device.'}</p>
      {update && <p>{it ? 'È disponibile un aggiornamento. Chiudi le finestre del ricettario e riaprilo.' : 'An update is available. Close the recipe book windows and reopen it.'}</p>}
      <h3>{it ? 'Installazione' : 'Installation'}</h3>
      {installed ? <p>{it ? 'L’app è installata su questo dispositivo.' : 'The app is installed on this device.'}</p> : prompt ? <button className="action primary" onClick={askToInstall}>{it ? 'Installa il ricettario' : 'Install the recipe book'}</button> : <p>{isAppleTouch ? (it ? 'In Safari, apri il menu Condividi e scegli “Aggiungi alla schermata Home”.' : 'In Safari, open the Share menu and choose “Add to Home Screen”.') : (it ? 'Nel menu del browser, cerca il comando per installare il sito come app, se disponibile.' : 'Open the browser menu and look for the option to install this site as an app, if available.')}</p>}
      <button className="action secondary" onClick={() => dialog.current?.close()}>{it ? 'Chiudi' : 'Close'}</button>
    </dialog>
  </div>;
}
