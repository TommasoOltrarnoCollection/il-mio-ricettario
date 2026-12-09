import { deepStrictEqual, equal, match, ok } from "node:assert/strict";
import { serveMcp } from "../supabase/functions/_shared/mcp.ts";
import { registerRicettario } from "../supabase/functions/ricettario-mcp/handler.ts";
import { registerLab } from "../supabase/functions/ricettario-mcp/lab.ts";

// Strumenti del laboratorio su Antonino, con PostgREST simulato: verifica
// nomi, traduzione degli input verso le RPC e messaggi di errore.
const origin = "https://project.example";
const user = "12345678-1000-4000-8000-000000000001";
const recipe = "aaaaaaaa-0000-4000-8000-000000000001";
const trial = "aaaaaaaa-0000-4000-8000-000000000002";
const request = "aaaaaaaa-0000-4000-8000-000000000003";
const folder = "bbbbbbbb-0000-4000-8000-000000000001";

const required = [
  "salva_ricetta_da_provare",
  "lista_ricette_da_provare",
  "modifica_ricetta_sperimentale",
  "registra_prova_ricetta",
  "aggiungi_nota_ricetta",
  "aggiungi_foto_prova",
  "storico_prove_ricetta",
  "conferma_ricetta",
  "prepara_ricetta_definitiva",
  "pubblica_ricetta",
  "archivia_ricetta_sperimentale",
];

Deno.test("Antonino espone gli strumenti del laboratorio e li collega alle RPC private", async () => {
  const priorFetch = globalThis.fetch;
  const settings = { SUPABASE_URL: origin, SUPABASE_ANON_KEY: "test-key", MCP_PUBLIC_ORIGIN: origin };
  const old = Object.keys(settings).map((name) => [name, Deno.env.get(name)] as const);
  for (const [name, value] of Object.entries(settings)) Deno.env.set(name, value);
  const encode = (value: object) =>
    btoa(JSON.stringify(value)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  const token = encode({ alg: "HS256" }) + "." + encode({
    aud: "authenticated",
    role: "authenticated",
    sub: user,
    iss: origin + "/auth/v1",
    exp: Math.floor(Date.now() / 1000) + 600,
    client_id: "antonino-client",
  }) + ".dGVzdA";
  const calls: { path: string; body: unknown }[] = [];
  let labState = "in_sperimentazione";
  globalThis.fetch = async (input, init) => {
    const req = new Request(input, init as RequestInit);
    const url = new URL(req.url);
    const body = req.method === "POST" && url.pathname.startsWith("/rest/") ? await req.json() : null;
    calls.push({ path: url.pathname, body });
    if (url.pathname === "/auth/v1/user") return Response.json({ id: user });
    if (url.pathname === "/rest/v1/rpc/mcp_connector") return Response.json("antonino");
    if (url.pathname === "/rest/v1/rpc/lab_history") {
      return Response.json({ laboratorio: { state: labState }, prove: [] });
    }
    if (url.pathname === "/rest/v1/rpc/lab_record_trial") {
      return Response.json({ trial_id: trial, trial_number: 2, recipe_revision: 3, state: "in_sperimentazione" });
    }
    if (url.pathname === "/rest/v1/rpc/lab_prepare") {
      return Response.json({
        recipe_id: recipe,
        revision: 4,
        state: "confermata",
        ready: false,
        problems: ["traduzione inglese mancante"],
      });
    }
    if (url.pathname === "/rest/v1/rpc/lab_list") {
      return Response.json({ code: "42501", message: "lab owner permission required" }, { status: 403 });
    }
    if (url.pathname === "/rest/v1/rpc/lab_photo_folder") return Response.json(folder);
    if (url.pathname.startsWith("/storage/v1/object/recipe-lab-photos/")) return Response.json({ Key: "ok" });
    if (url.pathname === "/rest/v1/rpc/lab_add_trial_photo") {
      return Response.json({ photo_id: request, object_path: (body as { p_object_path: string }).p_object_path });
    }
    if (url.pathname === "/rest/v1/rpc/mcp_edit_recipe") {
      return Response.json({ code: "42501", message: "lab recipe must be prepared for publication" }, {
        status: 403,
      });
    }
    throw new Error("Unexpected request " + url.pathname);
  };
  const handler = serveMcp("antonino", (server, db) => {
    registerRicettario(server, db);
    registerLab(server, db);
  });
  const rpc = async (method: string, params: object) => {
    const response = await handler(
      new Request(`${origin}/functions/v1/antonino`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    );
    equal(response.status, 200);
    const text = await response.text();
    const json = text.trim().startsWith("{") ? text : text.split("\n").find((line) => line.startsWith("data:"))!.slice(5);
    return JSON.parse(json).result;
  };
  const tool = async (name: string, args: object) => {
    const result = await rpc("tools/call", { name, arguments: args });
    return { error: Boolean(result.isError), data: JSON.parse(result.content[0].text) };
  };
  try {
    const listed = await rpc("tools/list", {});
    const names = listed.tools.map((entry: { name: string }) => entry.name);
    for (const name of required) ok(names.includes(name), name);

    const recorded = await tool("registra_prova_ricetta", {
      id: recipe,
      requestId: request,
      prova: {
        data: "2026-12-09",
        valutazione: 4,
        risultato: "Buona",
        temperature_effettive: "160 °C",
        modifiche_prossima_prova: "Meno zucchero",
      },
    });
    equal(recorded.error, false);
    deepStrictEqual(calls.find((call) => call.path.endsWith("/lab_record_trial"))?.body, {
      p_id: recipe,
      p_trial: {
        tried_on: "2026-12-09",
        rating: 4,
        outcome: "Buona",
        actual_temperatures: "160 °C",
        next_changes: "Meno zucchero",
      },
      p_request_id: request,
    });

    const rating = await rpc("tools/call", {
      name: "registra_prova_ricetta",
      arguments: { id: recipe, requestId: request, prova: { valutazione: 6 } },
    });
    ok(rating.isError);

    const prepared = await tool("prepara_ricetta_definitiva", { id: recipe, revision: 4 });
    equal(prepared.data.ready, false);
    equal(prepared.data.procedura.length, 12);

    const denied = await tool("lista_ricette_da_provare", {});
    equal(denied.error, true);
    match(denied.data.errore, /riservato al titolare/);

    const blocked = await tool("pubblica_ricetta", { id: recipe, revision: 4, requestId: request });
    equal(blocked.error, true);
    match(blocked.data.errore, /prepara_ricetta_definitiva/);

    // Una foto WebP minima finisce nel bucket privato, nel percorso della prova.
    const webp = btoa("RIFF\u0000\u0000\u0000\u0000WEBPVP8 " + "\u0000".repeat(20));
    const photo = await tool("aggiungi_foto_prova", {
      id: recipe,
      prova_id: trial,
      requestId: request,
      mime: "image/webp",
      base64: webp,
    });
    equal(photo.error, false);
    match(photo.data.object_path, new RegExp(`^${folder}/lab/${recipe}/${trial}/${request}-[0-9a-f]{20}\\.webp$`));
    ok(calls.some((call) => call.path.startsWith("/storage/v1/object/recipe-lab-photos/")));
    ok(!calls.some((call) => call.path.includes("/recipe-photos/")));

    labState = "pubblicata";
    const closed = await tool("modifica_ricetta_sperimentale", {
      id: recipe,
      revision: 5,
      requestId: request,
      campi: { difficulty: 2 },
    });
    equal(closed.error, true);
    match(closed.data.errore, /pubblicata o archiviata/);
  } finally {
    globalThis.fetch = priorFetch;
    for (const [name, value] of old) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});
