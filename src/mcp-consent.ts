import { parsePublicConfig } from './data/config.ts';

function startConsent() {
  const template = document.querySelector<HTMLTemplateElement>('#oauth-consent');
  if (!template || window.top !== window.self) return;
  template.replaceWith(template.content);

  const status = document.querySelector<HTMLElement>('#status')!;
  const login = document.querySelector<HTMLFormElement>('#login')!;
  const consent = document.querySelector<HTMLElement>('#consent')!;
  const approval = document.querySelector<HTMLButtonElement>('#approve')!;
  const denial = document.querySelector<HTMLButtonElement>('#deny')!;
  const signIn = login.querySelector<HTMLButtonElement>('button')!;

  const config = parsePublicConfig(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY);
  const requestId = new URLSearchParams(location.search).get('authorization_id');
  const validId = requestId && /^[a-zA-Z0-9_-]{1,160}$/.test(requestId);
  let token: string | null = null;

  const connectors = {
    antonino: [
      'Antonino MCP',
      'La chat potrà leggere il Ricettario, usare i tuoi permessi editoriali e gestire le liste Bring autorizzate.',
    ],
    'ricettario-mcp': [
      'Ricettario MCP',
      'Claude potrà leggere ricette e preferiti e usare i permessi editoriali del tuo account per modificare e pubblicare ricette.',
    ],
    'bring-connect': [
      'Bring Connect',
      'Claude potrà leggere e modificare gli ingredienti nelle liste Bring autorizzate per questo collegamento.',
    ],
  } as const;

  async function json(path: string, method: 'GET' | 'POST', payload?: object): Promise<unknown> {
    if (!config) throw new Error('Configurazione mancante.');
    const response = await fetch(config.url + path, {
      method,
      headers: {
        apikey: config.key,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(payload ? { 'Content-Type': 'application/json' } : {}),
      },
      body: payload ? JSON.stringify(payload) : undefined,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    if (!response.ok) throw new Error('Richiesta rifiutata.');
    return await response.json();
  }

  function object(input: unknown): Record<string, unknown> {
    return typeof input === 'object' && input !== null ? input as Record<string, unknown> : {};
  }

  function callback(input: unknown): URL {
    if (typeof input !== 'string') throw new Error('Indirizzo di ritorno assente.');
    const url = new URL(input);
    const claude = url.origin === 'https://claude.ai' && url.pathname === '/api/mcp/auth_callback';
    const chatgpt = url.origin === 'https://chatgpt.com' &&
      (url.pathname === '/connector_platform_oauth_redirect' || /^\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(url.pathname));
    if ((!claude && !chatgpt) || url.username || url.password || url.hash) {
      throw new Error('Indirizzo di ritorno non valido.');
    }
    return url;
  }

  let approvedCallback: URL | null = null;
  function redirect(input: unknown) {
    const target = callback(input);
    if (approvedCallback && (target.origin !== approvedCallback.origin || target.pathname !== approvedCallback.pathname)) {
      throw new Error('Indirizzo di ritorno diverso da quello autorizzato.');
    }
    token = null;
    location.assign(target);
  }

  const path = `/auth/v1/oauth/authorizations/${requestId}`;

  if (config && validId) {
    status.textContent = 'Accedi con il tuo account del Ricettario per verificare i permessi richiesti.';
    login.hidden = false;
  } else {
    status.textContent = 'Richiesta di collegamento assente o non disponibile.';
  }

  login.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!config || !validId || signIn.disabled) return;
    const form = new FormData(login);
    login.reset();
    signIn.disabled = true;
    try {
      const session = object(await json('/auth/v1/token?grant_type=password', 'POST', {
        email: form.get('email'), password: form.get('password'),
      }));
      if (typeof session.access_token !== 'string' || !object(session.user).email_confirmed_at) throw new Error('Sessione assente.');
      token = session.access_token;
      const grants = object(await json('/rest/v1/rpc/mcp_consent_clients', 'POST', {}));
      if (!Object.values(grants).some((value) => typeof value === 'string' && Object.hasOwn(connectors, value))) {
        throw new Error('Utente senza permessi.');
      }

      const details = object(await json(path, 'GET'));
      if (details.redirect_url) {
        redirect(details.redirect_url);
        return;
      }
      const clientId = object(details.client).id;
      const connector = typeof clientId === 'string' ? grants[clientId] : undefined;
      if (typeof connector !== 'string' || !Object.hasOwn(connectors, connector)) {
        throw new Error('Richiesta non autorizzata.');
      }
      approvedCallback = callback(details.redirect_uri);
      if (connector !== 'antonino' && approvedCallback.hostname !== 'claude.ai') {
        throw new Error('Richiesta non autorizzata per questo connettore.');
      }
      const [name, permissions] = connectors[connector as keyof typeof connectors];
      document.querySelector<HTMLElement>('#connector')!.textContent = name;
      document.querySelector<HTMLElement>('#permissions')!.textContent = permissions;
      status.textContent = 'Verifica i permessi prima di autorizzare il collegamento.';
      login.hidden = true;
      consent.hidden = false;
      approval.focus();
    } catch {
      token = null;
      status.textContent = 'Accesso non riuscito. Verifica le credenziali e riapri la richiesta dalla chat se è scaduta.';
    } finally {
      signIn.disabled = false;
    }
  });

  async function decide(action: 'approve' | 'deny') {
    if (!token || consent.hidden || approval.disabled) return;
    approval.disabled = denial.disabled = true;
    try {
      redirect(object(await json(`${path}/consent`, 'POST', { action })).redirect_url);
    } catch {
      status.textContent = 'Impossibile completare il collegamento. Riapri la richiesta dalla chat.';
    } finally {
      approval.disabled = denial.disabled = false;
    }
  }

  approval.addEventListener('click', () => void decide('approve'));
  denial.addEventListener('click', () => void decide('deny'));
}

startConsent();
