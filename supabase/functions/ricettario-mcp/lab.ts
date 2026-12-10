import { Buffer } from "node:buffer";
import { z } from "zod";
import { type Database, message, safeTool, ToolError } from "../_shared/mcp.ts";
import type { McpServer } from "@modelcontextprotocol/server";
import { editorialDraft, editorialPatch, matchesImage, maxImage, photoTypes } from "./handler.ts";

// F3 · Laboratorio privato «Ricette da provare».
// Tutti i controlli di accesso e di stato sono nel database (RPC lab_*):
// questi strumenti traducono solo input e messaggi.

const uuid = z.uuid();
const readOnly = { readOnlyHint: true, openWorldHint: false };
const write = { destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const labStates = [
  "da_provare",
  "in_sperimentazione",
  "da_revisionare",
  "da_riprovare",
  "confermata",
  "pronta_pubblicazione",
  "pubblicata",
  "archiviata",
] as const;

const trial = z.object({
  data: z.iso.date().optional(),
  valutazione: z.number().int().min(1).max(5).optional(),
  risultato: z.string().max(10000).optional(),
  ingredienti_modificati: z.string().max(10000).optional(),
  quantita_usate: z.string().max(10000).optional(),
  tempi_effettivi: z.string().max(4000).optional(),
  temperature_effettive: z.string().max(4000).optional(),
  problemi: z.string().max(10000).optional(),
  modifiche_prossima_prova: z.string().max(10000).optional(),
  revisione_provata: z.number().int().positive().optional(),
});

export const finalChecklist = [
  "Recupera l'ultima revisione sperimentata con leggi_ricetta e storico_prove_ricetta.",
  "Integra nella ricetta tutte le correzioni confermate dalle prove.",
  "Uniforma il testo allo standard editoriale del ricettario.",
  "Verifica ingredienti, quantità, porzioni e procedimento.",
  "Prepara i valori nutrizionali in metadata.nutrition_raw, indicando le stime.",
  "Completa e revisiona la traduzione inglese (translation_state reviewed).",
  "Verifica categoria e sottocategoria.",
  "Prepara la fotografia secondo la skill Nonna Riviera.",
  "Mostra la fotografia a Tommaso e attendi l'approvazione.",
  "Presenta la scheda definitiva.",
  "Pubblica con pubblica_ricetta solo dopo l'autorizzazione esplicita di Tommaso.",
  "Verifica il risultato sul sito pubblico.",
];

function check(error: { code?: string; message?: string } | null) {
  if (!error) return;
  if (error.code === "PT409") throw new ToolError("Revisione in conflitto. Rileggi la ricetta prima di continuare.");
  if (error.code === "42501") {
    throw new ToolError(
      error.message?.includes("prepared")
        ? "La ricetta del laboratorio va prima confermata e preparata sulla revisione attuale."
        : "Accesso al laboratorio riservato al titolare.",
    );
  }
  if (error.code === "P0002") throw new ToolError("Ricetta, prova o revisione non trovata nel laboratorio.");
  if (error.code === "23505") throw new ToolError("Esiste già una ricetta con lo stesso titolo o slug.");
  if (error.code === "22023") {
    throw new ToolError(
      "Operazione non consentita nello stato attuale della ricetta. Controlla lo stato con storico_prove_ricetta.",
    );
  }
  if (error.code === "23514") throw new ToolError("Valori non validi: la valutazione va da 1 a 5 stelle.");
  throw new ToolError("Verifica i dati della ricetta sperimentale.");
}

async function rpc<T>(db: Database, name: string, args: Record<string, unknown>, single = true): Promise<T> {
  const query = db.rpc(name, args);
  const { data, error } = single ? await query.single() : await query;
  check(error);
  return data as T;
}

async function openLabRecipe(db: Database, id: string) {
  const history = await rpc<{ laboratorio: { state: string } }>(db, "lab_history", { p_id: id }, false);
  if (["pubblicata", "archiviata"].includes(history.laboratorio.state)) {
    throw new ToolError("La ricetta è pubblicata o archiviata: non fa più parte delle ricette da provare.");
  }
  return history;
}

export function registerLab(server: McpServer, db: Database) {
  server.registerTool(
    "salva_ricetta_da_provare",
    {
      description:
        "Salva una nuova ricetta nella sezione privata Ricette da provare, senza pubblicarla. Basta il testo italiano: foto e inglese sono facoltativi. Indica tempi in metadata.info_raw (tabella Preparazione, Cottura, Tempo totale), temperature e consigli nelle sezioni. In alternativa indica l'id di una bozza esistente da portare nel laboratorio. Usa lo stesso requestId per ritentare.",
      inputSchema: z.object({
        documento: editorialDraft.optional(),
        bozza_esistente: uuid.optional(),
        requestId: uuid,
      }).refine(({ documento, bozza_esistente }) => Boolean(documento) !== Boolean(bozza_esistente), {
        message: "Indica il documento oppure l'id della bozza esistente.",
      }),
      annotations: write,
    },
    safeTool(async ({ documento, bozza_esistente, requestId }) => {
      const saved = bozza_esistente
        ? await rpc(db, "lab_adopt", { p_id: bozza_esistente })
        : await rpc(db, "lab_create", { p_document: documento, p_request_id: requestId });
      return message({ ...saved as object, indirizzo: "https://ricette.oltrarnocollection.it/ricettedaprovare/" });
    }),
  );

  server.registerTool(
    "lista_ricette_da_provare",
    {
      description:
        "Elenca le ricette del laboratorio con stato, revisione, numero di prove e ultima valutazione. Per impostazione predefinita mostra solo quelle attive.",
      inputSchema: z.object({ includi_chiuse: z.boolean().default(false) }),
      annotations: readOnly,
    },
    safeTool(async ({ includi_chiuse }) =>
      message({ ricette: await rpc(db, "lab_list", { p_include_closed: includi_chiuse }, false) })
    ),
  );

  server.registerTool(
    "modifica_ricetta_sperimentale",
    {
      description:
        "Modifica una ricetta del laboratorio e crea una nuova revisione. Le liste fornite sostituiscono quelle esistenti. Ogni modifica resta nello storico.",
      inputSchema: z.object({ id: uuid, revision: z.number().int().positive(), requestId: uuid, campi: editorialPatch }),
      annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    safeTool(async ({ id, revision, requestId, campi }) => {
      await openLabRecipe(db, id);
      const { data, error } = await db.rpc("mcp_edit_recipe", {
        p_id: id,
        p_expected_revision: revision,
        p_patch: campi,
        p_publish: false,
        p_request_id: requestId,
      }).single();
      check(error);
      return message(data);
    }),
  );

  server.registerTool(
    "registra_prova_ricetta",
    {
      description:
        "Registra una prova nel diario della ricetta: data, valutazione 1-5, risultato, ingredienti modificati, quantità usate, tempi e temperature effettivi, problemi e modifiche per la prova successiva. La prova è legata alla revisione indicata o all'ultima.",
      inputSchema: z.object({ id: uuid, requestId: uuid, prova: trial }),
      annotations: write,
    },
    safeTool(async ({ id, requestId, prova }) => {
      const payload = Object.fromEntries(Object.entries({
        tried_on: prova.data,
        rating: prova.valutazione,
        outcome: prova.risultato,
        ingredient_changes: prova.ingredienti_modificati,
        quantities_used: prova.quantita_usate,
        actual_times: prova.tempi_effettivi,
        actual_temperatures: prova.temperature_effettive,
        problems: prova.problemi,
        next_changes: prova.modifiche_prossima_prova,
        recipe_revision: prova.revisione_provata,
      }).filter(([, value]) => value !== undefined));
      return message(await rpc(db, "lab_record_trial", { p_id: id, p_trial: payload, p_request_id: requestId }));
    }),
  );

  server.registerTool(
    "aggiungi_nota_ricetta",
    {
      description:
        "Aggiunge un'annotazione personale privata alla ricetta del laboratorio, facoltativamente legata a una prova. Le note non vengono mai pubblicate.",
      inputSchema: z.object({
        id: uuid,
        testo: z.string().trim().min(1).max(10000),
        prova_id: uuid.optional(),
        requestId: uuid,
      }),
      annotations: write,
    },
    safeTool(async ({ id, testo, prova_id, requestId }) =>
      message(
        await rpc(db, "lab_add_note", {
          p_id: id,
          p_body: testo,
          p_trial_id: prova_id ?? null,
          p_request_id: requestId,
        }),
      )
    ),
  );

  server.registerTool(
    "aggiungi_foto_prova",
    {
      description:
        "Carica la foto del risultato reale di una prova (JPEG, PNG, WebP o AVIF fino a 1 MiB) nell'archivio privato del laboratorio. Non viene mai usata nella scheda pubblica.",
      inputSchema: z.object({
        id: uuid,
        prova_id: uuid,
        requestId: uuid,
        mime: z.enum(["image/jpeg", "image/png", "image/webp", "image/avif"]),
        base64: z.base64().min(4).max(Math.ceil(maxImage / 3) * 4),
        didascalia: z.string().max(500).optional(),
      }),
      annotations: write,
    },
    safeTool(async ({ id, prova_id, requestId, mime, base64, didascalia }) => {
      await openLabRecipe(db, id);
      const { data: folder, error: permission } = await db.rpc("lab_photo_folder");
      check(permission);
      if (typeof folder !== "string" || !uuid.safeParse(folder).success) {
        throw new ToolError("Accesso al laboratorio riservato al titolare.");
      }
      const bytes = new Uint8Array(Buffer.from(base64, "base64"));
      if (bytes.length > maxImage || !matchesImage(bytes, mime)) {
        throw new ToolError("Formato o dimensione della foto non valida.");
      }
      const hash = Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
      const path = `${folder}/lab/${id}/${prova_id}/${requestId}-${hash.slice(0, 20)}.${photoTypes[mime]}`;
      const { error } = await db.storage.from("recipe-lab-photos").upload(path, bytes, { contentType: mime });
      if (error && !["409", "Duplicate"].includes(String((error as { statusCode?: unknown }).statusCode))) {
        throw new ToolError("Caricamento non riuscito.");
      }
      return message(
        await rpc(db, "lab_add_trial_photo", {
          p_trial_id: prova_id,
          p_object_path: path,
          p_caption: didascalia ?? "",
          p_request_id: requestId,
        }),
      );
    }),
  );

  server.registerTool(
    "storico_prove_ricetta",
    {
      description:
        "Mostra lo storico completo della ricetta del laboratorio: stato, prove, note, foto delle prove, passaggi di stato e revisioni.",
      inputSchema: z.object({ id: uuid }),
      annotations: readOnly,
    },
    safeTool(async ({ id }) => message(await rpc(db, "lab_history", { p_id: id }, false))),
  );

  server.registerTool(
    "imposta_stato_sperimentale",
    {
      description:
        "Sposta la ricetta tra in_sperimentazione, da_revisionare e da_riprovare, indicando il motivo. Conferma, preparazione, pubblicazione e archiviazione hanno strumenti dedicati.",
      inputSchema: z.object({
        id: uuid,
        stato: z.enum(["in_sperimentazione", "da_revisionare", "da_riprovare"]),
        motivo: z.string().max(2000).optional(),
      }),
      annotations: write,
    },
    safeTool(async ({ id, stato, motivo }) =>
      message(await rpc(db, "lab_set_state", { p_id: id, p_state: stato, p_reason: motivo ?? null }))
    ),
  );

  server.registerTool(
    "conferma_ricetta",
    {
      description:
        "Registra che la ricetta è riuscita: fissa la revisione attuale come base della versione definitiva. Usala solo quando Tommaso conferma esplicitamente il risultato.",
      inputSchema: z.object({ id: uuid, revision: z.number().int().positive(), nota: z.string().max(2000).optional() }),
      annotations: write,
    },
    safeTool(async ({ id, revision, nota }) =>
      message({
        ...await rpc<object>(db, "lab_confirm", { p_id: id, p_expected_revision: revision, p_note: nota ?? null }),
        prossimi_passi: finalChecklist,
      })
    ),
  );

  server.registerTool(
    "prepara_ricetta_definitiva",
    {
      description:
        "Controlla che la ricetta confermata sia pronta per il ricettario pubblico (inglese revisionato, procedimento bilingue, ingredienti tradotti, porzioni, valori nutrizionali, foto approvata con testi alternativi). Se tutto è in ordine la segna pronta per la pubblicazione su questa revisione; altrimenti elenca cosa manca. Non pubblica.",
      inputSchema: z.object({ id: uuid, revision: z.number().int().positive() }),
      annotations: write,
    },
    safeTool(async ({ id, revision }) => {
      const result = await rpc<{ ready: boolean; problems: string[] }>(db, "lab_prepare", {
        p_id: id,
        p_expected_revision: revision,
      });
      return message({
        ...result,
        procedura: finalChecklist,
        nota: result.ready
          ? "Pronta. Presenta la scheda e la foto a Tommaso e pubblica con pubblica_ricetta solo dopo il suo OK esplicito."
          : "Completa i punti mancanti con modifica_ricetta_sperimentale e ripeti il controllo.",
      });
    }),
  );

  server.registerTool(
    "archivia_ricetta_sperimentale",
    {
      description:
        "Archivia una ricetta del laboratorio (resta nello storico, esce dall'elenco attivo) oppure la ripristina con ripristina=true.",
      inputSchema: z.object({ id: uuid, motivo: z.string().max(2000).optional(), ripristina: z.boolean().default(false) }),
      annotations: write,
    },
    safeTool(async ({ id, motivo, ripristina }) =>
      message(
        await rpc(db, "lab_set_state", {
          p_id: id,
          p_state: ripristina ? "ripristina" : "archiviata",
          p_reason: motivo ?? null,
        }),
      )
    ),
  );

  server.registerTool(
    "ripristina_revisione_sperimentale",
    {
      description:
        "Riporta la ricetta del laboratorio al contenuto di una revisione precedente, salvandolo come nuova revisione. Lo storico resta completo.",
      inputSchema: z.object({
        id: uuid,
        revisione_da_ripristinare: z.number().int().positive(),
        revision: z.number().int().positive(),
        requestId: uuid,
      }),
      annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    safeTool(async ({ id, revisione_da_ripristinare, revision, requestId }) => {
      await openLabRecipe(db, id);
      return message(
        await rpc(db, "lab_restore_revision", {
          p_id: id,
          p_revision: revisione_da_ripristinare,
          p_expected_revision: revision,
          p_request_id: requestId,
        }),
      );
    }),
  );
}
