import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { message, safeTool, ToolError } from "../_shared/mcp.ts";

const list = z.object({ list_id: z.uuid().optional() });
const ingredient = z.object({
  name: z.string().trim().min(1).max(120),
  quantity: z.string().trim().max(160).optional(),
});
const readOnly = { readOnlyHint: true, openWorldHint: true };
type Operation = "bring_list_lists" | "bring_list_items" | "bring_add_items";
const envelope = z.object({ result: z.record(z.string(), z.unknown()) });

export async function callBring(operation: Operation, args: object, request: typeof fetch = fetch) {
  const origin = Deno.env.get("MCP_PUBLIC_ORIGIN") ?? Deno.env.get("SUPABASE_URL");
  const token = Deno.env.get("BRING_ANTONINO_TOKEN");
  if (!origin || !token || !/^bc_api_[a-zA-Z0-9_-]{43}$/.test(token)) {
    throw new ToolError("Bring Connect non è ancora abilitato per Antonino.");
  }
  const reply = await request(new URL("/functions/v1/bring-connect/api/v1", origin), {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ operation, arguments: args }),
    redirect: "error",
    signal: AbortSignal.timeout(25000),
  }).catch(() => {
    throw new ToolError("Bring Connect non ha risposto. Verifica la lista prima di riprovare una scrittura.");
  });
  if ([401, 403, 404].includes(reply.status)) throw new ToolError("Accesso o lista Bring non autorizzati.");
  if (reply.status === 409) throw new ToolError("La lista Bring è in aggiornamento. Rileggila prima di riprovare.");
  if (!reply.ok) throw new ToolError("Bring non ha confermato l’operazione. Rileggi la lista prima di riprovare.");
  const parsed = envelope.safeParse(await reply.json().catch(() => null));
  if (!parsed.success) throw new ToolError("Risposta di Bring non verificabile.");
  return parsed.data.result;
}

export function registerBring(server: McpServer) {
  server.registerTool("bring_liste", {
    description: "Elenca le liste della spesa autorizzate da Bring Connect.",
    inputSchema: z.object({}),
    annotations: readOnly,
  }, safeTool(async () => message(await callBring("bring_list_lists", {}))));

  server.registerTool("bring_leggi_lista", {
    description: "Leggi gli ingredienti e le quantità da acquistare in una lista Bring autorizzata.",
    inputSchema: list,
    annotations: readOnly,
  }, safeTool(async (args) => message(await callBring("bring_list_items", args))));

  server.registerTool("bring_compila_lista", {
    description:
      "Compila la spesa in una lista Bring esistente e autorizzata. Ricava la destinazione con bring_liste, calcola le dosi con calcola_porzione, raggruppa gli ingredienti equivalenti e fai confermare la destinazione e le voci. Conserva gli ingredienti già presenti.",
    inputSchema: list.extend({ items: z.array(ingredient).min(1).max(50) }),
    annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, safeTool(async (args) => message(await callBring("bring_add_items", args))));
}
