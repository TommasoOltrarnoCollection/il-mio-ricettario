# Il mio ricettario — engineering rules

## Scope
Public bilingual IT/EN recipe PWA. React, TypeScript, Vite; GitHub Pages; dedicated Supabase. No Lovable. No recurring additional cost without explicit approval.

## Delivery
- Work on feature branches and draft PRs; no direct pushes to main after bootstrap.
- Roadmap: F0 infrastructure; F1 design approval; F2 data model; F3 frontend/PWA; F4 authoring integration; F5 migration/translation; F6 tests/security/independent review; F7 authorized release; F8 backup/documentation.
- Require reproducible dependency lock, strict TypeScript, lint, unit/integration tests, production build and mobile/desktop accessibility checks. Independent review before release. Record evidence and commit SHAs.
- Do not enable live deployment or merge a release without explicit approval. Keep deployment and CI workflows separate; manual release gate.

## Data and security
- Public anonymous reads only for published recipes. No anonymous mutations. Enforce database RLS; private authoring identity with least privilege, audit and idempotent writes.
- Never commit secrets, service-role keys, private archive links, credentials, personal metadata or original private files to this public repository.
- Preserve source originals and recipe detail during migration; retain stable identifiers and bilingual content; validate quantities, portions, nutrition, links and duplicates. Label real versus generated images.
- Authoring integration may create/update/publish recipes only, not change app code or infrastructure.
- Document free-tier limits, recovery procedure, export and restoration tests. No paid resource or permission expansion without approval.
