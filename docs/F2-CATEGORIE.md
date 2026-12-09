# F2 · Categorie dinamiche e gerarchiche

Stato: **candidato preparato e collaudato in ambiente isolato, non applicato in produzione** (10 dicembre 2026).
Separato dalla correzione del trasferimento fotografico (PR #28) e dal Laboratorio "Ricette da provare" (F3).

## Cosa cambia

| Area | Prima | Dopo |
| --- | --- | --- |
| Elenco categorie | Fisso nel codice (`model.ts`) e in un vincolo SQL | Tabella `public.recipe_categories` gestita da Antonino |
| Gerarchia | Nessuna | Categorie principali e sottocategorie (fino a 3 livelli, valore in `private.category_max_depth()`) |
| Campi | slug, nome IT/EN | + UUID stabile, descrizioni IT/EN, icona, copertina, ordine, genitore, visibilità, revisione |
| URL | `#archive/<slug>` | Invariati; gli slug rinominati o uniti restano come alias e reindirizzano |
| Sito | Nuovo deploy per ogni categoria | Legge le categorie all'avvio, anche nella copia offline |

Le 8 categorie esistenti vengono migrate con lo stesso slug e un UUID deterministico; tutte le ricette
mantengono ID, URL, foto, collegamenti, preferiti e storico delle revisioni.

## Sicurezza

- Nuovo permesso `private.recipe_authors.can_manage_categories`, **falso per tutti** dopo la migrazione.
  Va concesso solo all'identità editoriale usata da Antonino, con un comando separato (vedi sotto).
- Antonino non riceve accesso amministrativo: scrive solo tramite le RPC `category_*` (security definer,
  controllo del permesso, del connettore OAuth `antonino` o `ricettario-mcp` e dell'utente).
- Lettura pubblica solo delle categorie visibili con tutti gli antenati visibili; operazioni e audit privati.
- Spostare ricette pubblicate richiede anche il permesso di pubblicazione (stesso controllo di `save_recipe`).
- Nessuna cancellazione: le categorie vuote si archiviano, quelle con ricette si spostano o si uniscono.

## Anteprima, conferma, ripristino

Ogni operazione passa da `category_request`, che la esegue in prova e annulla (anteprima esatta).
Viene applicata subito solo se non tocca la struttura pubblica, al massimo una bozza e nessuna ricetta
pubblicata (per esempio una nuova categoria, che nasce **nascosta**). Altrimenti resta "preparata" per
30 minuti e si applica solo con `category_confirm(operazione, impronta)`; se nel frattempo la struttura
è cambiata, la conferma è rifiutata. `revert` ripristina un'operazione applicata, solo se categorie e
ricette coinvolte non sono cambiate dopo.

## Strumenti MCP di Antonino

`struttura_categorie`, `categorie_ricette` (ora dinamico), `crea_categoria`, `modifica_categoria`
(nomi, slug, descrizioni, icona, copertina), `ordina_categorie`, `sposta_categoria`, `visibilita_categoria`,
`sposta_ricette`, `unisci_categorie`, `archivia_categoria`, `conferma_operazione_categorie`,
`annulla_operazione_categorie`, `ripristina_operazione_categorie`, `storico_operazioni_categorie`,
`suggerisci_categoria`. `ricerca_ricette` filtra per categoria includendo le sottocategorie.

## Collaudo eseguito (dati sintetici)

| Prova | Esito |
| --- | --- |
| Suite SQL originale (`sql_security`, `sql_mcp`) con la migrazione | superata |
| `tests/sql_categories.sql`: 20 gruppi di controlli (permessi, duplicati, cicli, profondità, anteprima, conferma, impronta errata, anteprima scaduta, rinomina con alias, fusione e ripristino, archiviazione rifiutata, visibilità, accesso anonimo, altri connettori) | superata |
| Migrazione su database popolato, poi rollback, poi suite originale | superata |
| Vitest frontend (36 test, di cui 5 nuovi) · TypeScript · ESLint | superati |
| Deno: tipi delle funzioni, test MCP esistenti e nuovi (7) | superati |
| End-to-end: connettore Antonino reale ↔ PostgREST ↔ PostgreSQL (`tests/integration_categories_test.ts`) | superato |
| Playwright desktop (suite esistente, Chrome) | 19 superati, 4 saltati come prima |
| Collaudo sito con stack locale: iPhone 15, iPad, desktop (30 controlli) | 30/30 |

Limiti: PostgreSQL 16 locale (produzione 17); WebKit non scaricabile qui, quindi iPhone/iPad in
emulazione Chrome; nessuna prova sul progetto Supabase reale (non accessibile da questa sessione).

## Rilascio (richiede l'OK di Tommaso a ogni passo)

1. Backup cifrato del progetto Ricettario (`tools/db_backup.sh`) e verifica del ripristino.
2. Applicare `supabase/migrations/20261210090000_recipe_categories.sql`. Il sito attuale continua a
   funzionare: la colonna `category` resta e mantiene gli stessi slug.
3. Verifiche: 8 categorie, nessuna ricetta senza `category_id`, advisor di sicurezza.
4. Pubblicare il frontend (workflow Pages esistente) e deployare la funzione `antonino`.
5. Concedere il permesso solo all'identità editoriale:
   `update private.recipe_authors set can_manage_categories = true where user_id = '<ID editor>';`
6. Collaudo reale da Claude: `struttura_categorie`, creazione di una categoria di prova nascosta,
   anteprima di uno spostamento annullata, archiviazione della categoria di prova.
7. Solo dopo: proposta della struttura definitiva (Sughi, Salse, Ragù, Risotti, Fondi e riduzioni sono
   esempi) e pubblicazione con conferma.

Ripristino: `supabase/rollback/20261210090000_recipe_categories_down.sql` (rifiuta di procedere se
qualche ricetta è in una categoria nuova; conserva tabelle e audit come archivio privato), poi
ripubblicare il frontend e la funzione precedenti.
