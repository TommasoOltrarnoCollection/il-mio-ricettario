# Antonino MCP

Endpoint Streamable HTTP del progetto `il-mio-ricettario`

```text
https://cmcsbartuhsbruzqccfx.supabase.co/functions/v1/antonino
```

Antonino riusa il catalogo bilingue, il bucket privato, il controllo di versione e le autorizzazioni editoriali del Ricettario. I connettori `ricettario-mcp`, `bring-connect` e l’API del gestionale conservano i propri accessi. Antonino usa due client OAuth pre-registrati e revocabili singolarmente. Antonino usa una credenziale server dedicata di Bring Connect con permessi di lettura e aggiunta limitati alle liste autorizzate.

## Collegare le chat

Il collegamento richiede il rilascio di `/mcp-consent.html`, OAuth 2.1 attivo nel progetto, un account Ricettario confermato e i client autorizzati descritti sotto.

- **Claude**. Apri **Impostazioni → Connettori → Aggiungi connettore personalizzato**, inserisci nome e URL e in **Use your own OAuth client** indica l’ID di Claude. Collega l’account Ricettario e autorizza. Claude Free ammette un connettore personalizzato. [Guida Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
- **ChatGPT**. Da **Plugin → Aggiungi server MCP personalizzato**, usa lo stesso URL, HTTPS e OAuth con client predefinito. Il responsabile del workspace deve poter aggiungere connettori con strumenti di scrittura. Usa il redirect esatto mostrato da ChatGPT per registrare il client, poi completa il consenso e controlla i tool. [Guida ChatGPT](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) · [Callback OAuth](https://developers.openai.com/plugins/build/auth#redirect-url)

Prova prima con «Cerca una ricetta con il limone e calcola le dosi per quattro persone». Le traduzioni vengono preparate dalla chat, senza API di traduzione a pagamento. Salva il testo con `aggiorna_traduzione` e gli ingredienti bilingui con `modifica_ricetta`. Conferma il testo inglese revisionato prima della pubblicazione. Le modifiche di una ricetta già pubblicata sono visibili al successivo aggiornamento del catalogo. Il tool `pubblica_ricetta` richiede l’ultima revisione della bozza, un UUID di richiesta e ruolo publisher.

### Caricare una foto dall’iPhone

1. Chiedi ad Antonino di preparare una bozza e di fornirti il link per la foto.
2. Apri il link in Safari, accedi con lo stesso account del Ricettario e scegli la foto. Il link dura 20 minuti e accetta una sola immagine. Safari ridimensiona e converte la foto in WebP fino a 1 MiB, eliminando i metadati.
3. Torna nella stessa chat e scrivi «Ho caricato la foto». Antonino verifica il caricamento e associa la foto alla bozza con provenienza e testi alternativi IT/EN.
4. Rivedi la ricetta e conferma esplicitamente la pubblicazione.

I client MCP che possono fornire il contenuto base64 possono anche usare `carica_foto_ricetta` con JPEG, PNG, WebP o AVIF fino a 1 MiB. Le revisioni pubblicate e le relative foto sono visibili nel catalogo.

Per la spesa, `bring_compila_lista` compone le voci in una lista Bring esistente e autorizzata. Antonino può calcolare le dosi e raggruppare gli ingredienti prima dell’invio. Il tool aggiunge fino a 50 ingredienti, conserva le voci già presenti e segnala eventuali esiti da verificare. La creazione di un nuovo contenitore si esegue nell’app Bring. [Bring! — Items & Lists](https://www.getbring.com/help-center-main-categories/items-lists)

## Recuperare la password

Dalla schermata di collegamento scegli **Password dimenticata?**, inserisci l’indirizzo
già associato al Ricettario e apri il link dell’email più recente nello stesso browser.
Imposta la nuova password e riapri il collegamento dalla chat. Il recupero riusa
l’account e i permessi già assegnati.

Per il rilascio, verifica in [Supabase Auth → URL Configuration](https://supabase.com/dashboard/project/cmcsbartuhsbruzqccfx/auth/url-configuration)
che `https://ricette.oltrarnocollection.it/mcp-consent.html` sia tra le destinazioni
consentite e che il ritorno mantenga il parametro `recovery_request`. La pagina
apre il modulo per la nuova password dopo aver verificato il codice con il verifier
S256 della richiesta corrispondente. Il template Recovery usa il link di conferma Supabase. Con il servizio
SMTP predefinito il destinatario deve fare parte del team Supabase. Per altri
destinatari serve un SMTP già configurato nel progetto.
[Recupero in Supabase](https://supabase.com/docs/guides/auth/passwords)
· [Invio delle email](https://supabase.com/docs/guides/auth/auth-smtp)

## Attivazione nel progetto esistente

1. Verifica il backup cifrato di database e Storage e applica la migrazione Antonino. Distribuisci soltanto la funzione `antonino` e il nuovo artefatto Pages per includere il consenso. Il consenso è una pagina separata dalla PWA.
2. In [Supabase Auth](https://supabase.com/dashboard/project/cmcsbartuhsbruzqccfx/auth/oauth-server) attiva OAuth 2.1, usa `https://ricette.oltrarnocollection.it` come Site URL e `/mcp-consent.html` come percorso di autorizzazione. Mantieni disabilitata la registrazione dinamica. Registra due client pubblici con PKCE S256, uno per `https://claude.ai/api/mcp/auth_callback` e uno per il redirect di ChatGPT. Per i client che richiedono un secret usa un client confidenziale e configura il secret direttamente nel client.
3. Con l’UUID dell’account editoriale confermato associa i due ID client in `private.mcp_grants` con `connector = 'antonino'`. Il solo account indicato può autorizzare il collegamento. Il ruolo e il diritto di pubblicazione provengono da `private.recipe_authors`. Per bloccare un client già collegato, rimuovi il suo grant e revoca il relativo consenso OAuth in Supabase Auth.
4. Bring Connect usa CASA come lista predefinita. Il principal server `antonino-server` ha lettura e aggiunta limitate a CASA. La Edge Function legge la chiave dal segreto Vault `antonino_bring_token` tramite una RPC riservata al service role. OAuth e il consenso di Antonino governano l’accesso agli strumenti di Antonino. Il collegamento diretto a Bring Connect usa il proprio OAuth separato.
5. Completa login e consenso da entrambe le chat. In ambiente di prova, rileggi una ricetta, salva e pubblica una bozza sintetica, prova l’associazione di una foto e invia una lista a una destinazione Bring dedicata al collaudo.
6. Per i link foto, salva un valore casuale di 32 byte in formato esadecimale nei segreti Edge con il nome `ANTONINO_PHOTO_UPLOAD_KEY`. Distribuisci la funzione `antonino` e pubblica il pacchetto Pages contenente `mcp-photo-upload.html` con il workflow di rilascio esistente. La rotazione della chiave invalida i link ancora aperti. Il bucket privato, i ruoli e le policy esistenti gestiscono anche questo flusso.

## Registro e recupero

Ogni salvataggio editoriale conserva l’UUID di richiesta, l’autore, l’ora, il numero di revisione e lo snapshot in Postgres. Gli originali importati sono immutabili. Per recuperare ricette e immagini dopo l’avvio dei caricamenti, usa il [runbook di backup e ripristino](RELEASE_RUNBOOK.md), che include byte del bucket e prova su un’istanza isolata. La copia logica cifrata iniziale si può provare su PostgreSQL temporaneo con `tools/restore_antonino_snapshot.py --disposable-test`, dopo aver caricato lo schema della revisione citata nel backup. Questo collaudo riproduce le tabelle applicative e gli UUID editoriali in un ambiente isolato. Autenticazione, collegamenti OAuth e secret operativi si riconfigurano sul progetto di ripristino.
