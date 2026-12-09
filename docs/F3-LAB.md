# Laboratorio privato «Ricette da provare»

Candidato preparato il 9 dicembre 2026 su `main` 4edefbc (PR #29). Nessuna modifica è stata applicata al progetto Supabase `cmcsbartuhsbruzqccfx`, alla funzione `antonino` o a GitHub Pages.

È tecnicamente separato dalle categorie dinamiche (F2) e dalla correzione fotografica: non legge né modifica l'elenco delle categorie e non usa il bucket pubblico per le foto delle prove.

## Come funziona

Una ricetta sperimentale è una normale bozza di `public.recipes`: testi, ingredienti, revisioni (`private.recipe_versions`) e idempotenza (`private.recipe_requests`) sono quelli esistenti. Lo stesso identificativo resta dalla prima prova alla pubblicazione. Basta il testo italiano: foto e inglese non sono richiesti finché la ricetta non va pubblicata.

La migrazione `20261210120000_recipe_lab.sql` aggiunge:

| Oggetto | Contenuto |
| --- | --- |
| `private.recipe_lab` | stato editoriale, revisione confermata, revisione pronta, revisione pubblicata |
| `private.recipe_lab_trials` | diario: data, 1-5 stelle, risultato, ingredienti modificati, quantità usate, tempi e temperature effettivi, problemi, modifiche per la prova successiva, revisione provata |
| `private.recipe_lab_notes` | annotazioni personali, anche legate a una prova |
| `private.recipe_lab_photos` + bucket privato `recipe-lab-photos` | foto del risultato reale |
| `private.recipe_lab_events` | registro di ogni passaggio di stato, nuova revisione, prova, nota, foto e ripristino |
| `private.recipe_lab_owners` | titolare del laboratorio (solo Tommaso) |

### Stati

`da_provare` → `in_sperimentazione` (automatico alla prima prova) → `da_revisionare` / `da_riprovare` → `confermata` (conferma_ricetta) → `pronta_pubblicazione` (prepara_ricetta_definitiva) → `pubblicata` (pubblica_ricetta). `archiviata` da qualsiasi stato aperto, con ripristino.

Regole applicate dal database: una nuova prova su `da_riprovare` o `da_revisionare` riporta la ricetta in sperimentazione; la conferma richiede almeno una prova e la revisione attuale; una modifica dopo la preparazione riporta la ricetta a `confermata`; la pubblicazione è possibile solo dallo stato `pronta_pubblicazione` e sulla stessa revisione preparata, anche passando dal vecchio strumento `pubblica_ricetta` (trigger su `public.recipes`). Dopo la pubblicazione la ricetta esce dall'elenco attivo e prove, note e foto restano nello storico privato.

### Strumenti MCP di Antonino

| Richiesto | Strumento |
| --- | --- |
| salva_ricetta_da_provare | nuovo (anche per portare in laboratorio una bozza esistente) |
| lista_ricette_da_provare | nuovo |
| modifica_ricetta_sperimentale | nuovo, usa `mcp_edit_recipe` esistente |
| registra_prova_ricetta | nuovo |
| aggiungi_nota_ricetta | nuovo |
| aggiungi_foto_prova | nuovo, bucket privato |
| storico_prove_ricetta | nuovo |
| conferma_ricetta | nuovo |
| prepara_ricetta_definitiva | nuovo: controlli e procedura in 12 passi |
| pubblica_ricetta | esistente, ora bloccato per le ricette del laboratorio non preparate |
| archivia_ricetta_sperimentale | nuovo, anche ripristino |
| (in più) imposta_stato_sperimentale, ripristina_revisione_sperimentale | passaggi da revisionare/da riprovare e ritorno a una revisione precedente |

`leggi_ricetta`, `calcola_porzione`, `aggiorna_traduzione`, `carica_foto_ricetta` e `categorie_ricette` funzionano anche sulle ricette del laboratorio.

`prepara_ricetta_definitiva` controlla: inglese presente e revisionato, procedimento italiano e inglese, ingredienti tradotti, porzioni, valori nutrizionali (`metadata.nutrition_raw`, con le stime indicate), foto approvata con testi alternativi, collegamenti solo a ricette pubblicate.

### Pagina privata

`https://ricette.oltrarnocollection.it/ricettedaprovare/` (cartella reale nel pacchetto Pages: GitHub Pages porta `/ricettedaprovare` a `/ricettedaprovare/`). Accesso con email e password Supabase Auth; la sessione resta nella scheda (sessionStorage). Mostra l'elenco per stato, la scheda Brace con l'avviso «Ricetta sperimentale», porzioni scalabili, tempi, modalità cucina e timer, il diario delle prove con il modulo per registrarne una, le note, i cambi di stato e lo storico.

## Sicurezza

- RLS: la policy `recipe_read` ora esclude le ricette del laboratorio per chiunque non sia titolare, compresi gli altri autori con diritto di pubblicazione. Anonimi: nessun accesso alle bozze (invariato).
- Tabelle del laboratorio nello schema `private`, senza privilegi diretti; accesso solo tramite funzioni che verificano il titolare. Via MCP vale solo con i client `antonino` e `ricettario-mcp`, non con Bring.
- Foto delle prove in un bucket privato, leggibile e scrivibile solo nella cartella del titolare; non collegabili alla scheda pubblica (il controllo di `save_recipe` cerca solo nel bucket pubblico).
- La pagina ha `noindex, nofollow`, `no-referrer` e la stessa CSP della pagina di consenso; non è nel precache del service worker e i dati arrivano da Supabase (fuori dal campo del worker) con `cache: 'no-store'`. Sul dispositivo restano solo identificativi e preferenze di cucina (passo, porzioni, timer), come per le ricette pubbliche.
- Nessuna credenziale nei link: token solo nell'intestazione `Authorization`.

## Collaudo (ambiente isolato, dati sintetici)

| Prova | Esito |
| --- | --- |
| `tests/sql_lab.sql` su PostgreSQL 16 con le migrazioni esistenti: ciclo completo, più prove, storico, accessi negati (anonimo, altro autore, client Bring), pubblicazione bloccata, stesso id, duplicati, archiviazione, ripristino di revisione | superato |
| `tests/sql_security.sql` e `tests/sql_mcp.sql` esistenti con la migrazione applicata | superati |
| Migrazione, ripristino (`supabase/rollback/…_down.sql`), test esistenti, nuova applicazione | superato; il ripristino si rifiuta se il laboratorio contiene dati |
| `tests/mcp_lab_test.ts` + `tests/mcp_edge_test.ts` (Deno 2.1.4, lock invariato) | 6/6 |
| `e2e/lab.spec.ts` in Chrome: desktop e viste iPhone 390×844 e iPad 820×1180 | 9/9 |
| Backup e ripristino (`tools/backup_bundle.sh`, `tools/restore_local.sh`, `tools/storage_archive.py`): le tabelle del laboratorio e il bucket `recipe-lab-photos` entrano nel backup; `tests/full_stack.py` crea una ricetta del laboratorio con prova, nota e foto e ne verifica il ripristino e la riservatezza (job `supabase-local`) | CI |
| `tests/test_storage_archive.py`: due bucket, manifest v3, lettura dei backup v1 e v2 già esistenti | superato |
| lint, typecheck, unit test (incluso `mapLab.test.ts`), `check-pages.mjs` esteso, `test:published` | superati |

Limiti: WebKit non installabile nel contenitore di prova, quindi iPhone e iPad sono stati simulati con Chrome; la CI del repository li esegue con WebKit. `install.desktop.spec.ts`, il test offline di `pwa-accessibility.spec.ts` e `rollback.mjs` falliscono nello stesso modo anche sul codice di partenza in quel contenitore (limite dell'ambiente, non regressione).

## Rilascio (ogni passo richiede l'OK esplicito di Tommaso)

1. Branch e PR in bozza; CI verde (SQL, Deno, frontend con WebKit).
2. Backup cifrato del progetto con `tools/backup_bundle.sh` e verifica di apertura e ripristino locale (RUNBOOK).
3. Preflight in sola lettura: testo attuale della policy `recipe_read`; elenco di `private.recipe_authors`; `supabase db push --dry-run`.
4. Migrazione: `supabase db push` (solo `20261210120000_recipe_lab`).
5. Titolare: `insert into private.recipe_lab_owners(user_id) select id from auth.users where email = '<email del titolare>';`
6. Funzione: `supabase functions deploy antonino` dal commit candidato.
7. Pages: workflow `release-pages` con SHA candidato e impronta del worker.
8. Collaudo reale innocuo: da Claude, ricetta «Collaudo laboratorio» → prova → nota → archiviazione; pagina da iPhone e iPad; lettura anonima REST della ricetta vuota; poi aggiornare le istruzioni di Antonino (con OK).

Il backup del punto 2 è fatto prima della migrazione, quindi è nel formato senza laboratorio; dal rilascio in poi gli stessi strumenti salvano anche le tabelle e le foto del laboratorio (manifest v3) e leggono ancora i backup precedenti. Gli eventi del laboratorio usano id uuid, così un ripristino solo dati non lascia contatori disallineati.

Ripristino: funzione `antonino` dal commit 4edefbc; Pages con la versione precedente (RUNBOOK); database con `supabase/rollback/20261210120000_recipe_lab_down.sql` se il laboratorio è vuoto, altrimenti dal backup del punto 2.
