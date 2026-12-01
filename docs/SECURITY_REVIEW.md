# Backend security review — 30 November 2026

Scope: candidate migration `20261201091529_recipe_core.sql`, author CLI, Storage,
backup utilities. This is a source review plus disposable PostgreSQL/Supabase
tests, not a penetration test of the hosted project.

| Surface | Enforced control | Remaining release check |
| --- | --- | --- |
| Public tables | RLS on five tables; anon sees published rows and children; authors see own drafts; publisher sees all. Client roles have column-level SELECT on recipe data. Editorial user IDs are inaccessible to both client roles. | Recheck grants/policies on the remote snapshot and after migration; ensure no older permissive policies. |
| Private tables | RLS enabled, no client table grants; privileged helpers are in the private schema with explicit function grants. | Verify no unexpected grants on hosted roles. |
| RPC | `save_recipe` is the only client recipe-write path, with an invoker wrapper and a private definer implementation. Controls include authenticated EXECUTE only; enabled role, separate publisher flag, revision lock, idempotency, title/slug/source uniqueness, immutable imported source, reviewed English, cooking instructions in both languages and translated ingredients/groups. | Test with real Auth configuration; review malformed payload size/rate controls. Editorial review verifies the meaning, completeness and fidelity of every source and translation. |
| Photos | Private bucket, 10 MB per object and MIME allowlist. Authors upload to a private per-author folder whose UUID is independent of the Auth identity. Replacements use fresh object paths. The public can download only photos attached to published recipes. Editors can review photos attached to visible drafts. IT/EN alt and provenance are required for publication. | Inspect any pre-existing Storage policies and bucket configuration before applying. MIME declaration is not proof of actual image bytes or licensing. Avoid long-lived signed URLs. |
| Credentials | CLI accepts publishable key and short-lived user token; service-role key used only by private backup tool, never in frontend or public CI artifacts. Local HTTP allowed only on loopback. | Review frontend build output, CI logs, host secrets, token expiry and revocation. Never expose database URL or service key in GitHub variables accessible to PRs. |
| Backups | Database and object bytes are encrypted into one GPG bundle; hashes and decryption are checked; passphrase stays in a separate mode-0600 file. | Verify encrypted off-host copy and a restore on a fresh isolated environment before each production change. Temporary plaintext exists only on the trusted backup host; protect disk and process environment. |

**Findings resolved in this candidate:** drafts isolated by author, imported
source cannot be altered, duplicate translated titles rejected, no scaling
without numeric base yield, no draft update that silently unpublishes a
published recipe, bilingual photo alt text required. These have negative tests.

**Open limits:** The local restore reimports `auth.users` and `auth.identities`,
but does not preserve/replay active sessions or MFA challenges. A restored
project can use a different JWT secret and refresh-token state; require fresh
login and explicit MFA re-enrollment or a separately validated migration plan.
The archive contains complete Auth and Storage database schemas, while the
rehearsal selectively restores data into managed schemas. Storage bytes and
paths are verified; reupload generates new object IDs, owner metadata and
timestamps. Do not promise exact metadata continuity. Password/OTP/email
settings, third-party OAuth secrets, API keys, Vault encryption keys and
service configuration are not covered by this database/objects rehearsal;
inventory and export them securely before any project replacement.

**Threat model:** A compromised author token can edit that author's drafts and
upload up to the bucket limit; it cannot assign roles, edit another author's
draft, publish or mutate tables directly. A publisher token can alter any
recipe and attach any existing bucket object; protect it with MFA and narrow
operational access. A stolen service-role key or database URL bypasses this
model. Revoke compromised sessions/keys via the managed project controls.

Hosted grants and project settings still require an authorized comparison with the reviewed migration.
