import { serveMcp } from "../_shared/mcp.ts";
import { registerBring } from "./bring.ts";
import { registerCategories, registerRicettario } from "../ricettario-mcp/handler.ts";

Deno.serve(serveMcp("antonino", (server, db) => {
  registerRicettario(server, db);
  registerCategories(server, db);
  registerBring(server);
}));
