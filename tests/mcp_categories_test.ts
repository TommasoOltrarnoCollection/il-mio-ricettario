// F2 · MCP category tools with a simulated Supabase API (synthetic data only).
import { deepStrictEqual, equal, match, ok } from "node:assert/strict";
import { serveMcp } from "../supabase/functions/_shared/mcp.ts";
import { registerCategories, registerRicettario } from "../supabase/functions/ricettario-mcp/handler.ts";
import { slugify, subtreeSlugs, type TreeCategory } from "../supabase/functions/ricettario-mcp/categories.ts";

const origin = "https://project.example";
const user = "12345678-1000-4000-8000-000000000001";
const node = (id: string, slug: string, parent: string | null, extra: Partial<TreeCategory> = {}): TreeCategory => ({
  id, slug, parent_id: parent, name_it: slug, name_en: slug, description_it: "", description_en: "",
  sort_order: 0, visible: true, merged_into: null, archived_at: null, path: slug, depth: parent ? 2 : 1,
  public: true, published_recipes: 0, draft_recipes: 0, aliases: [], ...extra,
});
const tree = [
  node("a", "sughi", null, { aliases: ["condimenti"] }),
  node("b", "ragu", "a"),
  node("c", "salse", "a", { archived_at: "2026-12-01" }),
  node("d", "primi", null),
];

Deno.test("slugs and subtrees used by the category tools", () => {
  equal(slugify("Fondi e riduzioni"), "fondi-e-riduzioni");
  equal(slugify("  Ragù  alla Bolognese! "), "ragu-alla-bolognese");
  deepStrictEqual(subtreeSlugs(tree, "condimenti"), ["sughi", "ragu"]);
  deepStrictEqual(subtreeSlugs(tree, "inesistente"), ["inesistente"]);
});

Deno.test("Antonino exposes the category tools and holds structural changes for confirmation", async () => {
  const priorFetch = globalThis.fetch;
  const settings = { SUPABASE_URL: origin, SUPABASE_ANON_KEY: "test-key", MCP_PUBLIC_ORIGIN: origin };
  const old = Object.keys(settings).map((name) => [name, Deno.env.get(name)] as const);
  for (const [name, value] of Object.entries(settings)) Deno.env.set(name, value);
  const encode = (value: object) =>
    btoa(JSON.stringify(value)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  const token = encode({ alg: "HS256" }) + "." + encode({
    aud: "authenticated", role: "authenticated", sub: user, iss: origin + "/auth/v1",
    exp: Math.floor(Date.now() / 1000) + 600, client_id: "antonino-client",
  }) + ".dGVzdA";
  const calls: { path: string; body: unknown }[] = [];
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init as RequestInit);
    const url = new URL(request.url);
    const body = request.method === "POST" ? await request.json() : null;
    calls.push({ path: url.pathname + url.search, body });
    if (url.pathname === "/auth/v1/user") return Response.json({ id: user });
    if (url.pathname === "/rest/v1/rpc/mcp_connector") return Response.json("antonino");
    if (url.pathname === "/rest/v1/rpc/category_tree") return Response.json({ can_manage: true, categories: tree });
    if (url.pathname === "/rest/v1/rpc/category_request") {
      return Response.json({
        operation_id: "12345678-1000-4000-8000-0000000000aa", status: "prepared", requires_confirmation: true,
        preview_sha256: "a".repeat(64), expires_at: "2026-12-10T10:30:00Z", preview: { recipe_count: 3 },
      });
    }
    if (url.pathname === "/rest/v1/rpc/category_confirm") {
      return Response.json({ operation_id: "12345678-1000-4000-8000-0000000000aa", status: "applied" });
    }
    if (url.pathname === "/rest/v1/recipes") {
      return Response.json([{
        id: "r1", slug: "ragu-bianco", category: "ragu",
        recipe_texts: [{ locale: "it", title: "Ragù bianco", description: "" }],
        recipe_ingredients: [{ text_it: "Vitello macinato" }, { text_it: "Sedano" }],
      }]);
    }
    throw new Error("Unexpected request " + url.pathname);
  };
  try {
    const handler = serveMcp("antonino", (server, db) => {
      registerRicettario(server, db);
      registerCategories(server, db);
    });
    let id = 0;
    const call = async (method: string, params: object) => {
      const response = await handler(new Request(`${origin}/functions/v1/antonino`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream",
          Authorization: "Bearer " + token },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
      }));
      equal(response.status, 200);
      const text = await response.text();
      const line = text.split("\n").find((entry) => entry.startsWith("data: "));
      return JSON.parse(line ? line.slice(6) : text);
    };
    await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    const listed = await call("tools/list", {});
    const names = listed.result.tools.map((tool: { name: string }) => tool.name);
    for (const name of ["struttura_categorie", "crea_categoria", "modifica_categoria", "ordina_categorie",
      "sposta_categoria", "visibilita_categoria", "sposta_ricette", "unisci_categorie", "archivia_categoria",
      "conferma_operazione_categorie", "annulla_operazione_categorie", "ripristina_operazione_categorie",
      "storico_operazioni_categorie", "suggerisci_categoria", "categorie_ricette"]) {
      ok(names.includes(name), "missing tool " + name);
    }

    const merged = await call("tools/call", { name: "unisci_categorie", arguments: {
      origine: "ragu-doppio", destinazione: "ragu", requestId: "12345678-1000-4000-8000-0000000000bb" } });
    const text = merged.result.content[0].text;
    match(text, /NON ancora applicata/);
    match(text, /conferma_operazione_categorie/);
    deepStrictEqual(calls.find((entry) => entry.path === "/rest/v1/rpc/category_request")?.body, {
      p_kind: "merge", p_params: { source: "ragu-doppio", target: "ragu" },
      p_request_id: "12345678-1000-4000-8000-0000000000bb",
    });

    // New categories are always created hidden, with a generated slug.
    calls.length = 0;
    await call("tools/call", { name: "crea_categoria", arguments: {
      nome_it: "Fondi e riduzioni", nome_en: "Stocks and reductions", genitore: "sughi",
      requestId: "12345678-1000-4000-8000-0000000000cc" } });
    deepStrictEqual((calls.find((entry) => entry.path === "/rest/v1/rpc/category_request")?.body as
      { p_params: object }).p_params, {
      slug: "fondi-e-riduzioni", name_it: "Fondi e riduzioni", name_en: "Stocks and reductions",
      parent: "sughi", visible: false,
    });

    const invalid = await call("tools/call", { name: "conferma_operazione_categorie", arguments: {
      operazione: "12345678-1000-4000-8000-0000000000aa", impronta: "non-valida" } });
    ok(invalid.result?.isError || invalid.error, "confirmation without a valid fingerprint accepted");

    // Category filter includes subcategories and former slugs.
    calls.length = 0;
    await call("tools/call", { name: "ricerca_ricette", arguments: { categoria: "condimenti" } });
    match(calls.find((entry) => entry.path.startsWith("/rest/v1/recipes"))?.path ?? "",
      /category=in\.%28sughi%2Cragu%29/);

    const suggestion = await call("tools/call", { name: "suggerisci_categoria", arguments: {
      titolo: "Ragù di vitello", ingredienti: ["vitello", "sedano"] } });
    match(suggestion.result.content[0].text, /"slug":"ragu"/);
  } finally {
    globalThis.fetch = priorFetch;
    for (const [name, value] of old) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});
