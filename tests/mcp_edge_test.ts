import { deepStrictEqual, equal, match, rejects } from "node:assert/strict";
import { createHash } from "node:crypto";
import { connectBring } from "@micsob/bring-api-client";
import { z } from "zod";
import { serveMcp } from "../supabase/functions/_shared/mcp.ts";
import { authorizedBackend, execute } from "../supabase/functions/bring-connect/handler.ts";
import { callBring } from "../supabase/functions/antonino/bring.ts";
import { isCleanWebp, uploadPhoto } from "../supabase/functions/antonino/photo-upload.ts";

const origin = "https://project.example";
const id = "12345678-1000-4000-8000-000000000001";
const foreign = "12345678-1000-4000-8000-000000000003";

Deno.test("Antonino photo upload checks the site and requires an editor session", async () => {
  const endpoint = "https://project.example/functions/v1/antonino/photo-upload";
  const site = "https://ricette.oltrarnocollection.it";
  const noOrigin = await uploadPhoto(new Request(endpoint));
  equal(noOrigin.status, 403);
  const preflight = await uploadPhoto(new Request(endpoint, { method: "OPTIONS", headers: { Origin: site } }));
  equal(preflight.status, 204);
  equal(preflight.headers.get("access-control-allow-origin"), site);
  const unsignedIn = await uploadPhoto(new Request(endpoint, { headers: { Origin: site } }));
  equal(unsignedIn.status, 401);
});

Deno.test("Antonino photo validation rejects metadata, trailing chunks and oversized dimensions", () => {
  // A synthetic container header for an ordinary 16×16 lossy VP8 keyframe.
  const clean = Uint8Array.from([
    ...new TextEncoder().encode("RIFF"), 22, 0, 0, 0, ...new TextEncoder().encode("WEBPVP8 "),
    10, 0, 0, 0, 0, 0, 0, 0x9d, 1, 0x2a, 16, 0, 16, 0,
  ]);
  equal(isCleanWebp(clean), true);
  const metadata = Uint8Array.from([...clean, ...new TextEncoder().encode("EXIF\u0000\u0000\u0000\u0000")]);
  metadata[4] += 8;
  equal(isCleanWebp(metadata), false);
  const oversized = clean.slice();
  oversized[27] = 8;
  equal(isCleanWebp(oversized), false);
  equal(isCleanWebp(clean.subarray(0, 28)), false);
});

Deno.test("MCP discovery, origin and OAuth client isolation", async () => {
  const priorFetch = globalThis.fetch;
  const settings = { SUPABASE_URL: origin, SUPABASE_ANON_KEY: "test-key", MCP_PUBLIC_ORIGIN: origin };
  const old = Object.keys(settings).map((name) => [name, Deno.env.get(name)] as const);
  for (const [name, value] of Object.entries(settings)) Deno.env.set(name, value);
  const claims = {
    aud: "authenticated",
    role: "authenticated",
    sub: id,
    iss: origin + "/auth/v1",
    exp: Math.floor(Date.now() / 1000) + 600,
  };
  const encode = (value: object) =>
    btoa(JSON.stringify(value)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  // Supabase's HS256 validation path checks the token with the Auth server.
  const bearer = (clientId: string) =>
    encode({ alg: "HS256" }) + "." + encode({ ...claims, client_id: clientId }) + ".dGVzdA";
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init as RequestInit);
    const url = new URL(request.url);
    const auth = request.headers.get("authorization");
    if (url.pathname === "/auth/v1/user") return Response.json({ id });
    if (url.pathname === "/rest/v1/rpc/mcp_connector") {
      const connector = auth === "Bearer " + bearer("recipe") ? "ricettario-mcp" : "bring-connect";
      return Response.json(connector);
    }
    throw new Error("Unexpected request");
  };
  try {
    const handler = serveMcp("ricettario-mcp", (server) => {
      server.registerTool("leggi", { inputSchema: z.object({}) }, () => ({
        content: [{ type: "text", text: "ok" }],
      }));
    });
    const resource = `${origin}/functions/v1/ricettario-mcp`;
    const call = (token?: string, method = "initialize", params: object = {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    }) =>
      handler(
        new Request(resource, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            ...(token ? { Authorization: "Bearer " + token } : {}),
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        }),
      );
    const rejected = await call();
    equal(rejected.status, 401);
    match(rejected.headers.get("www-authenticate") ?? "", /oauth-protected-resource/);
    const metadata = await handler(new Request(resource + "/oauth-protected-resource"));
    deepStrictEqual(await metadata.json(), {
      resource,
      authorization_servers: [origin + "/auth/v1"],
      bearer_methods_supported: ["header"],
    });
    const invalidOrigin = await handler(new Request(resource, { headers: { Origin: "https://other.example" } }));
    equal(invalidOrigin.status, 403);
    equal((await call(bearer("bring"))).status, 401);
    const initialized = await call(bearer("recipe"));
    equal(initialized.status, 200);
    match(await initialized.text(), /2025-06-18/);
    const listed = await call(bearer("recipe"), "tools/list", {});
    equal(listed.status, 200);
    match(await listed.text(), /"name":"leggi"/);
  } finally {
    globalThis.fetch = priorFetch;
    for (const [name, value] of old) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});

Deno.test("The Bring library runs on Deno with simulated API responses", async () => {
  const purchase = [{ name: "Caffè", specification: "1 pacco" }];
  const same = { listId: id, nome: "CAFFE" };
  let mutations = 0;
  let locked = false;
  const bring = await connectBring({ email: "setup@example.test", password: "example" }, {
    fetch: async (input, init) => {
      const request = new Request(input, init as RequestInit);
      const url = new URL(request.url);
      if (url.pathname.endsWith("/bringauth")) {
        return Response.json({ name: "Fixture", uuid: id, access_token: "mock", refresh_token: "mock-refresh" });
      }
      equal(request.headers.get("authorization"), "Bearer mock");
      if (url.pathname.endsWith("/lists")) {
        return Response.json({ lists: [{ listUuid: id, name: "Condivisa" }, { listUuid: foreign, name: "Altra" }] });
      }
      if (request.method === "PUT") {
        mutations++;
        const body = new URLSearchParams(await request.text());
        if (body.get("remove")) purchase.splice(0, 1);
        else purchase[0].specification = body.get("specification") ?? "";
        return new Response(null, { status: 204 });
      }
      equal(url.pathname.endsWith(id), true);
      return Response.json({ purchase, recently: [] });
    },
  });
  const allowed = new Set([id]);
  const lease = async (_listId: string, _token: string, acquire: boolean) => {
    if (acquire && locked) return false;
    locked = acquire;
    return true;
  };
  deepStrictEqual(await execute({ azione: "liste" }, bring, allowed, lease), {
    liste: [{ id, nome: "Condivisa" }],
  });
  await rejects(() => execute({ azione: "leggi", listId: foreign }, bring, allowed, lease), /non disponibile/);
  const existing = await execute({ azione: "aggiungi", ...same, quantita: "2 pacchi" }, bring, allowed, lease);
  equal("stato" in existing && existing.stato, "gia_presente");
  equal(mutations, 0);
  await execute({ azione: "modifica", ...same, quantita: "2 pacchi", precedente: "1 pacco" }, bring, allowed, lease);
  equal(purchase[0].specification, "2 pacchi");
  await execute({ azione: "modifica", ...same, quantita: "2 pacchi", precedente: "1 pacco" }, bring, allowed, lease);
  equal(mutations, 1);
  await execute({ azione: "rimuovi", ...same }, bring, allowed, lease);
  await execute({ azione: "rimuovi", ...same }, bring, allowed, lease);
  equal(mutations, 2);
  equal(locked, false);
});

Deno.test("Oltrarno backend accepts only its own server credential", async () => {
  const key = "a".repeat(64);
  const expected = createHash("sha256").update(key).digest("hex");
  equal(await authorizedBackend(key, expected), true);
  equal(await authorizedBackend("b".repeat(64), expected), false);
  equal(await authorizedBackend("not-a-service-token", expected), false);
  equal(await authorizedBackend(key, undefined), false);
});

Deno.test("Antonino sends shopping items only to the scoped Bring Connect gateway", async () => {
  const token = "bc_api_" + "b".repeat(43);
  const settings = { MCP_PUBLIC_ORIGIN: origin, BRING_ANTONINO_TOKEN: token };
  const old = Object.keys(settings).map((name) => [name, Deno.env.get(name)] as const);
  for (const [name, value] of Object.entries(settings)) Deno.env.set(name, value);
  const args = { list_id: id, items: [{ name: "Farina", quantity: "400 g" }] };
  try {
    const sent = await callBring("bring_add_items", args, async (input, init) => {
      const request = new Request(input, init as RequestInit);
      equal(request.url, origin + "/functions/v1/bring-connect/api/v1");
      equal(request.method, "POST");
      equal(request.redirect, "error");
      equal(request.headers.get("authorization"), "Bearer " + token);
      deepStrictEqual(await request.json(), { operation: "bring_add_items", arguments: args });
      return Response.json({ result: { added: ["Farina"] } });
    });
    deepStrictEqual(sent, { added: ["Farina"] });
    await rejects(
      () => callBring("bring_list_items", { list_id: foreign }, async () => new Response(null, { status: 403 })),
      /non autorizzati/,
    );
    Deno.env.delete("BRING_ANTONINO_TOKEN");
    await rejects(() => callBring("bring_list_lists", {}, async () => {
      throw new Error("No outbound request expected");
    }), /non è ancora abilitato/);
  } finally {
    for (const [name, value] of old) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});

Deno.test("Antonino reads its Vault credential without forwarding the project key", async () => {
  const origin = "https://safe-project.example.test";
  const service = "sb_secret_fixture";
  const token = "bc_api_" + "Z".repeat(43);
  const settings = {
    SUPABASE_URL: origin,
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: service }),
  };
  const old = Object.keys(settings).map((name) =>
    [name, Deno.env.get(name)] as const
  );
  Object.entries(settings).forEach(([name, value]) =>
    Deno.env.set(name, value)
  );
  const calls: string[] = [];
  try {
    const result = await callBring(
      "bring_list_lists",
      {},
      async (input, init) => {
        const request = new Request(input, init);
        calls.push(request.url);
        if (request.url.endsWith("/antonino_bring_credential")) {
          equal(request.headers.get("apikey"), service);
          equal(request.headers.get("authorization"), null);
          return Response.json(token);
        }
        equal(request.headers.get("apikey"), null);
        equal(request.headers.get("authorization"), "Bearer " + token);
        return Response.json({ result: { lists: [{ name: "Casa" }] } });
      },
    );
    deepStrictEqual(result, { lists: [{ name: "Casa" }] });
    deepStrictEqual(calls, [
      origin + "/rest/v1/rpc/antonino_bring_credential",
      origin + "/functions/v1/bring-connect/api/v1",
    ]);
  } finally {
    for (const [name, value] of old) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});
