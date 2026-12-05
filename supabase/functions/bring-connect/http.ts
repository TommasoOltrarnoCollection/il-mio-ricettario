import { ConnectError } from "./model.ts";

export function json(
  value: unknown,
  status = 200,
  extra: HeadersInit = {},
): Response {
  const headers = new Headers(extra);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(JSON.stringify(value), { status, headers });
}

export async function body(
  request: Request,
  media: string,
  limit = 32768,
): Promise<string> {
  const type = request.headers.get("content-type")?.split(";", 1)[0].trim()
    .toLowerCase();
  if (type !== media) {
    throw new ConnectError(
      "unsupported_media_type",
      "Formato non supportato.",
      415,
    );
  }
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let result = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return result + decoder.decode();
      size += chunk.value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new ConnectError(
          "request_too_large",
          "Richiesta troppo grande.",
          413,
        );
      }
      result += decoder.decode(chunk.value, { stream: true });
    }
  } catch (error) {
    if (error instanceof ConnectError) throw error;
    throw new ConnectError("invalid_body", "Corpo della richiesta non valido.");
  } finally {
    reader.releaseLock();
  }
}

export function randomToken(prefix: string): string {
  const value = crypto.getRandomValues(new Uint8Array(32));
  return prefix + base64url(value);
}

function base64url(value: Uint8Array): string {
  return btoa(String.fromCharCode(...value)).replaceAll("+", "-").replaceAll(
    "/",
    "_",
  ).replace(/=+$/, "");
}

async function hash(value: string) {
  return new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
  );
}

export async function digest(value: string): Promise<string> {
  return Array.from(
    await hash(value),
    (char) => char.toString(16).padStart(2, "0"),
  ).join("");
}

export async function proof(verifier: string): Promise<string> {
  return base64url(await hash(verifier));
}

export function basic(value: string | null): [string, string] | undefined {
  if (!value || !/^Basic [a-z0-9+/=]+$/i.test(value)) return;
  try {
    const decoded = atob(value.slice(6));
    const separator = decoded.indexOf(":");
    if (separator <= 0) return;
    return [decoded.slice(0, separator), decoded.slice(separator + 1)];
  } catch {
    return;
  }
}
