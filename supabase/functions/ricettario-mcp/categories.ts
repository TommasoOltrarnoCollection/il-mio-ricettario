// F2 · Gestione dinamica e gerarchica delle categorie del ricettario.
// Every change goes through the audited database RPC `category_request`.
// Changes that touch the public structure, several recipes, published recipes
// or a merge return a preview: they are applied only by
// conferma_operazione_categorie with the preview fingerprint, after the owner
// has explicitly approved them in chat.
import { z } from "zod";
import { categories as staticCategories } from "../../../src/data/model.ts";
import { suggestCategories } from "../../../src/data/classify.ts";
import { type Database, message, safeTool, ToolError } from "../_shared/mcp.ts";
import type { McpServer } from "@modelcontextprotocol/server";

const uuid = z.uuid();
const slug = z.string().max(80).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const key = z.string().trim().min(1).max(120).describe("Slug, slug precedente o ID della categoria.");
const name = z.string().trim().min(2).max(80);
const description = z.string().max(2000);
const icon = z.string().regex(/^[a-z0-9-]{1,40}$/);
const photoPath = z.string().max(300).regex(/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)+\.(jpg|jpeg|png|webp|avif)$/);
const requestId = uuid.describe("Nuovo UUID per ogni operazione; riusalo solo per ritentare la stessa.");
const write = { destructiveHint: false, idempotentHint: true, openWorldHint: false };
const structural = { destructiveHint: true, idempotentHint: true, openWorldHint: false };
const readOnly = { readOnlyHint: true, openWorldHint: false };

export interface TreeCategory {
  id: string;
  slug: string;
  parent_id: string | null;
  name_it: string;
  name_en: string;
  description_it: string;
  description_en: string;
  sort_order: number;
  visible: boolean;
  merged_into: string | null;
  archived_at: string | null;
  path: string;
  depth: number;
  public: boolean;
  published_recipes: number;
  draft_recipes: number;
  aliases: string[];
}

const messages: [RegExp, string][] = [
  [/permission required/, "Permesso di gestione delle categorie mancante. Va concesso da Tommaso."],
  [/circular/, "Spostamento rifiutato: creerebbe un riferimento circolare."],
  [/too deep/, "Gerarchia troppo profonda: sono ammessi al massimo tre livelli."],
  [/slug already used|duplicate key|unique/, "Esiste già una categoria con lo stesso nome o slug a questo livello."],
  [/contains recipes/, "La categoria contiene ricette: spostale o unisci la categoria prima di archiviarla."],
  [/contains subcategories/, "La categoria contiene sottocategorie attive."],
  [/not found|not active/, "Categoria non trovata o archiviata."],
  [/revision conflict|changed after|structure changed/, "La struttura è cambiata dopo l'anteprima: rileggila e prepara di nuovo l'operazione."],
  [/does not match the preview/, "L'impronta non corrisponde all'anteprima mostrata."],
  [/unknown or archived category/, "Categoria inesistente o archiviata."],
  [/no recipe to move/, "Nessuna ricetta da spostare: sono già nella categoria indicata."],
  [/only an applied operation/, "Si può ripristinare solo un'operazione applicata e non ancora ripristinata."],
  [/operation is|no prepared operation/, "L'operazione non è più in attesa di conferma."],
  [/idempotency key reused/, "requestId già usato per un'operazione diversa: generane uno nuovo."],
  [/reorder only siblings/, "Si possono ordinare solo categorie dello stesso livello."],
  [/merge/, "L'unione richiede due categorie attive diverse, non annidate."],
  [/cover photo was not uploaded/, "La fotografia di copertina non risulta caricata."],
  [/hierarchy|parent/, "Categoria genitore non valida."],
];

function categoryError(error: { code?: string; message?: string } | null) {
  if (!error) return;
  const text = error.message ?? "";
  for (const [pattern, translation] of messages) if (pattern.test(text)) throw new ToolError(translation);
  if (error.code === "42501") throw new ToolError("Permesso insufficiente.");
  throw new ToolError("Operazione sulle categorie non riuscita. Verifica i dati.");
}

export function slugify(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/, "");
}

export async function categoryTree(db: Database): Promise<{ categories: TreeCategory[]; can_manage: boolean } | null> {
  const { data, error } = await db.rpc("category_tree");
  // Before the migration the function does not exist: callers use the static list.
  if (error?.code === "PGRST202" || error?.code === "42883") return null;
  categoryError(error);
  return data as { categories: TreeCategory[]; can_manage: boolean };
}

/** Slugs of a category and its active subcategories, for search filters. */
export function subtreeSlugs(tree: TreeCategory[], key: string): string[] {
  const root = tree.find((item) => item.slug === key || item.id === key || item.aliases.includes(key));
  if (!root) return [key];
  const result = [root];
  for (let index = 0; index < result.length; index++) {
    result.push(...tree.filter((item) => item.parent_id === result[index].id && !item.archived_at));
  }
  return result.map((item) => item.slug);
}

async function request(db: Database, kind: string, params: Record<string, unknown>, id: string) {
  const { data, error } = await db.rpc("category_request", { p_kind: kind, p_params: params, p_request_id: id });
  categoryError(error);
  return present(data);
}

function present(data: Record<string, unknown>) {
  if (data?.status === "prepared") {
    return message({
      ...data,
      istruzioni:
        "Operazione NON ancora applicata. Mostra a Tommaso l'anteprima in forma leggibile (categorie, ricette, " +
        "visibilità pubblica). Solo dopo un suo OK esplicito chiama conferma_operazione_categorie con " +
        "operation_id e preview_sha256. Scade alle " + String(data.expires_at) + ".",
    });
  }
  return message(data);
}

export function registerCategories(server: McpServer, db: Database) {
  server.registerTool("struttura_categorie", {
    description:
      "Mostra l'intera struttura delle categorie: gerarchia, nomi IT/EN, slug e slug precedenti, visibilità " +
      "pubblica, ricette pubblicate e bozze. Include categorie nascoste e archiviate.",
    inputSchema: z.object({ includi_archiviate: z.boolean().default(false) }),
    annotations: readOnly,
  }, safeTool(async ({ includi_archiviate }) => {
    const tree = await categoryTree(db);
    if (!tree) return message({ categorie: staticCategories, nota: "Categorie dinamiche non ancora attive." });
    return message({
      ...tree,
      categories: tree.categories.filter((item) => includi_archiviate || !item.archived_at),
    });
  }));

  server.registerTool("crea_categoria", {
    description:
      "Crea una categoria o sottocategoria. Nasce nascosta: diventa pubblica solo con visibilita_categoria e " +
      "conferma di Tommaso. Le categorie d'esempio non vanno pubblicate senza approvazione.",
    inputSchema: z.object({
      nome_it: name,
      nome_en: name,
      slug: slug.optional(),
      genitore: key.optional(),
      descrizione_it: description.optional(),
      descrizione_en: description.optional(),
      icona: icon.optional(),
      ordine: z.number().int().min(-100000).max(100000).optional(),
      requestId,
    }),
    annotations: write,
  }, safeTool(({ nome_it, nome_en, slug: chosen, genitore, descrizione_it, descrizione_en, icona, ordine, requestId }) =>
    request(db, "create", {
      slug: chosen ?? slugify(nome_it),
      name_it: nome_it,
      name_en: nome_en,
      ...(genitore ? { parent: genitore } : {}),
      ...(descrizione_it !== undefined ? { description_it: descrizione_it } : {}),
      ...(descrizione_en !== undefined ? { description_en: descrizione_en } : {}),
      ...(icona ? { icon: icona } : {}),
      ...(ordine !== undefined ? { sort_order: ordine } : {}),
      visible: false,
    }, requestId)
  ));

  server.registerTool("modifica_categoria", {
    description:
      "Rinomina una categoria o cambia slug, descrizioni, icona o fotografia di copertina (percorso restituito da " +
      "carica_foto_ricetta). Il vecchio slug resta come alias, così i collegamenti esistenti funzionano. Su una " +
      "categoria pubblica restituisce un'anteprima da confermare.",
    inputSchema: z.object({
      categoria: key,
      revisione: z.number().int().positive().optional(),
      nome_it: name.optional(),
      nome_en: name.optional(),
      slug: slug.optional(),
      descrizione_it: description.optional(),
      descrizione_en: description.optional(),
      icona: icon.nullable().optional(),
      copertina: z.object({
        percorso: photoPath,
        alt_it: z.string().max(500),
        alt_en: z.string().max(500),
      }).nullable().optional(),
      requestId,
    }),
    annotations: structural,
  }, safeTool(({ categoria, revisione, nome_it, nome_en, slug: newSlug, descrizione_it, descrizione_en, icona, copertina, requestId }) => {
    const fields: Record<string, unknown> = {
      ...(nome_it ? { name_it: nome_it } : {}),
      ...(nome_en ? { name_en: nome_en } : {}),
      ...(newSlug ? { slug: newSlug } : {}),
      ...(descrizione_it !== undefined ? { description_it: descrizione_it } : {}),
      ...(descrizione_en !== undefined ? { description_en: descrizione_en } : {}),
      ...(icona !== undefined ? { icon: icona ?? "" } : {}),
      ...(copertina === null ? { cover_photo_path: "", cover_alt_it: "", cover_alt_en: "" } : {}),
      ...(copertina
        ? { cover_photo_path: copertina.percorso, cover_alt_it: copertina.alt_it, cover_alt_en: copertina.alt_en }
        : {}),
    };
    if (!Object.keys(fields).length) throw new ToolError("Indica almeno un campo da modificare.");
    return request(db, "update", { category: categoria, ...(revisione ? { revision: revisione } : {}), fields }, requestId);
  }));

  server.registerTool("ordina_categorie", {
    description:
      "Imposta l'ordine di visualizzazione di categorie dello stesso livello (stesso genitore), dalla prima " +
      "all'ultima. Le categorie non elencate mantengono il loro ordine.",
    inputSchema: z.object({ ordine: z.array(key).min(1).max(100), requestId }),
    annotations: structural,
  }, safeTool(({ ordine, requestId }) => request(db, "reorder", { order: ordine }, requestId)));

  server.registerTool("sposta_categoria", {
    description:
      "Sposta una categoria (con le sue sottocategorie) sotto un'altra categoria principale, oppure al primo " +
      "livello con genitore null. Rifiuta riferimenti circolari e gerarchie oltre tre livelli.",
    inputSchema: z.object({ categoria: key, genitore: key.nullable(), requestId }),
    annotations: structural,
  }, safeTool(({ categoria, genitore, requestId }) =>
    request(db, "move", { category: categoria, parent: genitore }, requestId)
  ));

  server.registerTool("visibilita_categoria", {
    description:
      "Nasconde o riattiva una categoria sul sito pubblico. Nascondere non cancella né spubblica le ricette: " +
      "restano nell'archivio e nella ricerca. Restituisce sempre un'anteprima da confermare.",
    inputSchema: z.object({ categoria: key, visibile: z.boolean(), requestId }),
    annotations: structural,
  }, safeTool(({ categoria, visibile, requestId }) =>
    request(db, "visibility", { category: categoria, visible: visibile }, requestId)
  ));

  server.registerTool("sposta_ricette", {
    description:
      "Sposta una o più ricette, oppure tutte quelle di una categoria, in un'altra categoria. Ogni ricetta riceve " +
      "una nuova revisione con lo stesso ID, URL, foto e preferiti. Più ricette o ricette pubblicate: anteprima " +
      "da confermare.",
    inputSchema: z.object({
      ricette: z.array(uuid).max(200).optional(),
      da_categoria: key.optional(),
      destinazione: key,
      requestId,
    }).refine(({ ricette, da_categoria }) => Boolean(ricette?.length) || Boolean(da_categoria), {
      message: "Indica le ricette o la categoria di partenza.",
    }),
    annotations: structural,
  }, safeTool(({ ricette, da_categoria, destinazione, requestId }) =>
    request(db, "move_recipes", {
      ...(ricette?.length ? { recipes: ricette } : {}),
      ...(da_categoria ? { from: da_categoria } : {}),
      target: destinazione,
    }, requestId)
  ));

  server.registerTool("unisci_categorie", {
    description:
      "Unisce una categoria duplicata in un'altra: ricette e sottocategorie passano alla destinazione, la " +
      "categoria d'origine viene archiviata e il suo slug porta alla destinazione. Nessuna cancellazione. " +
      "Restituisce sempre un'anteprima da confermare; si può ripristinare.",
    inputSchema: z.object({ origine: key, destinazione: key, requestId }),
    annotations: structural,
  }, safeTool(({ origine, destinazione, requestId }) =>
    request(db, "merge", { source: origine, target: destinazione }, requestId)
  ));

  server.registerTool("archivia_categoria", {
    description:
      "Archivia una categoria vuota (senza ricette né sottocategorie). Le categorie con ricette non si possono " +
      "archiviare né cancellare: usa sposta_ricette o unisci_categorie. Nessuna cancellazione definitiva.",
    inputSchema: z.object({ categoria: key, requestId }),
    annotations: structural,
  }, safeTool(({ categoria, requestId }) => request(db, "archive", { category: categoria }, requestId)));

  server.registerTool("conferma_operazione_categorie", {
    description:
      "Applica un'operazione preparata, dopo l'OK esplicito di Tommaso sull'anteprima. Richiede l'impronta " +
      "preview_sha256 dell'anteprima mostrata; se la struttura è cambiata nel frattempo l'operazione è rifiutata.",
    inputSchema: z.object({ operazione: uuid, impronta: z.string().regex(/^[a-f0-9]{64}$/) }),
    annotations: structural,
  }, safeTool(async ({ operazione, impronta }) => {
    const { data, error } = await db.rpc("category_confirm", { p_operation: operazione, p_preview_sha256: impronta });
    categoryError(error);
    return message(data);
  }));

  server.registerTool("annulla_operazione_categorie", {
    description: "Annulla un'operazione preparata e non ancora confermata.",
    inputSchema: z.object({ operazione: uuid }),
    annotations: write,
  }, safeTool(async ({ operazione }) => {
    const { data, error } = await db.rpc("category_cancel", { p_operation: operazione });
    categoryError(error);
    return message(data);
  }));

  server.registerTool("ripristina_operazione_categorie", {
    description:
      "Prepara il ripristino di un'operazione applicata (fusione, spostamento, rinomina, visibilità, ordine, " +
      "creazione). È rifiutato se nel frattempo categorie o ricette coinvolte sono cambiate. Restituisce " +
      "un'anteprima da confermare.",
    inputSchema: z.object({ operazione: uuid, requestId }),
    annotations: structural,
  }, safeTool(({ operazione, requestId }) => request(db, "revert", { operation: operazione }, requestId)));

  server.registerTool("storico_operazioni_categorie", {
    description: "Elenca le ultime operazioni sulle categorie con stato, anteprima e ripristini.",
    inputSchema: z.object({ limite: z.number().int().min(1).max(100).default(20) }),
    annotations: readOnly,
  }, safeTool(async ({ limite }) => {
    const { data, error } = await db.rpc("category_history", { p_limit: limite });
    categoryError(error);
    return message(data);
  }));

  server.registerTool("suggerisci_categoria", {
    description:
      "Suggerisce fino a tre categorie per una nuova ricetta, con le motivazioni (nomi e descrizioni delle " +
      "categorie, ricette simili). È solo un suggerimento: proponilo a Tommaso e assegna la categoria scelta.",
    inputSchema: z.object({
      titolo: z.string().trim().min(2).max(250),
      descrizione: z.string().max(4000).optional(),
      ingredienti: z.array(z.string().max(300)).max(150).optional(),
    }),
    annotations: readOnly,
  }, safeTool(async ({ titolo, descrizione, ingredienti }) => {
    const tree = await categoryTree(db);
    const categories = tree
      ? tree.categories.map((item) => ({ ...item, archived: Boolean(item.archived_at || item.merged_into) }))
      : staticCategories.map((item) => ({ slug: item.id, name_it: item.it, name_en: item.en, path: item.it }));
    const recipes = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      let query = db.from("recipes")
        .select("id,slug,category,recipe_texts(locale,title,description),recipe_ingredients(text_it)")
        .order("id").limit(200);
      if (cursor) query = query.gt("id", cursor);
      const { data, error } = await query;
      categoryError(error);
      if (!data?.length) break;
      for (const row of data) {
        recipes.push({
          slug: row.slug,
          category: row.category,
          text: [
            ...row.recipe_texts.filter((text) => text.locale === "it").flatMap((text) => [text.title, text.description]),
            ...row.recipe_ingredients.map((item) => item.text_it),
          ].join(" "),
        });
      }
      if (data.length < 200) break;
      cursor = data.at(-1)?.id;
    }
    return message({
      suggerimenti: suggestCategories({ title: titolo, description: descrizione, ingredients: ingredienti }, categories, recipes),
      nota: "Suggerimento automatico: chiedi conferma a Tommaso prima di assegnare la categoria.",
    });
  }));
}
