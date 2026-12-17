// F4 · End-to-end cycle of the Antonino connector on a disposable local Supabase
// stack (Auth, PostgREST, Storage, Postgres with every migration): draft, search,
// edit, translation, scaling, Drive photo import, association, publication and the
// published-recipe photo gate. Only Google Drive is simulated.
//
// Skipped unless the CYCLE_* variables point to the stack started by CI
// (`supabase start`, values from `supabase status -o env`). Loopback only: the test
// creates users and rows, so it must never run against a real project.
import { deepStrictEqual, equal, match, notEqual, ok } from "node:assert/strict";
import { serveMcp } from "../supabase/functions/_shared/mcp.ts";
import { registerCategories, registerRicettario } from "../supabase/functions/ricettario-mcp/handler.ts";
import { registerLab } from "../supabase/functions/ricettario-mcp/lab.ts";
import { registerDrivePhotos } from "../supabase/functions/ricettario-mcp/drive-photos.ts";
import { registerQuality } from "../supabase/functions/ricettario-mcp/quality.ts";
import { driveTransport } from "../supabase/functions/ricettario-mcp/drive.ts";
import { sha256Hex } from "../supabase/functions/ricettario-mcp/photo-webp.ts";

const api = Deno.env.get("CYCLE_API_URL");
const dbUrl = Deno.env.get("CYCLE_DB_URL");
const anonKey = Deno.env.get("CYCLE_ANON_KEY");
const serviceKey = Deno.env.get("CYCLE_SERVICE_ROLE_KEY");
const secret = Deno.env.get("CYCLE_JWT_SECRET");
const configured = Boolean(api && dbUrl && anonKey && serviceKey && secret);

const loopback = ["127.0.0.1", "localhost", "[::1]", "::1"];
function requireLoopback(url: string, protocols: string[]) {
  const parsed = new URL(url);
  if (!protocols.includes(parsed.protocol) || !loopback.includes(parsed.hostname)) {
    throw new Error("This test requires a disposable loopback stack");
  }
  return parsed;
}

const b64 = (bytes: Uint8Array | string) =>
  btoa(typeof bytes === "string" ? bytes : String.fromCharCode(...bytes))
    .replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
async function sign(claims: object) {
  const head = b64(JSON.stringify({ alg: "HS256", typ: "JWT" })) + "." + b64(JSON.stringify(claims));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret!),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return head + "." + b64(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(head))));
}

async function psql(query: string) {
  const { code, stdout, stderr } = await new Deno.Command("psql", {
    args: ["-X", "-A", "-t", "-v", "ON_ERROR_STOP=1", dbUrl!, "-c", query],
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (code !== 0) throw new Error("psql failed: " + new TextDecoder().decode(stderr));
  return new TextDecoder().decode(stdout).trim();
}

// Minimal PNG encoder (8-bit RGB, no interlace): a smooth gradient with seeded noise.
function crc32(bytes: Uint8Array) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}
async function syntheticPng(width: number, height: number, seed: number) {
  const raw = new Uint8Array((width * 3 + 1) * height);
  let state = seed;
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    for (let x = 0; x < width; x++) {
      state = (state * 1103515245 + 12345) & 0x7fffffff;
      raw[row + 1 + x * 3] = (x * 255 / width + (state & 31)) & 255;
      raw[row + 2 + x * 3] = (y * 255 / height + ((state >> 8) & 31)) & 255;
      raw[row + 3 + x * 3] = ((x + y + seed) / 3 + ((state >> 16) & 31)) & 255;
    }
  }
  const idat = new Uint8Array(
    await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer(),
  );
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, width);
  headerView.setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8);
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", idat),
    chunk("IEND", new Uint8Array()),
  ];
  const png = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
}

async function serviceAccount() {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const pem = "-----BEGIN PRIVATE KEY-----\n" + btoa(String.fromCharCode(...pkcs8)) + "\n-----END PRIVATE KEY-----\n";
  return { client_email: "ricettario@cycle-test.iam.gserviceaccount.com", private_key: pem };
}

type Content = { type: string; text?: string; data?: string; mimeType?: string };

Deno.test({
  name: "Antonino: complete recipe cycle on a disposable local Supabase stack",
  ignore: !configured,
  sanitizeResources: false,
  sanitizeOps: false,
  async fn() {
    const apiUrl = requireLoopback(api!, ["http:", "https:"]);
    requireLoopback(dbUrl!, ["postgres:", "postgresql:"]);
    const origin = apiUrl.origin;

    // --- Local author and the MCP client registered for the Antonino connector.
    const email = `ciclo-${crypto.randomUUID().slice(0, 8)}@example.invalid`;
    const created = await fetch(`${origin}/auth/v1/admin/users`, {
      method: "POST",
      headers: { apikey: serviceKey!, authorization: `Bearer ${serviceKey}`, "content-type": "application/json" },
      body: JSON.stringify({ email, password: "Local-test-only-87!Cycle", email_confirm: true }),
    });
    const user = await created.json();
    ok(created.status === 200 || created.status === 201, "user creation: " + created.status);
    const author: string = user.id;
    const client = crypto.randomUUID();
    await psql(`insert into private.recipe_authors(user_id, can_publish) values ('${author}', true)`);
    await psql(
      `insert into private.mcp_grants(connector, client_id, user_id) values ('antonino', '${client}', '${author}')`,
    );
    const folder = await psql(`select photo_folder from private.recipe_authors where user_id = '${author}'`);
    match(folder, /^[0-9a-f-]{36}$/);
    const token = await sign({
      aud: "authenticated",
      role: "authenticated",
      sub: author,
      iss: origin + "/auth/v1",
      exp: Math.floor(Date.now() / 1000) + 1800,
      client_id: client,
    });

    // --- Environment of the Edge Function, with a fake Drive account.
    const driveFolder = "1ApprovedFolderCycleTest0000";
    const files = new Map<string, { bytes: Uint8Array; sha: string }>();
    for (const [index, id] of ["1DrivePhotoCycleTestFirst0001", "1DrivePhotoCycleTestSecond002"].entries()) {
      const bytes = await syntheticPng(480 + index * 40, 360, 11 + index * 7);
      files.set(id, { bytes, sha: await sha256Hex(bytes) });
    }
    const [firstDrive, secondDrive] = [...files.keys()];
    const account = await serviceAccount();
    const settings: Record<string, string> = {
      SUPABASE_URL: origin,
      SUPABASE_ANON_KEY: anonKey!,
      MCP_PUBLIC_ORIGIN: origin,
      RICETTARIO_DRIVE_SERVICE_ACCOUNT: JSON.stringify(account),
      RICETTARIO_DRIVE_FOLDERS: driveFolder,
    };
    const previous = Object.keys(settings).map((name) => [name, Deno.env.get(name)] as const);
    for (const [name, value] of Object.entries(settings)) Deno.env.set(name, value);
    const priorTransport = driveTransport.fetch;
    const driveCalls: string[] = [];
    driveTransport.fetch = (input: string, init?: RequestInit) => {
      driveCalls.push(input.split("?")[0]);
      if (input === "https://oauth2.googleapis.com/token") {
        return Promise.resolve(Response.json({ access_token: "drive-cycle-token", expires_in: 3600 }));
      }
      equal(new Headers(init?.headers).get("authorization"), "Bearer drive-cycle-token");
      const url = new URL(input);
      if (url.pathname === "/drive/v3/files") {
        // Listing of the approved folder (elenca_foto_drive).
        equal(url.searchParams.get("q"), `'${driveFolder}' in parents and trashed = false`);
        return Promise.resolve(Response.json({
          files: [...files].map(([fileId, item], index) => ({
            id: fileId,
            name: index === 0 ? "torta di mele.png" : "altra foto.png",
            mimeType: "image/png",
            size: String(item.bytes.length),
            modifiedTime: `2026-12-1${index}T10:00:00Z`,
            parents: [driveFolder],
            trashed: false,
          })),
        }));
      }
      const id = decodeURIComponent(url.pathname.split("/").at(-1)!);
      const file = files.get(id);
      if (!file) return Promise.resolve(new Response(null, { status: 404 }));
      if (input.includes("alt=media")) return Promise.resolve(new Response(file.bytes as BodyInit));
      return Promise.resolve(Response.json({
        id,
        name: `${id}.png`,
        mimeType: "image/png",
        size: String(file.bytes.length),
        parents: [driveFolder],
        trashed: false,
        sha256Checksum: file.sha,
      }));
    };

    // --- The real transport with the same registrations as antonino/index.ts.
    const handler = serveMcp("antonino", (server, db) => {
      registerRicettario(server, db, { photoGate: true });
      registerCategories(server, db);
      registerLab(server, db);
      registerDrivePhotos(server, db);
      registerQuality(server, db);
    });
    let rpcId = 0;
    const tool = async (name: string, args: object) => {
      const response = await handler(
        new Request(`${origin}/functions/v1/antonino`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            Authorization: "Bearer " + token,
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } }),
        }),
      );
      equal(response.status, 200, `${name}: HTTP ${response.status}`);
      const text = await response.text();
      const line = text.split("\n").find((entry) => entry.startsWith("data: "));
      const message = JSON.parse(line ? line.slice(6) : text);
      ok(message.result, `${name}: ${text}`);
      const content: Content[] = message.result.content;
      const first = content[0]?.type === "text" ? content[0].text! : "null";
      let data: any;
      try {
        data = JSON.parse(first);
      } catch {
        data = first;
      }
      return { error: Boolean(message.result.isError), data, content };
    };
    const anon = async (path: string) => {
      const response = await fetch(origin + path, { headers: { apikey: anonKey!, authorization: `Bearer ${anonKey}` } });
      return { status: response.status, response };
    };
    const uuid = () => crypto.randomUUID();
    const scalar = async (query: string) => Number(await psql(query));

    try {
      // Without a bearer token the endpoint is closed.
      const unauthenticated = await handler(new Request(`${origin}/functions/v1/antonino`, { method: "POST" }));
      equal(unauthenticated.status, 401);

      // a. Bilingual draft and idempotent retry.
      const slug = "torta-di-mele-ciclo-collaudo";
      const draftRequest = uuid();
      const document = {
        slug,
        category: "dessert",
        base_yield: 4,
        yield_unit: "porzioni",
        it: {
          title: "Torta di mele del collaudo",
          description: "Torta semplice per il collaudo del ciclo.",
          sections: [{
            heading: "Preparazione",
            level: 2,
            raw: "## Preparazione\nMescola farina, zucchero e mele, poi cuoci in forno a 180 gradi per 40 minuti.",
          }],
        },
        en: {
          title: "Cycle test apple cake",
          markdown: "## Ingredients\nFlour, sugar and apples.\n## Preparation\nMix flour, sugar and apples, then bake at 180 C for 40 minutes.",
          translation_state: "pending",
        },
        ingredients: [
          { ordinal: 0, text_it: "Farina", text_en: "Flour", quantity: 200, unit: "g", scalable: true },
          { ordinal: 1, text_it: "Mele", text_en: "Apples", quantity: 3, unit: "pz", scalable: true },
          { ordinal: 2, text_it: "Zucchero", text_en: "Sugar", quantity: 120, unit: "g", scalable: true },
        ],
      };
      const created1 = await tool("crea_bozza", { documento: document, requestId: draftRequest });
      ok(!created1.error, JSON.stringify(created1.data));
      equal(created1.data.saved_revision, 1);
      equal(created1.data.saved_status, "draft");
      const id: string = created1.data.saved_id;
      match(id, /^[0-9a-f-]{36}$/);
      const created2 = await tool("crea_bozza", { documento: document, requestId: draftRequest });
      ok(!created2.error, JSON.stringify(created2.data));
      equal(created2.data.saved_id, id);
      equal(created2.data.saved_revision, 1);
      equal(await scalar(`select count(*) from public.recipes where slug = '${slug}'`), 1);
      equal(await scalar(`select count(*) from private.recipe_versions where recipe_id = '${id}'`), 1);
      equal(await psql(`select status || ':' || revision || ':' || created_by from public.recipes where id = '${id}'`),
        `draft:1:${author}`);
      equal(await scalar(`select count(*) from public.recipe_texts where recipe_id = '${id}'`), 2);
      equal((await anon(`/rest/v1/recipes?select=id&id=eq.${id}`)).status, 200);
      deepStrictEqual(await (await anon(`/rest/v1/recipes?select=id&id=eq.${id}`)).response.json(), []);

      // b. Search and read.
      const found = await tool("ricerca_ricette", { query: "torta mele collaudo" });
      ok(found.data.ricette.some((row: { id: string }) => row.id === id), JSON.stringify(found.data));
      const draftsOnly = await tool("ricerca_ricette", { query: "mele", stato: "published" });
      ok(!draftsOnly.data.ricette.some((row: { id: string }) => row.id === id));
      const read1 = await tool("leggi_ricetta", { id });
      ok(!read1.error, JSON.stringify(read1.data));
      equal(read1.data.revision, 1);
      equal(read1.data.status, "draft");
      equal(read1.data.slug, slug);
      equal(read1.data.base_yield, 4);
      const texts = Object.fromEntries(
        read1.data.recipe_texts.map((text: { locale: string }) => [text.locale, text]),
      );
      equal(texts.it.title, "Torta di mele del collaudo");
      equal(texts.en.title, "Cycle test apple cake");
      equal(texts.en.translation_state, "pending");
      match(texts.it.sections[0].raw, /Mescola farina/);
      deepStrictEqual(
        read1.data.recipe_ingredients.map((item: { text_it: string; quantity: number; unit: string }) =>
          [item.text_it, Number(item.quantity), item.unit]
        ),
        [["Farina", 200, "g"], ["Mele", 3, "pz"], ["Zucchero", 120, "g"]],
      );

      // c. Edit with the current revision; a stale revision is a conflict.
      const edited = await tool("modifica_ricetta", {
        id,
        revision: 1,
        requestId: uuid(),
        campi: {
          base_yield: 6,
          ingredients: [
            { ordinal: 0, text_it: "Farina", text_en: "Flour", quantity: 300, unit: "g", scalable: true },
            { ordinal: 1, text_it: "Mele", text_en: "Apples", quantity: 3, unit: "pz", scalable: true },
            { ordinal: 2, text_it: "Zucchero", text_en: "Sugar", quantity: 120, unit: "g", scalable: true },
          ],
        },
      });
      ok(!edited.error, JSON.stringify(edited.data));
      equal(edited.data.saved_revision, 2);
      const stale = await tool("modifica_ricetta", { id, revision: 1, requestId: uuid(), campi: { base_yield: 8 } });
      ok(stale.error);
      match(stale.data.errore, /Revisione in conflitto/);
      equal(await psql(`select revision || ':' || base_yield::float8 from public.recipes where id = '${id}'`), "2:6");
      equal(
        await psql(`select quantity::float8 from public.recipe_ingredients where recipe_id = '${id}' and ordinal = 0`),
        "300",
      );

      // d. English translation reviewed.
      const translated = await tool("aggiorna_traduzione", {
        id,
        revision: 2,
        requestId: uuid(),
        inglese: {
          title: "Cycle test apple cake",
          translation_state: "reviewed",
          markdown: "## Ingredients\nFlour, sugar and apples.\n## Preparation\nMix flour, sugar and apples, then bake at 180 C for 40 minutes.",
        },
      });
      ok(!translated.error, JSON.stringify(translated.data));
      equal(translated.data.saved_revision, 3);
      equal(
        await psql(`select translation_state from public.recipe_texts where recipe_id = '${id}' and locale = 'en'`),
        "reviewed",
      );
      equal(await psql(`select translation_state from public.recipe_texts where recipe_id = '${id}' and locale = 'it'`),
        "original");

      // d2. Coherence check before publication: read only, no errors on this recipe.
      const checked = await tool("verifica_ricetta", { id });
      ok(!checked.error, JSON.stringify(checked.data));
      equal(checked.data.revision, 3);
      deepStrictEqual(checked.data.errori, []);
      ok(["coerente", "coerente, con avvisi"].includes(checked.data.esito), JSON.stringify(checked.data));
      equal(await scalar(`select revision from public.recipes where id = '${id}'`), 3);

      // e. Scaling from 6 to 12 portions doubles every quantity.
      const scaled = await tool("calcola_porzione", { id, porzioni: 12, lingua: "it" });
      ok(!scaled.error, JSON.stringify(scaled.data));
      equal(scaled.data.base, 6);
      equal(scaled.data.porzioni, 12);
      const quantity = (name: string) =>
        scaled.data.ingredienti.find((item: { ingrediente: string }) => item.ingrediente === name)?.quantita;
      match(quantity("Farina"), /^600\b/);
      match(quantity("Mele"), /^6\b/);
      match(quantity("Zucchero"), /^240\b/);
      const scaledEnglish = await tool("calcola_porzione", { id, porzioni: 3, lingua: "en" });
      match(
        scaledEnglish.data.ingredienti.find((item: { ingrediente: string }) => item.ingrediente === "Flour")?.quantita,
        /^150\b/,
      );

      // f0. The photo is found by recipe title, without copying a Drive link.
      const listed = await tool("elenca_foto_drive", { cerca: "Torta di mele", limite: 5 });
      ok(!listed.error, JSON.stringify(listed.data));
      equal(listed.data.totale_cartella, 2);
      equal(listed.data.foto[0].drive_id, firstDrive);

      // f. Drive import: private WebP of at most 1 MiB, preview, idempotent.
      const photoPrefix = `${folder}/mcp/${id}`;
      const imported = await tool("importa_foto_drive", { id, drive: listed.data.foto[0].drive_id });
      ok(!imported.error, JSON.stringify(imported.data));
      equal(imported.data.duplicata, false);
      equal(imported.data.associata, false);
      equal(imported.data.stato_ricetta, "draft");
      match(imported.data.object_path, new RegExp(`^${photoPrefix}/[0-9a-f-]{36}-[0-9a-f]{20}\\.webp$`));
      match(imported.data.impronta, /^[0-9a-f]{64}$/);
      equal(imported.data.fonte.drive_id, firstDrive);
      equal(imported.data.fonte.sha256, files.get(firstDrive)!.sha);
      ok(imported.data.webp.byte > 0 && imported.data.webp.byte <= 1024 * 1024, "WebP size " + imported.data.webp.byte);
      ok(imported.data.webp.larghezza >= 320 && imported.data.webp.altezza >= 320);
      const preview = imported.content.find((item) => item.type === "image");
      ok(preview?.data && preview.mimeType === "image/webp", "preview missing");
      const path1: string = imported.data.object_path;
      equal(
        await psql(
          `select bucket_id || ':' || (metadata->>'mimetype') || ':' || (metadata->>'size') from storage.objects where name = '${path1}'`,
        ),
        `recipe-photos:image/webp:${imported.data.webp.byte}`,
      );
      equal(await psql(`select public from storage.buckets where id = 'recipe-photos'`), "f");
      equal(await scalar(`select count(*) from storage.objects where bucket_id = 'recipe-photos' and name like '${photoPrefix}/%'`), 1);
      const again = await tool("importa_foto_drive", { id, drive: firstDrive });
      ok(!again.error, JSON.stringify(again.data));
      equal(again.data.duplicata, true);
      equal(again.data.object_path, path1);
      equal(again.data.impronta, imported.data.impronta);
      equal(await scalar(`select count(*) from storage.objects where bucket_id = 'recipe-photos' and name like '${photoPrefix}/%'`), 1);
      // The private object is not readable anonymously while the recipe is a draft.
      notEqual((await anon(`/storage/v1/object/authenticated/recipe-photos/${path1}`)).status, 200);

      // g. Associate as cover on the draft; the same call is a harmless repeat.
      const photoRequest = uuid();
      const associate = {
        id,
        requestId: photoRequest,
        revision: 3,
        drive: firstDrive,
        object_path: path1,
        impronta: imported.data.impronta,
        provenance: "real",
        alt_it: "Torta di mele appena sfornata",
        alt_en: "Freshly baked apple cake",
        copertina: true,
      };
      const linked = await tool("associa_foto_ricetta", associate);
      ok(!linked.error, JSON.stringify(linked.data));
      equal(linked.data.associata, true);
      equal(linked.data.salvataggio.saved_revision, 4);
      equal(await psql(
        `select object_path || ':' || provenance || ':' || ordinal from public.recipe_photos where recipe_id = '${id}'`,
      ), `${path1}:real:0`);
      const read2 = await tool("leggi_ricetta", { id });
      equal(read2.data.revision, 4);
      deepStrictEqual(
        read2.data.recipe_photos.map((photo: { object_path: string; alt_en: string }) => [photo.object_path, photo.alt_en]),
        [[path1, "Freshly baked apple cake"]],
      );
      const repeat = await tool("associa_foto_ricetta", associate);
      ok(!repeat.error, JSON.stringify(repeat.data));
      equal(repeat.data.gia_associata, true);
      equal(repeat.data.revision, 4);
      equal(await scalar(`select revision from public.recipes where id = '${id}'`), 4);
      equal(await scalar(`select count(*) from public.recipe_photos where recipe_id = '${id}'`), 1);

      // h. Publish; anonymous reads see the recipe and its photo.
      const published = await tool("pubblica_ricetta", { id, revision: 4, requestId: uuid() });
      ok(!published.error, JSON.stringify(published.data));
      equal(published.data.saved_status, "published");
      equal(published.data.saved_revision, 5);
      equal(await psql(`select status || ':' || revision from public.recipes where id = '${id}'`), "published:5");
      const publicRows = await (await anon(
        `/rest/v1/recipes?select=slug,status,revision,recipe_photos(object_path,provenance,alt_en)&id=eq.${id}`,
      )).response.json();
      deepStrictEqual(publicRows, [{
        slug,
        status: "published",
        revision: 5,
        recipe_photos: [{ object_path: path1, provenance: "real", alt_en: "Freshly baked apple cake" }],
      }]);
      const publicPhoto = await anon(`/storage/v1/object/authenticated/recipe-photos/${path1}`);
      equal(publicPhoto.status, 200);
      equal(publicPhoto.response.headers.get("content-type"), "image/webp");
      equal(await sha256Hex(new Uint8Array(await publicPhoto.response.arrayBuffer())), imported.data.impronta);

      // i. Published recipe: new photos only through the confirmed association.
      const second = await tool("importa_foto_drive", { id, drive: secondDrive, anteprima: false });
      ok(!second.error, JSON.stringify(second.data));
      equal(second.data.duplicata, false);
      equal(second.data.stato_ricetta, "published");
      equal(second.data.revision, 5);
      equal(second.content.filter((item) => item.type === "image").length, 0);
      const path2: string = second.data.object_path;
      notEqual(path2, path1);
      equal(await scalar(`select count(*) from storage.objects where bucket_id = 'recipe-photos' and name like '${photoPrefix}/%'`), 2);

      const gated = await tool("modifica_ricetta", {
        id,
        revision: 5,
        requestId: uuid(),
        campi: {
          photos: [
            { object_path: path1, provenance: "real", alt_it: "Torta di mele appena sfornata", alt_en: "Freshly baked apple cake", ordinal: 0 },
            { object_path: path2, provenance: "real", alt_it: "Seconda foto", alt_en: "Second photo", ordinal: 1 },
          ],
        },
      });
      ok(gated.error, "photoGate did not refuse a new photo path");
      match(gated.data.errore, /associa_foto_ricetta/);
      equal(await scalar(`select count(*) from public.recipe_photos where recipe_id = '${id}'`), 1);
      equal(await scalar(`select revision from public.recipes where id = '${id}'`), 5);

      const unconfirmed = await tool("associa_foto_ricetta", {
        id,
        requestId: uuid(),
        revision: 5,
        drive: secondDrive,
        object_path: path2,
        impronta: second.data.impronta,
        provenance: "real",
        alt_it: "Seconda fotografia della torta",
        alt_en: "Second photograph of the cake",
        copertina: false,
      });
      ok(unconfirmed.error, "association without confirmation was accepted");
      match(unconfirmed.data.errore, /conferma_pubblicazione/);
      equal(await scalar(`select count(*) from public.recipe_photos where recipe_id = '${id}'`), 1);
      equal(await scalar(`select revision from public.recipes where id = '${id}'`), 5);

      const shown = await tool("leggi_foto_ricetta", { id, percorso: path1 });
      ok(!shown.error);
      equal(shown.content[0].type, "image");
      equal(shown.content[0].mimeType, "image/webp");
      const shownBytes = Uint8Array.from(atob(shown.content[0].data!), (char) => char.charCodeAt(0));
      equal(await sha256Hex(shownBytes), imported.data.impronta);
      const unknown = await tool("leggi_foto_ricetta", { id, percorso: path2 });
      ok(unknown.error, "a photo that is not linked must not be readable");

      // With the explicit confirmation the second photo is linked, behind the cover.
      const confirmed = await tool("associa_foto_ricetta", {
        id,
        requestId: uuid(),
        revision: 5,
        drive: secondDrive,
        object_path: path2,
        impronta: second.data.impronta,
        provenance: "real",
        alt_it: "Seconda fotografia della torta",
        alt_en: "Second photograph of the cake",
        copertina: false,
        conferma_pubblicazione: true,
      });
      ok(!confirmed.error, JSON.stringify(confirmed.data));
      equal(confirmed.data.salvataggio.saved_revision, 6);
      equal(
        await psql(
          `select string_agg(object_path || ':' || ordinal, ',' order by ordinal) from public.recipe_photos where recipe_id = '${id}'`,
        ),
        `${path1}:0,${path2}:1`,
      );
      equal(await psql(`select status || ':' || revision from public.recipes where id = '${id}'`), "published:6");
      ok(driveCalls.every((call) => call.startsWith("https://oauth2.googleapis.com/") || call.startsWith("https://www.googleapis.com/drive/v3/files")));
    } finally {
      driveTransport.fetch = priorTransport;
      for (const [name, value] of previous) value === undefined ? Deno.env.delete(name) : Deno.env.set(name, value);
    }
  },
});
