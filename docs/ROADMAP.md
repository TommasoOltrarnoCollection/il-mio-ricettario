# Il mio ricettario — Roadmap

Approved scope: public Italian/English recipe PWA, no visitor login, no Lovable, zero additional recurring costs as a target. React/TypeScript/Vite, GitHub Pages and dedicated Supabase.

| Phase | Deliverable | Acceptance gate |
| --- | --- | --- |
| F0 | Infrastructure and CI | Both accounts accessible, isolated repository and DB, domain/HTTPS verified, CI passing |
| F1 | Visual concept | Explicit approval of responsive layouts and kitchen mode |
| F2 | Recipe model | Versioned migrations, bilingual content, grouped ingredients, portions, nutrition, steps, linked recipes, RLS |
| F3 | Frontend/PWA | Search, scaling, checklist, timers, favorites, share, offline and install tests |
| F4 | Authoring | Least-privilege authenticated author, validated and idempotent writes, audit, no code permissions |
| F5 | Migration | Inventory, complete content reconciliation, English translations, no duplicate recipes, source preservation |
| F6 | Review | Automated tests, mobile/desktop checks, security review, independent Codex review |
| F7 | Release | Explicit approval, verified deployment and rollback |
| F8 | Recovery | Documented backup including images, restore rehearsal and maintenance |

## F0 status
- Repository and dedicated database exist; account access confirmed. Database write and access-policy tests remain outstanding.
- CNAME file present; DNS and HTTPS require live verification.
- CI must not deploy. Deployment requires separate explicit approval.
- Never commit secrets, private recipe sources or personal archive metadata to this public repository.
- No paid upgrade or live configuration change without approval.
