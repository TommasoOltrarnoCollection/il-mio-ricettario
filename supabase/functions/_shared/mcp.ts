import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { createClient } from "@supabase/supabase-js";

export type Connector = "ricettario-mcp" | "bring-connect" | "antonino";
export type Database = ReturnType<typeof database>;

export class ToolError extends Error {}

export function supabaseKey(keys: "PUBLISHABLE" | "SECRET", legacy: string) {
  const values = Deno.env.get(`SUPABASE_${keys}_KEYS`);
  if (values) {
    const key = JSON.parse(values)?.default;
    if (typeof key === "string" && key) return key;
  }
  return Deno.env.get(legacy);
}

export function database(token: string) {
  const url = Deno.env.get("SUPABASE_URL");
  const key = supabaseKey("PUBLISHABLE", "SUPABASE_ANON_KEY");
  if (!url || !key) throw new ToolError("Configurazione Supabase mancante.");
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
}

export function message(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data) }] };
}

export function safeTool<Input, Output>(handler: (input: Input) => Promise<Output> | Output) {
  return async (input: Input) => {
    try {
      return await handler(input);
    } catch (error) {
      return {
        isError: true,
        ...message({ errore: error instanceof ToolError ? error.message : "Operazione non riuscita." }),
      };
    }
  };
}

export function bearer(request: Request) {
  return /^Bearer ([^\s,]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
}

export async function oauthDatabase(token: string | undefined, connector: Connector, issuer: string) {
  if (!token || token.length > 8192) return null;
  try {
    const db = database(token);
    const { data: claims, error: validationError } = await db.auth.getClaims(token);
    if (
      validationError || !claims || claims.claims.iss !== issuer ||
      claims.claims.aud !== "authenticated" || claims.claims.role !== "authenticated" ||
      claims.claims.is_anonymous || typeof claims.claims.client_id !== "string"
    ) return null;
    const { data, error } = await db.rpc("mcp_connector");
    return !error && data === connector ? db : null;
  } catch {
    return null;
  }
}

export function serveMcp(
  name: Connector,
  register: (server: McpServer, db: Database) => void,
  backend?: (request: Request) => Promise<Response>,
) {
  return async (request: Request) => {
    // Use a trusted project origin, so proxy headers cannot change the issuer
    // or the resource the MCP client discovers.
    const host = Deno.env.get("MCP_PUBLIC_ORIGIN") ?? Deno.env.get("SUPABASE_URL");
    if (!host) return new Response(null, { status: 503 });
    const origin = new URL(host).origin;
    const issuer = `${origin}/auth/v1`;
    const path = `/functions/v1/${name}`;
    const resource = `${origin}${path}`;
    const metadata = `${resource}/oauth-protected-resource`;
    const incoming = new URL(request.url).pathname.replace(/^\/functions\/v1(?=\/)/, "");
    const clientOrigin = request.headers.get("origin");
    if (clientOrigin !== null && ![origin, "https://claude.ai", "https://chatgpt.com"].includes(clientOrigin)) {
      return new Response(null, { status: 403 });
    }
    if (request.method === "GET" && incoming === `/${name}/oauth-protected-resource`) {
      return Response.json({
        resource,
        authorization_servers: [issuer],
        bearer_methods_supported: ["header"],
      }, { headers: { "Cache-Control": "no-store" } });
    }
    if (backend && incoming === `/${name}/api/v1`) return backend(request);
    if (incoming !== `/${name}` && incoming !== `/${name}/`) {
      return new Response(null, { status: 404 });
    }
    const db = await oauthDatabase(bearer(request), name, issuer);
    if (!db) {
      return new Response(null, {
        status: 401,
        headers: {
          "WWW-Authenticate": `Bearer resource_metadata="${metadata}"`,
          "Cache-Control": "no-store",
        },
      });
    }
    const handler = createMcpHandler(() => {
      const server = new McpServer({ name, title: name === "antonino" ? "Antonino MCP" : undefined, version: "1.0.0" });
      register(server, db);
      return server;
    });
    const response = await handler.fetch(request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  };
}
