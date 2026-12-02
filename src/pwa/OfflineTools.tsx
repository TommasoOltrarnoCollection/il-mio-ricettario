import { useEffect, useRef, useState } from 'react';
import type { Catalog, Language } from '../data';
import { offlineChoiceKey, offlineSelected, removeOfflineCopy, syncStoragePhotos } from '../data/catalog';
import { cachedPhoto, readCompletePhoto } from '../data/photoDownload';
import { approvedPhotoPaths } from '../data/approvedPhotos';
import { cookbook } from '../cooking/hooks';
import './pwa.css';

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{outcome: 'accepted' | 'dismissed'}>;
}

const demoPhotoPaths = ['bread', 'bread-thumb', 'pasta', 'pasta-thumb', 'dessert', 'dessert-thumb']
  .map(name => `assets/${name}.webp`);

async function cacheStaticPhotos(cacheName: string, paths: readonly string[], signal: AbortSignal) {
  const cache = await caches.open(cacheName);
  const allowed = new Set(paths.map(path => new URL(`${import.meta.env.BASE_URL}${path}`, location.href).href));
  for (const request of await cache.keys()) {
    if (signal.aborted) return false;
    if (!allowed.has(request.url)) await cache.delete(request);
  }

  const pending = [...allowed];
  let next = 0;
  let complete = true;
  await Promise.all(Array.from({length: Math.min(4, pending.length)}, async () => {
    while (next < pending.length && !signal.aborted && offlineSelected()) {
      const url = pending[next++];
      try {
        if (await cachedPhoto(cache, url, true)) continue;
        const response = await fetch(url, {cache:'reload', signal});
        const photo = await readCompletePhoto(response, true);
        if (!signal.aborted && offlineSelected()) await cache.put(url, new Response(photo, {
          headers:{'content-type':photo.type},
        }));
      } catch {
        complete = false;
      }
    }
  }));
  return complete && next === pending.length && !signal.aborted && offlineSelected();
}

async function prepareStaticPhotos(signal: AbortSignal) {
  if (!('caches' in window) || !offlineSelected()) return false;
  const approved = cacheStaticPhotos('ricettario.approved-photos.v1', approvedPhotoPaths, signal);
  if (import.meta.env.VITE_SUPABASE_URL) return approved;
  const demo = cacheStaticPhotos('ricettario.demo-photos.v1', demoPhotoPaths, signal);
  const results = await Promise.all([approved, demo]);
  return results.every(Boolean);
}

export function OfflineTools({lang, catalog, onCatalogChange}: {lang: Language; catalog: Catalog | null; onCatalogChange: () => void}) {
  const it = lang === 'it';
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [status, setStatus] = useState<'preparing' | 'ready' | 'unavailable'>('preparing');
  const [installed, setInstalled] = useState(() => matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & {standalone?: boolean}).standalone === true);
  const [update, setUpdate] = useState(false);
  const [selected, setSelected] = useState(offlineSelected);
  const [notice, setNotice] = useState('');
  const [photoResult, setPhotoResult] = useState<{catalog: Catalog; ready: boolean} | null>(null);
  const photosReady = photoResult?.catalog === catalog ? photoResult?.ready ?? null : null;
  const photoSync = useRef<AbortController | null>(null);
  const isAppleTouch = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  useEffect(() => {
    if (!selected || !catalog?.offlineAvailable) return;
    const controller = new AbortController();
    photoSync.current = controller;
    const {signal} = controller;
    void Promise.allSettled([
      prepareStaticPhotos(signal),
      syncStoragePhotos(catalog.recipes, signal),
    ]).then(results => {
      if (!signal.aborted) setPhotoResult({catalog, ready:results.every(result =>
        result.status === 'fulfilled' && result.value)});
    });
    return () => controller.abort();
  }, [selected, catalog]);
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
  let offlineStatus = it ? 'Catalogo offline non attivo' : 'Offline catalogue is not enabled';
  if (status === 'preparing') offlineStatus = it ? 'Preparazione dell’app in corso' : 'Preparing the app';
  if (status === 'ready' && catalog?.offlineAvailable && selected) {
    if (photosReady === null) offlineStatus = it ? 'Scaricamento delle foto in corso' : 'Downloading photos';
    else if (photosReady) offlineStatus = it ? 'Catalogo disponibile offline' : 'Catalogue available offline';
    else offlineStatus = it ? 'Catalogo offline con alcune foto mancanti' : 'Offline catalogue with some photos missing';
  }

  async function toggleOffline() {
    setPhotoResult(null);
    if (selected) {
      photoSync.current?.abort();
      setSelected(false);
      await removeOfflineCopy();
      try {
        await Promise.all([caches.delete('ricettario.demo-photos.v1'), caches.delete('ricettario.approved-photos.v1')]);
      } catch { /* Optional. */ }
      setNotice(it ? 'Copia del catalogo eliminata.' : 'Catalogue copy removed.'); onCatalogChange();
    } else {
      try {
        localStorage.setItem(offlineChoiceKey, 'enabled'); setSelected(true);
        setNotice(it ? 'Scaricamento del catalogo in corso.' : 'Downloading catalogue.');
        window.dispatchEvent(new Event('ricettario:offline-enabled'));
        onCatalogChange();
      } catch { setNotice(it ? 'Memoria del dispositivo non disponibile.' : 'Device storage is unavailable.'); }
    }
  }
  async function clearLocal() {
    photoSync.current?.abort();
    setPhotoResult(null);
    try { for (const key of Object.keys(localStorage)) if (key.startsWith('ricettario.')) localStorage.removeItem(key); } catch { /* Browser storage may be blocked. */ }
    try { const registration = await navigator.serviceWorker?.getRegistration(new URL(import.meta.env.BASE_URL, location.href).href); await registration?.unregister(); } catch { /* Registration may be unavailable. */ }
    try { for (const key of await caches.keys()) if (key.startsWith(`brace:${new URL(import.meta.env.BASE_URL, location.href).href}:`) || key === 'ricettario.public-photos.v1' || key === 'ricettario.demo-photos.v1' || key === 'ricettario.approved-photos.v1') await caches.delete(key); } catch { /* Cache Storage may be blocked. */ }
    cookbook.reload(); setSelected(false); setStatus('unavailable'); setNotice(it ? 'Dati locali cancellati. Ricarica la pagina per ripristinare i file essenziali dell’app.' : 'Local data cleared. Reload to restore essential app files.'); onCatalogChange();
  }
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
      <p>{it ? 'La copia delle ricette su questo dispositivo è facoltativa. Puoi attivarla e rimuoverla qui.' : 'Saving recipes on this device is optional. Enable and remove the copy here.'}</p>
      {status === 'ready' && selected && photosReady === false && <button type="button" className="action secondary"
        onClick={() => {setPhotoResult(null); onCatalogChange();}}>{it ? 'Riprova a scaricare le foto' : 'Retry downloading photos'}</button>}
      <button type="button" className="action secondary" onClick={toggleOffline}>{selected ? (it ? 'Rimuovi catalogo offline' : 'Remove offline catalogue') : (it ? 'Rendi disponibile offline' : 'Make available offline')}</button>
      <h3>{it ? 'Dati del dispositivo' : 'Device data'}</h3>
      <p>{it ? 'Elimina lingua, preferiti, timer, stato cucina, copia del catalogo e cache dell’app.' : 'Delete language, favourites, timers, kitchen state, catalogue copy and app cache.'}</p>
      <button type="button" className="action secondary" onClick={clearLocal}>{it ? 'Cancella i dati locali' : 'Clear local data'}</button>
      <p role="status">{notice}</p>
      <p><a href="#privacy" onClick={() => dialog.current?.close()}>{it ? 'Privacy e cookie' : 'Privacy and cookies'}</a></p>
      {update && <p>{it ? 'È disponibile un aggiornamento. Chiudi le finestre del ricettario e riaprilo.' : 'An update is available. Close the recipe book windows and reopen it.'}</p>}
      <h3>{it ? 'Installazione' : 'Installation'}</h3>
      {installed ? <p>{it ? 'L’app è installata su questo dispositivo.' : 'The app is installed on this device.'}</p> : prompt ? <button className="action primary" onClick={askToInstall}>{it ? 'Installa il ricettario' : 'Install the recipe book'}</button> : <p>{isAppleTouch ? (it ? 'In Safari, apri il menu Condividi e scegli “Aggiungi alla schermata Home”.' : 'In Safari, open the Share menu and choose “Add to Home Screen”.') : (it ? 'Nel menu del browser, cerca il comando per installare il sito come app, se disponibile.' : 'Open the browser menu and look for the option to install this site as an app, if available.')}</p>}
      <button className="action secondary" onClick={() => dialog.current?.close()}>{it ? 'Chiudi' : 'Close'}</button>
    </dialog>
  </div>;
}
