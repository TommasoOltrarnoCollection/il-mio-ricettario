const verifierFormat = /^[A-Za-z0-9_-]{43}$/;
const requestIdFormat = /^[A-Za-z0-9_-]{22}$/;

const storagePrefix = (projectUrl: string) => `ricettario:password-recovery:${projectUrl}:`;
export const recoveryStorageKey = (projectUrl: string, id: string) => `${storagePrefix(projectUrl)}${id}`;

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function challengeFor(verifier: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(hash));
}

export async function createRecoveryRequest() {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  return {
    id: base64url(crypto.getRandomValues(new Uint8Array(16))),
    verifier,
    challenge: await challengeFor(verifier),
    expires: Date.now() + 60 * 60 * 1000,
  };
}

export function pruneExpiredRecoveryRequests(storage: Storage, projectUrl: string) {
  const prefix = storagePrefix(projectUrl);
  for (let index = storage.length - 1; index >= 0; index--) {
    const key = storage.key(index);
    if (!key?.startsWith(prefix)) continue;
    try {
      const request = JSON.parse(storage.getItem(key) ?? 'null') as { expires?: number } | null;
      if (typeof request?.expires === 'number' && request.expires > Date.now()) continue;
    } catch { /* Discard malformed records. */ }
    storage.removeItem(key);
  }
}

export async function readRecoveryVerifier(pending: string | null, id: string | null) {
  if (!id || !requestIdFormat.test(id)) throw new Error('Link di recupero non valido.');
  const record = JSON.parse(pending ?? 'null') as {
    id?: unknown; verifier?: unknown; challenge?: unknown; expires?: unknown;
  } | null;
  if (record?.id !== id || typeof record.verifier !== 'string' || !verifierFormat.test(record.verifier)
      || typeof record.expires !== 'number' || record.expires <= Date.now()
      || record.challenge !== await challengeFor(record.verifier)) {
    throw new Error('Richiesta di recupero assente o scaduta.');
  }
  return record.verifier;
}
