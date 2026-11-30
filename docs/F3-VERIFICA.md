# F3 · Verifica del frontend Brace

Il riferimento grafico è il prototipo F1 approvato il 30 novembre 2026, revisione locale `d741cf0`. La base tecnica è la PR #2 al commit `501371f1d24c1b21f25102592733bb0b5eb3319d`. I dati di collaudo sono sintetici. Le schermate dimostrative permettono di provare l’app anche senza configurare Supabase. [Contratto dati](FRONTEND_CONTRACT.md) · [Revisione estetica con schermate](BRACE.md)

| Requisito | Evidenza di accettazione |
| --- | --- |
| F3.01 · Home, archivio e categorie | La copertina apre la scheda o la cucina. Il catalogo permette di combinare categoria, ricerca e ordinamento. Le categorie vuote e i percorsi sconosciuti offrono un ritorno all’archivio. |
| F3.02 · Ricerca e lingue | Titoli, ingredienti e categorie sono ricercabili in IT ed EN, anche senza accenti. Il collegamento alla ricerca conserva il termine. La lingua scelta persiste. |
| F3.03 · Scheda e dosi | Il ridimensionamento usa resa e quantità dichiarate. Si può tornare alla resa originale. Testi liberi, sostituzioni, note, nutrizione, fotografie ordinate, provenienza e ricette collegate hanno verifiche dedicate. |
| F3.04 · Cucina e schermo acceso | Avanzamento, spunte e ripresa condividono lo stato con la scheda. Screen Wake Lock richiede lo schermo attivo, gestisce sospensione, indisponibilità e rifiuto. Il blocco viene rilasciato uscendo dalla cucina. |
| F3.05 · Timer | Timer indipendenti con pausa, ripresa, azzeramento e avviso alla scadenza. La prova comprende ricarica, passaggio ad altra schermata e altre schede del browser. |
| F3.06 · Preferiti e condivisione | I preferiti restano sul dispositivo. La rimozione mantiene un punto di focus utile. La condivisione include ingredienti e dosi scelti, con Web Share e copia del testo. |
| F3.07 · Installazione | Manifest, icone, service worker e avvio funzionano sotto un prefisso GitHub Pages. Chromium installa e apre la PWA in una finestra standalone da un profilo temporaneo. WebKit mostra le istruzioni iOS. |
| F3.08 · Offline, errori e recupero | Una scheda già caricata si riapre dal collegamento diretto senza rete, inclusa la foto consultata. Un rifiuto di accesso invalida la copia interessata. Le prove distinguono copia locale, catalogo vuoto e servizio indisponibile, con riconnessione e riprova. Una foto illeggibile mostra un avviso nella scheda e permette di continuare a leggere la ricetta. |
| F3.09 · Backend pubblico | Il browser usa sole GET alle proiezioni pubblicate e al bucket privato. Su Supabase locale si provano sia la chiave pubblicabile sia la chiave anonima compatibile. Una ricetta pubblicata è leggibile, una bozza non appare. Le mutazioni che preparano il collaudo appartengono alla fixture privata di test. |
| F3.10 · Accessibilità, prestazioni e grafica | Controlli axe A/AA su otto viste in entrambe le lingue per tre profili browser. Verifiche di tastiera, focus, riduzione del movimento e assenza di debordi. Confronti e misure sulla build locale sono nel [resoconto Brace](BRACE.md). |

## Risultati registrati

La revisione applicativa [8f8c649](https://github.com/TommasoOltrarnoCollection/il-mio-ricettario/commit/8f8c649b149de0dcc42802d2b010e4cf8ac2a90c) ha superato lint, TypeScript strict, build, 21 test unitari, 49 test browser e i 6 test dell’importatore della base. Il test di installazione controlla l’identità effettiva assegnata dal browser, lo scope sotto `/ricettario/` e l’apertura in modalità standalone.

Il collaudo estrae anche i tipi TypeScript dallo schema pubblico dello stack locale. Il controllo confronta le colonne usate dalla proiezione anonima, la loro nullabilità e le relazioni con i tipi generati. Una prova negativa su un database usa e getta ha rilevato la modifica della nullabilità di `recipe_photos.alt_en`. I tipi generati vengono eliminati al termine del collaudo.

## Riproduzione

`npm ci`, `npm run lint`, `npm test` e `npm run build` verificano dipendenze, codice, contratto e TypeScript strict. `npm run test:e2e` esegue Playwright sulla build sotto `/ricettario/`. `npm run test:published` e la variante `BRACE_QA_BROWSER=webkit` usano un server HTTP sintetico su loopback per produrre stati ripetibili. `bash scripts/qa/local-stack.sh` esegue il percorso browser con PostgreSQL, Auth, REST e Storage effettivi su Docker locale. I comandi e i prerequisiti sono nel [README](../README.md).

Il workflow della PR esegue controlli di sola lettura nel repository. La scheda **Checks** di GitHub associa gli esiti al commit del candidato. La PR mantiene separato il gate di pubblicazione.

## Verifiche di rilascio

Il collaudo WebKit usa profili emulati. Restano da verificare su hardware iPhone e iPad l’installazione dalla schermata di condivisione di Safari, VoiceOver, lo schermo acceso durante la cottura e la condivisione attraverso il pannello di sistema. La prova finale sul dominio e sui dati pubblicati richiede un ambiente autorizzato. La revisione indipendente prevista dal progetto precede il rilascio.
