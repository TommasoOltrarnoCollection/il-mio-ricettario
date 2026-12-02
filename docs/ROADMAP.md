# Il mio ricettario — Roadmap

Approved scope: public Italian/English recipe PWA, no visitor login, no Lovable, zero additional recurring costs as a target. React/TypeScript/Vite, GitHub Pages and dedicated Supabase.

| Phase | Deliverable | Acceptance gate |
| --- | --- | --- |
| F0 | Infrastructure and CI | Both accounts accessible, isolated repository and DB, domain/HTTPS verified, CI passing |
| F1 | Visual concept | Brace approved on 30 November 2026 for responsive layouts and kitchen mode |
| F2 | Recipe model | Versioned migrations, bilingual content, grouped ingredients, portions, nutrition, steps, linked recipes, RLS |
| F3 | Frontend/PWA | Brace implemented and verified on the PR #2 contract. See the [F3 acceptance record](F3-VERIFICA.md). |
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
  author RPC and backup/restore scripts prepared. PostgreSQL 17 and full local
  Supabase Auth/Storage/REST tests pass, including a destructive restore into a
  newly created disposable instance and a policy restored from the archive.
- F4: least-privilege author workflow and verified-save CLI prepared; proposed
  Antonino instructions in `docs/ANTONINO_HANDOFF_DRAFT.md`. A local test author
  saved a draft through the CLI; a second test author could not read or modify
  that draft; a separate test publisher published it with a photo. No official
  instructions or remote account modified.
- F5: 27 originals inventoried, 96,809 source bytes converted exactly in a
  private local workspace; all links resolved. Two nonnumeric/missing yields
  retain their exact source wording and disable automatic ingredient scaling.
  All 27 English recipes have been translated and reconciled privately. The
  report checks 96,809 original bytes, 308 ingredient rows, 12 resolved links,
  numerical values, heading structure, ingredient groups and link targets.
  Both yield anomalies retain the original text and cannot scale ingredients.
- The full local Supabase test (CI run 46481298327) passed Auth login, minimum
  privileges, Storage access, database and photo backup, restore, RLS policy
  recovery from the archive and policy/grant/RLS fingerprint comparison. It
  restored Auth users and identities and photo bytes and paths; active sessions,
  MFA and exact Storage owner/UUID/timestamps were not checked. No live project
  backup or remote migration has been performed.
- See `docs/TECHNICAL_HANDOFF.md` for design, tests, limitations and gates.
  F1 graphical design proceeds on a separate branch; no merge, remote SQL or
  publication has occurred.

## Pre-release consolidation — 30 November 2026

- Source review of RLS, RPC, Storage and credential boundaries recorded in
  `docs/SECURITY_REVIEW.md`; hosted grants and an independent final review
  remain release gates. Auth sessions/MFA and exact Storage owner/UUID/time
  continuity are explicitly outside the local recovery proof.
- Encrypted database + object bundle and verified opening added; CI now runs
  its destructive local recovery from that encrypted artifact. This is not a
  backup of the hosted Free project.
- `docs/RELEASE_RUNBOOK.md` specifies remote migration preflight/rollback,
  private two-pass 27-recipe import, Free-plan checks and publication gates.
  `docs/FRONTEND_CONTRACT.md` defines the Brace integration boundary.
- No SQL remotely applied, real author role granted, merge or publication.

## F3 · Candidato Brace, 30 novembre 2026

Il frontend riusa la base tecnica della PR #2 al commit `501371f1d24c1b21f25102592733bb0b5eb3319d`. La PR in bozza confronta il lavoro F3 con quel ramo. Schema, importazione e gestione editoriale restano di competenza della PR #2.

Il collaudo usa ricette sintetiche, uno stack Supabase locale, Chromium desktop e WebKit con profili iPhone e iPad. Il percorso ospite copre la ricerca bilingue, la preparazione con dosi e spunte, i timer, i preferiti, la condivisione e la riapertura offline. La revisione grafica include il confronto con la copertina approvata. [Verifiche F3](F3-VERIFICA.md) · [Confronto visivo Brace](BRACE.md)

Restano ai gate F6 e F7 il collaudo assistivo su dispositivi fisici, la revisione indipendente di rilascio, la verifica sul catalogo autorizzato e la decisione di pubblicazione.

## F6 · Revisione indipendente del candidato cumulativo

Riferimenti F0 `a5ef387`, F2/F4/F5 `501371f`, F3 `ae72f13`. Il [verbale F6](F6-REVISIONE.md) documenta il confronto con i requisiti approvati, le correzioni, i collaudi e le verifiche di competenza del proprietario. La PR di revisione associa il commit consegnato a entrambe le suite CI. Il gate F7 richiede l’approvazione sullo SHA verificato.

## F7 · Checkpoint remoto del 1 dicembre 2026

Il proprietario ha autorizzato il rilascio, rinviando il backup cifrato del vero progetto remoto e la sua prova di ripristino a F8. Il progetto dedicato `cmcsbartuhsbruzqccfx` aveva zero migrazioni applicative, tabelle pubbliche, utenti e bucket prima dell'intervento. La revoca di `EXECUTE` a `PUBLIC`, `anon` e `authenticated` su `public.rls_auto_enable()` è stata applicata con la migrazione remota `20261201090537`; `ensure_rls` è rimasto attivo, ha abilitato la RLS su una tabella di prova poi rimossa, e gli advisor non riportano più gli avvisi della funzione. La migrazione di schema con SHA-256 `dce8e62c8a29d45a1a548d6b842914fa17419b57b252b9c9f5153dd54b5eea1e` è stata applicata una sola volta come versione remota `20261201091529`. Le nove tabelle applicative hanno RLS attiva; il bucket privato richiede controllo finale. Nessuna ricetta, foto, identità editoriale, merge o deploy al momento di questo checkpoint.

I nomi dei file di migrazione sono stati allineati alle versioni registrate da Supabase. Il file di sicurezza è condizionale per gli stack locali che non installano l'event trigger opzionale. L'importazione richiede ancora una sessione operatore autenticata con ruolo publisher dedicato; non assegnare permessi ad Antonino. F8 conserva il backup cifrato remoto e il ripristino isolato; il collaudo sui dispositivi fisici resta aperto. Brace rimane invariato.

## F7-PRIVACY · candidato in revisione, 1 dicembre 2026

- Implementata la pagina unica IT/EN `#privacy`, accessibile dal footer e dalla finestra PWA anche quando l'API del catalogo non risponde; inclusa nella shell precache.
- Rimossa la copia automatica persistente del catalogo. Il comando esplicito abilita la copia e le foto facoltative; il comando di rimozione revoca la scelta e cancella la copia. La cancellazione locale comprende preferenze del ricettario, timer, dati cucina e cache PWA. La shell tecnica resta disponibile per la navigazione finché il browser la conserva.
- Lingua ricordata solo dopo scelta, preferiti dopo azione; stato cucina con scadenza a 30 giorni e timer eliminati dopo sette giorni. Nessuna risorsa fotografica dimostrativa viene precaricata al primo accesso.
- Tommaso ha confermato come titolare sé stesso, persona fisica, e `info@oltrarnocollection.it` come recapito privacy. Identità e contatto sono nell'informativa IT/EN. Sono documentati scopo e base giuridica, memoria locale, destinatari, conservazione dichiarata dai fornitori, possibili trasferimenti e garanzie pubblicate. La verifica del rapporto contrattuale effettivo e quella sul dominio reale restano gate prima dell'attestazione conclusiva.
- La prima CI della PR #7 (commit `3dc9a1f`) ha 49/52 test interattivi verdi e ha identificato un test che confrontava l'origine prima della navigazione e una regressione nella cache fotografica attivata dopo la visualizzazione. Entrambi corretti. Sul commit `19f6c50` i run 46629820325 (foundations, technical, Supabase locale) e 46629820285 (frontend e backend contract, inclusi test browser Chromium/WebKit e Pages con chiave sintetica) sono verdi. Il collaudo con profilo pulito sul dominio effettivo e il digest del build definitivo restano aperti.
- Il run documentale 46630469934 sul commit `d5f1c08` ha rilevato una prova instabile: leggeva Cache Storage prima della conclusione asincrona del comando di cancellazione. Il candidato successivo attende la conferma visibile di cancellazione e disattiva il worker prima di svuotare la cache. La CI completa deve essere ripetuta; non considerare verde il commit `d5f1c08`.
- Gate: CI completa e digest del candidato finale; browser pulito, cookie del dominio padre e rete reale; publisher dedicato, 27 bozze, verifica e pubblicazione; revisione indipendente, integrazione PR e Pages. Backup remoto cifrato e ripristino in F8; dispositivi fisici aperti. Nessun deploy o permesso Antonino.
- Il run finale della PR #7 al commit `0a002ac` è verde: Foundations 46631143726 e Brace 46631143712, cinque job inclusi Chromium/WebKit e ripristino locale. L'accesso interattivo Supabase è stato rinviato dal proprietario; il progetto remoto conferma 0 utenti Auth e 0 ricette. La PR resta in bozza e main non cambia.
- Candidato successivo: il workflow manuale fallisce prima dell'upload se l'API pubblica non espone esattamente 27 ricette distinte con IT originale ed EN revisionato. Il bundle Pages con la chiave pubblicabile reale del progetto dedicato esclude testi e foto illustrative. Prove isolate coprono esito positivo e cataloghi vuoti, parziali, duplicati o incompleti. Il confronto con le fonti private e la CI del nuovo commit restano da completare; vedere [candidato cumulativo](F7-RELEASE-CANDIDATE.md).
- PR #8 in bozza verso main riunisce la catena #1–#7 senza merge. Il run frontend 46633932124 sul commit `23b1350` ha 52/52 test E2E verdi, ma il test HTTP pubblicato si è arrestato su un'immagine smontata durante una nuova navigazione alla privacy offline. La verifica privacy è stata spostata alla fine del percorso; la CI del candidato corretto resta necessaria.

Vedi `docs/F7-PRIVACY.md` per inventario, fonti e prove.

## F7 · Avanzamento editoriale del 1 dicembre 2026

- PR #7 e PR cumulativa #8: CI sullo stesso head `9769e02` verde in entrambi i trigger (run 46634599160/46634599307 e 46634619053/46634619048; frontend, backend contract, foundations, technical e Supabase locale). Restano bozze, senza merge né deploy.
- Identità editoriale dedicata: su autorizzazione di Tommaso l'invito Auth a `info@oltrarnocollection.it` è stato inviato nel solo progetto Ricettario. L'ID `49931877-ed98-48c1-a5c5-9e7c5ce1c481` ha `private.recipe_authors.enabled=true` e `can_publish=true`: il privilegio minimo previsto dallo schema per allegare originali a bozze e pubblicare. Nessun permesso ad Antonino. Invito ancora da accettare e nessuna sessione Auth editoriale disponibile al controllo.
- Pacchetto privato F7: ZIP SHA-256 `d307e9967f2e858228ee78919523cc12ae709504535091fba0957572e706e889`, 27 fonti e slug distinti, 96.809 byte di originali, 27 hash corrispondenti, 308 ingredienti, 12 link, sette categorie, 27 EN revisionati coerenti con traduzioni e riconciliazione, zero foto. Due rese non numeriche restano non scalabili. Nessuna bozza ancora inviata; rispettare la RPC con la sessione dell'editor, senza SQL diretto o credenziali esposte.
- Auth Site URL è tuttora `http://localhost:3000` e non ha redirect consentiti. Verificare la conferma dell'invito e predisporre un percorso editoriale sicuro prima dell'import. Il gate di catalogo, il controllo privacy sul dominio reale e l'approvazione GitHub Pages restano obbligatori; non pubblicare catalogo vuoto o demo.
- Sul commit documentale `ca51695` il job backend contract del run 46660218905 si è fermato due volte prima dei test: il mirror Ubuntu `resolute` non ha consegnato i font richiesti da Playwright. L'altro trigger sullo stesso SHA ha superato il job. Il solo backend contract è stato fissato a `ubuntu-24.04` per eliminare questa dipendenza dal runner `latest`; la CI del commit correttivo deve chiudersi prima di attestare il candidato.

## F7 · Beta con 27 ricette — 1 dicembre 2026

- Tommaso ha autorizzato l'importazione e la pubblicazione delle 27 ricette, l'integrazione della PR cumulativa #8 e una beta GitHub Pages senza attendere le foto.
- Pacchetto F7 privato verificato: 27 fonti e slug, 96.809 byte con hash individuali, 308 ingredienti, 12 link, 27 testi EN revisionati; due rese non numeriche restano non scalabili. Nessun originale o traduzione è stato aggiunto a GitHub.
- Nel solo progetto Supabase Ricettario le 27 bozze sono state salvate e poi pubblicate tramite `public.save_recipe`, con chiavi di idempotenza distinte, 27 ricevute per fase e link risolti. La chiamata è stata effettuata dal connettore SQL amministrativo con contesto di ruolo `authenticated` e ID dell'editor già autorizzato; non equivale a un login interattivo dell'editor. Il database registra quell'ID come attore: questa modalità va dichiarata nel controllo editoriale e non usata come prova di una sessione Auth. Nessun grant o policy RLS è stato modificato.
- Rilettura remota: 27 `published`, 54 testi IT/EN, 308 ingredienti, 12 link risolti, 27 originali privati e 27 revisioni pubblicate, zero fotografie. Identità editoriale ancora senza email confermata o primo login all'ultima verifica; collaudo Auth separato pendente.
- Prima del deploy beta: Source GitHub Actions nelle impostazioni Pages, chiave pubblicabile nella variabile di repository, verifica dei cinque check sullo SHA finale, controllo del catalogo pubblico del workflow, digest `sw.js`, poi merge e dispatch manuale. Test del dominio reale, HTTPS, privacy e mobile dopo il rilascio. La beta non richiede fotografie.

## F7 · Gate operativo beta

- La chiave **pubblicabile** del solo progetto Ricettario è fissata nella workflow di Pages; non è richiesta una variabile di repository. Source GitHub Actions è stata confermata dal proprietario.
- Il merge della PR #8 con titolo contenente `[release-beta]` avvia una sola pubblicazione su `main` del candidato sorgente `535e434aecc7fcaea63d6395b4eccce1884d55d0`, previa verifica di 27 ricette bilingui e digest del worker `2981b5f93c6f31c85cbb80b3015f16086df2522be1f0ab8f2c99b0a0a300103f`. Le successive modifiche a main non avviano altri deploy senza quel marcatore; resta disponibile il dispatch manuale per i rilasci futuri o rollback.
- L'invito editoriale non è stato ricevuto dal proprietario. La pubblicazione delle ricette è registrata con contesto amministrativo e ID dell'editor abilitato, senza prova di login Auth: il primo accesso editoriale richiede verifica separata. Non modificare permessi o confermare l'email artificialmente.

## F7 · Beta GitHub Pages pubblicata — 1 dicembre 2026

- PR #8 integrata su main nel merge `96397099bde2cf092153561a3a53334d12997c4a`. Run Pages [46716221078](https://github.com/TommasoOltrarnoCollection/il-mio-ricettario/actions/runs/46716221078) completato con successo dopo l'approvazione dell'ambiente `github-pages`: gate 27 ricette bilingui, build, controllo pacchetto e digest worker superati.
- Dominio [ricette.oltrarnocollection.it](https://ricette.oltrarnocollection.it/#archive) HTTPS verificato: l'archivio mostra 27 ricette. Scheda Carbonara letta in IT e EN, quantità di spaghetti 200 g per due porzioni e 300 g per tre, informativa IT/EN accessibile. `/sw.js` pubblico SHA-256 `2981b5f93c6f31c85cbb80b3015f16086df2522be1f0ab8f2c99b0a0a300103f` corrisponde al candidato.
- Foto ancora assenti; due rese originali non numeriche non scalabili. Accesso editoriale interattivo ancora aperto: l'email d'invito risultava inviata nei log Supabase ma non ricevuta dall'utente, e Auth non era confermata all'ultima verifica. L'import amministrativo non equivale a login. Backup remoto cifrato e ripristino restano F8; verifiche su iPhone fisico, cookie ereditati dal dominio padre e condizioni effettive dei fornitori aperte. Nessun costo aggiuntivo attivato né modifica a Cloudflare, Collection o Strength.

## Beta · Dosi uova e diametro stampi — 1 dicembre 2026

- PR #13 integrata su main al commit `0f35fbf223e8c09bf18b0566f8ea36838e07f355`, dopo Foundations CI 46725544586 e Brace frontend checks 46725544789 verdi (Chromium/WebKit). La prima PR #12 è chiusa come superata: la modifica opzionale al runner non fa parte del candidato verificato.
- Sei righe di uova e tuorli in quattro ricette pubblicate ora sono presentate come grammi scalabili, con conteggio accanto solo se intero. I pesi edibili indicativi usati sono 50 g per uovo e 17 g per tuorlo; le fonti originali riportano il numero, non il peso misurato. Le altre cinque righe senza unità restano da valutare separatamente.
- Torta di mele (22 cm) e cheesecake (28 cm): selettore del diametro, fattore quantità `(diametro scelto / diametro originale)^2`, persone stimate tra parentesi, ripristino e memoria locale. I tempi di cottura e il testo originale non sono riscalati automaticamente. Nessuna scrittura DB, né modifica agli originali privati.
- Candidato Pages: SHA sorgente `0f35fbf223e8c09bf18b0566f8ea36838e07f355`, worker SHA-256 `95392e36dc3ce69bd719bb2808012aec1680e95eade39cb9668bbde579a2f1a4`. Il rilascio resta subordinato al job catalogo 27 IT/EN, build verificata e approvazione dell'ambiente GitHub Pages; registrare il run e la prova sul dominio dopo il deploy.

## Beta verificata e candidato definitivo isolato — 1 dicembre 2026

- La beta precedente è online: run Pages 46729483703 completato con successo dopo l'approvazione del proprietario, 27 ricette; `/sw.js` SHA-256 `95392e36dc3ce69bd719bb2808012aec1680e95eade39cb9668bbde579a2f1a4`. Resta il difetto della riga mele da 900 g e dei numeri nel procedimento nella versione pubblicata.
- Candidato definitivo preparato **soltanto in worktree locale** da `main` 46982fd. Audit F7 privato: 27 ricette IT/EN, 308 ingredienti, 25 rese numeriche e due senza base affidabile lasciate originali; per lingua 225 ingredienti strutturati e 39 righe qualificate scalabili nelle 25 ricette. 66 passaggi con quantità esaminati; cinque pesi del singolo pezzo restano invariati. Nessun originale o DB modificato.
- Cartella Drive Foto: 12 fotografie approvate, 11 collegate al catalogo; predisposti localmente 22 derivati WebP versionati, con whitelist e gate SHA-256, senza upload né pubblicazione. Limoncello è fuori catalogo. Revisione indipendente Codex: corretti tre ingredienti, whitelist foto, gate Pages, grammatica e scelta della copertina. Typecheck, lint, 33 unit test, build Pages e verifica pacchetto locali verdi. Browser Playwright locale non disponibile per download CDN 403; CI remota non eseguita.
- Stato di sicurezza read-only: 27 ricette pubblicate, un Auth non confermato, zero fotografie remote, un publisher predisposto; primo login editoriale non attestato. Advisor Auth: protezione password compromesse disabilitata. Backup cifrato remoto e ripristino isolato non attestati. Privacy/cookie sul dominio effettivo e collaudo fisico da completare.
- Il controllo automatico ha **respinto il push del ramo con gli asset fotografici** perché renderebbe pubblici i derivati Drive senza autorizzazione specifica. Questo aggiornamento documentale non distribuisce asset o codice. Nessun merge, rilascio definitivo o modifica live; gate aperti: autorizzazione per pubblicare il candidato in PR, CI Chromium/WebKit, accesso editoriale, backup/ripristino remoto e approvazione separata del rilascio.

## Revisione finale del candidato locale — 1 dicembre 2026

- Worktree `steve/definitive-hardening-20261201`, ultimo commit locale `1173c71da50fcdec87d58b0fb333557fdd73c773`, **non distribuito**. Typecheck, lint, 33 test Vitest, build Pages con chiave pubblicabile e gate SHA dei 22 WebP approvati verdi. Audit privato pregresso: 27 originali bilingui, 308 ingredienti, 25 rese numeriche; due rese non affidabili restano originali. Le note alternative e le tabelle informative ora derivano quantità, stampo e resa; 50 g per singola porzione del muesli, temperature e tempi restano fissi. Originali e database invariati.
- Revisione indipendente Codex ripetuta: P1 precedenti e due P2 corretti, nessun altro blocco nel diff locale. Playwright Chromium/WebKit sul candidato non eseguito qui per browser assenti e CDN 403. La beta online è stata ispezionata in sola lettura (Carbonara EN, informativa e comandi offline), ma non equivale a test del candidato.
- Cartella Foto ricontrollata: ora 13 file. Restano nella whitelist gli 11 abbinati al catalogo già approvati (22 WebP). Limoncello approvato non fa parte delle 27 ricette; la nuova foto dello spezzatino non è stata inserita perché la roadmap fotografica registra richiesta di nuova proposta, senza approvazione esplicita di questa versione.
- Il controllo automatico ha respinto il push che avrebbe reso pubblici asset derivati dal Drive privato. Non è stato aggirato. Nessun ramo remoto, PR del candidato, merge, CI remota, deploy o modifica in produzione. Per arrivare alla versione definitiva restano: autorizzazione specifica al push/PR con le 11 foto approvate, CI browser e collaudo iPhone/iPad/desktop sul candidato, primo login editoriale Auth, backup cifrato del progetto remoto e ripristino isolato, verifica cookie/fornitori e autorizzazione separata al rilascio.

## Nuove fotografie approvate nel candidato isolato — 1 dicembre 2026

- Rettifica del checkpoint precedente: Tommaso ha approvato la nuova foto dello spezzatino con «Mettila nella cartella» e le focaccine con «Focaccine ok». Sono ora in Drive `Il mio ricettario / Foto`. La cartella conta 14 file: 13 abbinati alle 27 ricette, più Limoncello fuori catalogo. Aggiunti localmente quattro WebP versionati e vincolati agli SHA-256 delle due fonti, per un totale di 26 derivati / 3.070.322 byte, massimo 331.202 byte. Nessuna foto non approvata è stata importata.
- Ripetuti typecheck, lint, 33 test Vitest, build Pages e `check-pages.mjs`: tutti verdi, comprese presenza e impronte dei 26 WebP. La revisione indipendente dei quattro nuovi derivati è in corso. Bun e paccheri approvati nella conversazione fotografica non risultano ancora nella cartella all'ultimo inventario, quindi non sono nel candidato.
- Tutto resta soltanto nel worktree locale. Il push di asset è stato respinto dal controllo automatico; nessuna via alternativa, PR del candidato, deploy o modifica in produzione.

## Checkpoint tecnico conclusivo locale — 1 dicembre 2026

- Ramo isolato al commit `d86f1e92d6e31d6b1414631cdeb3b19a90797d49`, non caricato sul repository. L'ultima fotografia dello stinco è stata approvata esplicitamente e registrata nella roadmap Drive con lo stesso file ID della cartella Foto. Sono 15 PNG in cartella: 14 approvati e abbinati al catalogo (28 WebP versionati), Limoncello fuori dalle 27 ricette. 3.293.710 byte complessivi, massimo 331.202 byte. Bun e paccheri approvati in chat restano fuori dal candidato finché le versioni approvate non sono presenti nella cartella.
- Typecheck, lint, 33 test Vitest, build Pages e gate SHA-256 sui 28 WebP superati. Codex ha ripetuto la revisione indipendente di codice, fonti Drive, manifest e artefatto: nessun rilievo residuo nel candidato locale. La prova privata pregressa copre 27 originali IT/EN e le quantità; originali e DB invariati.
- Stato **non pronto al rilascio definitivo** per gate esterni: il push degli asset è stato respinto dal controllo automatico perché richiede autorizzazione specifica alla loro pubblicazione; non è stato aggirato. Mancano CI Chromium/WebKit del candidato, verifica PWA/cache e dispositivi fisici, primo login Auth editoriale, backup cifrato del vero progetto remoto e ripristino isolato, controllo cookie/fornitori sul dominio reale. Nessun merge, deploy o modifica in produzione. Serve autorizzazione al push/PR con le foto approvate e, dopo le prove, approvazione separata del rilascio.

## Preparazione PR dopo autorizzazione specifica — 1 dicembre 2026

- Tommaso ha autorizzato esplicitamente il push nel repository pubblico del ramo candidato con le fotografie approvate e l'apertura della PR, senza merge né deploy. La precedente bocciatura automatica non è stata aggirata; si procede sul perimetro ora espressamente autorizzato.
- Nuova lettura Drive: 18 PNG nella cartella Foto, 16 approvati e abbinati alle 27 ricette. Aggiunti il ritaglio approvato dei mezzi paccheri e la minestra di farro approvata nel fascicolo. 32 derivati WebP in tutto, 3.801.054 byte; Limoncello fuori catalogo e guancia/sorra ancora in revisione esclusi. La fotografia dei bun approvata in chat non era ancora nella cartella a questa lettura.
- Verifica browser locale: `/usr/bin/chromium` è un wrapper senza `/usr/lib/chromium/chromium`; Playwright WebKit e Chromium non sono installati e il precedente download CDN ha risposto 403. La CI remota sarà il gate browser del ramo, senza sostituire il collaudo fisico.

## PR #15 e verifica del candidato — 1 dicembre 2026

- Autorizzazione specifica di Tommaso al push del ramo con le 16 fotografie approvate e alla PR, **senza merge o deploy**. PR #15 draft: https://github.com/TommasoOltrarnoCollection/il-mio-ricettario/pull/15 . Il primo commit remoto `10586727c77a00bb915e5223316036f26441aa62` ha lo stesso tree SHA-1 `229585b3caf3bfab38f1838b46e12890f1db1808` del candidato locale verificato. Main e Pages invariati.
- La prima CI ha individuato un test obsoleto: pretendeva di visualizzare una fotografia Storage della fixture che il nuovo elenco di approvazione deve escludere. Corretto soltanto il contratto browser (`scripts/qa/published-offline.mjs`) al commit remoto `ebbc8a4d97adb0ad9dc724aa4efe3f3c44b6e8fb`: controlla l'esclusione della foto non approvata, la visualizzazione responsive della foto approvata Carbonara e la sua disponibilità offline. Nessun bypass del gate, dato o codice applicativo modificato.
- Seconda CI **Brace frontend checks 46747746307 e Foundations CI 46747746370: entrambe success**. Frontend (lint, 33 test, catalogo, build, e2e, verifica pubblicato Chromium e WebKit, pacchetto Pages), backend-contract (Auth, RLS, bozze, pubblicazione, Storage, UI e offline sullo stack temporaneo), foundations, technical e supabase-local tutti verdi. Le prove sono isolate e non modificano il progetto Supabase remoto.
- Revisione indipendente Codex del nuovo test: nessun blocco funzionale; individuata e corretta una possibile gara nell'attesa della cache (ora il test richiede espressamente entrambi i WebP Carbonara prima di disconnettere il browser). Quest'ultima modifica e il presente aggiornamento documentale richiedono una nuova CI sul commit finale della PR.
- Stato ancora aperto: primo accesso reale dell'identità editoriale, backup cifrato del database remoto e ripristino isolato verificato, controllo di privacy/cookie e fornitori sul dominio effettivo, collaudo fisico iPhone/iPad/desktop sul candidato. La beta online conserva il difetto precedente finché il candidato non viene approvato e pubblicato. Non dichiarare rilascio definitivo completato; nessun costo o altro progetto modificato.

## Esito della revisione e dei test finali — 1 dicembre 2026

- Sul commit candidato `f3b9515872902f693ec4477cc7c223f8e9747aae` sono conclusi con esito **success** entrambi i workflow: Foundations CI 46748571219 (fondamenta, PostgreSQL/RLS, Auth/Storage e ripristino locale) e Brace frontend checks 46748571234 (lint, 33 test unitari, catalogo, e2e, Chromium, WebKit, PWA/offline, contratto backend con Supabase temporaneo, build e pacchetto Pages). Il test della cache attende i due asset Carbonara prima del passaggio offline. Revisione indipendente completata, rilievi corretti.
- PR #15 resta draft, mergeable e non integrata; `main` resta a `bbb8aaee619cb7ecbc555a55a2f09c039d4a35ee`. Questa sola annotazione della roadmap è successiva al commit applicativo verificato: non cambia codice o asset. Non è stato lanciato il rilascio Pages, né modificato il database remoto.
- I test isolati non attestano ancora il login editoriale con un utente reale né il backup cifrato e ripristino del progetto remoto. Collaudo fisico dei dispositivi, verifica privacy/cookie sul dominio del candidato e successiva autorizzazione al rilascio restano gate aperti. Le fotografie future si integrano soltanto dopo approvazione e caricamento nella cartella Foto.

## Ripresa del candidato — 2 dicembre 2026

- PR #15 letta al commit `90326c81532ac8d98ebe6ebd0190f30c4441f838`, aperta, draft e mergeable. Gli ultimi workflow verdi sul commit applicativo `f3b9515872902f693ec4477cc7c223f8e9747aae` restano validi per quel codice; nessun controllo pregresso ripetuto prima delle nuove modifiche.
- Cartella Foto: 25 PNG. Sette nuove fotografie approvate e abbinate sono state confrontate con il catalogo remoto e integrate come 14 WebP responsive, con PNG originali fuori Git, ID Drive e SHA-256 nel manifest. Il candidato ha **23 foto approvate abbinate e 46 WebP**; Limoncello approvato fuori catalogo. Il fascicolo segnala la guancia/sorra ancora in revisione: la sua presenza nel Drive non autorizza il rilascio del relativo asset. Il precedente conteggio «24 del catalogo» comprende questa immagine contestata, perciò l'inventario approvato verificabile è 23.
- Verifica Supabase dedicato, sola lettura: 27 ricette pubblicate, 27 testi EN reviewed, 27 fonti, una identità Auth e zero oggetti fotografici nello Storage. L'identità invitata `info@oltrarnocollection.it` ha `confirmed_at` e `last_sign_in_at` nulli. La funzione editoriale `save_recipe` e la cartella fotografica richiedono `authenticated` e negano `anon`; il collaudo con sessione reale resta aperto. Non alterare ruoli, Auth o permessi per forzarlo.
- Test locali delle nuove fotografie: typecheck, lint, 33 unit test, build Pages con chiave sintetica, gate sui 46 SHA e inventario dei file distribuiti superati. Il digest di questa build sintetica non è un digest per il rilascio. Mancano ancora CI e revisione indipendente sul nuovo commit, login editoriale reale, backup cifrato del remoto con ripristino isolato, verifica privacy/cookie sul dominio del candidato e collaudo fisico prima del rilascio.

## Verifica finale delle modifiche applicative — 2 dicembre 2026

- Commit applicativo `ebd8b311934d2d1e3894fc3fcb882788315eabee`: [Brace frontend checks 46826056275](https://github.com/TommasoOltrarnoCollection/il-mio-ricettario/actions/runs/46826056275) **success**; [Foundations CI 46826056382](https://github.com/TommasoOltrarnoCollection/il-mio-ricettario/actions/runs/46826056382) **success** dopo una ripetizione del solo job `supabase-local`, fallito inizialmente durante l'avvio dello stack temporaneo prima delle prove applicative. Gli altri job erano già verdi. La revisione indipendente finale ha verificato la correzione del doppio download senza rilievi bloccanti.
- Beta corrente, distinta dal candidato: informativa IT/EN e controllo della scelta offline in un browser nuovo verificati. HEAD HTTP reindirizza a HTTPS, HEAD della beta e di `/sw.js` non presentano `Set-Cookie`; la pagina principale di `oltrarnocollection.it` imposta `pll_language` senza attributo `Domain`, quindi questa specifica risposta non documenta un cookie condiviso al sottodominio. Restano da verificare i cookie realmente inviati da un browser già usato e il traffico del candidato dopo la sua distribuzione.
- Scheda di collaudo per iPhone, iPad e desktop in `docs/COLLAUDO-PR15.md`. PR ancora draft; nessun merge o deploy. Login editoriale, backup cifrato del remoto con ripristino isolato e collaudo fisico restano aperti.
