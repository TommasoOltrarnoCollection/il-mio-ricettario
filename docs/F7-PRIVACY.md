# F7-PRIVACY · verifica del candidato

Stato: implementazione in bozza, non attestazione di conformità e non autorizzazione al deploy. 1 dicembre 2026. Ambito: soltanto Il mio ricettario.

## Fonti primarie

- GDPR, artt. 5, 6, 12, 13, 15–22 e 77: https://eur-lex.europa.eu/legal-content/IT/TXT/?uri=CELEX:32016R0679
- Direttiva 2002/58/CE, art. 5(3): https://eur-lex.europa.eu/legal-content/IT/TXT/?uri=CELEX:32002L0058
- Codice privacy, art. 122: https://www.normattiva.it/eli/id/2003/07/29/003G0218/CONSOLIDATED
- Garante, linee guida cookie e altri strumenti: https://www.garanteprivacy.it/web/guest/home/docweb/-/docweb-display/docweb/9677876 e FAQ 12 https://www.garanteprivacy.it/faq/cookie
- EDPB 2/2023, ambito tecnico art. 5(3): https://www.edpb.europa.eu/documents/guideline/guidelines-22023-on-technical-scope-of-art-53-of-eprivacy-directive_en
- Garante, provvedimento 4 dicembre 2025 n. 10217124: https://www.garanteprivacy.it/web/guest/home/docweb/-/docweb-display/docweb/10217124
- CGUE Planet49 C-673/17: https://curia.europa.eu/juris/documents.jsp?num=C-673/17; Breyer C-582/14: https://curia.europa.eu/juris/documents.jsf?num=C-582/14
- GitHub Pages IP logging: https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages
- Supabase DPA e trasferimenti: https://supabase.com/legal/customer-resources/data-processing-addendum e https://supabase.com/legal/privacy-resources/data-residency-and-transfers-faq
- GitHub informativa generale e trasferimenti: https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement
- Supabase Free, disponibilità dei log: https://supabase.com/pricing e https://supabase.com/docs/guides/observability/logs

## Inventario applicativo

| Strumento | Condizione | Contenuto | Durata o cancellazione |
| --- | --- | --- | --- |
| Cookie dell'app | Non impostati dal codice | Nessuno | Verifica empirica ancora necessaria su dominio reale e dominio padre |
| `ricettario.language.v1` | Cambio lingua esplicito | IT/EN | Fino a cancellazione locale |
| `ricettario.brace.v1.favorite/*` | Aggiunta preferito | ID ricetta | Fino a rimozione o cancellazione locale |
| `ricettario.brace.v1.portion/*`, `step/*`, `ingredient/*` | Interazione in cucina | Porzioni, passaggio, spunte | 30 giorni dall'ultima modifica; cancellazione locale |
| `ricettario.brace.v1.timer/*` | Avvio timer | Nome, durata, orario | Sette giorni dalla creazione; cancellazione singola/locale |
| `ricettario.offline.v1` | Attivazione offline | Scelta locale | Fino a revoca/cancellazione |
| `ricettario.public.v1:<API>` | Attivazione offline e GET riuscita | Solo record pubblici | Sovrascritto al refresh, eliminato alla revoca/cancellazione; anche eviction browser |
| `ricettario.public-photos.v1`, `ricettario.demo-photos.v1` | Attivazione offline | Foto pubbliche richieste | Revisioni obsolete potate; eliminazione alla revoca/cancellazione |
| `brace:<scope>:<build>` | Registrazione PWA in produzione | Shell, font, icone, informativa | Sostituito ad aggiornamento; cancellazione locale o eviction browser |

Il sito serve asset statici da GitHub Pages e catalogo anonimo da Supabase; i soli collegamenti esterni nell'interfaccia sono crediti/licenze e sito del Garante, attivati dal click. Non è stato osservato o attestato il traffico del dominio reale in questo candidato.

## Gate vincolanti

1. Titolare confermato dal proprietario il 01/12/2026: Tommaso Pratesi, persona fisica; recapito pubblico `info@oltrarnocollection.it`. La pagina contiene questi dati, senza attribuzione a una società.
2. Fonti pubbliche: Supabase Free indica un giorno di disponibilità dei log API/database; GitHub indica criteri di conservazione, ma non una durata specifica dei log IP di Pages. Supabase e GitHub dichiarano SCC per trasferimenti pertinenti. Verificare i termini applicabili al rapporto effettivo, i ruoli e i subfornitori prima dell'attestazione conclusiva; nessuna garanzia contrattuale viene qui presunta oltre quanto pubblicato.
   L'informativa distingue visitatori, richieste al recapito privacy e identità editoriali autorizzate. Verificare il fornitore effettivo della casella email prima dell'attestazione conclusiva.
3. Profilo pulito: cookie, localStorage, Cache Storage, service worker, rete, attivazione, revoca, cancellazione e accessibilità IT/EN. Ripetere dopo pubblicazione su dominio effettivo, includendo cookie `.oltrarnocollection.it`.
4. Solo se non emergono strumenti facoltativi prima della scelta: niente banner generale. Altrimenti disabilitare lo strumento o adottare consenso preventivo libero, granulare e revocabile.

## Verifica dei fornitori · fonti pubbliche

| Flusso | Fornitore effettivo nel codice | Riscontro pubblicato | Limite della verifica |
| --- | --- | --- | --- |
| HTML, JS, CSS, font e icone | GitHub Pages | GitHub registra l'IP dei visitatori Pages per sicurezza; la sua informativa indica trattamenti anche fuori SEE e in generale SCC o EU-US DPF | Durata specifica del log IP Pages e condizioni applicabili al rapporto Free non accertabili dai documenti pubblici |
| API e database delle ricette, Auth editori | Supabase, progetto `cmcsbartuhsbruzqccfx`, regione Frankfurt | DPA Supabase parte dei termini del servizio; Supabase è responsabile del trattamento per i dati coperti e indica SCC per trasferimenti pertinenti, regione primaria e subfornitori; Free indica un giorno di disponibilità dei log API/database | La regione non delimita log, telemetria, supporto e subfornitori; verificare i termini dell'account e l'eventuale configurazione specifica quando l'accesso sarà disponibile |
| Messaggi a `info@oltrarnocollection.it` | Casella indicata dal titolare | Recapito confermato da Tommaso | Gestore effettivo della casella e sue condizioni non sono stati verificati; non attribuirli ad Aruba o Google per inferenza |

Le immagini e le ricette dimostrative sono escluse dal pacchetto Pages; nessuna immagine di ricetta è prevista nel primo import. L'interfaccia non include SDK analytics, pubblicità o CMP. I link alle informative dei fornitori sono navigazioni volontarie, non embed. Questa ricognizione documentale non è un'ispezione del rapporto contrattuale personale né del traffico sul dominio definitivo.

La prima CI della PR #7 al commit `3dc9a1f` ha 49/52 test browser verdi, 3 fallimenti identificati e corretti: confronto dell'origine prima della navigazione e mancata cache della foto già visibile all'attivazione offline. I run sul commit `19f6c50`, 46629820325 e 46629820285, sono verdi: foundations, technical, Supabase locale, backend contract e frontend, inclusi test browser Chromium/WebKit e Pages con chiave sintetica. Non sostituiscono le verifiche sul dominio reale né il digest della build finale. La disconnessione della sessione browser Strength è stata autorizzata ed eseguita, senza accesso ai suoi dati. La richiesta di autenticazione all'account Ricettario non è stata completata; nessun utente Auth creato, nessun import o deploy.
Il run 46630469934 sul commit di sola documentazione `d5f1c08` ha fallito una prova di cancellazione perché controllava la cache prima della conclusione asincrona del comando. Corretto l'ordine di unregister/cancellazione e il test attende ora il messaggio finale prima di verificare Cache Storage. Ripetere la CI sul candidato corretto.
I run 46631143726 e 46631143712 sul commit `0a002ac` sono success. La successiva modifica del candidato toglie foto e testi dimostrativi dal pacchetto Pages e aggiunge il gate pubblico delle 27 ricette; la relativa CI è da eseguire. Il dominio oggi serve ancora la pagina provvisoria, quindi nessuna prova post-deploy del nuovo codice è possibile. La lettura completa dei valori dei cookie nel browser è stata bloccata dal controllo automatico perché avrebbe potuto esporre token; non è stata aggirata. I test isolati del candidato controllano solo assenza di cookie nei profili nuovi.
