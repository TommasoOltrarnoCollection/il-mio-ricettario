import { parsePublicConfig } from './data/config.ts';
import { createRecoveryRequest, pruneExpiredRecoveryRequests, readRecoveryVerifier, recoveryStorageKey } from './password-recovery.ts';
import './styles/brace.css';
import './styles/mcp-consent.css';

class RejectedRequest extends Error {}

function startConsent() {
  const template = document.querySelector<HTMLTemplateElement>('#oauth-consent');
  if (!template || window.top !== window.self) return;
  template.replaceWith(template.content);

  const status = document.querySelector<HTMLElement>('#status')!;
  const login = document.querySelector<HTMLFormElement>('#login')!;
  const consent = document.querySelector<HTMLElement>('#consent')!;
  const approval = document.querySelector<HTMLButtonElement>('#approve')!;
  const denial = document.querySelector<HTMLButtonElement>('#deny')!;
  const title = document.querySelector<HTMLElement>('#auth-title')!;
  const signIn = document.querySelector<HTMLButtonElement>('#sign-in')!;
  const forgot = document.querySelector<HTMLButtonElement>('#forgot-password')!;
  const recover = document.querySelector<HTMLFormElement>('#recover-password')!;
  const recoverEmail = recover.querySelector<HTMLInputElement>('input')!;
  const sendLink = recover.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const back = document.querySelector<HTMLButtonElement>('#back-to-login')!;
  const changePassword = document.querySelector<HTMLFormElement>('#new-password')!;
  const newPassword = changePassword.querySelector<HTMLInputElement>('input[name="password"]')!;
  const savePassword = changePassword.querySelector<HTMLButtonElement>('button')!;

  const config = parsePublicConfig(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY);
  const query = new URLSearchParams(location.search);
  const requestId = query.get('authorization_id');
  const validId = requestId && /^[a-zA-Z0-9_-]{1,160}$/.test(requestId);
  const recoveryCode = query.get('code');
  const recoveryRequest = query.get('recovery_request');
  const recoveryError = query.has('error') || query.has('error_code') || Boolean(location.hash);
  const recoveryReturn = Boolean(recoveryRequest || recoveryError || query.has('code'));
  let token: string | null = null;
  let recoveryToken: string | null = null;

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

  async function json(path: string, method: 'GET' | 'POST' | 'PUT', payload?: object, bearer = token): Promise<unknown> {
    if (!config) throw new Error('Configurazione mancante.');
    const response = await fetch(config.url + path, {
      method,
      headers: {
        apikey: config.key,
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        ...(payload ? { 'Content-Type': 'application/json' } : {}),
      },
      body: payload ? JSON.stringify(payload) : undefined,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      throw new RejectedRequest('Richiesta rifiutata.');
    }
    if (!response.ok) throw new Error('Servizio temporaneamente non disponibile.');
    return response.status === 204 ? null : await response.json();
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

  function show(view: 'login' | 'recover' | 'update' | 'message' | 'consent', heading: string, message: string, focus = false) {
    title.textContent = heading;
    status.textContent = message;
    login.hidden = view !== 'login';
    forgot.hidden = !config || (view !== 'login' && view !== 'message') || Boolean(token || recoveryToken);
    recover.hidden = view !== 'recover';
    changePassword.hidden = view !== 'update';
    consent.hidden = view !== 'consent';
    if (focus) {
      if (view === 'recover') recoverEmail.focus();
      else if (view === 'update') newPassword.focus();
      else if (view === 'consent') approval.focus();
      else title.focus();
    }
  }

  function showEntry(focus = false) {
    if (config && validId && !recoveryReturn) {
      show('login', 'Autorizza il collegamento', 'Accedi con il tuo account del Ricettario per verificare i permessi richiesti.', focus);
    } else {
      show('message', 'Autorizza il collegamento', 'Apri il collegamento da Claude o ChatGPT per accedere.', focus);
    }
  }

  async function openRecoveryLink() {
    // The code and any unexpected token fragment must stay out of subsequent URLs.
    history.replaceState(null, '', location.pathname);
    show('message', 'Scegli una nuova password', 'Verifica del link di recupero.');
    forgot.hidden = true;
    try {
      if (!config || query.has('authorization_id') || recoveryError || !recoveryRequest
          || !recoveryCode || !/^[a-zA-Z0-9_-]{1,160}$/.test(recoveryCode)) {
        throw new Error('Link non valido.');
      }
      const key = recoveryStorageKey(config.url, recoveryRequest);
      const pending = localStorage.getItem(key);
      const verifier = await readRecoveryVerifier(pending, recoveryRequest);
      const session = object(await json('/auth/v1/token?grant_type=pkce', 'POST', {
        auth_code: recoveryCode, code_verifier: verifier,
      }, null));
      if (typeof session.access_token !== 'string' || !session.access_token) throw new Error('Sessione assente.');
      recoveryToken = session.access_token;
      localStorage.removeItem(key);
      show('update', 'Scegli una nuova password', 'Imposta la password del tuo account del Ricettario.', true);
    } catch {
      show('message', 'Recupera la password', 'Apri il link più recente nello stesso browser in cui l’hai richiesto, oppure richiedine uno nuovo.', true);
    }
  }

  if (recoveryReturn) void openRecoveryLink();
  else showEntry();

  forgot.addEventListener('click', () => {
    if (!config || signIn.disabled) return;
    if (!login.hidden) recoverEmail.value = String(new FormData(login).get('email') ?? '');
    login.reset();
    show('recover', 'Recupera la password', 'Indica l’email del Ricettario e apri il link ricevuto in questo browser.', true);
  });
  back.addEventListener('click', () => {
    recover.reset();
    showEntry(true);
  });

  recover.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!config || recover.hidden || sendLink.disabled) return;
    const email = recoverEmail.value.trim();
    sendLink.disabled = back.disabled = true;
    try {
      const pkce = await createRecoveryRequest();
      const key = recoveryStorageKey(config.url, pkce.id);
      pruneExpiredRecoveryRequests(localStorage, config.url);
      localStorage.setItem(key, JSON.stringify(pkce));
      const redirectTo = new URL(location.pathname, location.origin);
      redirectTo.searchParams.set('recovery_request', pkce.id);
      // Keep the response the same for an unknown account and a rejected delivery.
      try {
        await json(`/auth/v1/recover?${new URLSearchParams({ redirect_to: redirectTo.href })}`, 'POST', {
          email, code_challenge: pkce.challenge, code_challenge_method: 's256',
        }, null);
      } catch (error) {
        // A network interruption can happen after Supabase has accepted the email.
        if (error instanceof RejectedRequest) localStorage.removeItem(key);
      }
      status.textContent = 'Se l’indirizzo è abilitato, riceverai un link di recupero. Apri l’email più recente in questo browser.';
    } catch {
      status.textContent = 'Il recupero richiede un browser che consenta di conservare la richiesta in questa sessione.';
    } finally {
      sendLink.disabled = back.disabled = false;
    }
  });

  changePassword.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!recoveryToken || changePassword.hidden || savePassword.disabled) return;
    const form = new FormData(changePassword);
    const password = form.get('password');
    if (typeof password !== 'string' || password !== form.get('confirmation')) {
      status.textContent = 'Le due password devono coincidere.';
      changePassword.querySelector<HTMLInputElement>('input[name="confirmation"]')?.focus();
      return;
    }
    const session = recoveryToken;
    changePassword.reset();
    savePassword.disabled = true;
    try {
      await json('/auth/v1/user', 'PUT', { password }, session);
      recoveryToken = null;
      show('message', 'Password aggiornata', 'Torna a Claude o ChatGPT e riapri il collegamento per accedere con la nuova password.', true);
      forgot.hidden = true;
      void json('/auth/v1/logout?scope=local', 'POST', undefined, session).catch(() => {});
    } catch {
      status.textContent = 'Salvataggio non riuscito. Verifica i requisiti della password o richiedi un nuovo link.';
      newPassword.focus();
    } finally {
      savePassword.disabled = false;
    }
  });

  login.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!config || !validId || login.hidden || signIn.disabled) return;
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
      show('consent', 'Autorizza il collegamento', 'Verifica i permessi prima di autorizzare il collegamento.', true);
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
