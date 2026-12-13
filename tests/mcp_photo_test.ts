// Drive import and WebP conversion for importa_foto_drive.
// Codecs are downloaded from the pinned mirrors and checked by SHA-256.
import { deepStrictEqual, equal, match, ok, rejects } from "node:assert/strict";
import encodeWebp from "@jsquash/webp/encode.js";
import { approvedDriveImage, driveFileId, driveTransport } from "../supabase/functions/ricettario-mcp/drive.ts";
import {
  codecs,
  codecSource,
  compile,
  imageSize,
  maxWebp,
  sha256Hex,
  sniffImage,
  toWebp,
  wasm,
} from "../supabase/functions/ricettario-mcp/photo-webp.ts";
import { registerRicettario } from "../supabase/functions/ricettario-mcp/handler.ts";

const recipeId = "12345678-1000-4000-8000-0000000000aa";
const folder = "12345678-1000-4000-8000-0000000000bb";
const requestId = "12345678-1000-4000-8000-0000000000cc";
const driveId = "1gM901QztcrwTrgim8ke6RkRC6bYYN10j";
const approved = "1dEdQ7oDuTfEGE5E0QnKd8Zk1vdhLuL5F";
const other = "1-KkzQTqU9rdoG4zlS9RM8xGckilBzKFN";

function noisy(width: number, height: number, alpha = 255) {
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 7;
  for (let index = 0; index < data.length; index += 4) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const pixel = index / 4;
    data[index] = ((pixel % width) / 4 + (seed & 63)) & 255;
    data[index + 1] = (pixel / width / 6 + (seed >> 8 & 63)) & 255;
    data[index + 2] = (seed >> 16) & 255;
    data[index + 3] = alpha;
  }
  return { data, width, height, colorSpace: "srgb" } as unknown as ImageData;
}

async function webpSample(width: number, height: number, quality = 90) {
  await codecs();
  return new Uint8Array(await encodeWebp(noisy(width, height), { quality }));
}

Deno.test("Drive links and IDs", () => {
  equal(driveFileId(driveId), driveId);
  equal(driveFileId(`https://drive.google.com/file/d/${driveId}/view?usp=drivesdk`), driveId);
  equal(driveFileId(`https://drive.google.com/open?id=${driveId}`), driveId);
  equal(driveFileId(`https://drive.google.com/uc?id=${driveId}&export=download`), driveId);
  for (const bad of ["ciao", `http://drive.google.com/file/d/${driveId}/view`, `https://evil.example/file/d/${driveId}`]) {
    try {
      driveFileId(bad);
      ok(false, bad);
    } catch (error) {
      match(String((error as Error).message), /Drive/);
    }
  }
});

Deno.test("format sniffing and header sizes", async () => {
  const webp = await webpSample(640, 480);
  equal(sniffImage(webp), "image/webp");
  deepStrictEqual(imageSize(webp, "image/webp"), { width: 640, height: 480 });
  equal(sniffImage(new TextEncoder().encode("<svg></svg>")), null);
  equal(sniffImage(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63])), null);
});

Deno.test("conversion: WebP within 1 MiB, long side at most 1600, alpha flattened", async () => {
  const big = await webpSample(3000, 2000, 100);
  const result = await toWebp(big);
  ok(result.bytes.length <= maxWebp);
  equal(sniffImage(result.bytes), "image/webp");
  equal(Math.max(result.width, result.height) <= 1600, true);
  deepStrictEqual(result.source, { type: "image/webp", width: 3000, height: 2000 });
  const small = await toWebp(await webpSample(800, 600));
  deepStrictEqual([small.width, small.height], [800, 600]);
  await rejects(toWebp(await webpSample(300, 200)), /troppo piccola/);
  await rejects(toWebp(new TextEncoder().encode("x".repeat(5000))), /Formato non ammesso/);
  const broken = new Uint8Array(5000);
  broken.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 3, 0, 0, 0, 2, 0]);
  await rejects(toWebp(broken), /non è leggibile/);
});

// 480x320 JPEG, EXIF orientation 6 (rotate 90°) and a GPS tag.
const rotatedJpeg = Uint8Array.from(atob("/9j/4AAQSkZJRgABAQAAAQABAAD/4QBYRXhpZgAATU0AKgAAAAgAAgESAAMAAAABAAYAAIglAAQAAAABAAAAJgAAAAAAAQACAAUAAAADAAAAOAAAAAAAAAArAAAAAQAAAC4AAAABAAAAAAAAAAH/2wBDABQODxIPDRQSEBIXFRQYHjIhHhwcHj0sLiQySUBMS0dARkVQWnNiUFVtVkVGZIhlbXd7gYKBTmCNl4x9lnN+gXz/2wBDARUXFx4aHjshITt8U0ZTfHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHz/wAARCAFAAeADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDPooorlPeCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA2KKKK5j5kKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigDHooorpPpgooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKANiiiiuY+ZCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAx6KKK6T6YKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigDYooormPmQooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAMeiiiuk+mCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA2KKKK5j5kKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigDHooorpPpgooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKANiiiiuY+ZCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAx6KKK6T6YKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigDYooormPmQooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAMeiiiuk+mCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA2KKKK5j5kKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigDHooorpPpgooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKANiiiiuY+ZCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAx6KKK6T6YKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigDYooormPmQooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAMeiiiuk+mCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA2KKKK5j5kKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigD/9k="), (char) => char.charCodeAt(0));

Deno.test("JPEG: EXIF orientation applied, metadata dropped", async () => {
  equal(sniffImage(rotatedJpeg), "image/jpeg");
  deepStrictEqual(imageSize(rotatedJpeg, "image/jpeg"), { width: 480, height: 320 });
  const result = await toWebp(rotatedJpeg);
  deepStrictEqual([result.width, result.height], [320, 480]);
  const text = new TextDecoder("latin1").decode(result.bytes);
  equal(/EXIF|XMP |ICCP/.test(text), false);
});

Deno.test("codecs with a wrong hash or unreachable mirrors are refused", async () => {
  const original = codecSource.fetch;
  const urls: string[] = [];
  try {
    codecSource.fetch = async (url: string) => {
      urls.push(url);
      return new Response(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
    };
    await rejects(compile(wasm.resize), /non disponibile/);
    equal(urls.length, 2);
    codecSource.fetch = async () => new Response(null, { status: 503 });
    await rejects(compile(wasm.png), /non disponibile/);
  } finally {
    codecSource.fetch = original;
  }
  equal(await sha256Hex(new TextEncoder().encode("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

async function serviceAccount() {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const pem = "-----BEGIN PRIVATE KEY-----\n" + btoa(String.fromCharCode(...pkcs8)) + "\n-----END PRIVATE KEY-----\n";
  return { key: { client_email: "ricettario@test.iam.gserviceaccount.com", private_key: pem }, publicKey: pair.publicKey };
}

function withEnv(values: Record<string, string>) {
  const old = Object.keys(values).map((name) => [name, Deno.env.get(name)] as const);
  for (const [name, value] of Object.entries(values)) Deno.env.set(name, value);
  return () => {
    for (const [name, value] of old) value === undefined ? Deno.env.delete(name) : Deno.env.set(name, value);
  };
}

function fakeDrive(
  publicKey: CryptoKey,
  file: { bytes: Uint8Array; parents: string[]; mimeType?: string; size?: number; status?: number; sha?: string },
) {
  const calls: string[] = [];
  driveTransport.fetch = async (input: string, init?: RequestInit) => {
    calls.push(input.split("?")[0]);
    if (input === "https://oauth2.googleapis.com/token") {
      const assertion = new URLSearchParams(String(init?.body)).get("assertion")!;
      const [header, claims, signature] = assertion.split(".");
      const decode = (value: string) => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
      ok(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey, decode(signature), new TextEncoder().encode(header + "." + claims)));
      const body = JSON.parse(new TextDecoder().decode(decode(claims)));
      equal(body.scope, "https://www.googleapis.com/auth/drive.readonly");
      equal(body.aud, "https://oauth2.googleapis.com/token");
      return Response.json({ access_token: "drive-token", expires_in: 3600 });
    }
    equal(new Headers(init?.headers).get("authorization"), "Bearer drive-token");
    if (file.status) return new Response(null, { status: file.status });
    if (input.includes("alt=media")) return new Response(file.bytes as BodyInit);
    return Response.json({
      id: driveId,
      name: "vellutata.webp",
      mimeType: file.mimeType ?? "image/webp",
      size: String(file.size ?? file.bytes.length),
      parents: file.parents,
      trashed: false,
      sha256Checksum: file.sha,
    });
  };
  return calls;
}

Deno.test("Drive: read-only token, approved folders only, integrity checks", async () => {
  const { key, publicKey } = await serviceAccount();
  const restore = withEnv({
    RICETTARIO_DRIVE_SERVICE_ACCOUNT: JSON.stringify(key),
    RICETTARIO_DRIVE_FOLDERS: approved + "," + "1eA7Ql5gMY6kvJmMQmupWsgxrOqv-ekIc",
  });
  const priorFetch = driveTransport.fetch;
  try {
    const bytes = await webpSample(800, 600);
    const sha = await sha256Hex(bytes);
    fakeDrive(publicKey, { bytes, parents: [approved], sha });
    const image = await approvedDriveImage(`https://drive.google.com/file/d/${driveId}/view`);
    equal(image.sha256, sha);
    equal(image.bytes.length, bytes.length);

    fakeDrive(publicKey, { bytes, parents: [other] });
    await rejects(approvedDriveImage(driveId), /approvate/);
    fakeDrive(publicKey, { bytes, parents: [approved], status: 404 });
    await rejects(approvedDriveImage(driveId), /approvate/);
    fakeDrive(publicKey, { bytes, parents: [approved], status: 403 });
    await rejects(approvedDriveImage(driveId), /approvate/);
    fakeDrive(publicKey, { bytes, parents: [approved], mimeType: "image/heic" });
    await rejects(approvedDriveImage(driveId), /Formato non ammesso/);
    fakeDrive(publicKey, { bytes, parents: [approved], size: 21 * 1024 * 1024 });
    await rejects(approvedDriveImage(driveId), /20 MB/);
    fakeDrive(publicKey, { bytes, parents: [approved], size: bytes.length + 1 });
    await rejects(approvedDriveImage(driveId), /incompleto/);
    fakeDrive(publicKey, { bytes, parents: [approved], sha: "0".repeat(64) });
    await rejects(approvedDriveImage(driveId), /incompleto/);

    Deno.env.set("RICETTARIO_DRIVE_FOLDERS", "");
    await rejects(approvedDriveImage(driveId), /non configurate/);
    Deno.env.delete("RICETTARIO_DRIVE_SERVICE_ACCOUNT");
    Deno.env.set("RICETTARIO_DRIVE_FOLDERS", approved);
    await rejects(approvedDriveImage(driveId), /non ancora configurato/);
  } finally {
    driveTransport.fetch = priorFetch;
    restore();
  }
});

type Photo = { object_path: string; provenance: string; alt_it: string; alt_en: string; ordinal: number };
function fakeDatabase(status: string, photos: Photo[] = []) {
  const objects = new Map<string, Uint8Array>();
  const edits: unknown[] = [];
  const row = () => ({ id: recipeId, status, revision: 3, recipe_photos: photos.slice(), recipe_ingredients: [], recipe_links: [] });
  const db = {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row(), error: null }) }) }),
    }),
    rpc: (name: string, args: unknown) => {
      if (name === "photo_upload_folder") return Promise.resolve({ data: folder, error: null });
      edits.push(args);
      const patch = (args as { p_patch: { photos: Photo[] } }).p_patch;
      photos = patch.photos;
      return { single: async () => ({ data: { saved_id: recipeId, saved_revision: 4, saved_status: status }, error: null }) };
    },
    storage: {
      from: () => ({
        list: async (prefix: string, options: { search: string }) => ({
          data: [...objects.keys()].filter((key) => key.startsWith(prefix + "/") && key.includes(options.search))
            .map((key) => ({ name: key.slice(prefix.length + 1) })),
          error: null,
        }),
        upload: async (path: string, bytes: Uint8Array, options: { contentType: string }) => {
          equal(options.contentType, "image/webp");
          if (objects.has(path)) return { error: { statusCode: "409" } };
          objects.set(path, bytes);
          return { error: null };
        },
      }),
    },
  };
  return { db, objects, edits, photos: () => photos };
}

function tool(db: unknown) {
  const tools = new Map<string, (input: Record<string, unknown>) => Promise<{ content: Array<{ type: string; text?: string }>; isError?: boolean }>>();
  registerRicettario({ registerTool: (name: string, _config: unknown, handler: never) => tools.set(name, handler) } as never, db as never);
  return tools.get("importa_foto_drive")!;
}
const parse = (result: { content: Array<{ type: string; text?: string }> }) => JSON.parse(result.content[0].text!);

Deno.test("importa_foto_drive: prepares, deduplicates, asks for confirmation on published recipes", async () => {
  const { key, publicKey } = await serviceAccount();
  const restore = withEnv({ RICETTARIO_DRIVE_SERVICE_ACCOUNT: JSON.stringify(key), RICETTARIO_DRIVE_FOLDERS: approved });
  const priorFetch = driveTransport.fetch;
  try {
    const bytes = await webpSample(1024, 1536);
    fakeDrive(publicKey, { bytes, parents: [approved] });
    const published = fakeDatabase("published");
    const run = tool(published.db);
    const base = { id: recipeId, requestId, drive: driveId, associa: false, copertina: true, conferma_pubblicazione: false, anteprima: true };

    const first = await run(base);
    const prepared = parse(first);
    equal(first.isError, undefined);
    equal(prepared.associata, false);
    equal(prepared.duplicata, false);
    match(prepared.object_path, new RegExp(`^${folder}/mcp/${recipeId}/${requestId}-[0-9a-f]{20}\\.webp$`));
    equal(first.content[1].type, "image");
    equal(published.objects.size, 1);
    ok([...published.objects.values()][0].length <= maxWebp);

    const again = parse(await run({ ...base, requestId: "12345678-1000-4000-8000-0000000000dd" }));
    equal(again.duplicata, true);
    equal(again.object_path, prepared.object_path);
    equal(published.objects.size, 1);

    const missing = await run({ ...base, associa: true });
    equal(missing.isError, true);
    match(parse(missing).errore, /revision, provenance/);

    const association = { ...base, associa: true, revision: 3, provenance: "generated", alt_it: "Vellutata verde in una scodella", alt_en: "Green velouté in a bowl" };
    const held = parse(await run(association));
    equal(held.associata, false);
    match(held.avviso, /NON associata/);
    equal(published.edits.length, 0);

    const stale = await run({ ...association, revision: 2, conferma_pubblicazione: true });
    equal(stale.isError, true);

    const confirmed = parse(await run({ ...association, conferma_pubblicazione: true }));
    equal(confirmed.associata, true);
    equal(published.edits.length, 1);
    deepStrictEqual(published.photos().map((photo) => [photo.object_path, photo.ordinal]), [[prepared.object_path, 0]]);
    equal((published.edits[0] as { p_publish: boolean }).p_publish, false);

    const repeat = parse(await run({ ...association, conferma_pubblicazione: true }));
    equal(repeat.duplicata, true);
    equal(published.edits.length, 1);

    const draft = fakeDatabase("draft", [{ object_path: `${folder}/mcp/${recipeId}/old.webp`, provenance: "real", alt_it: "a", alt_en: "a", ordinal: 0 }]);
    const linked = parse(await tool(draft.db)({ ...association, anteprima: false }));
    equal(linked.associata, true);
    deepStrictEqual(draft.photos().map((photo) => photo.ordinal), [0, 1]);
    equal(draft.photos()[0].object_path, linked.object_path);

    fakeDrive(publicKey, { bytes, parents: [other] });
    const refused = await tool(fakeDatabase("draft").db)(base);
    equal(refused.isError, true);
    match(parse(refused).errore, /approvate/);
  } finally {
    driveTransport.fetch = priorFetch;
    restore();
  }
});
