import './mcp-photo-upload.css';
import { parsePublicConfig } from './data/config.ts';

function start() {
  const template = document.querySelector<HTMLTemplateElement>('#photo-upload');
  if (!template || window.top !== window.self) return;
  const ticket = new URLSearchParams(location.hash.slice(1)).get('ticket') ?? '';
  history.replaceState(null, '', location.pathname);
  template.replaceWith(template.content);

  const status = document.querySelector<HTMLElement>('#upload-status')!;
  const login = document.querySelector<HTMLFormElement>('#photo-login')!;
  const select = document.querySelector<HTMLFormElement>('#photo-select')!;
  const recipe = document.querySelector<HTMLElement>('#recipe-title')!;
  const loginButton = login.querySelector('button')!;
  const uploadButton = select.querySelector('button')!;
  const photo = select.querySelector<HTMLInputElement>('input[type=file]')!;
  const config = parsePublicConfig(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY);
  if (!config || !/^[A-Za-z0-9_-]{80,400}$/.test(ticket)) {
    status.textContent = 'Apri un link di caricamento valido dalla chat con Antonino.';
    return;
  }
  const origin = config.url;
  const publishableKey = config.key;
  const route = origin + '/functions/v1/antonino/photo-upload';
  const fetchSettings = {cache:'no-store', credentials:'omit', redirect:'error', referrerPolicy:'no-referrer'} as const;
  let token = '';

  function request(method: 'GET' | 'POST', body?: Blob) {
    return fetch(route, {...fetchSettings, method, body, headers:{
      Authorization: 'Bearer ' + token, 'X-Antonino-Upload': ticket,
      ...(body && {'Content-Type':'image/webp'}),
    }});
  }

  async function finish() {
    const session = token;
    token = '';
    select.reset();
    select.hidden = true;
    status.textContent = 'Foto caricata. Torna nella chat e scrivi «Ho caricato la foto».';
    await fetch(origin + '/auth/v1/logout?scope=local', {...fetchSettings, method:'POST', headers:{
      apikey: publishableKey, Authorization: 'Bearer ' + session,
    }}).catch(() => undefined);
  }

  status.textContent = 'Accedi con l’account del Ricettario usato da Antonino.';
  login.hidden = false;
  login.addEventListener('submit', async event => {
    event.preventDefault();
    if (loginButton.disabled) return;
    const form = new FormData(login);
    login.reset();
    loginButton.disabled = true;
    try {
      const response = await fetch(origin + '/auth/v1/token?grant_type=password', {
        ...fetchSettings, method:'POST', headers:{apikey:publishableKey, 'Content-Type':'application/json'},
        body: JSON.stringify({email: form.get('email'), password: form.get('password')}),
      });
      const session = response.ok ? await response.json() : null;
      if (typeof session?.access_token !== 'string') {
        status.textContent = 'Accesso non riuscito. Controlla email e password.';
        return;
      }
      token = session.access_token;
      const verified = await request('GET');
      if (!verified.ok) {
        status.textContent = verified.status === 403
          ? 'Link scaduto o associato a un altro account. Riapri la chat per chiedere un nuovo link.'
          : 'Verifica del link non disponibile. Riprova tra poco.';
        token = '';
        return;
      }
      const result = await verified.json();
      login.hidden = true;
      if (result.uploaded) {
        await finish();
        return;
      }
      recipe.textContent = result.recipe;
      status.textContent = 'Scegli una foto. Verrà ridimensionata e convertita sul dispositivo.';
      select.hidden = false;
      photo.focus();
    } catch {
      token = '';
      status.textContent = 'Connessione non riuscita. Riprova.';
    } finally {
      loginButton.disabled = false;
    }
  });

  select.addEventListener('submit', async event => {
    event.preventDefault();
    const file = photo.files?.[0];
    if (!file || !token || uploadButton.disabled) return;
    uploadButton.disabled = true;
    status.textContent = 'Ottimizzazione della foto in corso…';
    try {
      const { optimizedPhoto } = await import('./photo-webp.ts');
      const body = await optimizedPhoto(file);
      status.textContent = 'Caricamento in corso…';
      const response = await request('POST', body);
      if (response.ok || response.status === 409) {
        await finish();
      } else if (response.status === 403) {
        token = '';
        select.hidden = true;
        status.textContent = 'Il link è scaduto. Chiedi ad Antonino un nuovo link.';
      } else if (response.status === 401) {
        token = '';
        login.hidden = false;
        select.hidden = true;
        status.textContent = 'La sessione è scaduta. Accedi di nuovo.';
      } else {
        status.textContent = 'Il caricamento non è riuscito. Riprova o scegli un’altra foto.';
      }
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Caricamento non riuscito. Riprova.';
    } finally {
      uploadButton.disabled = false;
    }
  });
}

start();
