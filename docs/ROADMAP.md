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

## Parallel technical candidate — 30 November 2026

- F2: candidate migration, RLS, private source/version tables, photo bucket,
  author RPC and backup/restore scripts prepared. Local PostgreSQL CI tests
  configured; full local Supabase restore remains an approval prerequisite.
- F4: least-privilege author workflow and verified-save CLI prepared; proposed
  Antonino instructions in `docs/ANTONINO_HANDOFF_DRAFT.md`. No official
  instructions or remote account modified.
- F5: 27 originals inventoried, 96,809 source bytes converted exactly in a
  private local workspace; all links resolved. Two nonnumeric/missing yields
  retain their exact source wording and disable automatic ingredient scaling.
  Three English recipes have been translated and reviewed privately, including
  both yield anomalies; 24 remain pending. A numeric inventory cross-check
  blocks a translation when amounts, times or nutrition figures differ.
- Full local Supabase Auth/Storage/REST and isolated restore rehearsal are
  exercised by a dedicated CI job. Consult the current run before treating
  that gate as passed; test identities and files are disposable.
- See `docs/TECHNICAL_HANDOFF.md` for design, tests, limitations and gates.
  F1 graphical design proceeds on a separate branch; no merge, remote SQL or
  publication has occurred.
