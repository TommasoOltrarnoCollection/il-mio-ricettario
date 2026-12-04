import { Buffer } from "node:buffer";
import { type BringClient, connectBring, type ShoppingItem } from "@micsob/bring-api-client";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { bearer, message, safeTool, serveMcp, supabaseKey, ToolError } from "../_shared/mcp.ts";

const uuid = z.uuid();
const list = z.object({ listId: uuid });
const namedItem = list.extend({ nome: z.string().trim().min(1).max(100) });
const specification = {
  quantita: z.string().trim().max(80).optional(),
  nota: z.string().trim().max(120).optional(),
};
const add = namedItem.extend(specification);
const change = namedItem.extend({
  ...specification,
  precedente: z.string().max(250).optional(),
}).refine(({ quantita, nota }) => quantita !== undefined || nota !== undefined, "Indica quantità o nota.");
const remove = namedItem.extend({ precedente: z.string().max(250).optional() });

const operation = z.union([
  z.object({ azione: z.literal("liste") }),
  list.extend({ azione: z.literal("leggi") }),
  add.extend({ azione: z.literal("aggiungi") }),
  z.intersection(change, z.object({ azione: z.literal("modifica") })),
  remove.extend({ azione: z.literal("rimuovi") }),
]);

type Operation = z.infer<typeof operation>;
type Lease = (listId: string, token: string, acquire: boolean) => Promise<boolean>;
type Identity = "CLAUDE" | "OLTRARNO";
const readOnly = { readOnlyHint: true, openWorldHint: true };
const writes = { idempotentHint: true, openWorldHint: true };

export function canonicalName(name: string) {
  return name.normalize("NFKD").replace(/\p{M}/gu, "").trim().replace(/\s+/gu, " ").toLocaleLowerCase("it");
}

function safeItem(item: ShoppingItem) {
  return { nome: item.name, specifica: item.specification ?? "" };
}

function options() {
  return { signal: AbortSignal.timeout(6000) };
}

async function lease(listId: string, token: string, acquire: boolean) {
  const url = Deno.env.get("SUPABASE_URL");
  const key = supabaseKey("SECRET", "SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new ToolError("Configurazione del coordinamento Bring mancante.");
  const response = await fetch(`${url}/rest/v1/rpc/bring_list_lease`, {
    method: "POST",
    headers: {
      apikey: key,
      "Content-Type": "application/json",
      ...(key.startsWith("sb_secret_") ? {} : { Authorization: `Bearer ${key}` }),
    },
    body: JSON.stringify({ p_list_id: listId, p_token: token, p_acquire: acquire }),
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw new ToolError("Coordinamento Bring temporaneamente non disponibile.");
  return await response.json() === true;
}

export async function execute(op: Operation, bring: BringClient, allowed: ReadonlySet<string>, takeLease: Lease) {
  const { lists } = await bring.lists.getAll(options());
  const accessible = lists.filter((entry) => allowed.has(entry.listUuid.toLowerCase()));
  if (op.azione === "liste") {
    return {
      liste: accessible.map(({ listUuid, name }) => ({ id: listUuid, nome: name })),
    };
  }
  if (!accessible.some(({ listUuid }) => listUuid.toLowerCase() === op.listId.toLowerCase())) {
    throw new ToolError("Lista non disponibile per questo connettore.");
  }
  const listId = op.listId.toLowerCase();
  if (op.azione === "leggi") {
    const { purchase } = await bring.lists.getItems({ listId }, options());
    return { listId, ingredienti: purchase.map(safeItem) };
  }

  const token = crypto.randomUUID();
  if (!await takeLease(listId, token, true)) throw new ToolError("La lista è in aggiornamento. Riprova tra poco.");
  try {
    const { purchase } = await bring.lists.getItems({ listId }, options());
    const canonical = canonicalName(op.nome);
    const matches = purchase.filter(({ name }) => canonicalName(name) === canonical);
    if (matches.length > 1) {
      throw new ToolError("La lista contiene già più voci equivalenti. Risolvi i duplicati nell’app Bring.");
    }
    const existing = matches[0];
    if (op.azione === "aggiungi" && existing) return { stato: "gia_presente", ingrediente: safeItem(existing) };
    if (op.azione === "rimuovi" && !existing) return { stato: "gia_assente" };
    if (op.azione === "modifica" && !existing) throw new ToolError("Ingrediente non presente nella lista.");
    const specification = op.azione === "rimuovi" ? "" : [op.quantita, op.nota].filter(Boolean).join(" · ");
    if (op.azione === "modifica" && existing?.specification === specification) {
      return { stato: "gia_aggiornato", ingrediente: safeItem(existing) };
    }
    if ("precedente" in op && op.precedente !== undefined && op.precedente !== (existing?.specification ?? "")) {
      throw new ToolError("La voce è cambiata. Rileggi la lista prima di aggiornare.");
    }
    const name = existing?.name ?? op.nome.normalize("NFC").trim().replace(/\s+/gu, " ");
    if (op.azione === "rimuovi") {
      await bring.lists.removeItem({ listId, name }, options());
      return { stato: "rimosso", nome: name };
    }
    await bring.lists.saveItem({ listId, name, specification }, options());
    return {
      stato: op.azione === "aggiungi" ? "aggiunto" : "aggiornato",
      ingrediente: safeItem({ name, specification }),
    };
  } finally {
    // A worker interruption or a failed release leaves only a brief lease.
    await takeLease(listId, token, false).catch(() => false);
  }
}

async function run(op: Operation, identity: Identity) {
  const email = Deno.env.get("BRING_EMAIL");
  const password = Deno.env.get("BRING_PASSWORD");
  const ids = (Deno.env.get(`BRING_${identity}_LIST_IDS`) ?? "").split(",").map((id) => id.trim().toLowerCase()).filter(
    Boolean,
  );
  if (!email || !password || !ids.length || ids.some((id) => !uuid.safeParse(id).success)) {
    throw new ToolError("Connessione Bring non configurata per questo client.");
  }
  try {
    const bring = await connectBring({ email, password }, options());
    return await execute(op, bring, new Set(ids), lease);
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError("Bring non ha confermato l’operazione. Rileggi la lista prima di ritentare.");
  }
}

function registerBring(server: McpServer) {
  server.registerTool("bring_liste", {
    description: "Elenca le liste esistenti autorizzate, comprese quelle condivise.",
    inputSchema: z.object({}),
    annotations: readOnly,
  }, safeTool(async () => message(await run({ azione: "liste" }, "CLAUDE"))));

  server.registerTool("bring_leggi_lista", {
    description: "Leggi gli ingredienti da acquistare e le relative specifiche di quantità e note.",
    inputSchema: list,
    annotations: readOnly,
  }, safeTool(async (input) => message(await run({ azione: "leggi", ...input }, "CLAUDE"))));

  server.registerTool("bring_aggiungi", {
    description:
      "Aggiungi un ingrediente con quantità e nota facoltative. Una voce già presente con lo stesso nome resta invariata.",
    inputSchema: add,
    annotations: { ...writes, destructiveHint: false },
  }, safeTool(async (input) => message(await run({ azione: "aggiungi", ...input }, "CLAUDE"))));

  server.registerTool("bring_modifica", {
    description:
      "Sostituisci la specifica di quantità e nota di un ingrediente esistente. Invia entrambe le parti da conservare. precedente è la specifica letta, da usare per rilevare modifiche altrui.",
    inputSchema: change,
    annotations: { ...writes, destructiveHint: true },
  }, safeTool(async (input) => message(await run({ azione: "modifica", ...input }, "CLAUDE"))));

  server.registerTool("bring_rimuovi", {
    description: "Rimuovi l’ingrediente dalla lista. Chiedi conferma per una lista condivisa.",
    inputSchema: remove,
    annotations: { ...writes, destructiveHint: true },
  }, safeTool(async (input) => message(await run({ azione: "rimuovi", ...input }, "CLAUDE"))));
}

export async function authorizedBackend(token: string | undefined, expected: string | undefined) {
  if (!token || !/^[a-f0-9]{64}$/.test(token) || !expected || !/^[a-f0-9]{64}$/.test(expected)) return false;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  const target = Buffer.from(expected, "hex");
  let difference = 0;
  for (let i = 0; i < target.length; i++) difference |= digest[i] ^ target[i];
  return difference === 0;
}

async function backend(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  if (!await authorizedBackend(bearer(request), Deno.env.get("BRING_OLTRARNO_TOKEN_SHA256"))) {
    return Response.json({ errore: "Accesso negato." }, { status: 401, headers });
  }
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } });
  if (
    !request.headers.get("content-type")?.toLowerCase().startsWith("application/json") ||
    Number(request.headers.get("content-length")) > 8192
  ) {
    return Response.json({ errore: "Richiesta non valida." }, { status: 400, headers });
  }
  const parsed = operation.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ errore: "Operazione o parametri non validi." }, { status: 400, headers });
  try {
    return Response.json(await run(parsed.data, "OLTRARNO"), { headers });
  } catch (error) {
    return Response.json({ errore: error instanceof ToolError ? error.message : "Operazione non riuscita." }, {
      status: 422,
      headers,
    });
  }
}

export const bringHandler = serveMcp("bring-connect", registerBring, backend);
