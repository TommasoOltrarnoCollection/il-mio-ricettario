import { serveMcp } from "../_shared/mcp.ts";
import { registerBring } from "./bring.ts";
import { registerRicettario } from "../ricettario-mcp/handler.ts";

Deno.serve(serveMcp("antonino", (server, db) => {
  registerRicettario(server, db);
  registerBring(server);
}));
