# F2 / F4 / F5 technical candidate — 30 November 2026

Status: isolated candidate, not applied to the remote database, not deployed.
Base: `steve/f0-fondazioni`. This branch contains no originals, private archive
identifiers, translations or keys. The design F1 branch can proceed independently.

## Data model

- `recipes`: stable UUID, slug, category, publication state, yield, difficulty,
  version, timestamps and original hash. Source identifiers and complete original
  text live only in `private.recipe_sources`.
- `recipe_texts`: separate IT and EN title, description, ordered Markdown sections,
  full EN text and translation review state. The original file is stored byte for byte
  in the private schema; raw nutrition and timing tables are retained in metadata
  and in the original sections. Ranges such as `2-3` servings stay as text and
  disable ingredient scaling until a real base yield is documented.
- `recipe_ingredients`: ordered groups and original ingredient lines in both
  languages; optional exact numeric quantity and unit for scaling. Approximate,
  `q.b.` and ambiguous expressions remain unscaled and legible.
- `recipe_links`: ordered Obsidian target names, with optional resolved UUID;
  `recipe_photos`: Storage path, real/generated provenance, bilingual alt text.
  Photo binaries live in the private `recipe-photos` bucket.
- `private.recipe_versions`: complete snapshots per revision; `recipe_requests`:
  durable per-author request keys, enabling safe retry.

RLS grants only SELECT on the five public tables. Anonymous clients see published
recipes and their children. Enabled authors see only their own drafts; a
publisher can inspect all drafts for editorial review. Public tables have no
direct INSERT/UPDATE/DELETE grants. The `save_recipe` RPC delegates to a private security-definer function that
validates permissions, revision, duplicate slug/source, English review, ingredient
coverage and photo existence in one transaction. IT/EN titles are unique per
locale (case-insensitive after trimming); an imported original and its SHA-256
cannot be replaced. Scaling requires a numeric base yield. A publisher
assignment is made
  by the database administrator to an already authenticated user; the author cannot
grant privileges, change source, install SQL or edit application code.
Publishing requires a reviewed English translation. A caller must provide an
idempotency UUID; a repeated request returns the original result, while a
changed request under the same UUID fails. Client reads the saved revision back.

Photo uploads are allowed only to authenticated, enabled authors; object files
cannot be replaced or deleted via the client. Anonymous Storage downloads require
a matching published recipe. The author can check uploads in the assigned folder,
and an editor can review photos attached to visible drafts. The private bucket has a 10 MB limit and accepts
JPEG, PNG, WebP or AVIF. A real/generated label is mandatory. The first live
integration check must exercise anonymous object download and image visibility
through the chosen Storage URL type.

## Private import

Place a JSON manifest outside the public repository, with records:
`{"path":"/private/recipe.md","title":"Original title","category":"Primi","source_key":"opaque ID"}`.
Run:

```sh
python tools/recipe_import.py /private/manifest.json /private/converted
```

The output is private `converted.json` and `report.json`. The script never
contacts the database. It reconstructs every source from its ordered Markdown
segments and keeps the complete original and SHA-256. The separate translation
JSON is keyed by source key; each entry has `title`, `markdown`, optional
`description`, `ingredients` ordered as `{"text":"...", "group":"..."}`,
and `reviewed: true` only after comparison with the Italian source.
Run with `--translations /private/translations.json`. Every line of the
English Markdown must be translated, including headings, preparation, tips,
comparison sections, nutrition captions and link labels; measurements and
temperatures must remain accurate. The importer rejects wrong ingredient counts.
No translation means a draft that cannot be published.

The author CLI accepts one private JSON recipe at a time. For an update supply
`id` and `revision` from a verified read of the existing recipe. Before
publishing, reconcile target links to UUIDs, photograph paths, English text,
nutrition and scaling. Never publish the private `converted.json` as a
GitHub Action artifact or attach it to a public issue/PR.

## Backup / restore gate

1. Before remote SQL, obtain an encrypted independent backup using
   `tools/db_backup.sh` outside the checkout with a securely provided database
   URL. It includes public, private, Auth and Storage metadata schemas; `pg_dump`
   alone does **not** include image bytes. Use `tools/storage_archive.py backup`
   in another private directory and `verify` to check all object hashes. These
   scripts write plaintext into private directories; encrypt the complete
   bundle before retaining or moving it off the isolated host, and remove the
   plaintext only after verifying the encrypted copy. The CI fixture is erased
   when the disposable runner ends.
2. Restore the database archive into a disposable **local Supabase** PostgreSQL
   stack of the same major version with `pg_restore --no-owner`, then inspect
   restored grants and policies. Managed roles must exist in the local stack.
   Restore image bytes into an isolated Storage service, compare manifest hashes,
   check Auth user IDs, author assignments, RLS, object access and recipe counts.
   Never restore onto the live project. Do not commit any backup or credentials.
3. Apply migration in that local stack, exercise author/anonymous flows,
   record exact SQL candidate hash and a successful roundtrip backup/restore
   before requesting approval to apply the SQL remotely. If an applied schema
   must be rolled back, restore the tested full snapshot in a controlled
   maintenance window; avoid destructive ad hoc down migrations.

The first GitHub Actions job uses disposable PostgreSQL 17 with Auth/Storage
stubs. A separate `supabase-local` job starts a complete local PostgreSQL 17
stack. In CI run `46481298327`, three test identities logged into Auth, the
author CLI created and read back a draft, another author could not read or edit
it, and only the test publisher could publish,
the private photo became anonymously readable only after publication, and a
stale revision returned HTTP 409. An actual custom database archive including
Auth and Storage metadata was SHA-256 checked; one object was archived and
verified by hash. The stack was destroyed and recreated, Auth users and
identities, recipe data and the object bytes were restored, a policy was
recreated from the dump, and candidate RLS policies, RLS flags and client grants
matched the pre-backup fingerprint. Auth login, assigned roles, versions, public reads,
photo bytes and direct-write denial passed after recovery. Managed schemas
were rebuilt by local Supabase and the migration; this is not a rehearsal of
overwriting the live managed schema DDL. The rehearsal restores Auth users and
identities, but does not exercise active sessions or MFA state. Storage files
are reuploaded with the same paths and byte hashes; generated object UUIDs,
owner fields and timestamps are not asserted equal to the pre-backup metadata.
The database archive still contains the full Auth and Storage metadata schemas.
No script contacted the remote project.

## Current inventory and anomalies

27 Markdown files across seven populated categories: Zuppe/Minestre 3,
Primi 4, Secondi 9, Contorni 1, Pane/Schiacciata 5, Marinature 2, Dessert 3.
Antipasti is empty. Total source bytes: 96,809. The 27 converted sources
reconcile exactly to the files read from Drive; all Obsidian links resolve to
another inventoried title. Two files have nonnumeric or missing yield; the
original wording remains available and their ingredient scaling is disabled.
All 27 English translations have been reviewed against the source and passed
numeric, Markdown heading, grouped ingredient and wiki target checks. The
private reconciliation records 308 structured ingredient rows and 12 resolved
links. A prose note about substituting pecans in the apple cake stays in the
lossless IT/EN sections without becoming a scalable ingredient. The two
non-numeric yield alerts remain intentional documentation of the originals;
all 27 records satisfy the importer's publication data gate. No photos were
present in the listed
Markdown; independent image discovery and rights/provenance review remain.

## Approval gates

- Obtain explicit approval before applying SQL to the remote project.
- Obtain explicit approval before making any recipe public, changing hosting or
  merging into main. F1 graphical integration and F3 frontend remain separate.
- Grant Antonino access only after a real user identity and role assignment
  have been reviewed. No service-role key in Antonino's environment.
