import { serveMcp } from "../_shared/mcp.ts";
import { registerBring } from "./bring.ts";
import { registerRicettario } from "../ricettario-mcp/handler.ts";
import { registerLab } from "../ricettario-mcp/lab.ts";

Deno.serve(serveMcp("antonino", (server, db) => {
  registerRicettario(server, db);
  registerLab(server, db);
  registerBring(server);
}));
