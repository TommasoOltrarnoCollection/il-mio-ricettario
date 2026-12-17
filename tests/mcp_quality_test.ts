// verifica_ricetta: read-only coherence check exposed to Antonino.
import { deepStrictEqual, equal, match, ok } from "node:assert/strict";
import { registerQuality } from "../supabase/functions/ricettario-mcp/quality.ts";

const id = "22222222-2222-4222-8222-222222222222";
const nutrition = "## VALORI NUTRIZIONALI\n\n|      | x 100g | x porzione |\n| ---- | ------ | ---------- |\n" +
  "| Pro  | 10,0   | 40,0       |\n| Cho  | 20,0   | 80,0       |\n| Fat  | 10,0   | 40,0       |\n| Kcal | 210    | 840        |\n";
const nutritionEn = "## NUTRITIONAL VALUES\n\n|      | per 100 g | per serving |\n| ---- | --------- | ----------- |\n" +
  "| Protein | 10.0 g | 40.0 g |\n| Carbohydrates | 20.0 g | 80.0 g |\n| Fat | 10.0 g | 40.0 g |\n| Kcal | 210 | 840 |\n";

function row(englishOven: string, extra: Record<string, unknown> = {}) {
  return {
    id, slug: "pasta-di-prova", category: "primi", status: "draft", revision: 4, base_yield: 4, yield_unit: "porzioni",
    metadata: { nutrition_raw: nutrition },
    recipe_texts: [
      {
        locale: "it", translation_state: "original", title: "Pasta di prova", description: "Buona",
        sections: [
          { heading: "VALORI NUTRIZIONALI", level: 2, raw: nutrition },
          { heading: "PREPARAZIONE", level: 2, raw: "## PREPARAZIONE\n\n1. Cuoci in forno a 180 °C per 20 minuti.\n" },
        ],
      },
      {
        locale: "en", translation_state: "reviewed", title: "Test pasta", description: "Good",
        sections: [
          { heading: "NUTRITIONAL VALUES", level: 2, raw: nutritionEn },
          { heading: "PREPARATION", level: 2, raw: `## PREPARATION\n\n1. Bake at ${englishOven} °C for 20 minutes.\n` },
        ],
      },
    ],
    recipe_ingredients: [
      { ordinal: 0, text_it: "Farina 00", text_en: "Italian 00 flour", quantity: 200, unit: "g", scalable: true, group_it: "", group_en: "" },
    ],
    recipe_links: [],
    recipe_photos: [{ ordinal: 0, object_path: "recipes/pasta-di-prova/1.webp", alt_it: "Un piatto", alt_en: "A dish" }],
    ...extra,
  };
}

function tool(data: unknown) {
  const reads: string[] = [];
  const db = {
    from: (table: string) => ({
      select: () => ({
        eq: (column: string, value: string) => ({
          maybeSingle: () => {
            reads.push(`${table}.${column}=${value}`);
            return Promise.resolve({ data: structuredClone(data), error: null });
          },
        }),
      }),
    }),
    // Any write would fail the test: the tool is read-only.
    rpc: () => {
      throw new Error("verifica_ricetta must not call RPCs");
    },
  };
  let handler: ((input: Record<string, unknown>) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>) | undefined;
  let config: { annotations?: { readOnlyHint?: boolean } } | undefined;
  registerQuality({
    registerTool: (name: string, options: never, run: never) => {
      equal(name, "verifica_ricetta");
      config = options;
      handler = run;
    },
  } as never, db as never);
  return { call: handler!, reads, config: config! };
}

Deno.test("verifica_ricetta: coherent draft, read only", async () => {
  const { call, reads, config } = tool(row("180"));
  equal(config.annotations?.readOnlyHint, true);
  const result = await call({ id });
  ok(!result.isError);
  const data = JSON.parse(result.content[0].text);
  equal(data.id, id);
  equal(data.revision, 4);
  equal(data.esito, "coerente");
  deepStrictEqual(data.errori, []);
  deepStrictEqual(data.avvisi, []);
  deepStrictEqual(reads, [`recipes.id=${id}`]);
});

Deno.test("verifica_ricetta: a different number in English is an error", async () => {
  const { call, reads } = tool(row("200"));
  const data = JSON.parse((await call({ slug: "pasta-di-prova" })).content[0].text);
  deepStrictEqual(reads, ["recipes.slug=pasta-di-prova"]);
  equal(data.esito, "da correggere");
  ok(
    data.errori.some((item: { livello: string; messaggio: string }) =>
      item.livello === "errore" && /180/.test(item.messaggio) && /200/.test(item.messaggio)
    ),
    JSON.stringify(data),
  );
});

Deno.test("verifica_ricetta: pending English on a draft is a warning", async () => {
  const pending = row("180");
  pending.recipe_texts[1].translation_state = "pending";
  const { call } = tool(pending);
  const data = JSON.parse((await call({ id })).content[0].text);
  equal(data.esito, "coerente, con avvisi");
  ok(data.avvisi.some((item: { campo: string }) => item.campo === "recipe_texts.en"), JSON.stringify(data));
});

Deno.test("verifica_ricetta: unknown recipe", async () => {
  const { call } = tool(null);
  const result = await call({ id });
  equal(result.isError, true);
  match(result.content[0].text, /non trovata/);
});
