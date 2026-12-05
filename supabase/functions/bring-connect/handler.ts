import { body, digest, json } from "./http.ts";
import {
  asError,
  type Client,
  ConnectError,
  key,
  object,
  type Provider,
  type Store,
} from "./model.ts";
import { OAuth } from "./oauth.ts";
import { available, execute } from "./operations.ts";

const SERVER = {
  name: "bring-connect",
  title: "Bring Connect",
  version: "2.0.0",
};
const MODERN = "2026-07-28";
const LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26"];
const VERSIONS = [MODERN, ...LEGACY];
const PREFIX = "io.modelcontextprotocol/";
const METADATA = new Set([
  "/oauth-protected-resource",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-authorization-server",
  "/.well-known/openid-configuration",
]);
const ISSUER_ROUTES = new Set([
  "/oauth/authorize",
  "/oauth/register",
  "/oauth/token",
  "/oauth/revoke",
]);

export function createHandler(
  base: string,
  oauth: OAuth,
  provider: Provider,
  store: Store,
  probe: () => Promise<number>,
) {
  const origins = new Set([
    new URL(base).origin,
    "https://chatgpt.com",
    "https://claude.ai",
  ]);
  return async (request: Request): Promise<Response> => {
    const path = new URL(request.url).pathname.replace(
      /^\/(?:functions\/v1\/)?bring-connect(?=\/|$)/,
      "",
    ) || "/";
    if (path === "/oauth/jwks" && request.method === "GET") {
      return json({ keys: [] });
    }
    if (METADATA.has(path) && request.method === "GET") {
      return oauth.metadata(path);
    }
    const clientOrigin = request.headers.get("origin");
    if (clientOrigin !== null && !origins.has(clientOrigin)) {
      return json({ error: "origin_denied" }, 403);
    }
    if (ISSUER_ROUTES.has(path)) return await oauth.handle(request, path);
    if (path === "/health" && request.method === "GET") {
      return json({ status: "ok", version: SERVER.version });
    }
    const mcp = path === "/";
    if (!mcp && path !== "/api/v1") return json({ error: "not_found" }, 404);

    try {
      const match = /^Bearer (bc_(?:at|api)_[a-z0-9_-]{43})$/i.exec(
        request.headers.get("authorization") ?? "",
      );
      const expected = mcp ? "bc_at_" : "bc_api_";
      const token = match?.[1];
      const client = token?.startsWith(expected) &&
        await store.authorize(await digest(token), mcp ? "access" : "api");
      if (!client) {
        return json({ error: "unauthorized" }, 401, {
          "WWW-Authenticate": mcp
            ? oauth.challenge
            : 'Bearer realm="Bring Connect API"',
        });
      }
      if (request.method !== "POST") {
        return json({ error: "method_not_allowed" }, 405, { Allow: "POST" });
      }
      let data: unknown;
      const raw = await body(request, "application/json");
      try {
        data = JSON.parse(raw);
      } catch {
        if (mcp) return rpcError(null, -32700, "Parse error", 400);
        return json({ error: "invalid_json" }, 400);
      }
      if (mcp) return await rpc(request, data, client, provider, store);
      const envelope = object(data);
      const args = object(envelope?.arguments ?? {});
      if (
        !envelope || typeof envelope.operation !== "string" || !args ||
        Object.keys(envelope).some((field) =>
          field !== "operation" && field !== "arguments"
        )
      ) {
        throw new ConnectError("invalid_arguments", "Richiesta non valida.");
      }
      if (client.scopes.includes("setup")) {
        if (envelope.operation === "bring_probe" && !Object.keys(args).length) {
          return json({ result: { bring_http: await probe() } });
        }
        if (
          envelope.operation === "bring_resolve_casa" &&
          !Object.keys(args).length
        ) {
          const lists = (await provider.lists()).filter((list) =>
            key(list.name) === "casa"
          );
          if (lists.length !== 1) {
            throw new ConnectError(
              "casa_not_unique",
              "L'account deve avere una sola lista chiamata CASA.",
              409,
            );
          }
          const snapshot = await provider.read(lists[0].id);
          await provider.catalog(lists[0].id);
          return json({ result: { ...lists[0], shared: snapshot.shared } });
        }
      }
      return json({
        result: await execute(
          client,
          envelope.operation,
          args,
          provider,
          store,
        ),
      });
    } catch (error) {
      const failure = asError(error);
      return json(
        { error: { code: failure.code, message: failure.message } },
        failure.status,
      );
    }
  };
}

function rpcError(
  id: unknown,
  code: number,
  message: string,
  status = 200,
  data?: unknown,
) {
  return json({ jsonrpc: "2.0", id, error: { code, message, data } }, status);
}

function decodeHeader(header: string | null) {
  if (!header?.startsWith("=?base64?") || !header.endsWith("?=")) return header;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(atob(header.slice(9, -2)), (char) => char.charCodeAt(0)),
    );
  } catch {
    return null;
  }
}

async function rpc(
  request: Request,
  data: unknown,
  client: Client,
  provider: Provider,
  store: Store,
) {
  const call = object(data);
  const id = call?.id;
  const hasId = call && Object.hasOwn(call, "id");
  const validId = typeof id === "string" ||
    (typeof id === "number" && Number.isSafeInteger(id));
  if (
    !call || call.jsonrpc !== "2.0" || typeof call.method !== "string" ||
    (hasId && !validId)
  ) {
    return rpcError(null, -32600, "Invalid Request", 400);
  }
  if (!hasId) {
    if (!call.method.startsWith("notifications/")) {
      return rpcError(null, -32600, "Invalid notification", 400);
    }
    return new Response(null, {
      status: 202,
      headers: { "Cache-Control": "no-store" },
    });
  }
  const params = object(call.params ?? {});
  if (!params) return rpcError(id, -32602, "Invalid params", 400);
  const meta = object(params._meta);
  const version = request.headers.get("MCP-Protocol-Version");
  const requested = meta?.[PREFIX + "protocolVersion"];
  const modern = version === MODERN || typeof requested === "string";
  if (version && !VERSIONS.includes(version)) {
    return rpcError(
      id,
      modern ? -32022 : -32600,
      "Unsupported protocol version",
      400,
      { supported: VERSIONS, requested: version },
    );
  }
  if (modern) {
    if (
      typeof requested !== "string" ||
      !object(meta?.[PREFIX + "clientCapabilities"])
    ) {
      return rpcError(id, -32602, "Invalid params", 400);
    }
    const headerName = decodeHeader(request.headers.get("Mcp-Name"));
    const expectedName = call.method === "resources/read"
      ? params.uri
      : params.name;
    if (
      version !== requested ||
      request.headers.get("Mcp-Method") !== call.method ||
      (["tools/call", "resources/read", "prompts/get"].includes(call.method) &&
        headerName !== expectedName)
    ) {
      return rpcError(id, -32020, "Header mismatch", 400);
    }
  }
  const respond = (result: Record<string, unknown>) =>
    json({
      jsonrpc: "2.0",
      id,
      result: modern
        ? {
          resultType: "complete",
          ...result,
          _meta: { [PREFIX + "serverInfo"]: SERVER },
        }
        : result,
    });
  const capabilities = { tools: {} };
  switch (call.method) {
    case "initialize":
      if (modern) return rpcError(id, -32601, "Method not found", 404);
      if (
        typeof params.protocolVersion !== "string" ||
        !object(params.clientInfo) || !object(params.capabilities)
      ) {
        return rpcError(id, -32602, "Invalid params");
      }
      return respond({
        protocolVersion: LEGACY.includes(params.protocolVersion)
          ? params.protocolVersion
          : LEGACY[0],
        capabilities,
        serverInfo: SERVER,
      });
    case "server/discover":
      return respond({ capabilities, supportedVersions: VERSIONS });
    case "ping":
      return respond({});
    case "tools/list":
      if (params.cursor !== undefined) {
        return rpcError(id, -32602, "Invalid cursor");
      }
      return respond({ tools: available(client) });
    case "tools/call": {
      const args = object(params.arguments ?? {});
      if (typeof params.name !== "string" || !args) {
        return rpcError(id, -32602, "Invalid params");
      }
      try {
        const result = await execute(
          client,
          params.name,
          args,
          provider,
          store,
        );
        return respond({
          content: [{ type: "text", text: JSON.stringify(result) }],
          structuredContent: result,
        });
      } catch (error) {
        const failure = asError(error);
        return respond({
          isError: true,
          content: [{
            type: "text",
            text: JSON.stringify({
              code: failure.code,
              message: failure.message,
            }),
          }],
        });
      }
    }
    default:
      return rpcError(id, -32601, "Method not found", modern ? 404 : 200);
  }
}
