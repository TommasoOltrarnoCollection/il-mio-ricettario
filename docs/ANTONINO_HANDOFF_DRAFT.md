# Draft instructions for Antonino — proposal only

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
