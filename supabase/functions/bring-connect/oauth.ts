import { type Rpc } from "./database.ts";
import { basic, body, digest, json, proof, randomToken } from "./http.ts";
import { asError, object, UUID } from "./model.ts";

const METHODS = ["none", "client_secret_basic", "client_secret_post"];
const PKCE = /^[A-Za-z0-9_-]{43}$/;
const OPAQUE = /^[a-z0-9_-]{43}$/i;
const FORM = "application/x-www-form-urlencoded";
const SCOPE = "bring";

type Registration = { name: string; redirects: string[]; method: string };

export class OAuth {
  readonly resource: string;
  readonly challenge: string;

  constructor(readonly base: string, private readonly rpc: Rpc) {
    this.resource = base;
    this.challenge = 'Bearer resource_metadata="' + base +
      '/.well-known/oauth-protected-resource", scope="bring"';
  }

  metadata(path: string) {
    if (
      path === "/oauth-protected-resource" ||
      path === "/.well-known/oauth-protected-resource"
    ) {
      return json({
        resource: this.resource,
        authorization_servers: [this.base],
        scopes_supported: [SCOPE],
        bearer_methods_supported: ["header"],
        resource_name: "Bring Connect",
      });
    }
    return json({
      issuer: this.base,
      jwks_uri: this.base + "/oauth/jwks",
      subject_types_supported: ["public"],
      authorization_endpoint: this.base + "/oauth/authorize",
      token_endpoint: this.base + "/oauth/token",
      registration_endpoint: this.base + "/oauth/register",
      revocation_endpoint: this.base + "/oauth/revoke",
      scopes_supported: [SCOPE],
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: METHODS,
      revocation_endpoint_auth_methods_supported: METHODS,
      authorization_response_iss_parameter_supported: true,
    });
  }

  private resourceValid(data: URLSearchParams) {
    const resources = data.getAll("resource");
    return resources.length === 0 ||
      (resources.length === 1 && resources[0] === this.resource);
  }

  async handle(request: Request, path: string): Promise<Response> {
    const get = path === "/oauth/authorize";
    if (request.method !== (get ? "GET" : "POST")) {
      return json({ error: "invalid_request" }, 405, {
        Allow: get ? "GET" : "POST",
      });
    }
    try {
      if (get) return await this.authorize(request);
      if (path === "/oauth/register") return await this.register(request);
      return await this.token(request, path === "/oauth/revoke");
    } catch (error) {
      const failure = asError(error);
      return json({
        error: failure.status < 500
          ? "invalid_request"
          : "temporarily_unavailable",
      }, failure.status);
    }
  }

  private async register(request: Request) {
    const raw = await body(request, "application/json", 10000);
    let data: Record<string, unknown> | undefined;
    try {
      data = object(JSON.parse(raw));
    } catch {
      return json({ error: "invalid_client_metadata" }, 400);
    }
    if (
      !data || !Array.isArray(data.redirect_uris) ||
      !data.redirect_uris.length ||
      data.redirect_uris.length > 10 ||
      !data.redirect_uris.every((uri) => this.validRedirect(uri))
    ) {
      return json({ error: "invalid_redirect_uri" }, 400);
    }
    const method = data.token_endpoint_auth_method ?? "client_secret_basic";
    if (typeof method !== "string" || !METHODS.includes(method)) {
      return json({ error: "invalid_client_metadata" }, 400);
    }
    const redirect_uris = [...new Set<string>(data.redirect_uris)];
    const client_id = crypto.randomUUID();
    const client_secret = method === "none"
      ? undefined
      : randomToken("bc_oauth_");
    const client_name = typeof data.client_name === "string"
      ? data.client_name.replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 100)
      : "Client MCP";
    const registered = await this.rpc("register", {
      client: client_id,
      name: client_name,
      redirects: redirect_uris,
      method,
      secret: client_secret ? await digest(client_secret) : null,
    });
    if (!registered) {
      return json({ error: "temporarily_unavailable" }, 429, {
        "Retry-After": "3600",
      });
    }
    return json({
      client_id,
      client_name,
      redirect_uris,
      ...(client_secret ? { client_secret, client_secret_expires_at: 0 } : {}),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      token_endpoint_auth_method: method,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      scope: SCOPE,
    }, 201);
  }

  private validRedirect(value: unknown): value is string {
    if (
      typeof value !== "string" || value.length > 1500 || /[\s\\#]/.test(value)
    ) return false;
    try {
      const url = new URL(value);
      if (
        url.username || url.password || url.origin === new URL(this.base).origin
      ) return false;
      const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(
        url.hostname,
      );
      return url.protocol === "https:" ||
        (url.protocol === "http:" && loopback);
    } catch {
      return false;
    }
  }

  private async authorize(request: Request) {
    const params = new URL(request.url).searchParams;
    if (duplicate(params)) return json({ error: "invalid_request" }, 400);
    const clientId = params.get("client_id") ?? "";
    const redirect = params.get("redirect_uri") ?? "";
    if (!UUID.test(clientId) || !this.validRedirect(redirect)) {
      return json({ error: "invalid_request" }, 400);
    }
    const client = await this.rpc("client", { client: clientId }) as
      | Registration
      | null;
    if (!client || !client.redirects.includes(redirect)) {
      return json({ error: "invalid_request" }, 400);
    }
    const callback = new URL(redirect);
    callback.searchParams.set("iss", this.base);
    const state = params.get("state");
    if (state !== null) callback.searchParams.set("state", state);
    const go = (reason: string, code = false) => {
      callback.searchParams.set(code ? "code" : "error", reason);
      return new Response(null, {
        status: 302,
        headers: {
          Location: callback.href,
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        },
      });
    };
    if (params.get("response_type") !== "code") {
      return go("unsupported_response_type");
    }
    if (
      params.has("response_mode") && params.get("response_mode") !== "query"
    ) return go("invalid_request");
    if (params.has("scope") && params.get("scope") !== SCOPE) {
      return go("invalid_scope");
    }
    if (!this.resourceValid(params)) return go("invalid_target");
    const challenge = params.get("code_challenge") ?? "";
    if (
      params.get("code_challenge_method") !== "S256" || !PKCE.test(challenge)
    ) return go("invalid_request");
    const approval = basic(request.headers.get("authorization"));
    const code = randomToken("bc_code_");
    if (
      approval?.[0] === "bring" && approval[1].startsWith("bc_link_") &&
      OPAQUE.test(approval[1].slice(8))
    ) {
      const granted = await this.rpc("issue", {
        client: clientId,
        redirect,
        challenge,
        link: await digest(approval[1]),
        code: await digest(code),
      });
      if (granted === true) return go(code, true);
    }
    return new Response(
      "Bring Connect. Inserisci il nome utente bring e il codice monouso. Per rifiutare, annulla nel browser.",
      {
        status: 401,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          "Content-Security-Policy":
            "default-src 'none'; frame-ancestors 'none'",
          "X-Frame-Options": "DENY",
          "WWW-Authenticate": 'Basic realm="Bring Connect - CASA - ' +
            callback.hostname.slice(0, 120) + '", charset="UTF-8"',
        },
      },
    );
  }

  private async token(request: Request, revoke: boolean) {
    const params = new URLSearchParams(await body(request, FORM, 10000));
    if (duplicate(params)) return json({ error: "invalid_request" }, 400);
    if (!this.resourceValid(params)) {
      return json({ error: "invalid_target" }, 400);
    }
    const header = request.headers.get("authorization");
    const auth = basic(header);
    if (header && !auth) return json({ error: "invalid_client" }, 401);
    if (auth && (params.has("client_secret") || params.has("client_id"))) {
      return json({ error: "invalid_request" }, 400);
    }
    const client = auth?.[0] ?? params.get("client_id") ?? "";
    const secret = auth?.[1] ?? params.get("client_secret");
    if (!UUID.test(client) || (secret && secret.length > 180)) {
      return json({ error: "invalid_client" }, 401);
    }
    const method = auth
      ? "client_secret_basic"
      : params.has("client_secret")
      ? "client_secret_post"
      : "none";
    const credentials = {
      client,
      secret: secret === null ? null : await digest(secret),
      method,
    };
    if (revoke) {
      const token = params.get("token");
      if (!token || token.length > 120) {
        return json({ error: "invalid_request" }, 400);
      }
      const result = object(
        await this.rpc("revoke", {
          ...credentials,
          source: await digest(token),
        }),
      );
      return result?.error ? json(result, 401) : json({});
    }
    const grant = params.get("grant_type");
    const exchange = grant === "authorization_code";
    if (!exchange && grant !== "refresh_token") {
      return json({ error: "unsupported_grant_type" }, 400);
    }
    if (params.has("scope") && params.get("scope") !== SCOPE) {
      return json({ error: "invalid_scope" }, 400);
    }
    const source = params.get(exchange ? "code" : "refresh_token");
    const verifier = params.get("code_verifier") ?? "";
    const redirect = params.get("redirect_uri");
    if (
      !source || source.length > 120 || (exchange &&
        (!redirect || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)))
    ) {
      return json({ error: "invalid_grant" }, 400);
    }
    const access_token = randomToken("bc_at_");
    const refresh_token = randomToken("bc_rt_");
    const result = await this.rpc(exchange ? "exchange" : "refresh", {
      ...credentials,
      source: await digest(source),
      challenge: exchange ? await proof(verifier) : null,
      redirect,
      access: await digest(access_token),
      refresh: await digest(refresh_token),
    });
    if (result !== true) {
      const failure = object(result) ?? { error: "invalid_grant" };
      return json(failure, failure.error === "invalid_client" ? 401 : 400);
    }
    return json({
      access_token,
      refresh_token,
      token_type: "Bearer",
      expires_in: 3600,
      scope: SCOPE,
    });
  }
}

function duplicate(params: URLSearchParams) {
  return new Set(params.keys()).size !== [...params.keys()].length;
}
