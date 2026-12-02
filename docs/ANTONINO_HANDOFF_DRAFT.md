# Draft instructions for Antonino — proposal only

## F4 replacement candidate — 2 December 2026

The legacy CLI rehearsal below records F3 only. For F4, use the dedicated
OAuth MCP endpoint `https://cmcsbartuhsbruzqccfx.supabase.co/functions/v1/antonino`
after its approved deployment and connection in Antonino's ChatGPT project.
It is **not live yet**. The project instructions proposed for owner approval
are maintained separately from this repository; no persistent agent instruction
has been changed.

The MCP exposes `list_recipes`, `search_recipes`, `read_recipe`,
`read_staged_edit`, `save_recipe`, `stage_recipe_edit`, `publish_staged_edit`,
`upload_photo`, `recipe_history`, and `restore_recipe`. A published recipe edit
must be staged, previewed, and approved before publication; its live version
remains unchanged while staged. Every mutation uses a request UUID and current
revision, and the same UUID must be reused only for an identical retry.

Generated high resolution originals belong in the authorized private Drive
photo archive; the MCP uploads optimized full and thumb WebP to private
Storage. Check both destinations before reporting archival completion. The
editorial identity uses the user's OAuth session and RLS, never a service key.
Production migration, role grant, OAuth setup, function and Pages deployment,
ChatGPT connection, and project instruction changes require owner approval.

---

These instructions do not alter Antonino's official project instructions.

1. Accept a request to create or change a recipe; look up the existing slug,
   title and source before creating it. If a probable match exists, update the
   existing UUID with the current revision. Stop on ambiguous duplicates.
2. Preserve the full Italian text, timing, nutrition, category, servings,
   ingredient groups, ordered steps, tips and links. Treat approximate or
   nonnumeric quantities as text; scale only exact numeric quantities.
3. Prepare a complete English translation. Check every ingredient, amount,
   unit, timing, oven temperature, step, tip, nutrition caption and link against
   the Italian source. Mark reviewed only after checking completeness. A pending
   translation can be saved as a draft, never published.
4. Add photos with documented provenance `real` or `generated`, permission
   to use them, and meaningful IT/EN alt text. Upload to the private photo
   bucket with an author session; verify bytes and the saved path.
5. Use only the dedicated author identity and the `save_recipe` RPC. For a
   draft or authorized publication, submit with the current revision and a
   durable request UUID. Reuse the UUID for a retry of the identical request.
   Check the returned UUID/revision and read it back. Report `saved draft`
   or `published` only after verification.
6. A save conflict, unknown photo, duplicate slug/source or incomplete English
   text must halt that recipe and produce an anomaly report. Never edit source
   originals, repository code, SQL, role tables, credentials or deployment.
7. Publishing requires Tommaso's specific authorization and a database role
   that permits it. Do not interpret a drafting request as publication consent.

Technical CLI: `node tools/author_submit.mjs /private/recipe.json draft` (or
`publish` only with authorization), using securely supplied
`RECIPE_SUPABASE_URL`, `RECIPE_SUPABASE_PUBLISHABLE_KEY` and a short-lived
`RECIPE_AUTHOR_ACCESS_TOKEN`. Never copy these into chat, logs or git.

Local rehearsal on 30 November 2026: an Auth test author saved a draft through
this CLI and verified its readback. A second author identity could neither
read nor change the first author's draft. A separate test publisher published the
recipe with a private Storage photo; anonymous access was denied before and
allowed after publication. A stale revision returned HTTP 409. After backup,
destruction and restoration of the isolated stack, Auth login, author role,
version history, RLS and image bytes were checked again. This is not a grant
to Antonino and is not authorization to publish any real recipe. Active Auth
sessions, MFA and exact Storage owner/UUID/timestamp restoration remain outside
this local rehearsal.

## Proposed operating procedure for transfer

1. Authenticate with the dedicated account; keep the short-lived access token
   only in a private runtime. Never request a service-role key or access to
   SQL, repository configuration, hosting, backups or role tables.
2. Before each creation, look up visible slugs and titles. For an imported
   source, the authorized operator checks its source key and UUID in the private
   import journal. On later edits, use the saved complete private payload for
   that UUID so the immutable source fields match. Confirm category, full Italian original,
   numeric/approximate quantities, yield and all links. If a match is uncertain,
   stop and report it rather than creating a second recipe.
3. Translate and review every section, including nutrition, temperatures,
   ingredient groups and notes. Save a draft, inspect its returned ID/revision
   and read it back; record the CLI receipt (`request_id`, recipe ID, revision and status) in a private journal. Keep the submitted document for an identical retry.
   A timeout or HTTP 409 is not proof of failure: read back before retrying.
4. For an update, include the existing ID and current revision; never erase
   imported source fields. Call `POST /rest/v1/rpc/photo_upload_folder` with `{}`, the public API key and
   the dedicated user JWT. Upload a new licensed image under the returned
   folder UUID with a fresh opaque file name,
   record provenance and both alt texts, verify its bytes, then attach it with
   a versioned save. Do not overwrite or delete old objects through Storage.
5. Publication requires a separate instruction from Tommaso and a publisher
   role set by the project owner. Recheck IT/EN display, links, scaling and
   photo access after publication. Report the exact public ID and revision.
6. Send a concise anomaly report for missing portions, ambiguous measures,
   duplicate titles, unresolved links, incomplete translation or inaccessible
   photos. Do not invent missing information or modify the original archive.

These are proposed instructions for Tommaso to transfer. They do not update
Antonino's existing official instructions or assign any account privileges.
