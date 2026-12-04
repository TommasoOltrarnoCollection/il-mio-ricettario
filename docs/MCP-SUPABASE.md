# Ricettario MCP e Bring Connect

Entrambi i server usano Streamable HTTP su Supabase Edge Functions, nello stesso progetto del Ricettario. I percorsi di produzione sono quelli previsti dopo il rilascio.

| Server | Percorso | Accesso |
| --- | --- | --- |
| Ricettario MCP | `/functions/v1/ricettario-mcp` | OAuth 2.1 con PKCE e client Ricettario |
| Bring Connect | `/functions/v1/bring-connect` | OAuth 2.1 con PKCE e client Bring |
| Bring per Oltrarno Strength | `/functions/v1/bring-connect/api/v1` | Token dedicato al backend e liste autorizzate separatamente |

## Ricettario

La ricerca copre entrambe le lingue, categorie, titoli, descrizioni e ingredienti. La lettura comprende testi, ingredienti, collegamenti e galleria. Il calcolo per porzioni riusa il formatter di Brace per le ricette pubblicate. Le rese in centimetri, pezzi o peso restano disponibili nella scheda con la loro unità.

Il salvataggio riusa il motore editoriale del database. Le modifiche richiedono l’ultima revisione letta e un UUID per la ripetizione della stessa richiesta. Il database ricostruisce le versioni dal proprio snapshot e conserva gli originali importati. La pubblicazione richiede la revisione del testo inglese, i procedimenti IT/EN e i dati obbligatori già verificati dal database. Una modifica pubblica è visibile al catalogo dopo il salvataggio, come nell’editor corrente.

Le fotografie si associano con `modifica_ricetta`. La lista delle foto indica l’ordine, la provenienza e i testi alternativi IT/EN. Per sostituire una foto si carica un nuovo file e si aggiorna l’associazione. Le versioni storiche conservano i riferimenti. La PWA mostra le foto MCP associate alla ricetta pubblicata. Quando queste mancano, usa le foto statiche approvate. I tool MCP supportano immagini fino a 1 MiB. Il bucket privato mantiene il limite di 10 MiB per i flussi editoriali esistenti.

I preferiti MCP sono legati all’utente Supabase. I preferiti, i timer e il progresso cucina già salvati dalla PWA restano sul dispositivo.

## Bring Connect

`@micsob/bring-api-client@3.0.1` è il fork ESM della libreria `bring-shopping`. È privo di dipendenze runtime e usa `fetch`, `AbortSignal` e `URLSearchParams`. Import, accesso simulato, liste, aggiornamento e rimozione sono verificabili con Deno 2.1.4. L’accesso reale va collaudato con la lista autorizzata. La libreria usa l’email e la password Bring. Un account creato con un provider social richiede un metodo email/password funzionante per questo client. [Codice della libreria](https://github.com/mic-sob/node-bring-api) · [Runtime Edge 2.1](https://github.com/orgs/supabase/discussions/37941)

Le condizioni pubbliche di Bring! descrivono il servizio consumer e riservano a Bring! Labs la possibilità di cambiarlo o interromperlo. Le pagine ufficiali documentano l’importazione di ricette, mentre la libreria usa un’interfaccia web priva di documentazione pubblica per leggere e modificare liste. La licenza MIT riguarda il codice della libreria. L’uso automatizzato e quello del gestionale non hanno una licenza API esplicita nelle condizioni consultate. Prima dell’uso nel gestionale, chiarire la disponibilità e le condizioni applicabili con Bring! Labs. [Condizioni Bring!](https://www.getbring.com/en/terms-of-use) · [Integrazione ufficiale di importazione](https://sites.google.com/getbring.com/bring-import-dev-guide/web-to-app-integration)

La lettura comprende solo le liste che l’account vede già in Bring e che sono abilitate per quel client. Vale anche per le liste condivise. Il connettore restituisce nome della lista, nomi degli ingredienti e specifiche. Bring memorizza quantità e note nello stesso campo testuale. `modifica` sostituisce quel campo. Usare `precedente` con la specifica appena letta per rilevare modifiche altrui. L’aggiunta conserva la voce già presente con lo stesso nome normalizzato per maiuscole, accenti e spazi. Le modifiche via connettore vengono serializzate per lista. Eventuali modifiche contemporanee dall’app Bring restano soggette alla disponibilità e alla consistenza dell’API del fornitore.

Il backend di Oltrarno usa un POST JSON con `Authorization: Bearer <token del backend>`. Le azioni sono `liste`, `leggi`, `aggiungi`, `modifica` e `rimuovi`. Le azioni dopo `liste` richiedono `listId`. Le scritture richiedono `nome`. Aggiunta e modifica accettano `quantita` e `nota` come testo. Modifica e rimozione accettano `precedente`. Il seguente payload aggiunge due pacchi di caffè.

```json
{
  "azione": "aggiungi",
  "listId": "12345678-1000-4000-8000-000000000001",
  "nome": "Caffè",
  "quantita": "2 pacchi"
}
```

## Verifiche e rilascio

Eseguire i test in locale prima della revisione prevista da `AGENTS.md`.

```sh
deno check --config supabase/functions/deno.json supabase/functions/ricettario-mcp/index.ts supabase/functions/bring-connect/index.ts
deno test --allow-env --config supabase/functions/deno.json tests/mcp_edge_test.ts
npm test
npm run build
```

Dopo l’approvazione del rilascio:

1. Verificare backup e ripristino secondo il [runbook esistente](RELEASE_RUNBOOK.md). Applicare la migrazione MCP al progetto `il-mio-ricettario`. Distribuire la pagina `/mcp-consent.html` con il workflow Pages esistente.
2. In Supabase Auth configurare il sito `https://ricette.oltrarnocollection.it` e il percorso di consenso `/mcp-consent.html`. Abilitare OAuth Server con registrazione dinamica disabilitata. Registrare due client pubblici distinti, con PKCE e callback `https://claude.ai/api/mcp/auth_callback`. Usare un account editoriale confermato con accesso email/password. Il progetto aveva un editore con diritto di pubblicazione e nessun account confermato con password al momento della verifica.
3. Impostare la coppia utente e client per ciascun connettore in `private.mcp_grants` usando gli UUID effettivi. La tabella è accessibile solo agli amministratori. Le regole RLS e la funzione controllano la coppia a ogni richiesta OAuth. La revoca immediata passa dalla rimozione della singola riga e il grant si può revocare anche in Supabase Auth. Dopo un ripristino su un altro progetto, registrare di nuovo i client e aggiornare i loro UUID nelle righe ripristinate.
4. Inserire `BRING_EMAIL`, `BRING_PASSWORD`, `BRING_CLAUDE_LIST_IDS` e, per il gestionale, `BRING_OLTRARNO_LIST_IDS` nei secret Edge. Le liste sono UUID separati da virgola. Generare una credenziale casuale di 32 byte in esadecimale per il backend Oltrarno. Conservare il valore solo nei secret del backend chiamante e impostare il suo SHA-256 esadecimale in `BRING_OLTRARNO_TOKEN_SHA256` nel progetto Ricettario. Le chiavi Supabase di servizio sono disponibili solo nella funzione. Nel sito compare esclusivamente la chiave pubblicabile. I token OAuth vengono gestiti da Claude e Supabase.
5. Distribuire `ricettario-mcp` e `bring-connect` con la CLI dal repository. La funzione gestisce i propri controlli e restituisce il documento di discovery anche prima del login. Impostare `MCP_PUBLIC_ORIGIN` sull’origine Supabase del progetto se il runtime usa un URL interno.
6. In Claude, aggiungere ciascun URL completo come connettore personalizzato. Selezionare **Use your own OAuth client** e inserire l’ID pubblico associato. Verificare il consenso, l’elenco dei tool, il rifiuto incrociato dei token e le operazioni su una ricetta e su una lista di prova. Claude Free consente un solo connettore personalizzato. [Configurazione Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) · [OAuth MCP in Supabase](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication)

Il branch separato di Antonino contiene una proposta di workflow editoriale con un proprio accesso OAuth. Le migrazioni relative a quel candidato richiedono riconciliazione se si decide di introdurre anche quel workflow. Il prototipo Bring Web-to-App usa l’importazione da URL pubblico, un flusso distinto dalla gestione di liste esistenti.

## Piano e utilizzo verificati il 4 dicembre 2026

Il progetto `il-mio-ricettario` è attivo nell’organizzazione Oltrarno Collection sul piano **Free**. Al controllo il database occupava 13.424.307 byte, il bucket conteneva 0 byte e nel progetto risultavano 0 Edge Functions. Il Free include 500.000 invocazioni Edge al mese nell’organizzazione, 100 funzioni per progetto, database da 500 MB, Storage da 1 GB, 5 GB di egress non in cache e 5 GB in cache. Il runtime ha 256 MB di memoria, 2 secondi di CPU e durata massima di 150 secondi per worker. I progetti Free possono essere sospesi dopo una settimana di inattività. [Limiti del runtime](https://supabase.com/docs/guides/functions/limits) · [Quota invocazioni](https://supabase.com/docs/guides/platform/manage-your-usage/edge-function-invocations) · [Piano Free](https://supabase.com/pricing)
