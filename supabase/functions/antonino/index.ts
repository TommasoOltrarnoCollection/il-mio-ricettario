import { serveMcp } from "../_shared/mcp.ts";
import { registerBring } from "./bring.ts";
import { registerPhotoUpload, uploadPhoto } from "./photo-upload.ts";
import { registerRicettario } from "../ricettario-mcp/handler.ts";

const mcp = serveMcp("antonino", (server, db) => {
  registerRicettario(server, db);
  registerBring(server);
  registerPhotoUpload(server, db);
});

Deno.serve((request) => {
  const path = new URL(request.url).pathname;
  return ["/functions/v1/antonino/photo-upload", "/antonino/photo-upload"].includes(path)
    ? uploadPhoto(request)
    : mcp(request);
});
