import { serveMcp } from "../_shared/mcp.ts";
import { registerRicettario } from "./handler.ts";

Deno.serve(serveMcp("ricettario-mcp", registerRicettario));
