import { serveMcp } from "../_shared/mcp.ts";
import { registerBring } from "./bring.ts";
import { registerCategories, registerRicettario } from "../ricettario-mcp/handler.ts";
import { registerLab } from "../ricettario-mcp/lab.ts";
import { registerDrivePhotos } from "../ricettario-mcp/drive-photos.ts";
import { registerQuality } from "../ricettario-mcp/quality.ts";

Deno.serve(serveMcp("antonino", (server, db) => {
  registerRicettario(server, db, { photoGate: true });
  registerCategories(server, db);
  registerLab(server, db);
  registerDrivePhotos(server, db);
  registerQuality(server, db);
  registerBring(server);
}));
