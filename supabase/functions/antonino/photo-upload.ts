import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { bearer, database, type Database, message, safeTool, ToolError } from "../_shared/mcp.ts";

const site = "https://ricette.oltrarnocollection.it";
const page = site + "/mcp-photo-upload.html";
const ticketHeader = "X-Antonino-Upload";
const bucket = "recipe-photos";
const lifetime = 20 * 60;
const maxBytes = 1024 * 1024;
const maxDimension = 1920;
const uuid = z.uuid();
const claims = z.object({
  recipe: uuid,
  owner: uuid,
  upload: uuid,
  exp: z.number().int(),
});
type Claims = z.infer<typeof claims>;
const ticketPurpose = new TextEncoder().encode("antonino-photo-upload:v1");

function ticketKey() {
  const secret = Deno.env.get("ANTONINO_PHOTO_UPLOAD_KEY") ?? "";
  if (!/^[a-f0-9]{64}$/.test(secret)) {
    throw new ToolError("I link di caricamento foto non sono ancora configurati.");
  }
  const bytes = Uint8Array.from(secret.match(/../g)!, (pair) => Number.parseInt(pair, 16));
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function decode(value: string) {
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
}

async function sealTicket(value: Claims) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: ticketPurpose },
    await ticketKey(),
    new TextEncoder().encode(JSON.stringify(value)),
  ));
  return encode(new Uint8Array([...iv, ...encrypted]));
}

async function readTicket(ticket: string, key: CryptoKey): Promise<Claims | null> {
  if (!/^[A-Za-z0-9_-]{80,400}$/.test(ticket)) return null;
  try {
    const bytes = decode(ticket);
    const text = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: ticketPurpose },
      key,
      bytes.subarray(12),
    );
    const value = claims.parse(JSON.parse(new TextDecoder().decode(text)));
    return value.exp > Math.floor(Date.now() / 1000) ? value : null;
  } catch {
    return null;
  }
}

async function readDraft(db: Database, id: string) {
  const { data } = await db.from("recipes").select(
    "revision,recipe_texts(locale,title),recipe_photos(ordinal,object_path,provenance,alt_it,alt_en)",
  ).eq("id", id).eq("status", "draft").maybeSingle();
  return data;
}

async function photoFolder(db: Database) {
  const { data } = await db.rpc("photo_upload_folder");
  const parsed = uuid.safeParse(data);
  return parsed.success ? parsed.data : null;
}

async function photoPath(folder: string, recipe: string, upload: string) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("antonino-photo-v1:" + upload)));
  const suffix = Array.from(hash.subarray(0, 10), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${folder}/mcp/${recipe}/${upload}-${suffix}.webp`;
}

export function registerPhotoUpload(server: McpServer, db: Database) {
  server.registerTool("prepara_caricamento_foto", {
    description:
      "Dopo aver creato una bozza, genera un link iPhone temporaneo e personale per caricare una foto. Mostra il link all’utente e attendi che torni in chat. Conserva id della bozza, revisione e caricamento_id per associa_foto_caricata.",
    inputSchema: z.object({ id: uuid }),
    annotations: { destructiveHint: false, openWorldHint: false },
  }, safeTool(async ({ id }) => {
    const { data: { user } } = await db.auth.getUser();
    if (!user || !await photoFolder(db)) throw new ToolError("Permesso di caricamento foto mancante.");
    const draft = await readDraft(db, id);
    if (!draft) throw new ToolError("Serve una bozza accessibile al tuo account.");
    const upload = crypto.randomUUID();
    const exp = Math.floor(Date.now() / 1000) + lifetime;
    const ticket = await sealTicket({ recipe: id, owner: user.id, upload, exp });
    return message({
      id, revisione: draft.revision, caricamento_id: upload, url: page + "#ticket=" + ticket,
      scade_il: new Date(exp * 1000).toISOString(),
    });
  }));

  server.registerTool("associa_foto_caricata", {
    description:
      "Verifica la foto caricata dal link iPhone e la associa alla bozza, preservando le altre foto. Usa la revisione corrente. La ricetta rimane in bozza. Chiedi conferma esplicita, poi usa pubblica_ricetta con la revisione restituita.",
    inputSchema: z.object({
      id: uuid,
      revision: z.number().int().positive(),
      requestId: uuid,
      caricamento_id: uuid,
      provenienza: z.enum(["real", "generated"]),
      alt_it: z.string().trim().min(1).max(500),
      alt_en: z.string().trim().min(1).max(500),
    }),
    annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, safeTool(async ({ id, revision, requestId, caricamento_id, provenienza, alt_it, alt_en }) => {
    const { data: { user } } = await db.auth.getUser();
    const folder = user && await photoFolder(db);
    if (!folder || !user) throw new ToolError("Permesso di caricamento foto mancante.");
    const draft = await readDraft(db, id);
    if (!draft) throw new ToolError("Serve una bozza accessibile al tuo account.");
    const object_path = await photoPath(folder, id, caricamento_id);
    const { data: photo } = await db.storage.from(bucket).download(object_path);
    if (!photo) throw new ToolError("Foto non ancora disponibile. Attendi il caricamento dall’iPhone.");
    if (photo.size > maxBytes || !isCleanWebp(new Uint8Array(await photo.arrayBuffer()))) {
      throw new ToolError("La foto caricata non è un WebP valido.");
    }
    const photos = draft.recipe_photos.sort((a, b) => a.ordinal - b.ordinal);
    const existing = photos.findIndex((entry) => entry.object_path === object_path);
    if (existing < 0 && photos.length >= 20) throw new ToolError("La bozza ha raggiunto il limite di 20 foto.");
    const entry = {
      object_path, provenance: provenienza, alt_it, alt_en,
      ordinal: existing < 0 ? (photos.at(-1)?.ordinal ?? -1) + 1 : photos[existing].ordinal,
    };
    if (existing < 0) photos.push(entry);
    else photos[existing] = entry;
    const { data, error } = await db.rpc("mcp_edit_recipe", {
      p_id: id, p_expected_revision: revision, p_patch: { photos }, p_publish: false, p_request_id: requestId,
    }).single();
    if (error?.code === "PT409") throw new ToolError("Revisione in conflitto. Rileggi la bozza prima di riprovare.");
    if (error || !data) throw new ToolError("Non è stato possibile associare la foto alla bozza.");
    return message({ ...data, object_path });
  }));
}

// A single, opaque, lossy VP8 frame has no container for EXIF, XMP, ICC or animation.
export function isCleanWebp(bytes: Uint8Array) {
  if (bytes.length < 30 || bytes.length > maxBytes) return false;
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (header.getUint32(0) !== 0x52494646 || header.getUint32(8) !== 0x57454250 ||
    header.getUint32(12) !== 0x56503820 || header.getUint32(4, true) !== bytes.length - 8) return false;
  const frameSize = header.getUint32(16, true);
  if (frameSize < 10 || 20 + frameSize + (frameSize % 2) !== bytes.length ||
    (frameSize % 2 && bytes[bytes.length - 1] !== 0) || (bytes[20] & 1) !== 0 ||
    bytes[23] !== 0x9d || bytes[24] !== 1 || bytes[25] !== 0x2a) return false;
  const width = header.getUint16(26, true) & 0x3fff;
  const height = header.getUint16(28, true) & 0x3fff;
  return width > 0 && width <= maxDimension && height > 0 && height <= maxDimension;
}

async function boundedPhoto(body: ReadableStream<Uint8Array> | null) {
  if (!body) return null;
  const reader = body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let length = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) return bytes.subarray(0, length);
      if (length + next.value.length > maxBytes) {
        await reader.cancel();
        return null;
      }
      bytes.set(next.value, length);
      length += next.value.length;
    }
  } finally {
    reader.releaseLock();
  }
}

export async function uploadPhoto(request: Request) {
  if (request.headers.get("Origin") !== site) return new Response(null, { status: 403 });
  const headers = {
    "Access-Control-Allow-Origin": site,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, content-type, " + ticketHeader,
    "Cache-Control": "no-store",
    "Vary": "Origin",
  };
  const error = (status: number, code: string) => Response.json({ code }, { status, headers });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (!["GET", "POST"].includes(request.method)) return error(405, "method");
  const token = bearer(request);
  if (!token || token.length > 8192) return error(401, "sign_in");
  try {
    const value = await readTicket(request.headers.get(ticketHeader) ?? "", await ticketKey());
    if (!value) return error(403, "invalid_link");
    const db = database(token);
    const { data: { user } } = await db.auth.getUser(token);
    if (!user) return error(401, "sign_in");
    if (user.id !== value.owner) return error(403, "invalid_link");
    const folder = await photoFolder(db);
    const draft = folder && await readDraft(db, value.recipe);
    if (!folder || !draft) return error(403, "invalid_link");
    const objectPath = await photoPath(folder, value.recipe, value.upload);
    const files = db.storage.from(bucket);
    if (request.method === "GET") {
      const { data } = await files.info(objectPath);
      return Response.json({
        recipe: draft.recipe_texts.find(({ locale }) => locale === "it")?.title ?? "Ricetta",
        uploaded: Boolean(data),
      }, { headers });
    }
    if (request.headers.get("Content-Type") !== "image/webp") return error(415, "image");
    if (Number(request.headers.get("Content-Length")) > maxBytes) return error(413, "size");
    const photo = await boundedPhoto(request.body);
    if (!photo) return error(413, "size");
    if (!isCleanWebp(photo)) return error(422, "image");
    const { error: failure } = await files.upload(objectPath, photo, { contentType: "image/webp", upsert: false });
    if (failure) {
      if (!["409", "Duplicate"].includes(String(failure.statusCode))) return error(503, "retry");
      const { data: existing } = await files.download(objectPath);
      if (!existing || existing.size !== photo.length ||
        !new Uint8Array(await existing.arrayBuffer()).every((byte, index) => byte === photo[index])) {
        return error(409, "already_uploaded");
      }
    }
    return Response.json({ uploaded: true }, { headers });
  } catch {
    return error(503, "retry");
  }
}
