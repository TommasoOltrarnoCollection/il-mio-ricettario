const verifierFormat = /^[A-Za-z0-9_-]{43}$/;

export const recoveryStorageKey = (projectUrl: string) => `ricettario:password-recovery:${projectUrl}`;

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function generateRecoveryChallenge() {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(new Uint8Array(hash)) };
}

export function readRecoveryVerifier(storage: Storage, key: string): string {
  const record = JSON.parse(storage.getItem(key) ?? 'null') as { verifier?: unknown; expires?: unknown } | null;
  if (typeof record?.verifier !== 'string' || !verifierFormat.test(record.verifier)
      || typeof record.expires !== 'number' || record.expires <= Date.now()) {
    storage.removeItem(key);
    throw new Error('Richiesta di recupero assente o scaduta.');
  }
  return record.verifier;
}
