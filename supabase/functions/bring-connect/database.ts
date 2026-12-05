import { type Client, ConnectError, type Store } from "./model.ts";

export type Rpc = (
  name: string,
  args: Record<string, unknown>,
) => Promise<unknown>;

export function makeRpc(
  origin: string,
  key: string,
  request: typeof fetch = fetch,
): Rpc {
  return async (name, args) => {
    if (!origin || !key) throw databaseError();
    const headers = new Headers({
      "Content-Type": "application/json",
      apikey: key,
    });
    if (!key.startsWith("sb_secret_")) {
      headers.set("Authorization", "Bearer " + key);
    }
    try {
      const response = await request(
        origin + "/rest/v1/rpc/bring_connect_store",
        {
          method: "POST",
          headers,
          body: JSON.stringify({ p_operation: name, p: args }),
          redirect: "error",
          signal: AbortSignal.timeout(5000),
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw databaseError();
      }
      return await response.json();
    } catch {
      throw databaseError();
    }
  };
}

function databaseError() {
  return new ConnectError(
    "storage_unavailable",
    "Servizio di autorizzazione temporaneamente indisponibile.",
    503,
  );
}

export class Database implements Store {
  constructor(public readonly rpc: Rpc) {}

  async authorize(
    digest: string,
    kind: "api" | "access" = "api",
  ): Promise<Client | null> {
    return await this.rpc("auth", { digest, kind }) as Client | null;
  }

  async acquire(list: string, owner: string): Promise<boolean> {
    return await this.rpc("lease", { list, owner }) === true;
  }

  async release(list: string, owner: string) {
    await this.rpc("release", { list, owner });
  }
}
