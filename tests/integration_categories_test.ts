// F2 · End-to-end test of the Antonino category tools against a disposable
// PostgreSQL + PostgREST with synthetic recipes. Skipped unless
// CATEGORIES_PGRST_URL and CATEGORIES_JWT_SECRET point to that isolated stack.
import { equal, match, ok } from "node:assert/strict";
import { serveMcp } from "../supabase/functions/_shared/mcp.ts";
import { registerCategories, registerRicettario } from "../supabase/functions/ricettario-mcp/handler.ts";

const rest = Deno.env.get("CATEGORIES_PGRST_URL");
const secret = Deno.env.get("CATEGORIES_JWT_SECRET");
const origin = "https://project.example";
const author = "11111111-1111-4111-8111-111111111111";
const client = "12345678-3000-4000-8000-000000000001";

const b64 = (bytes: Uint8Array | string) =>
  btoa(typeof bytes === "string" ? bytes : String.fromCharCode(...bytes))
    .replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
async function sign(claims: object) {
  const head = b64(JSON.stringify({ alg: "HS256", typ: "JWT" })) + "." + b64(JSON.stringify(claims));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret!), { name: "HMAC", hash: "SHA-256" },
    false, ["sign"]);
  return head + "." + b64(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(head))));
}

Deno.test({
  name: "Antonino manages categories end to end on an isolated database",
  ignore: !rest || !secret,
  sanitizeResources: false,
  sanitizeOps: false,
  async fn() {
    const priorFetch = globalThis.fetch;
    const settings = { SUPABASE_URL: origin, SUPABASE_ANON_KEY: "anon", MCP_PUBLIC_ORIGIN: origin };
    for (const [name, value] of Object.entries(settings)) Deno.env.set(name, value);
    const token = await sign({
      aud: "authenticated", role: "authenticated", sub: author, iss: origin + "/auth/v1",
      exp: Math.floor(Date.now() / 1000) + 600, client_id: client,
    });
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init as RequestInit);
      const url = new URL(request.url);
      if (url.pathname === "/auth/v1/user") return Response.json({ id: author });
      if (url.pathname.startsWith("/rest/v1/")) {
        const headers = new Headers(request.headers);
        // Anonymous Data API reads carry the publishable key, not a JWT.
        if (headers.get("authorization") === "Bearer anon") headers.delete("authorization");
        return priorFetch(rest + url.pathname.slice("/rest/v1".length) + url.search, {
          method: request.method, headers, body: request.method === "GET" ? undefined : await request.text(),
        });
      }
      throw new Error("Unexpected request " + url.href);
    };
    const handler = serveMcp("antonino", (server, db) => {
      registerRicettario(server, db);
      registerCategories(server, db);
    });
    let id = 0;
    const tool = async (name: string, args: object) => {
      const response = await handler(new Request(`${origin}/functions/v1/antonino`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream",
          Authorization: "Bearer " + token },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } }),
      }));
      const text = await response.text();
      const line = text.split("\n").find((entry) => entry.startsWith("data: "));
      const result = JSON.parse(line ? line.slice(6) : text).result;
      return { error: Boolean(result.isError), data: JSON.parse(result.content[0].text) };
    };
    const anon = async (path: string) => (await priorFetch(rest + path)).json();
    const uuid = () => crypto.randomUUID();
    try {
      // 0. Without the dedicated permission nothing changes.
      const denied = await tool("crea_categoria", { nome_it: "Sughi", nome_en: "Sauces", requestId: uuid() });
      ok(denied.error);
      match(denied.data.errore, /Permesso di gestione/);
      await priorFetch(rest + "/rpc/test_grant_manage", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });

      // 1. The current structure: eight historical categories.
      const listed = await tool("categorie_ricette", {});
      equal(listed.data.length, 8);

      // 2. Example categories are created hidden and stay off the public site.
      const sughi = await tool("crea_categoria", { nome_it: "Sughi", nome_en: "Sauces",
        descrizione_it: "Sughi e condimenti per la pasta", icona: "pot", requestId: uuid() });
      equal(sughi.data.status, "applied");
      for (const [it, en] of [["Ragù", "Ragù"], ["Salse", "Sauces and dips"], ["Fondi e riduzioni", "Stocks and reductions"]]) {
        const child = await tool("crea_categoria", { nome_it: it, nome_en: en, genitore: "sughi", requestId: uuid() });
        equal(child.data.status, "applied", JSON.stringify(child.data));
      }
      equal((await anon("/recipe_categories?select=slug")).length, 8);
      const duplicate = await tool("crea_categoria", { nome_it: "ragù", nome_en: "Other", genitore: "sughi",
        slug: "ragu-bis", requestId: uuid() });
      ok(duplicate.error);
      const cycle = await tool("sposta_categoria", { categoria: "sughi", genitore: "ragu", requestId: uuid() });
      ok(cycle.error);
      match(cycle.data.errore, /circolare/);

      // 3. Suggestion for a new recipe uses names and similar recipes.
      const suggestion = await tool("suggerisci_categoria", { titolo: "Ragù di manzo",
        ingredienti: ["macinato di manzo", "sedano", "carota"] });
      equal(suggestion.data.suggerimenti[0].slug, "ragu");

      // 4. Moving published recipes: preview first, nothing changes until confirmed.
      const recipes = await anon("/recipes?select=id,slug,revision&slug=in.(ragu-sintetico,salsa-sintetica)&order=slug");
      const move = await tool("sposta_ricette", { ricette: [recipes[0].id], destinazione: "ragu", requestId: uuid() });
      equal(move.data.status, "prepared");
      equal((await anon("/recipes?select=category&slug=eq.ragu-sintetico"))[0].category, "primi");
      const applied = await tool("conferma_operazione_categorie", { operazione: move.data.operation_id,
        impronta: move.data.preview_sha256 });
      equal(applied.data.status, "applied");
      const moved = (await anon("/recipes?select=id,category,revision&slug=eq.ragu-sintetico"))[0];
      equal(moved.category, "ragu");
      equal(moved.id, recipes[0].id);
      equal(moved.revision, recipes[0].revision + 1);
      // Hidden category: the recipe stays published and readable.
      equal((await anon("/recipes?select=slug&status=eq.published")).length, 3);

      // 5. Publishing the structure is an explicit, confirmed step.
      for (const slug of ["sughi", "ragu"]) {
        const shown = await tool("visibilita_categoria", { categoria: slug, visibile: true, requestId: uuid() });
        equal(shown.data.status, "prepared");
        await tool("conferma_operazione_categorie", { operazione: shown.data.operation_id, impronta: shown.data.preview_sha256 });
      }
      const publicSlugs = (await anon("/recipe_categories?select=slug,parent_id&order=sort_order")).map((row: { slug: string }) => row.slug);
      ok(publicSlugs.includes("sughi") && publicSlugs.includes("ragu") && !publicSlugs.includes("salse"));

      // 6. Rename with a new slug: the old link keeps working through the alias.
      const rename = await tool("modifica_categoria", { categoria: "secondi", nome_it: "Secondi piatti",
        slug: "secondi-piatti", requestId: uuid() });
      equal(rename.data.status, "prepared");
      await tool("conferma_operazione_categorie", { operazione: rename.data.operation_id, impronta: rename.data.preview_sha256 });
      equal((await anon("/recipe_category_aliases?select=slug&slug=eq.secondi")).length, 1);
      equal((await anon("/recipes?select=category&slug=eq.salsa-sintetica"))[0].category, "secondi-piatti");

      // 7. Merge a duplicate and restore it.
      const merge = await tool("unisci_categorie", { origine: "salse", destinazione: "fondi-e-riduzioni", requestId: uuid() });
      equal(merge.data.status, "prepared");
      const merged = await tool("conferma_operazione_categorie", { operazione: merge.data.operation_id,
        impronta: merge.data.preview_sha256 });
      equal(merged.data.status, "applied");
      const restore = await tool("ripristina_operazione_categorie", { operazione: merge.data.operation_id, requestId: uuid() });
      equal(restore.data.status, "prepared");
      const restored = await tool("conferma_operazione_categorie", { operazione: restore.data.operation_id,
        impronta: restore.data.preview_sha256 });
      equal(restored.data.status, "applied");
      const tree = await tool("struttura_categorie", {});
      ok(tree.data.categories.some((item: { slug: string; archived_at: string | null }) =>
        item.slug === "salse" && item.archived_at === null));

      // 8. Archiving a category with recipes is refused; history lists every operation.
      const archive = await tool("archivia_categoria", { categoria: "ragu", requestId: uuid() });
      ok(archive.error);
      match(archive.data.errore, /contiene ricette/);
      const history = await tool("storico_operazioni_categorie", { limite: 50 });
      ok(history.data.length >= 10);

      // 9. A stale preview is refused.
      const reorder = await tool("ordina_categorie", { ordine: ["dessert", "sughi"], requestId: uuid() });
      equal(reorder.data.status, "prepared");
      const other = await tool("modifica_categoria", { categoria: "dessert", descrizione_it: "Dolci", requestId: uuid() });
      await tool("conferma_operazione_categorie", { operazione: other.data.operation_id, impronta: other.data.preview_sha256 });
      const stale = await tool("conferma_operazione_categorie", { operazione: reorder.data.operation_id,
        impronta: reorder.data.preview_sha256 });
      ok(stale.error);
      match(stale.data.errore, /cambiata/);

      // 10. Search by a parent category includes its subcategories.
      const found = await tool("ricerca_ricette", { categoria: "sughi" });
      equal(found.data.ricette.map((item: { slug: string }) => item.slug).join(), "ragu-sintetico");
    } finally {
      globalThis.fetch = priorFetch;
    }
  },
});
