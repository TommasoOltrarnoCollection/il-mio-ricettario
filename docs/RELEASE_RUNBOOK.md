# Pre-release runbook — prepared, not authorized for execution

## Free-plan and prerequisites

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
2. Create and verify an encrypted bundle **outside git** with a separate
   0600 passphrase file: `bash tools/backup_bundle.sh /private/pre-release.gpg
   /private/passphrase`. The environment must supply `RECIPE_DATABASE_URL`,
   `RECIPE_SUPABASE_URL` and `RECIPE_SERVICE_ROLE_KEY` through a secure channel.
   Retain a protected off-host copy and test decryption with
   `bash tools/open_backup_bundle.sh /private/pre-release.gpg
   /private/passphrase /private/rehearsal`. Do not put either in CI artifacts.
3. Rehearse on a fresh local stack with the same PostgreSQL major version;
   compare data counts, Auth identities, ACL/policy/grant fingerprints and photo
   hashes. Record unresolved Auth/MFA/Storage metadata limits from the security
   review. A local test is not a production backup.
4. Only after explicit SQL authorization, use a secured operator session to
   inspect `supabase migration list` and `supabase db push --dry-run --remote`
   against the intended linked project. Confirm it proposes exactly the
   reviewed migration; then apply once with `supabase db push --remote` or a
   transactionally reviewed SQL session. Record time, operator, SHA and result.
   No automated CI job deploys SQL.
5. Postflight: inspect migration history, tables/functions, grants, RLS,
   Storage bucket and policies; repeat anon/author/publisher negative tests
   using **test** identities. On failure stop imports/publication, preserve
   evidence and restore only through a maintenance plan from the verified
   encrypted snapshot. Do not run ad hoc destructive down migrations on the
   hosted managed schemas. Decide explicitly how to handle writes since backup.

## Definitive 27-recipe import (separate authorization)

Use only the private conversion package, never a public CI artifact. Verify
27 records, 96,809 original bytes, each source SHA-256, 308 ingredient rows,
12 links, seven populated categories, bilingual review flags and the two
unscalable yield anomalies. Stop on any discrepancy. Before import, inventory
existing slugs, titles and source keys under a publisher test/admin session;
never blindly insert duplicates.

First create 27 **drafts** sequentially with one authorized dedicated editor
identity using the verified-save CLI and durable request IDs; store the returned
UUID/revision in a private journal. Reconcile all 12 target links to those
UUIDs in a second pass with expected revisions, then read back every source
hash, title, ingredients, category, links and revision. Upload only approved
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
  verified and off-host; restoration rehearsal recorded.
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
