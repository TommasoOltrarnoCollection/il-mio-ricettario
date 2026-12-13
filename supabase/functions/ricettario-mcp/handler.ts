import { Buffer } from "node:buffer";
import { z } from "zod";
import { categories, formatIngredientQuantity } from "../../../src/data/model.ts";
import { categoryTree, registerCategories, subtreeSlugs } from "./categories.ts";
import { mapPublishedRow } from "../../../src/data/published.ts";
import { type Database, message, safeTool, ToolError } from "../_shared/mcp.ts";
import type { McpServer } from "@modelcontextprotocol/server";
import { approvedDriveImage } from "./drive.ts";
import { previewWebp, sha256Hex, toWebp } from "./photo-webp.ts";

const uuid = z.uuid();
// Categories are dynamic (F2): the database validates the slug, former slugs included.
const category = z.string().max(80).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const slug = z.string().max(200).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const locale = z.enum(["it", "en"]).default("it");
const section = z.object({
  heading: z.string().max(250),
  level: z.number().int().min(1).max(6),
  raw: z.string().max(30000),
});
const localized = z.object({
  title: z.string().trim().min(2).max(250),
  description: z.string().max(12000).optional(),
  sections: z.array(section).max(100).optional(),
});
const english = localized.extend({
  markdown: z.string().max(60000).optional(),
  translation_state: z.enum(["pending", "reviewed"]).optional(),
});
const ingredient = z.object({
  ordinal: z.number().int().nonnegative(),
  text_it: z.string().trim().min(1).max(1500),
  text_en: z.string().max(1500).optional(),
  group_it: z.string().max(250).optional(),
  group_en: z.string().max(250).optional(),
  quantity: z.number().nonnegative().lt(1e10).nullable().optional(),
  unit: z.string().max(100).nullable().optional(),
  scalable: z.boolean().optional(),
});
const photoPath = z.string().max(300).regex(/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)+\.(jpg|jpeg|png|webp|avif)$/);
const photo = z.object({
  object_path: photoPath,
  provenance: z.enum(["real", "generated"]),
  alt_it: z.string().max(500),
  alt_en: z.string().max(500),
  ordinal: z.number().int().nonnegative().optional(),
});
const editorial = z.object({
  category,
  base_yield: z.number().positive().lt(1e9).nullable().optional(),
  yield_unit: z.string().max(100).nullable().optional(),
  difficulty: z.number().int().min(1).max(5).nullable().optional(),
  metadata: z.object({
    info_raw: z.string().max(20000).optional(),
    nutrition_raw: z.string().max(20000).optional(),
    portions_raw: z.string().max(1000).optional(),
  }).optional(),
  it: localized,
  en: english.optional(),
  ingredients: z.array(ingredient).min(1).max(150),
  links: z.array(z.object({
    ordinal: z.number().int().nonnegative(),
    target_recipe_id: uuid.nullable().optional(),
    target_title_it: z.string().min(1).max(250),
  })).max(50).optional(),
  photos: z.array(photo).max(20).optional(),
});
export const editorialDraft = editorial.extend({ slug });
const patch = editorial.partial().extend({ it: localized.partial().optional(), en: english.partial().optional() })
  .refine((value) => Object.keys(value).length > 0, "Indica almeno un campo.");
export const editorialPatch = patch;
const detail =
  "id,slug,category,status,base_yield,yield_unit,difficulty,metadata,revision,recipe_texts(locale,title,description,translated_markdown,translation_state,sections),recipe_ingredients(ordinal,text_it,text_en,group_it,group_en,quantity,unit,scalable),recipe_links!recipe_links_recipe_id_fkey(ordinal,target_recipe_id,target_title_it),recipe_photos(object_path,provenance,alt_it,alt_en,ordinal)";
const editInput = { id: uuid, revision: z.number().int().positive(), requestId: uuid };
const readOnly = { readOnlyHint: true, openWorldHint: false };
export const photoTypes = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif" };
export const maxImage = 1024 * 1024;

function check(error: { code?: string; message?: string } | null) {
  if (!error) return;
  if (error.code === "42501" && error.message?.includes("lab recipe must be prepared")) {
    throw new ToolError(
      "Ricetta del laboratorio: prima conferma_ricetta e prepara_ricetta_definitiva sulla revisione attuale.",
    );
  }
  if (error.code === "PT409") throw new ToolError("Revisione in conflitto. Rileggi la ricetta prima di aggiornare.");
  if (error.code === "42501") throw new ToolError("Permesso editoriale insufficiente.");
  if (error.code === "23505") throw new ToolError("Esiste già una ricetta o una voce con lo stesso identificativo.");
  if (error.code === "23503") throw new ToolError("Categoria inesistente o archiviata. Consulta struttura_categorie.");
  throw new ToolError("Verifica i dati, le fotografie e i requisiti di pubblicazione bilingue.");
}

async function recipe(db: Database, selector: { id?: string; slug?: string }) {
  const query = db.from("recipes").select(detail);
  const { data, error } = await (selector.id ? query.eq("id", selector.id) : query.eq("slug", selector.slug!))
    .maybeSingle();
  check(error);
  if (!data) throw new ToolError("Ricetta non trovata.");
  for (const field of [data.recipe_ingredients, data.recipe_links, data.recipe_photos]) {
    field.sort((a, b) => a.ordinal - b.ordinal);
  }
  return data;
}

async function edit(
  db: Database,
  input: { id: string; revision: number; requestId: string },
  update: object,
  publish: boolean,
) {
  const { data, error } = await db.rpc("mcp_edit_recipe", {
    p_id: input.id,
    p_expected_revision: input.revision,
    p_patch: update,
    p_publish: publish,
    p_request_id: input.requestId,
  }).single();
  check(error);
  return message(data);
}

function normalized(input: string) {
  return input.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function registerRicettario(server: McpServer, db: Database) {
  server.registerTool(
    "ricerca_ricette",
    {
      description:
        "Cerca per termini in titoli, descrizioni e ingredienti in italiano e inglese. Filtra per categoria " +
        "(sottocategorie incluse) e stato.",
      inputSchema: z.object({
        query: z.string().trim().max(120).default(""),
        categoria: category.optional(),
        stato: z.enum(["draft", "published"]).optional(),
        dopo: uuid.optional(),
        limite: z.number().int().min(1).max(50).default(20),
      }),
      annotations: readOnly,
    },
    safeTool(async ({ query, categoria, stato, dopo, limite }) => {
      let cursor = dopo;
      const terms = normalized(query).split(/\s+/).filter(Boolean);
      const results = [];
      const tree = categoria ? await categoryTree(db) : null;
      const inCategory = categoria ? (tree ? subtreeSlugs(tree.categories, categoria) : [categoria]) : null;
      // Filter on both localized rows before paginating matches.
      while (results.length <= limite) {
        let search = db.from("recipes").select(
          "id,slug,category,status,revision,recipe_texts(locale,title,description),recipe_ingredients(text_it,text_en)",
        )
          .order("id").limit(100);
        if (inCategory) search = search.in("category", inCategory);
        if (stato) search = search.eq("status", stato);
        if (cursor) search = search.gt("id", cursor);
        const { data, error } = await search;
        check(error);
        if (!data?.length) break;
        for (const row of data) {
          const { recipe_ingredients, recipe_texts, ...summary } = row;
          const index = normalized([
            row.slug,
            row.category,
            ...recipe_texts.flatMap(({ title, description }) => [title, description]),
            ...recipe_ingredients.flatMap(({ text_it, text_en }) => [text_it, text_en]),
          ].join(" "));
          if (terms.every((term) => index.includes(term))) {
            results.push({ ...summary, recipe_texts: recipe_texts.map(({ locale, title }) => ({ locale, title })) });
          }
          if (results.length > limite) break;
        }
        if (data.length < 100) break;
        cursor = data.at(-1)?.id;
      }
      const rows = results.slice(0, limite);
      return message({ ricette: rows, dopo: results.length > limite ? rows.at(-1)?.id : null });
    }),
  );

  server.registerTool(
    "leggi_ricetta",
    {
      description: "Leggi testi IT/EN, ingredienti, presentazione, collegamenti e foto di una ricetta.",
      inputSchema: z.object({ id: uuid.optional(), slug: slug.optional() })
        .refine(({ id, slug }) => Boolean(id) !== Boolean(slug), "Indica un ID o uno slug."),
      annotations: readOnly,
    },
    safeTool(async (input) => {
      const row = await recipe(db, input);
      const display = mapPublishedRow({ ...row, ...row.metadata })?.image;
      return message({
        ...row,
        foto_approvata: display?.startsWith("/assets/")
          ? new URL(display, "https://ricette.oltrarnocollection.it/").href
          : null,
      });
    }),
  );

  server.registerTool(
    "crea_bozza",
    {
      description: "Crea una bozza. Usa lo stesso requestId per ritentare la stessa scrittura.",
      inputSchema: z.object({ documento: editorialDraft, requestId: uuid }),
      annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    safeTool(async ({ documento, requestId }) => {
      const { data, error } = await db.rpc("save_recipe", {
        p_document: documento,
        p_expected_revision: null,
        p_publish: false,
        p_request_id: requestId,
      }).single();
      check(error);
      return message(data);
    }),
  );

  server.registerTool("modifica_ricetta", {
    description:
      "Modifica campi della ricetta con revisione obbligatoria. Le liste fornite sostituiscono le liste del campo. Per ricette pubbliche, conferma con l’utente prima di salvare e usa reviewed per traduzioni effettivamente revisionate.",
    inputSchema: z.object({ ...editInput, campi: patch }),
    annotations: { destructiveHint: true, idempotentHint: true },
  }, safeTool(({ campi, ...input }) => edit(db, input, campi, false)));

  server.registerTool(
    "aggiorna_traduzione",
    {
      description:
        "Salva una traduzione IT↔EN preparata in chat a partire da leggi_ricetta. Conserva passi, dosi, tempi e temperature. Invia le traduzioni degli ingredienti con modifica_ricetta. Usa reviewed dopo la revisione umana. Chiedi conferma prima di modificare una ricetta pubblicata.",
      inputSchema: z.object({
        ...editInput,
        italiano: localized.partial().optional(),
        inglese: english.partial().optional(),
      }).refine(({ italiano, inglese }) => Boolean(italiano || inglese), "Indica il testo da aggiornare."),
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    safeTool(({ italiano, inglese, ...input }) =>
      edit(db, input, {
        ...(italiano ? { it: italiano } : {}),
        ...(inglese ? { en: inglese } : {}),
      }, false)
    ),
  );

  server.registerTool("pubblica_ricetta", {
    description:
      "Pubblica una ricetta con revisione obbligatoria. Richiede metodo di preparazione bilingue e traduzione inglese revisionata. Per le ricette del laboratorio serve prima prepara_ricetta_definitiva sulla stessa revisione. Chiedi conferma esplicita all’utente.",
    inputSchema: z.object(editInput),
    annotations: { destructiveHint: true, idempotentHint: true },
  }, safeTool((input) => edit(db, input, {}, true)));

  server.registerTool("categorie_ricette", {
    description:
      "Elenca le categorie attive con slug, nomi italiano e inglese e percorso. Imposta la categoria di una " +
      "ricetta con modifica_ricetta (campo category = slug). Per la gestione completa usa struttura_categorie.",
    inputSchema: z.object({}),
    annotations: readOnly,
  }, safeTool(async () => {
    const tree = await categoryTree(db);
    if (!tree) return message(categories);
    return message(tree.categories.filter((item) => !item.archived_at).map((item) => ({
      id: item.slug, it: item.name_it, en: item.name_en, percorso: item.path, pubblica: item.public,
    })));
  }));

  server.registerTool(
    "calcola_porzione",
    {
      description:
        "Calcola le quantità per il numero richiesto di porzioni, quando la ricetta ha una resa espressa in persone o porzioni.",
      inputSchema: z.object({ id: uuid, porzioni: z.number().positive().max(1000), lingua: locale }),
      annotations: readOnly,
    },
    safeTool(async ({ id, porzioni, lingua }) => {
      const row = await recipe(db, { id });
      const base = Number(row.base_yield);
      if (
        !Number.isFinite(base) || base <= 0 ||
        !/^(?:porzion[ei]|person[ae]|servings?|portions?)?$/i.test(row.yield_unit?.trim() ?? "")
      ) {
        throw new ToolError(
          "La ricetta non indica un numero di porzioni. La resa originale è disponibile in leggi_ricetta.",
        );
      }
      const mapped = mapPublishedRow({ ...row, ...row.metadata });
      const ingredienti = mapped?.ingredients.flatMap((group) =>
        group.items.map((item) => ({
          ingrediente: item.name[lingua],
          gruppo: group.title[lingua],
          quantita: formatIngredientQuantity(item, base, porzioni, lingua),
        }))
      ) ?? row.recipe_ingredients.map((item) => ({
        ingrediente: lingua === "en" && item.text_en ? item.text_en : item.text_it,
        quantita: item.scalable && item.quantity !== null
          ? `${
            new Intl.NumberFormat(lingua, { maximumFractionDigits: 4 }).format(Number(item.quantity) * porzioni / base)
          } ${item.unit}`
          : null,
      }));
      return message({ porzioni, base, ingredienti });
    }),
  );

  server.registerTool(
    "preferiti_ricette",
    {
      description: "Leggi i preferiti del tuo account nel connettore.",
      inputSchema: z.object({}),
      annotations: readOnly,
    },
    safeTool(async () => {
      const { data, error } = await db.from("recipe_mcp_favorites")
        .select("recipe_id,recipes!inner(id,slug,status,recipe_texts(locale,title))").order("recipe_id");
      check(error);
      return message(data);
    }),
  );

  server.registerTool(
    "imposta_preferito",
    {
      description: "Aggiungi o rimuovi una ricetta dai preferiti del tuo account nel connettore.",
      inputSchema: z.object({ id: uuid, preferito: z.boolean() }),
      annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    safeTool(async ({ id, preferito }) => {
      const { error } = await (preferito
        ? db.from("recipe_mcp_favorites").upsert({ recipe_id: id }, {
          onConflict: "user_id,recipe_id",
          ignoreDuplicates: true,
        })
        : db.from("recipe_mcp_favorites").delete().eq("recipe_id", id));
      check(error);
      return message({ id, preferito });
    }),
  );

  server.registerTool(
    "carica_foto_ricetta",
    {
      description:
        "Carica una foto JPEG, PNG, WebP o AVIF fino a 1 MiB passata in Base64. Per le fotografie approvate su Google Drive usa invece importa_foto_drive, che non richiede Base64. Associa il percorso con modifica_ricetta indicando provenienza e testi alternativi IT/EN. Usa lo stesso requestId per ritentare lo stesso file.",
      inputSchema: z.object({
        id: uuid,
        requestId: uuid,
        mime: z.enum(["image/jpeg", "image/png", "image/webp", "image/avif"]),
        base64: z.base64().min(4).max(Math.ceil(maxImage / 3) * 4),
      }),
      annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    safeTool(async ({ id, requestId, mime, base64 }) => {
      await recipe(db, { id });
      const { data: folder, error: permission } = await db.rpc("photo_upload_folder");
      check(permission);
      if (typeof folder !== "string" || !uuid.safeParse(folder).success) {
        throw new ToolError("Permesso di caricamento mancante.");
      }
      const bytes = new Uint8Array(Buffer.from(base64, "base64"));
      if (bytes.length > maxImage || !matchesImage(bytes, mime)) {
        throw new ToolError("Formato o dimensione della foto non valida.");
      }
      const hash = Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
      const path = `${folder}/mcp/${id}/${requestId}-${hash.slice(0, 20)}.${photoTypes[mime]}`;
      const { error } = await db.storage.from("recipe-photos").upload(path, bytes, { contentType: mime });
      if (error && !["409", "Duplicate"].includes(String(error.statusCode))) {
        throw new ToolError("Caricamento non riuscito.");
      }
      return message({ object_path: path });
    }),
  );

  server.registerTool(
    "importa_foto_drive",
    {
      description:
        "Importa una fotografia approvata da Google Drive indicando il suo ID o link: il ricettario la scarica in " +
        "sola lettura dalle cartelle delle foto approvate, la converte in WebP fino a 1 MiB (senza metadati) e la " +
        "salva nell'archivio privato, senza Base64 nella conversazione. Con associa=false la prepara soltanto: " +
        "resta privata finché non è associata. Con associa=true la collega alla ricetta (provenienza e testi " +
        "alternativi IT/EN obbligatori, revisione attuale da leggi_ricetta). Se la ricetta è già pubblicata " +
        "l'associazione rende la foto subito visibile sul sito: mostra prima l'anteprima a Tommaso e usa " +
        "conferma_pubblicazione=true solo dopo il suo OK esplicito. Usa lo stesso requestId per ritentare.",
      inputSchema: z.object({
        id: uuid,
        requestId: uuid,
        drive: z.string().trim().min(20).max(500),
        associa: z.boolean().default(false),
        revision: z.number().int().positive().optional(),
        provenance: z.enum(["real", "generated"]).optional(),
        alt_it: z.string().trim().min(3).max(500).optional(),
        alt_en: z.string().trim().min(3).max(500).optional(),
        copertina: z.boolean().default(true),
        conferma_pubblicazione: z.boolean().default(false),
        anteprima: z.boolean().default(true),
      }),
      annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    safeTool(async (input) => {
      const { id, requestId, associa } = input;
      if (associa && (!input.revision || !input.provenance || !input.alt_it || !input.alt_en)) {
        throw new ToolError("Per associare indica revision, provenance, alt_it e alt_en.");
      }
      const row = await recipe(db, { id });
      if (associa && row.revision !== input.revision) {
        throw new ToolError("Revisione in conflitto. Rileggi la ricetta prima di associare la foto.");
      }
      const published = row.status === "published";
      const { data: folder, error: permission } = await db.rpc("photo_upload_folder");
      check(permission);
      if (typeof folder !== "string" || !uuid.safeParse(folder).success) {
        throw new ToolError("Permesso di caricamento mancante.");
      }

      const source = await approvedDriveImage(input.drive);
      const webp = await toWebp(source.bytes);
      const hash = (await sha256Hex(webp.bytes)).slice(0, 20);
      const prefix = `${folder}/mcp/${id}`;

      // Duplicates: the same converted file already linked to the recipe, or already prepared.
      const linked = row.recipe_photos.find((entry) => entry.object_path.endsWith(`-${hash}.webp`));
      let path = linked?.object_path;
      let duplicate = Boolean(linked);
      if (!path) {
        const { data: existing, error: listError } = await db.storage.from("recipe-photos")
          .list(prefix, { limit: 100, search: hash });
        if (listError) throw new ToolError("Archivio fotografico non raggiungibile.");
        const prepared = existing?.find((item) => new RegExp(`^[0-9a-f-]{36}-${hash}\\.webp$`).test(item.name));
        if (prepared) {
          path = `${prefix}/${prepared.name}`;
          duplicate = true;
        }
      }
      if (!path) {
        path = `${prefix}/${requestId}-${hash}.webp`;
        const { error } = await db.storage.from("recipe-photos").upload(path, webp.bytes, {
          contentType: "image/webp",
          cacheControl: "31536000",
        });
        if (error && !["409", "Duplicate"].includes(String((error as { statusCode?: unknown }).statusCode))) {
          throw new ToolError("Caricamento nell'archivio non riuscito.");
        }
      }

      let associated = Boolean(linked);
      let saved: unknown = null;
      let notice: string;
      if (linked) {
        notice = "La stessa fotografia è già associata a questa ricetta: nessuna modifica.";
      } else if (!associa) {
        notice = "Foto preparata nell'archivio privato e non associata: non è visibile sul sito.";
      } else if (published && !input.conferma_pubblicazione) {
        notice = "Foto preparata ma NON associata: la ricetta è pubblicata e l'associazione la renderebbe subito " +
          "visibile. Mostra l'anteprima a Tommaso e ripeti con conferma_pubblicazione=true dopo il suo OK esplicito.";
      } else {
        const others = row.recipe_photos.map((entry, index) => ({
          object_path: entry.object_path,
          provenance: entry.provenance,
          alt_it: entry.alt_it,
          alt_en: entry.alt_en,
          ordinal: input.copertina ? index + 1 : index,
        }));
        const added = {
          object_path: path,
          provenance: input.provenance!,
          alt_it: input.alt_it!,
          alt_en: input.alt_en!,
          ordinal: input.copertina ? 0 : others.length,
        };
        const photos = input.copertina ? [added, ...others] : [...others, added];
        if (photos.length > 20) throw new ToolError("La ricetta ha già il numero massimo di fotografie.");
        const { data, error } = await db.rpc("mcp_edit_recipe", {
          p_id: id,
          p_expected_revision: input.revision!,
          p_patch: { photos },
          p_publish: false,
          p_request_id: requestId,
        }).single();
        check(error);
        saved = data;
        associated = true;
        notice = published
          ? "Foto associata: la ricetta è pubblicata, quindi la foto è ora visibile sul sito."
          : "Foto associata alla bozza: sarà visibile solo dopo la pubblicazione della ricetta.";
      }

      const result = {
        object_path: path,
        duplicata: duplicate,
        associata: associated,
        stato_ricetta: row.status,
        salvataggio: saved,
        avviso: notice,
        fonte: { drive_id: source.id, nome: source.name, sha256: source.sha256, formato: webp.source.type },
        webp: { byte: webp.bytes.length, larghezza: webp.width, altezza: webp.height, qualita: webp.quality },
      };
      const content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> = [
        { type: "text", text: JSON.stringify(result) },
      ];
      if (input.anteprima) {
        content.push({
          type: "image",
          data: Buffer.from(await previewWebp(webp)).toString("base64"),
          mimeType: "image/webp",
        });
      }
      return { content };
    }),
  );

  server.registerTool(
    "leggi_foto_ricetta",
    {
      description:
        "Mostra una foto archiviata in Supabase associata a una ricetta visibile. Accetta il percorso restituito da leggi_ricetta.",
      inputSchema: z.object({ id: uuid, percorso: photoPath }),
      annotations: readOnly,
    },
    safeTool(async ({ id, percorso }) => {
      const row = await recipe(db, { id });
      if (!row.recipe_photos.some((entry) => entry.object_path === percorso)) throw new ToolError("Foto non trovata.");
      const { data, error } = await db.storage.from("recipe-photos").download(percorso);
      if (error || !data || data.size > 10 * maxImage || !Object.hasOwn(photoTypes, data.type)) {
        throw new ToolError("Foto non disponibile nel formato o nella dimensione gestita dal connettore.");
      }
      return {
        content: [{
          type: "image" as const,
          data: Buffer.from(await data.arrayBuffer()).toString("base64"),
          mimeType: data.type,
        }],
      };
    }),
  );
}

export { registerCategories };

export function matchesImage(bytes: Uint8Array, mime: keyof typeof photoTypes) {
  const signature = new TextDecoder().decode(bytes.subarray(0, 32));
  switch (mime) {
    case "image/jpeg":
      return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    case "image/png":
      return bytes[0] === 137 && signature.slice(1, 4) === "PNG";
    case "image/webp":
      return signature.startsWith("RIFF") && signature.slice(8, 12) === "WEBP";
    case "image/avif":
      return signature.slice(4, 8) === "ftyp" && /avif|avis/.test(signature.slice(8));
  }
}
