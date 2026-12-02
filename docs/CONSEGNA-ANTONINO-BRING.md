# Candidato integrato Antonino, lista della spesa e icona Home

## Origine dei cambiamenti

| Fonte | HEAD di partenza | Esito |
| --- | --- | --- |
| main | `8bce5dd68e0109cc84b58dd00fae3395966a38d5` | Brace, privacy IT/EN, due ricette con stampo, 27 foto approvate |
| PR #20 | `e10326ec132d835fb07af727b1f7347a108a99d2` | Base editoriale collaudata. Una sola migrazione F4 |
| PR #21 | `cb5945cd13f8c2d3d06767f3c397706d111bb0ec` | Entrambi i commit dell'icona e del nome Oltrarno Ricette integrati nel ramo candidato |
| PR #15 | `bcd80d0a61381040a28c4de12726cebfa915486a` | Modifiche compatibili recuperate selettivamente. Raccomandata la chiusura mantenendo il ramo |

### Confronto della PR #15

| Area del diff | Trattamento nel candidato |
| --- | --- |
| 46 WebP, manifest e script di integrazione | La #16 contiene i 46 file con gli stessi blob Git e otto WebP aggiuntivi. Restano 27 ricette e 54 derivati. La #17 mantiene la provenienza e rimuove le didascalie. |
| Layout, foto responsive, copie offline, concorrenza dei download | Il candidato #20 contiene la pipeline attuale per foto statiche e derivate editoriali. Attende la copia e limita a quattro i download editoriali simultanei. I controlli e il rollback già collaudati restano nel ramo. |
| Uova, tuorli, porzioni numeriche e stampi | #13 e #20 coprono porzioni, grammi e superficie, anche per gli stampi con resa esclusivamente in cm. Riprese le rese in focaccine, teglie 20 × 30 cm e porzioni da 50 g. Ripresi il peso intero di 900 g nella riga bilingue storica della torta di mele e l'aggiornamento dei riferimenti espliciti allo stampo nel procedimento e nella condivisione. Aprire o ripristinare la revisione storica in Antonino prepara i 900 g strutturati per la prossima pubblicazione. Le revisioni registrate restano intatte e una modifica successiva può fissare il peso. |
| Intervalli, alternative, misure nel procedimento e note | Le alternative e le quantità testuali restano nelle righe o nelle note originali. La sostituzione indiscriminata di cifre in testo libero della #15 cambierebbe anche pesi per pezzo, quantità indicative e righe bloccate dall'editore. Il candidato ricalcola quantità strutturate e riferimenti espliciti allo stampo. |
| Scheda di collaudo, privacy e dati di origine | Le prove pertinenti al rilascio sono descritte qui e in `RELEASE_RUNBOOK.md`. Originali, traduzioni e revisioni editoriali restano nelle sedi correnti. La scheda storica #15 resta consultabile sul suo ramo. |

## Bring!

Il pulsante usa il GET ufficiale di Bring! dopo un clic. La fonte è la funzione `bring-shopping` del progetto Supabase esistente. Legge la sola revisione pubblicata e bilingue con credenziale pubblicabile, ed esporta nome, resa, lista ingredienti e URL pubblico. Lo stesso formatter serve scheda, esportazione e copia. `baseQuantity=1` e `requestedQuantity=1` mantengono il moltiplicatore neutro. La scelta online invia a Bring! riferimento pubblico, lingua e resa selezionata. Il comando Copia ingredienti funziona anche offline e include le note degli ingredienti. I testi di alternative in una riga restano insieme. Il parser di Bring! decide come visualizzarli nella lista.

Il documento contiene microdati Schema.org `Recipe`, `recipeIngredient` e `recipeYield`, con i nomi storici `ingredients` e `yield` dell'esempio Bring!. Supabase può esporre la risposta GET come `text/plain` sul dominio condiviso. Il test HTTP con destinazione sintetica ha confermato il redirect a OneLink, anche quando la destinazione restituisce 404. La lettura del documento dal servizio e la lista risultante richiedono la prova di accettazione. Il rilascio mostra Copia ingredienti finché chi approva la release non abilita `bring_import_verified` dopo la prova sul gateway. La funzione usa la quota Edge del progetto Free esistente.

- [Bring! Web-to-App Integration](https://sites.google.com/getbring.com/bring-import-dev-guide/web-to-app-integration)
- [Schema.org Recipe](https://schema.org/Recipe)
- [Supabase Edge Functions, risposte HTTP](https://supabase.com/docs/guides/functions/development-tips)

## Antonino

La pubblicazione del Site Aruba Connect espone un endpoint MCP e una risorsa OAuth. Il campo `plugin_id` è assente. Plugin Creator non elenca plugin personali utilizzabili per il test. Il Site di anteprima del ricettario risponde che la versione pubblicata non dichiara MCP. Il profilo personale Pro non offre la scrittura attraverso una connessione MCP personalizzata standard. Il canale nativo Sites va provato quando può fornire un plugin installabile per il profilo attuale. Il collaudo deve includere una scrittura privata sintetica, il passaggio dell'allegato e la scheda di approvazione. Riferimento assistenza già aperto nel fascicolo. [OpenAI, connessioni MCP personalizzate](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)

Il candidato mantiene client OAuth registrato, PKCE, consenso su `/oauth/consent/`, identità dedicata e verifica RLS della coppia utente e client. `/oauth/consent/?revoke=1` permette all'identità editoriale, dopo accesso e clic, di revocare il grant del proprio client registrato anche dopo che un operatore ha disabilitato la membership per bloccare i JWT già emessi. Verificare che il client effettivo scambi il codice, rinnovi con il refresh token di Supabase e richieda un nuovo consenso dopo revoca. [Supabase OAuth](https://supabase.com/docs/guides/auth/oauth-server/oauth-flows)

## Gate per attivazione e rilascio

1. Confermare disponibilità della scrittura dal plugin esistente a costo zero. Provare consentire, negare, rinnovare e revocare con la sola identità ammessa. Provare l'allegato e la scheda su iPhone.
2. Con autorizzazione specifica, verificare backup cifrato di database e Storage del progetto remoto e ripristino isolato. Applicare la migrazione F4 approvata, configurare identità e client registrato con il redirect effettivo, e distribuire le Edge Functions `antonino` e `bring-shopping`. Per `antonino` seguire il packaging WASM in `ANTONINO_HANDOFF_DRAFT.md`.
3. Prima di mostrare Bring!, invocare il GET ufficiale con l'URL Edge della ricetta pubblicata, lingua, revisione e dosi di prova. Confermare nell'app fisica le quantità ricevute, incrociando porzioni, stampo e righe testuali. Provare Safari e PWA su iPhone/iPad e il passaggio da desktop. Integrare su main soltanto dopo approvazione del candidato. Usare `Release Pages manually` con SHA approvato. Abilitare `bring_import_verified` soltanto dopo la prova fisica. Calcolare il digest con `VITE_BRING_IMPORT_VERIFIED=1` per il pacchetto abilitato. In caso di errore o mancata prova, il pacchetto di default offre Copia ingredienti.
4. Approvare e applicare separatamente il testo privato di Antonino. Da iPhone salvare una ricetta reale in bozza IT/EN, approvare la foto prima dell'archiviazione e confermare la pubblicazione sulla scheda della revisione. Controllare URL e revisione da sessione anonima.
