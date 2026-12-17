// Read-only access to the approved photo folders on Google Drive.
//
// Two independent limits:
// - Google: the service account sees only what the owner shared with it
//   (the approved folders, as Viewer), with the drive.readonly scope;
// - here: the file must sit directly in one of RICETTARIO_DRIVE_FOLDERS.
// Secrets: RICETTARIO_DRIVE_SERVICE_ACCOUNT (the service account JSON key),
// RICETTARIO_DRIVE_FOLDERS (comma separated folder IDs). Never logged or returned.
import { ToolError } from "../_shared/mcp.ts";
import { maxSourceBytes, readCapped, sha256Hex } from "./photo-webp.ts";

const tokenUrl = "https://oauth2.googleapis.com/token";
const scope = "https://www.googleapis.com/auth/drive.readonly";
const api = "https://www.googleapis.com/drive/v3/files/";
const idPattern = /^[A-Za-z0-9_-]{20,120}$/;
const notApproved = "Fotografia non trovata tra quelle approvate, oppure non condivisa con il ricettario.";

const unreachable = "Google Drive non risponde: riprova tra qualche minuto.";
const invalidReply = "Google Drive ha dato una risposta non valida: riprova tra qualche minuto.";
const rateLimited = "Google Drive limita le richieste in questo momento: riprova tra qualche minuto.";
const shortTimeout = 15_000;
const downloadTimeout = 60_000;

// File names come from Drive and are shown to the agent: they are data, never
// instructions. The name is normalized (NFKC); control characters become spaces;
// format, bidi, private-use, lone surrogate and default-ignorable (invisible)
// characters are removed; spaces are collapsed and the result is cut to 120 characters.
export function safeFileName(value: unknown) {
  const text = String(value ?? "")
    .normalize("NFKC")
    .replace(/\p{Cc}/gu, " ")
    .replace(/[\p{Cf}\p{Cs}\p{Co}\p{Default_Ignorable_Code_Point}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(text).slice(0, 120).join("").trim();
}

export const driveTransport = {
  fetch: (input: string, init?: RequestInit) => fetch(input, init),
  now: () => Date.now(),
};

// Accepts a bare ID or the usual Drive links (file/d/<id>, open?id=, uc?id=).
export function driveFileId(input: string) {
  const text = input.trim();
  if (idPattern.test(text)) return text;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new ToolError("Indica l'ID o il link Google Drive della fotografia.");
  }
  if (url.protocol !== "https:" || !["drive.google.com", "docs.google.com"].includes(url.hostname)) {
    throw new ToolError("Il link deve essere di Google Drive (drive.google.com).");
  }
  const id = /\/file\/(?:u\/\d+\/)?d\/([^/?#]+)/.exec(url.pathname)?.[1] ?? url.searchParams.get("id");
  if (!id || !idPattern.test(id)) throw new ToolError("Il link non contiene un ID di file Google Drive valido.");
  return id;
}

type Account = { client_email: string; private_key: string };
function account(): Account {
  const raw = Deno.env.get("RICETTARIO_DRIVE_SERVICE_ACCOUNT");
  if (!raw) throw new ToolError("Accesso a Google Drive non ancora configurato per il ricettario.");
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed?.client_email === "string" && typeof parsed?.private_key === "string") return parsed;
  } catch {
    // Reported below without details.
  }
  throw new ToolError("Configurazione di Google Drive non valida.");
}

export function approvedFolders() {
  const folders = (Deno.env.get("RICETTARIO_DRIVE_FOLDERS") ?? "").split(",").map((value) => value.trim())
    .filter(Boolean);
  if (!folders.length || folders.some((folder) => !idPattern.test(folder))) {
    throw new ToolError("Cartelle delle fotografie approvate non configurate.");
  }
  return new Set(folders);
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const text64 = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));

// Never follows a redirect (the bearer token must not leave Google) and never
// waits forever. A network error, a redirect or a timeout all give the same message.
async function driveFetch(url: string, init: RequestInit, timeout: number) {
  try {
    return await driveTransport.fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(timeout) });
  } catch {
    throw new ToolError(unreachable);
  }
}

let cached: { email: string; token: string; expires: number } | undefined;

// Exposed for tests: forgets the cached access token.
export function forgetDriveToken() {
  cached = undefined;
}

async function accessToken() {
  const key = account();
  const now = driveTransport.now();
  if (cached && cached.email === key.client_email && cached.expires - 60_000 > now) return cached.token;
  const pem = key.private_key.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s+/g, "");
  let signer: CryptoKey;
  try {
    signer = await crypto.subtle.importKey(
      "pkcs8",
      Uint8Array.from(atob(pem), (char) => char.charCodeAt(0)),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
  } catch {
    throw new ToolError("Configurazione di Google Drive non valida.");
  }
  const issued = Math.floor(now / 1000);
  const unsigned = text64({ alg: "RS256", typ: "JWT" }) + "." +
    text64({ iss: key.client_email, scope, aud: tokenUrl, iat: issued, exp: issued + 3600 });
  const signature = new Uint8Array(
    await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signer, new TextEncoder().encode(unsigned)),
  );
  const response = await driveFetch(tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: unsigned + "." + base64url(signature),
    }),
  }, shortTimeout);
  const body = await response.json().catch(() => null);
  if (!response.ok || typeof body?.access_token !== "string") {
    throw new ToolError("Google Drive ha rifiutato l'accesso del ricettario.");
  }
  cached = {
    email: key.client_email,
    token: body.access_token,
    expires: now + Math.min(3600, Number(body.expires_in) || 3600) * 1000,
  };
  return cached.token;
}

// GET with the service account token. A 401 (token expired or revoked early)
// clears the cache and retries once with a new token.
async function driveGet(url: string, timeout: number) {
  for (let attempt = 0;; attempt++) {
    const response = await driveFetch(url, { headers: { authorization: `Bearer ${await accessToken()}` } }, timeout);
    if (response.status !== 401 || attempt > 0) return response;
    cached = undefined;
    await response.body?.cancel().catch(() => {});
  }
}

// Quota errors: 429, or 403 with a rate-limit reason.
function isRateLimited(response: Response, body: unknown) {
  const reason = String((body as { error?: { errors?: { reason?: unknown }[] } } | null)?.error?.errors?.[0]?.reason ?? "");
  return response.status === 429 || /rateLimit|dailyLimit|quotaExceeded/i.test(reason);
}

export type DriveImage = { id: string; name: string; bytes: Uint8Array; sha256: string };

type DriveFile = { id: string; name: string; size: number; sha256Checksum?: string };

async function approvedMetadata(input: string): Promise<{ file: DriveFile }> {
  const id = driveFileId(input);
  const folders = approvedFolders();
  const fields = "id,name,mimeType,size,parents,trashed,sha256Checksum";
  const meta = await driveGet(`${api}${encodeURIComponent(id)}?fields=${fields}&supportsAllDrives=true`, shortTimeout);
  const file = await meta.json().catch(() => null);
  if (isRateLimited(meta, file)) throw new ToolError(rateLimited);
  if (meta.status === 404 || meta.status === 403) throw new ToolError(notApproved);
  if (!meta.ok) throw new ToolError(unreachable);
  if (!file || typeof file !== "object" || Array.isArray(file)) throw new ToolError(invalidReply);
  if (
    file?.id !== id || file.trashed !== false || !Array.isArray(file.parents) ||
    !file.parents.some((parent: unknown) => typeof parent === "string" && folders.has(parent))
  ) {
    throw new ToolError(notApproved);
  }
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimeType)) {
    throw new ToolError("Formato non ammesso: usa una fotografia JPEG, PNG o WebP.");
  }
  if (!(Number(file.size) > 0) || Number(file.size) > maxSourceBytes) {
    throw new ToolError("La fotografia supera 20 MB o è vuota.");
  }
  const checksum = typeof file.sha256Checksum === "string" && /^[0-9a-f]{64}$/.test(file.sha256Checksum)
    ? file.sha256Checksum
    : undefined;
  return { file: { id, name: safeFileName(file.name), size: Number(file.size), sha256Checksum: checksum } };
}

async function download(file: DriveFile) {
  const response = await driveGet(`${api}${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`, downloadTimeout);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ToolError(isRateLimited(response, body) ? rateLimited : "Download da Google Drive non riuscito.");
  }
  let bytes: Uint8Array;
  try {
    bytes = await readCapped(response, Math.min(file.size, maxSourceBytes), "Download da Google Drive incompleto: riprova.");
  } catch (error) {
    // A timeout or a network error while reading the body: same message as an unreachable Drive.
    if (error instanceof ToolError) throw error;
    throw new ToolError(unreachable);
  }
  const sha256 = await sha256Hex(bytes);
  if (bytes.length !== file.size || (file.sha256Checksum && file.sha256Checksum !== sha256)) {
    throw new ToolError("Download da Google Drive incompleto: riprova.");
  }
  return { bytes, sha256 };
}

export async function approvedDriveImage(input: string): Promise<DriveImage> {
  const { file } = await approvedMetadata(input);
  const { bytes, sha256 } = await download(file);
  return { id: file.id, name: file.name, bytes, sha256 };
}

export type DriveListing = {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  modifiedTime: string;
  width?: number;
  height?: number;
};

const listUrl = "https://www.googleapis.com/drive/v3/files";
const imageTypes = ["image/jpeg", "image/png", "image/webp"];

// The images directly inside the approved folders that importa_foto_drive can
// accept (JPEG, PNG or WebP, not empty, at most 20 MB), newest first. The folder
// IDs are validated (idPattern), so the query cannot be altered. Each returned
// file is checked again against its parents. Every folder is read (up to 10
// pages of 200 files each) before the newest «max» files are kept.
export async function listApprovedImages(max = 500): Promise<{ files: DriveListing[]; truncated: boolean }> {
  const folders = approvedFolders();
  const files: DriveListing[] = [];
  let truncated = false;
  for (const folder of folders) {
    let pageToken: string | undefined;
    for (let page = 0; ; page++) {
      if (page === 10) {
        truncated = true;
        break;
      }
      const params = new URLSearchParams({
        q: `'${folder}' in parents and trashed = false`,
        fields: "nextPageToken,files(id,name,mimeType,size,modifiedTime,parents,trashed,imageMediaMetadata(width,height))",
        orderBy: "modifiedTime desc",
        pageSize: "200",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const response = await driveGet(`${listUrl}?${params}`, shortTimeout);
      const body = await response.json().catch(() => null);
      if (isRateLimited(response, body)) throw new ToolError(rateLimited);
      if (response.status === 403 || response.status === 404) {
        throw new ToolError("Cartella delle foto approvate non accessibile: verifica che sia condivisa con il ricettario.");
      }
      // An empty folder may omit «files»; a missing or non-JSON body is an error.
      const list = body && typeof body === "object" && !body.error ? body.files ?? [] : null;
      if (!response.ok || !Array.isArray(list)) {
        throw new ToolError(unreachable);
      }
      for (const file of list) {
        const size = Number(file?.size);
        if (
          typeof file?.id !== "string" || !idPattern.test(file.id) || file.trashed === true ||
          !Array.isArray(file.parents) || !file.parents.includes(folder) || !imageTypes.includes(file.mimeType) ||
          !(size > 0) || size > maxSourceBytes
        ) continue;
        const width = Number(file.imageMediaMetadata?.width);
        const height = Number(file.imageMediaMetadata?.height);
        files.push({
          id: file.id,
          name: safeFileName(file.name),
          mimeType: file.mimeType,
          size,
          modifiedTime: typeof file.modifiedTime === "string" ? file.modifiedTime : "",
          ...(width > 0 && height > 0 ? { width, height } : {}),
        });
      }
      pageToken = typeof body.nextPageToken === "string" ? body.nextPageToken : undefined;
      if (!pageToken) break;
    }
  }
  files.sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime));
  if (files.length > max) truncated = true;
  return { files: files.slice(0, max), truncated };
}

// SHA-256 of an approved original, from Drive's checksum when available
// (no download), otherwise by downloading it.
export async function approvedDriveSha(input: string) {
  const { file } = await approvedMetadata(input);
  return file.sha256Checksum ?? (await download(file)).sha256;
}
