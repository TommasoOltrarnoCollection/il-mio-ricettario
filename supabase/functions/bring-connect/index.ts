import { Bring } from "./bring.ts";
import { Database, makeRpc } from "./database.ts";
import { createHandler } from "./handler.ts";
import { ConnectError } from "./model.ts";
import { OAuth } from "./oauth.ts";

const env = Deno.env;
const url = env.get("SUPABASE_URL") ?? "http://127.0.0.1:54321";
const publicUrl = env.get("BRING_CONNECT_ORIGIN") ?? url;
const base = new URL("/functions/v1/bring-connect", publicUrl).href;
const secrets = JSON.parse(env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const key = secrets.default ?? env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const db = new Database(makeRpc(url.replace(/\/$/, ""), key));
const bring = new Bring(async () => {
  const stored = await db.rpc("provider", {}) as
    | { email: string | null; password: string | null }
    | null;
  if (stored?.email && stored.password) {
    return { email: stored.email, password: stored.password };
  }
  const email = env.get("BRING_CONNECT_EMAIL");
  const password = env.get("BRING_CONNECT_PASSWORD");
  return email && password ? { email, password } : null;
});
const oauth = new OAuth(base, db.rpc);

async function probe() {
  try {
    const response = await fetch(
      "https://api.getbring.com/rest/v2/bringlists",
      {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      },
    );
    await response.body?.cancel();
    return response.status;
  } catch {
    throw new ConnectError("bring_unreachable", "Bring non ha risposto.", 502);
  }
}

Deno.serve(createHandler(base, oauth, bring, db, probe));
