# Revisione indipendente F6

La revisione confronta il mandato RIC-001, le regole del progetto e l’approvazione definitiva Brace con il codice cumulativo delle PR [#1](https://github.com/TommasoOltrarnoCollection/il-mio-ricettario/pull/1), [#2](https://github.com/TommasoOltrarnoCollection/il-mio-ricettario/pull/2) e [#3](https://github.com/TommasoOltrarnoCollection/il-mio-ricettario/pull/3). All’apertura i tre commit remoti erano rispettivamente `a5ef387`, `501371f` e `ae72f13`. La revisione parte da quest’ultimo, che contiene entrambi i precedenti. Il riferimento per l’approvazione operativa è il commit della PR F6 con entrambi i workflow verdi. Il digest SHA-256 della migrazione revisionata è `dce8e62c8a29d45a1a548d6b842914fa17419b57b252b9c9f5153dd54b5eea1e`.

| Requisito | Riscontro sul candidato |
| --- | --- |
| Accesso ospite, IT/EN e dati pubblicati | PostgREST reale su stack Supabase PostgreSQL 17 in loopback, chiave pubblicabile e anon compatibile. Catalogo e foto pubblicate leggibili. Bozze, collegamenti a bozze altrui, identificativi editoriali e digest sorgente protetti nel database. |
| Modello, precisione e conservazione | RPC transazionale, schema privato per originali/versioni, validazione del procedimento nelle due lingue e delle traduzioni dei gruppi ingredienti. L’adattatore usa solo le colonne e relazioni verificate contro i tipi generati. Quantità testuali e unità nutrizionali ambigue mantengono il testo originale. |
| Ricerca, cucina, preferiti, timer, condivisione | Scenari da archivio e scheda fino a checklist, porzioni, passo corrente, timer, avviso e riapertura. La copertina riconosce la schiacciata anche con UUID di produzione e il suo comando apre il primo passo. La ripresa resta disponibile dalla scheda. |
| PWA, accessibilità, resa Brace | Chromium desktop e WebKit iPhone/iPad. Axe, tastiera, focus, testo ingrandito, Web Share/copia e installazione standalone emulata. Test con rete interrotta, catalogo vuoto, accesso revocato, foto illeggibile e riconnessione su Chromium e WebKit. |
| Antonino | Identità Auth sintetiche distinte. La ripetizione concorrente della creazione restituisce una sola ricetta e la ricevuta della stessa operazione. Due pubblicazioni sulla stessa revisione producono un successo e un conflitto. Le foto usano una cartella opaca distinta dall’identità Auth. Gli originali importati richiedono un operatore abilitato. |
| Migrazione privata | Riletti in sola lettura 27 originali Drive, 96.809 byte, 27 hash distinti, sette categorie, 308 righe ingredienti, 12 link interni risolti e due rese ambigue o mancanti. Tutti i 27 procedimenti IT superano la funzione SQL del candidato. La PR #2 registra 27 traduzioni revisionate. Questa sessione ha verificato il nuovo controllo bilingue su dati di prova. Il pacchetto EN privato di F5 va recuperato e sottoposto al controllo finale prima dell’import. |
| Backup e ripristino | Dump e byte degli oggetti in un bundle cifrato. Verifiche di inventario, impronte, replay dati, login successivo, policy, permessi di schema/colonna/funzione e accesso alle foto su stack usa e getta. Provati anche bucket assente, archivio alterato e ripresa degli oggetti. Sessioni, MFA, segreti del servizio e identità esatta dei metadati Storage richiedono gestione operativa dedicata. |
| Rilascio, costo e rollback | Build per Pages vincolata al progetto dedicato. Controllo dell’artefatto con chiave pubblica sintetica e marcatore privato. Workflow di rilascio a invocazione manuale su main con verifica SHA e digest. Su Chromium è stato provato il passaggio a una nuova shell, il ritorno alla precedente e il ritiro del worker per ripristinare il sito pre-PWA. |

## Riscontri riproducibili

- Confronto grafico su copertina, archivio, scheda e cucina in IT/EN. A parità di browser, dati e viewport, le 24 coppie di schermate rispetto ad `ae72f13` coincidono pixel per pixel. Il CSS compilato ha SHA-256 `64698264f956e5fcc035d0c1b3875b00e809ad09bfaf2f75a00ee76c1cea415a`.
- Sul client sono passati TypeScript strict, lint, build, 23 test unitari, 49 scenari Playwright e i due collaudi HTTP di rete e foto. `npm audit` ha registrato zero vulnerabilità note nel lockfile al momento della revisione.
- La suite Python si esegue con `python3 -m unittest discover -s tests -v`. Il workflow tecnico esegue le prove SQL su PostgreSQL 17, poi la prova Auth/REST/Storage e il ripristino cifrato su uno stack ricreato. Gli advisor di sicurezza locali non hanno segnalato warning o errori.
- I confronti F5 completi precedenti sono documentati nella PR #2. Il controllo finale sul materiale editoriale richiede il report del convertitore corrente con le traduzioni approvate, i 27 UUID, le 12 destinazioni e le due anomalie attese. Originali, traduzioni e ricevute si conservano in privato.

## Gate operativi

1. Provare su iPhone e iPad fisici VoiceOver, aggiunta alla Home, condivisione nativa e schermo acceso durante la cottura.
2. Recuperare il pacchetto EN F5, verificare la riconciliazione sul candidato e approvare resa bilingue, quantità, nutrizione e foto con relativi diritti.
3. Verificare in dashboard consumi e margine Free del progetto, configurazione Auth, grant, policy e bucket. Conservare una copia cifrata fuori host, provarne il recupero e concordare come gestire MFA, sessioni e configurazione del servizio.
4. Approvare distintamente migrazione remota, identità/ruolo e istruzioni di Antonino, import delle bozze e pubblicazione dei contenuti. Registrare esiti e ricevute private.
5. Autorizzare il cambio della sorgente Pages prima del merge, l’imposizione HTTPS, il merge e il rilascio dello SHA. Verificare dominio, digest servito e procedura di ritorno sul dispositivo. Durante F6 il CNAME risolveva verso GitHub Pages, che serviva la radice di main e accettava anche HTTP.

Il [runbook](RELEASE_RUNBOOK.md) contiene i comandi e l’ordine delle operazioni. Le procedure utilizzano lo stack locale per le prove mutanti.
