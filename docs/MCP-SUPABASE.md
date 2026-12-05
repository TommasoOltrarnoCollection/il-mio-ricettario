# Ricettario MCP e Bring Connect

Entrambi i server usano Streamable HTTP su Supabase Edge Functions, nello stesso progetto del Ricettario. I percorsi di produzione appartengono al progetto `il-mio-ricettario`.

| Server | Percorso | Accesso |
| --- | --- | --- |
| Ricettario MCP | `/functions/v1/ricettario-mcp` | OAuth 2.1 con PKCE e client Ricettario |
| Bring Connect | `/functions/v1/bring-connect` | OAuth 2.1 con PKCE oppure token personale Bearer |
| Bring per Oltrarno Strength | `/functions/v1/bring-connect/api/v1` | Token tecnico dedicato e liste autorizzate separatamente |

## Ricettario

La ricerca copre entrambe le lingue, categorie, titoli, descrizioni e ingredienti. La lettura comprende testi, ingredienti, collegamenti e galleria. Il calcolo per porzioni riusa il formatter di Brace per le ricette pubblicate. Le rese in centimetri, pezzi o peso restano disponibili nella scheda con la loro unità.

Il salvataggio riusa il motore editoriale del database. Le modifiche richiedono l’ultima revisione letta e un UUID per la ripetizione della stessa richiesta. Il database ricostruisce le versioni dal proprio snapshot e conserva gli originali importati. La pubblicazione richiede la revisione del testo inglese, i procedimenti IT/EN e i dati obbligatori già verificati dal database. Una modifica pubblica è visibile al catalogo dopo il salvataggio, come nell’editor corrente.

Le fotografie si associano con `modifica_ricetta`. La lista delle foto indica l’ordine, la provenienza e i testi alternativi IT/EN. Per sostituire una foto si carica un nuovo file e si aggiorna l’associazione. Le versioni storiche conservano i riferimenti. La PWA mostra le foto MCP associate alla ricetta pubblicata. Quando queste mancano, usa le foto statiche approvate. I tool MCP supportano immagini fino a 1 MiB. Il bucket privato mantiene il limite di 10 MiB per i flussi editoriali esistenti.

I preferiti MCP sono legati all’utente Supabase. I preferiti, i timer e il progresso cucina già salvati dalla PWA restano sul dispositivo.

## Bring Connect

La funzione pubblicata usa un adapter Deno per leggere e modificare le liste autorizzate, incluse quelle condivise. Il collegamento è indipendente dai client OAuth Supabase del Ricettario. I client OAuth di Bring Connect usano discovery, PKCE S256, un codice di collegamento monouso e rinnovo con rotazione del refresh token. Il servizio mantiene l’autorizzazione per lista nel proprio schema privato. [Condizioni Bring!](https://www.getbring.com/en/terms-of-use)

In Claude, aggiungi l’endpoint come connettore personalizzato e usa **API key → Send as → Authorization: Bearer** con la credenziale personale già emessa. Se la schermata offre soltanto **No sign-in → Request headers**, inserisci `Authorization` con `Bearer`, uno spazio e il valore del token. Le credenziali tecniche per `/api/v1` sono separate. [Configurazione Claude](https://claude.com/docs/connectors/custom/add-unlisted)

La lettura restituisce le quantità come testo. Le aggiunte ripetute conservano le voci e le quantità già presenti. La modifica esplicita usa l’UUID del prodotto. Le scritture passano da un blocco per lista. Se una scrittura non viene confermata, rileggi la lista prima di riprovare.

Il backend usa un POST JSON su `/functions/v1/bring-connect/api/v1` con il token tecnico Bearer. Il ruolo `oltrarno-strength` attualmente è privo di accesso a CASA. Le eventuali integrazioni dei clienti richiedono liste dedicate.

```json
{
  "operation": "bring_add_items",
  "arguments": {
    "items": [{ "name": "Caffè", "quantity": "2 pacchi" }]
  }
}
```

## Verifiche e rilascio

Eseguire i test in locale prima della revisione prevista da `AGENTS.md`.

```sh
deno check --config supabase/functions/deno.json supabase/functions/ricettario-mcp/index.ts supabase/functions/bring-connect/index.ts
deno test --allow-env --config supabase/functions/deno.json tests/mcp_edge_test.ts tests/bring_connect_test.ts
npm test
npm run build
```

Dopo l’approvazione del rilascio:

1. Verificare backup e ripristino secondo il [runbook esistente](RELEASE_RUNBOOK.md). Applicare la migrazione MCP al progetto `il-mio-ricettario`. Distribuire la pagina `/mcp-consent.html` con il workflow Pages esistente.
2. In Supabase Auth configurare il sito `https://ricette.oltrarnocollection.it` e il percorso di consenso `/mcp-consent.html`. Abilitare OAuth Server con registrazione dinamica disabilitata. Registrare due client pubblici distinti, con PKCE e callback `https://claude.ai/api/mcp/auth_callback`. Usare un account editoriale confermato con accesso email/password. Il progetto aveva un editore con diritto di pubblicazione e nessun account confermato con password al momento della verifica.
3. Impostare la coppia utente e client per ciascun connettore in `private.mcp_grants` usando gli UUID effettivi. La tabella è accessibile solo agli amministratori. Le regole RLS e la funzione controllano la coppia a ogni richiesta OAuth. La revoca immediata passa dalla rimozione della singola riga e il grant si può revocare anche in Supabase Auth. Dopo un ripristino su un altro progetto, registrare di nuovo i client e aggiornare i loro UUID nelle righe ripristinate.
4. Per Bring Connect, la migrazione `20261204160532_bring_connect_oauth_isolated_store.sql` è già registrata in produzione. La funzione legge la coppia Bring da Vault oppure dai segreti Edge `BRING_CONNECT_EMAIL` e `BRING_CONNECT_PASSWORD`. Su un nuovo progetto di prova, configura segreti e autorizzazioni per le sole liste di prova. Usa `BRING_CONNECT_ORIGIN` se l’origine pubblica differisce dall’URL Supabase del runtime.
5. Il rilascio del sorgente già distribuito non richiede un nuovo deploy né la riapplicazione della migrazione di Bring Connect. Verifica autenticazione e lettura in produzione, poi prova scritture e rinnovo esclusivamente in un ambiente isolato. I connettori editoriali e le autorizzazioni esistenti seguono il proprio runbook. [Antonino MCP](ANTONINO-MCP.md)

La PR #25 riguarda l’importazione di ricette Web-to-App. La sua Edge Function `bring-shopping` e il relativo pulsante di importazione sono separati dal servizio MCP che gestisce liste esistenti. [PR #25](https://github.com/TommasoOltrarnoCollection/il-mio-ricettario/pull/25)

## Piano e utilizzo verificati il 4 dicembre 2026

Il progetto `il-mio-ricettario` è attivo nell’organizzazione Oltrarno Collection sul piano **Free**. Al controllo il database occupava 13.424.307 byte, il bucket conteneva 0 byte e nel progetto risultavano 0 Edge Functions. Il Free include 500.000 invocazioni Edge al mese nell’organizzazione, 100 funzioni per progetto, database da 500 MB, Storage da 1 GB, 5 GB di egress non in cache e 5 GB in cache. Il runtime ha 256 MB di memoria, 2 secondi di CPU e durata massima di 150 secondi per worker. I progetti Free possono essere sospesi dopo una settimana di inattività. [Limiti del runtime](https://supabase.com/docs/guides/functions/limits) · [Quota invocazioni](https://supabase.com/docs/guides/platform/manage-your-usage/edge-function-invocations) · [Piano Free](https://supabase.com/pricing)
