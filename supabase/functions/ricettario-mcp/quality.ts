// Antonino: read-only coherence check of a recipe before publication.
// The rules live in src/data/recipeCheck.ts and are shared with the audit
// script (scripts/qa/audit-recipes.mjs), so the tool and the audit agree.
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { checkRecipe } from "../../../src/data/recipeCheck.ts";
import { type Database, message, safeTool } from "../_shared/mcp.ts";
import { recipe } from "./handler.ts";

const slug = z.string().max(200).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

export function registerQuality(server: McpServer, db: Database) {
  server.registerTool(
    "verifica_ricetta",
    {
      description:
        "Controlla la coerenza di una ricetta: titoli e procedimento IT/EN, stessi numeri nelle due lingue " +
        "(quantità, tempi, temperature), quantità strutturate, porzioni, valori nutrizionali stimati (kcal coerenti " +
        "con proteine, carboidrati e grassi, valori mostrati dal sito) e foto. Sola lettura. Usalo prima di chiedere " +
        "la pubblicazione. Per ogni errore rileggi il punto indicato: correggi solo gli errori reali e chiedi a " +
        "Tommaso in caso di dubbio. Riferisci a Tommaso gli avvisi.",
      inputSchema: z.object({ id: z.uuid().optional(), slug: slug.optional() })
        .refine(({ id, slug }) => Boolean(id) !== Boolean(slug), "Indica un ID o uno slug."),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    safeTool(async (input) => {
      const row = await recipe(db, input);
      const findings = checkRecipe(row);
      const errori = findings.filter((item) => item.livello === "errore");
      const avvisi = findings.filter((item) => item.livello === "avviso");
      return message({
        id: row.id,
        slug: row.slug,
        stato: row.status,
        revision: row.revision,
        esito: errori.length ? "da correggere" : avvisi.length ? "coerente, con avvisi" : "coerente",
        errori,
        avvisi,
        nota: "Controllo automatico: non sostituisce la rilettura. Le stime nutrizionali restano stime.",
      });
    }),
  );
}
