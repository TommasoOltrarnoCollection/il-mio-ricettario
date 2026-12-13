// Antonino only: approved photos from Google Drive, without Base64 in the conversation.
//
// importa_foto_drive prepares a WebP in the private bucket and returns its full
// SHA-256 ("impronta") with a small preview. Nothing becomes public.
// associa_foto_ricetta links exactly that prepared object, after checking the
// stored bytes against the impronta: what Tommaso approved is what is published.
import { Buffer } from "node:buffer";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { type Database, message, safeTool, ToolError } from "../_shared/mcp.ts";
import { check, maxImage, recipe } from "./handler.ts";
import { approvedDriveImage } from "./drive.ts";
import { previewWebp, sha256Hex, sniffImage, toWebp } from "./photo-webp.ts";

// Plain schemas (no transforms, so the published JSON Schema stays exact); IDs are lowercased below.
const uuid = z.uuid();
const impronta = z.string().regex(/^[0-9a-f]{64}$/);
// Bump when the conversion changes: the same Drive file then yields a new object.
const pipeline = "webp-v1";
const bucket = "recipe-photos";

// Deterministic name part from the original file: concurrent or repeated imports
// of the same original land on the same object instead of creating copies.
async function sourceKey(sourceSha256: string) {
  const hex = (await sha256Hex(new TextEncoder().encode(`${pipeline}:${sourceSha256}`))).slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

async function uploadFolder(db: Database) {
  const { data: folder, error } = await db.rpc("photo_upload_folder");
  check(error);
  if (typeof folder !== "string" || !z.uuid().safeParse(folder).success) {
    throw new ToolError("Permesso di caricamento mancante.");
  }
  return folder.toLowerCase();
}

async function storedWebp(db: Database, path: string) {
  const { data, error } = await db.storage.from(bucket).download(path);
  if (error || !data) return null;
  if (data.size > maxImage) return null;
  const bytes = new Uint8Array(await data.arrayBuffer());
  if (bytes.length > maxImage || sniffImage(bytes) !== "image/webp") return null;
  return { bytes, sha256: await sha256Hex(bytes) };
}

async function preview(source: ImageData | Uint8Array) {
  try {
    return { type: "image" as const, data: Buffer.from(await previewWebp(source)).toString("base64"), mimeType: "image/webp" };
  } catch {
    return null;
  }
}

export function registerDrivePhotos(server: McpServer, db: Database) {
  server.registerTool(
    "importa_foto_drive",
    {
      description:
        "Prepara una fotografia approvata da Google Drive indicando il suo ID o link: il ricettario la scarica in " +
        "sola lettura dalle cartelle delle foto approvate, la converte in WebP fino a 1 MiB senza metadati e la " +
        "salva nell'archivio privato. Non serve Base64 e la foto resta privata. Restituisce object_path, impronta e " +
        "un'anteprima: mostra l'anteprima a Tommaso, poi collega la foto con associa_foto_ricetta. Ripetere la " +
        "chiamata con lo stesso file non crea copie.",
      inputSchema: z.object({
        id: uuid,
        drive: z.string().trim().min(20).max(500),
        anteprima: z.boolean().default(true),
      }),
      annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    safeTool(async (input) => {
      const { drive, anteprima } = input;
      const id = input.id.toLowerCase();
      const row = await recipe(db, { id });
      const folder = await uploadFolder(db);
      const prefix = `${folder}/mcp/${id}`;
      const source = await approvedDriveImage(drive);
      const key = await sourceKey(source.sha256);

      // Already prepared from the same original: reuse it without converting again.
      const { data: listed, error: listError } = await db.storage.from(bucket).list(prefix, { limit: 20, search: key });
      if (listError) throw new ToolError("Archivio fotografico non raggiungibile.");
      const named = listed?.map((item) => item.name).find((name) => new RegExp(`^${key}-[0-9a-f]{20}\\.webp$`).test(name));
      let path: string;
      let stored: { bytes: Uint8Array; sha256: string } | null = null;
      let pixels: ImageData | Uint8Array;
      let details: Record<string, unknown>;
      let duplicate = false;
      if (named) {
        path = `${prefix}/${named}`;
        stored = await storedWebp(db, path);
        if (!stored || !named.endsWith(`-${stored.sha256.slice(0, 20)}.webp`)) {
          throw new ToolError("La copia già preparata non è integra: contatta Tommaso.");
        }
        duplicate = true;
        pixels = stored.bytes;
        details = { byte: stored.bytes.length };
      } else {
        const webp = await toWebp(source.bytes);
        const sha256 = await sha256Hex(webp.bytes);
        path = `${prefix}/${key}-${sha256.slice(0, 20)}.webp`;
        const { error } = await db.storage.from(bucket).upload(path, webp.bytes, {
          contentType: "image/webp",
          cacheControl: "31536000",
        });
        if (error) {
          // A concurrent import of the same original: accept it only if identical.
          const existing = await storedWebp(db, path);
          if (!existing || existing.sha256 !== sha256) throw new ToolError("Caricamento nell'archivio non riuscito.");
          duplicate = true;
        }
        stored = { bytes: webp.bytes, sha256 };
        pixels = webp.image;
        details = { byte: webp.bytes.length, larghezza: webp.width, altezza: webp.height, qualita: webp.quality };
      }

      const linked = row.recipe_photos.some((entry) => entry.object_path === path);
      const result = {
        object_path: path,
        impronta: stored.sha256,
        duplicata: duplicate,
        associata: linked,
        stato_ricetta: row.status,
        revision: row.revision,
        fonte: { drive_id: source.id, nome: source.name, sha256: source.sha256 },
        webp: details,
        prossimo_passo: linked
          ? "La foto è già associata a questa ricetta."
          : "Mostra l'anteprima a Tommaso; dopo il suo OK usa associa_foto_ricetta con object_path e impronta.",
      };
      const content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> = [
        { type: "text", text: JSON.stringify(result) },
      ];
      if (anteprima) {
        const image = await preview(pixels);
        if (image) content.push(image);
      }
      return { content };
    }),
  );

  server.registerTool(
    "associa_foto_ricetta",
    {
      description:
        "Collega alla ricetta una foto preparata con importa_foto_drive, indicando object_path e impronta restituiti, " +
        "la revisione attuale, la provenienza e i testi alternativi IT/EN. La foto collegata è controllata byte per " +
        "byte contro l'impronta. Se la ricetta è già pubblicata la foto diventa subito visibile sul sito: usa " +
        "conferma_pubblicazione=true solo dopo l'OK esplicito di Tommaso sull'anteprima. Nelle bozze resta privata " +
        "fino alla pubblicazione. Usa lo stesso requestId per ritentare.",
      inputSchema: z.object({
        id: uuid,
        requestId: uuid,
        revision: z.number().int().positive(),
        object_path: z.string().max(300),
        impronta,
        provenance: z.enum(["real", "generated"]),
        alt_it: z.string().trim().min(3).max(500),
        alt_en: z.string().trim().min(3).max(500),
        copertina: z.boolean().default(true),
        conferma_pubblicazione: z.boolean().default(false),
      }),
      annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    safeTool(async (input) => {
      const id = input.id.toLowerCase();
      const requestId = input.requestId.toLowerCase();
      const folder = await uploadFolder(db);
      const path = input.object_path.toLowerCase();
      if (
        !new RegExp(`^${folder}/mcp/${id}/[0-9a-f-]{36}-[0-9a-f]{20}\\.webp$`).test(path) ||
        !path.endsWith(`-${input.impronta.slice(0, 20)}.webp`)
      ) {
        throw new ToolError("Percorso o impronta non corrispondono a una foto preparata per questa ricetta.");
      }
      const row = await recipe(db, { id });
      const published = row.status === "published";
      // Retry after a saved association (even with a lost response): already done.
      if (row.recipe_photos.some((entry) => entry.object_path === path)) {
        return message({
          object_path: path,
          associata: true,
          gia_associata: true,
          stato_ricetta: row.status,
          revision: row.revision,
        });
      }
      if (published && !input.conferma_pubblicazione) {
        throw new ToolError(
          "La ricetta è pubblicata: collegare la foto la rende subito visibile sul sito. Mostra l'anteprima a " +
            "Tommaso e ripeti con conferma_pubblicazione=true solo dopo il suo OK esplicito.",
        );
      }
      if (row.revision !== input.revision) {
        throw new ToolError("Revisione in conflitto. Rileggi la ricetta prima di associare la foto.");
      }
      const stored = await storedWebp(db, path);
      if (!stored) throw new ToolError("Foto preparata non trovata: ripeti importa_foto_drive.");
      if (stored.sha256 !== input.impronta) {
        throw new ToolError("La foto archiviata non corrisponde all'impronta approvata: ripeti l'importazione e l'approvazione.");
      }
      const others = row.recipe_photos.map((entry, index) => ({
        object_path: entry.object_path,
        provenance: entry.provenance,
        alt_it: entry.alt_it,
        alt_en: entry.alt_en,
        ordinal: input.copertina ? index + 1 : index,
      }));
      const added = {
        object_path: path,
        provenance: input.provenance,
        alt_it: input.alt_it,
        alt_en: input.alt_en,
        ordinal: input.copertina ? 0 : others.length,
      };
      const photos = input.copertina ? [added, ...others] : [...others, added];
      if (photos.length > 20) throw new ToolError("La ricetta ha già il numero massimo di fotografie.");
      const { data, error } = await db.rpc("mcp_edit_recipe", {
        p_id: id,
        p_expected_revision: input.revision,
        p_patch: { photos },
        p_publish: false,
        p_request_id: requestId,
      }).single();
      check(error);
      return message({
        object_path: path,
        associata: true,
        salvataggio: data,
        avviso: published
          ? "Foto associata: la ricetta è pubblicata, quindi la foto è ora visibile sul sito."
          : "Foto associata alla bozza: sarà visibile solo dopo la pubblicazione. Se la ricetta del laboratorio " +
            "era pronta per la pubblicazione, ripeti prepara_ricetta_definitiva sulla nuova revisione.",
      });
    }),
  );
}
