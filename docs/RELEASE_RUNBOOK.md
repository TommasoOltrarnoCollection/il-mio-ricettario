# Pre-release runbook — prepared, not authorized for execution

## Free-plan and prerequisites

Decision of 1 December 2026: Tommaso deferred the encrypted hosted backup and
restore proof to F8 and accepted that residual risk for F7. The local recovery
test remains evidence for the code, not a hosted backup. The pre-release backup
steps below are retained for F8; do not silently mark them complete for F7.

Supabase Free currently lists 500 MB database, 1 GB file Storage, 50,000
monthly active users, 5 GB uncached plus 5 GB cached egress and two active
Free projects; low-activity projects can pause. Limits are organization-wide
where specified and can change. Inspect the project's actual usage and billing
dashboard immediately before release; do not enable paid features or automatic
spend. Keep compressed photos small and check aggregate image bytes, not only
the 10 MB per-object bucket limit. A private bucket requires authenticated
downloads, which can count toward uncached egress. Free does not provide a
downloadable managed database backup: retain an independent encrypted copy.

## Preflight, migration and rollback (requires specific approval)

1. Freeze the exact candidate SHA and migration SHA-256; verify PR checks and
   independent review, project ID `cmcsbartuhsbruzqccfx`, Frankfurt region,
   empty/conflict-free target schema and migration history. Confirm no remote
   recipes or newer schema to overwrite. Inspect grants and existing Storage
   policies/bucket, Auth settings and quotas. Do not paste credentials in logs.
2. Freeze editorial writes and uploads for the whole database and object copy.
   Inventory the schemas, extensions, buckets, external secrets and managed
   settings. The recipe bundle includes the listed database schemas and bytes
   of `recipe-photos`. Preserve any additional assets separately. Record the
   current migration list, role grants, Auth configuration and bucket settings
   in the private recovery record. Create and verify an encrypted bundle **outside git** with a separate
   0600 passphrase file: `bash tools/backup_bundle.sh /private/pre-release.gpg
   /private/passphrase`. The environment must supply `RECIPE_DATABASE_URL`,
   `RECIPE_SUPABASE_URL` and `RECIPE_SERVICE_ROLE_KEY` through a secure channel.
   Retain a protected off-host copy and test decryption with
   `bash tools/open_backup_bundle.sh /private/pre-release.gpg
   /private/passphrase /private/rehearsal`. Do not put either in CI artifacts.
3. Rehearse on a fresh local stack with the same PostgreSQL major version;
   load the **schema revision from the backup** (including a pre-migration
   schema and absent bucket for the first release), supply loopback-only
   `RECIPE_DATABASE_URL`, `RECIPE_SUPABASE_URL` and `RECIPE_SERVICE_ROLE_KEY`
   for that fresh stack, and run `bash tools/restore_local.sh /private/rehearsal`.
   After a successful DB commit, resume interrupted photo replay on the same
   target with `python3 tools/storage_archive.py restore /private/rehearsal/objects`.
   Compare data counts, Auth identities, ACL/policy/grant fingerprints and photo
   hashes. Record unresolved Auth/MFA/Storage metadata limits from the security
   review. A local test is not a production backup.
4. Only after explicit SQL authorization, use a secured operator session to
   inspect `supabase migration list --remote=cmcsbartuhsbruzqccfx` and
   `supabase db push --dry-run --skip-vault --remote=cmcsbartuhsbruzqccfx`
   against the intended linked project. Confirm it proposes exactly the
   reviewed migration; then apply once with `supabase db push --skip-vault --remote=cmcsbartuhsbruzqccfx` using the pinned CLI 3.4.0. Record time, operator, SHA and result.
   No automated CI job deploys SQL.
5. Postflight: inspect migration history, tables/functions, grants, RLS,
   Storage bucket and policies; repeat anon/author/publisher negative tests
   using **test** identities. On failure stop imports/publication, preserve
   evidence and restore only through a maintenance plan from the verified
   encrypted snapshot. Do not run ad hoc destructive down migrations on the
   hosted managed schemas. Reconstruct the verified backup in an isolated
   environment at the **pre-change** schema revision. Compare recipe rows,
   original hashes, audit receipts, grants, Auth identities and photo hashes
   against the private preflight inventory. Reconcile any post-backup writes
   before switching traffic or restoring selected data. The owner approves
   the target, downtime and exact recovery operation. Resume authoring only
   after login, both public key types, draft isolation and photo checks pass.
   Handle Auth sessions/MFA, provider secrets and service settings separately
   as specified in [the recovery boundaries](SECURITY_REVIEW.md).

## Definitive 27-recipe import (separate authorization)

Use only the private conversion package, never a public CI artifact. Verify
27 records, 96,809 original bytes, each source SHA-256, 308 ingredient rows,
12 links, seven populated categories, bilingual review flags and the two
unscalable yield anomalies. Stop on any discrepancy. Before import, inventory
existing slugs, titles and source keys under a publisher test/admin session;
never blindly insert duplicates.

Run the current importer on the private originals and reviewed EN package in a
fresh directory. Require 27 ready records and compare each row against the
previous F5 report. Two alerts for nonnumeric yields are expected. Open both
language versions on a disposable stack before any hosted write.

First create 27 **drafts** sequentially with the dedicated identity authorized
for the source import. The RPC requires a publisher-capable account to attach
immutable originals even to drafts. Use the verified-save CLI in `draft` mode; store the returned
UUID/revision in a private journal. Reconcile all 12 target links to those
UUIDs in a second pass with expected revisions. Match the private source hash
returned by each authorized RPC receipt, then read back titles, ingredients,
categories, links and revisions through the editorial identity. Upload only approved
photos with provenance, usage rights, IT/EN alt and hash, then attach through
versioned updates. No photograph is required merely to preserve a text recipe.
Produce a discrepancy report and stop on a mismatch. Publication is a separate
explicit gate: review every final IT/EN rendering and request approval before
calling `publish`; compare 27 public IDs and image access afterward. Preserve
original Drive files and the private journal. Never import directly from the
public repository or use a service-role key in the author client.

## Publication checklist

- [ ] F1 Brace and F3 integration reviewed with exact SHAs; responsive and
  accessibility checks, production build and no secrets in output.
- [ ] Independent backend security review and hosted RLS/grant/bucket diff
  accepted; recovery gaps explicitly accepted or resolved.
- [ ] Quotas and 0 € budget checked in dashboard; independent encrypted backup
  verified and off-host; restoration rehearsal recorded. The backup portion is
  explicitly deferred to F8 by the owner; record the remaining risk at release.
- [ ] SQL approval, application and postflight recorded; Antonino's real role
  assigned only after separate authorization and least-privilege test.
- [ ] 27 drafts reconciled from private source, translations/links/photos
  reviewed; explicit publication authorization obtained.
- [ ] DNS/HTTPS, manual deployment gate, rollback owner and monitoring checked;
  merge and release approved separately.

No checkbox is implicitly satisfied by this runbook.

Official references checked on 30 November 2026: Supabase
https://supabase.com/pricing ,
https://supabase.com/docs/guides/platform/backups ,
https://supabase.com/docs/guides/storage/security/access-control ,
https://supabase.com/docs/guides/local-development/local-and-hosted-projects .

## Pages release and rollback

1. **Preserve the current site before the first merge.** F6 observed branch
   publishing from `main /`, CNAME pointing to GitHub Pages and HTTPS responding
   successfully. HTTP still served content. Record the current Pages source,
   custom domain, deployment SHA and certificate state again. For the first
   release, preserve the bootstrap tree at the deployed SHA (observed
   `67773db89e47bbcd82e261b7eaa7d94d44bcef74`). Prepare a separate rollback
   branch from that SHA with `tools/retire-pages-worker.js` from the reviewed
   candidate copied to root as `sw.js`. Preview the resulting legacy site and
   retain the branch SHA. Push this fallback only under F7 authorization.
2. **Prepare the release bytes.** From a clean checkout at the approved SHA,
   use Node 24.22.3 on Linux x64 and `npm ci`. Set `VITE_SUPABASE_URL` to the
   dedicated project origin and `VITE_SUPABASE_PUBLISHABLE_KEY` to its actual
   public key. Record `bring_import_verified` in the release record. Set
   `VITE_BRING_IMPORT_VERIFIED=0` for a false input. Set
   `VITE_BRING_IMPORT_VERIFIED=1` for a true input after the physical app test.
   Run `npm run build:pages`, `node scripts/qa/check-pages.mjs`,
   then `sha256sum dist/sw.js`. Inspect the catalog using the package under
   HTTPS or loopback. Keep the approved SHA, public build configuration, worker
   digest and exact contents of `dist/` in the operator's release record for
   this release and the previous one. The worker digest covers its packaged
   file list and their bytes. The domain file is checked separately. The Pages
   build excludes demonstration recipes and photos. The manual release workflow
   rejects an empty or partial public catalog: it requires exactly 27 distinct
   published records with original IT and reviewed EN text before uploading an
   artifact. Match the private F7 source inventory separately; a public count
   alone cannot prove source identity or content correctness.
3. **Separate merge from publication.** With explicit authorization, switch
   Settings → Pages → Source to GitHub Actions **before merging into main**,
   keep the approved custom domain, enforce HTTPS, and protect the
   `github-pages` environment with an allowed main branch and a required
   reviewer. Set repository variable `RECIPE_PUBLISHABLE_KEY` to the public
   build key. Integrate the reviewed cumulative history preserving the approved
   SHA as an ancestor of main. Check the content tree and checks again after
   integration. Stop on any intervening source or schema change.
4. **Publish only when approved.** On main, dispatch **Release Pages manually**
   with the approved 40-character source SHA, 64-character worker digest
   and recorded `bring_import_verified` value.
   Its package job rejects a digest mismatch before upload. The reviewer
   releases the deployment job in the protected environment. Record the
   deployment URL, workflow run, source SHA and digest. Fetch `/sw.js` on
   the custom domain and compare its SHA-256, check HTTP redirects to HTTPS,
   open a public recipe in IT and EN, check an approved photo, a direct link,
   standalone launch and offline reopening. Check quota/errors after the first
   traffic and record who may order and carry out a rollback.
5. **Restore a prior Brace release.** At an agreed stop condition (wrong
   catalog, inaccessible recipes, digest mismatch or a PWA failing to start),
   stop publication and editorial writes, record the affected version, and
   obtain the owner's rollback approval. Re-dispatch the same workflow on main
   with the previous approved source SHA and worker digest using the recorded
   public build configuration, including its recorded `bring_import_verified`
   setting. Use the default false for packages recorded before that input was
   introduced. Verify the served worker digest, close existing app windows, reopen online and repeat
   the postflight on both a returning device and a clean browser. An offline
   device can receive the replacement only when it reconnects.
6. **Return to the pre-PWA site on first release.** Select the prepared
   legacy rollback branch at its recorded SHA as the Pages publishing source.
   Keep the same domain and HTTPS. Verify the prior page and `/sw.js`, update
   an installed client online and reopen it. The retirement worker removes
   the scoped shell and photo caches and unregisters itself. Leave it at the
   same URL for returning devices. Confirm the pre-release database state or
   handle database recovery under its separate authorization above.

The two CI workflows run tests on PRs. The release workflow has only a manual
dispatch trigger and requires main. Source switching, a merge, workflow
dispatch and review of the production environment belong to F7.
[GitHub Pages publishing sources](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

## Eccezione operativa autorizzata per la prima beta (1 dicembre 2026)

Tommaso ha autorizzato merge e pubblicazione. Il catalogo è già stato importato con la RPC sotto contesto amministrativo dell'editor; l'invito Auth non è stato ricevuto e non è attestato alcun login interattivo. La chiave pubblicabile (non segreta) è nel workflow, senza variabile di repository. Il primo merge della PR #8 usa il titolo `[release-beta]` per avviare il job Pages con SHA sorgente e digest del worker fissati nella workflow. Il gate prima dell'upload continua a verificare il catalogo 27/27 e il digest. Push successivi senza il marcatore non fanno deploy; il dispatch manuale con SHA e digest rimane disponibile. Il backup remoto e il ripristino sono rinviati a F8 per decisione del proprietario. Registrare run, dominio e controlli dopo il deploy; la sessione editoriale Auth rimane un controllo distinto.
