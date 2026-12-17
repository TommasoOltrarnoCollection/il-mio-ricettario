# Installazione di Antonino v8 — 17/12/2026

## Esito
Antonino v8 è attiva sulla Edge Function Supabase `antonino` del Ricettario dalle 16:29 CET circa (updated_at 1797521338109).

| Dato | Valore |
|---|---|
| Candidato | `c5e06e17bb2655fea9282e30eee8443f59b3ce1e` |
| Manifesto dei 19 file | sha256 `9d12af36101986cb7ce65e60be12c50c816ba7e5ab9358a372d13601a6d168d1` (`/srv/oltrarno/staging/claude/ricettario-foto/manifest-v8-c5e06e1.txt`) |
| Versione Supabase | 8, ACTIVE, `verify_jwt` false, import map `supabase/functions/deno.json` |
| ezbr_sha256 | `cac939aa92c11f1549e5e2d3e8b9fd47c28666bf4d6c07742dadc1d375f5864a` (v7: `aa7899bc…b92d`) |
| Altre funzioni | `bring-connect` v9 e `ricettario-mcp` v5 invariate |

## Autorizzazioni e revisioni
- Conferma di Tommaso (17/12): «Confermo esplicitamente l'installazione di Antonino v8, candidato c5e06e1, sulla funzione Supabase antonino del Ricettario.»
- Revisione Opus 1: POSITIVA dopo le correzioni 5a49bdf e c5e06e1.
- Revisione Opus 2: avversariale, senza il verbale 1, diff b573c02..c5e06e1 e ambito di 19 file. Esito: INSTALLABILE, con 3 difetti minori corretti nella v8.1 (PR #35).
- Security: il via libera non è obbligatorio per questo deploy. Parere consultivo: nessun rilievo bloccante. Fonte: `/srv/ai/condivisa/passaggi/ricettario-richiesta-security-antonino-v8-claude-server-20261217.md`.

## Verifiche dopo l'installazione
1. **File installati** (`get_edge_function`, impronte calcolate in modo meccanico): 18 file su 19 sono identici al manifesto. `src/data/model.ts` differisce solo per la riga vuota finale, che il deploy rimuove; il codice è identico. La v8.1 toglie quella riga dal sorgente.
2. **Avvio**: i log riportano `booted (25 ms)` e `booted (91 ms)`, senza errori.
3. **Strumenti esistenti**, in sola lettura, dal connettore di claude.ai: 4 richieste dopo il deploy, tutte con esito 200.
   - `ricerca_ricette`: OK.
   - `leggi_ricetta` (rosticciana-alla-toscana-al-forno, revisione 2, foto approvata): OK.
   - `struttura_categorie`: 8 categorie, 32 ricette pubblicate e 1 bozza.
   - `bring_liste`: 1 lista, «Casa».
   - `calcola_porzione` (da 4 a 6 porzioni): 1,6 kg → 2,4 kg. OK.
4. **Strumenti nuovi** (`verifica_ricetta`, `elenca_foto_drive`): non sono ancora visibili nel connettore di claude.ai, perché claude.ai conserva in memoria l'elenco degli strumenti. Sono collaudati in CI: unità e ciclo completo su uno stack Supabase locale. Si collaudano in produzione dopo l'aggiornamento del connettore.
5. Nessuna ricetta modificata o pubblicata.

## Ripristino (non necessario)
Il pacchetto v7 è il commit `b573c02`: 17 file, manifesto `manifest-v7-b573c02-ripristino.txt`, sha256 che inizia per `afaa750c`. Non ci sono migrazioni né segreti da ripristinare.
