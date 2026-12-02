# F4 · Passaggio editoriale ad Antonino

Candidato per approvazione. Le istruzioni personali complete sono consegnate a Tommaso per revisione.

## Flusso dalla chat

1. «Salva questa ricetta» avvia ricerca per titolo, varianti e ingredienti. Per un aggiornamento si legge l'UUID e la revisione corrente. Conservare slug, contenuti, quantità, tempi, temperature, note e collegamenti. Chiedere solo i dati che impediscono una proposta fedele.
2. Preparare IT ed EN e salvare la prima bozza privata. La scheda di una nuova ricetta resta in attesa della foto. Per uno stampo rotondo senza porzioni note, usare il diametro confermato come base con unità cm e riga Stampo nelle informazioni. Non dedurre commensali. Verificare che ogni quantità misurabile abbia l'unità e che le misure indicative restino testuali.
3. Generare la foto in ChatGPT secondo il protocollo Nonna Riviera. Mostrare la singola foto in chat e attendere l’approvazione esplicita prima di passarla all’app come file ChatGPT. Se il client non espone l’immagine generata come file, selezionarla o allegarla nella stessa chat. Il tool accetta PNG, JPEG e WebP e carica l’originale privato e due derivati WebP e restituisce riferimenti e impronte. Conserva gli originali nuovi nello Storage privato del Ricettario. I precedenti originali rimangono nel loro archivio.
4. Salvare una nuova proposta privata con entrambi i riferimenti per ciascuna foto, alt IT/EN e provenienza. Il modello può riprendere la stessa bozza e consultare cronologia e stato. Per una correzione usare una nuova proposta, ritirando quella precedente se sostituita. Un retry identico riutilizza lo stesso ID.
5. Mostrare titolo, testo bilingue, fotografia e azione **Approva e pubblica**. La scheda è l’approvazione di quella versione. La chat non invoca direttamente la funzione di pubblicazione. ChatGPT può applicare le preferenze di autorizzazione del titolare.
6. Dopo l’approvazione inviare il collegamento solo quando il catalogo anonimo riporta revisione, testi IT/EN, foto accessibili e il sito espone il frontend aggiornato. In caso di timeout riaprire la proposta prima di riprovare. Il ripristino ripete lo stesso flusso e crea una nuova revisione.

## Collegamento privato

Il candidato usa un server MCP Streamable HTTP in Supabase Edge Functions, OAuth 2.1 con PKCE e client Supabase registrato. Consenso su `/oauth/consent/`. Endpoint previsto `https://<project-ref>.supabase.co/functions/v1/antonino`. Metadata di risorsa su `/oauth-protected-resource` sotto l’endpoint. Il tool di pubblicazione è accessibile alla sola scheda. Usare un plugin privato collegato al progetto Antonino. Verificare che si veda e funzioni in ChatGPT Work in Safari e nell’app iPhone, incluso il passaggio della foto. L’installazione iniziale del server MCP è via web. Documentazione [OpenAI](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) e [Supabase](https://supabase.com/docs/guides/ai-tools/byo-mcp).

La funzione usa il JWT dell’utente editoriale e la chiave pubblicabile. I vincoli Postgres validano utente, client OAuth, stato della membership e revisione. L’identità dedicata ha `editorial_only=true`, con il proprio client nella tabella privata `editorial_members`. Il percorso CLI corrente resta riservato all’identità operatore esistente. L’invito precedente non costituisce un login editoriale verificato.

## Verifica dell'account prima dell'attivazione

Nel profilo ChatGPT che ospita Antonino, verificare la disponibilità degli strumenti MCP personalizzati di scrittura e dell'interfaccia di approvazione. La guida OpenAI indica che il piano Pro ha accesso personalizzato di sola lettura e riserva il supporto MCP completo a Business ed Enterprise/Edu. La verifica riguarda l'account effettivo e precede ogni modifica in produzione. Non cambiare piano per questo collaudo.

## Attivazione dopo l’approvazione

- Preparare l’asset WASM dalla dipendenza npm fissata nel lockfile con `npm ci` e `node tools/prepare_antonino_wasm.mjs`. Serve il packaging CLI con Docker per includere `static_files`. Impostare `ANTONINO_PUBLIC_KEY` alla chiave pubblicabile del Ricettario e configurare eventuali host ufficiali di download dei file consentiti, solo se emersi nel collaudo ChatGPT.
- Baseline per il rollback. Verificare schema, inventario delle pubblicazioni e delle foto, backup cifrato di database e Storage e prova di ripristino. Applicare solo la migrazione approvata. Il vecchio frontend può ancora interrogare la proiezione delle foto e il nuovo rimane compatibile con le 27 foto statiche.
- Pubblicare il frontend dal workflow Pages con approvazione dell’ambiente. Attivare OAuth Server solo nel Ricettario, impostare URL del sito e percorso del consenso, registrare il client dedicato con il redirect esatto del configuratore ChatGPT. Limitare la registrazione ai client ammessi.
- Creare un’identità editoriale dedicata e confermare la casella attraverso il flusso Auth. Dopo l’approvazione dei privilegi, associare utente e client registrato. Collegare il plugin privato con quell’identità e verificare sign-in, scope, revoca e rinnovo prima di proporre la prima ricetta reale. Se la chat mobile non consente il passaggio diretto dell’immagine, collaudare la selezione del file nella stessa chat e descrivere l’interazione effettiva.
- Per revocare disabilitare la membership e l’autore dedicato, revocare il grant OAuth, scollegare il plugin. I contenuti già pubblicati restano disponibili. Le procedure di backup conservano bozze, tabelle di audit e Storage. Registrazione del client e concessione OAuth vanno rifatte dopo il ripristino secondo autorizzazione.

Il comando esistente `tools/author_submit.mjs` continua a servire l’operatore con credenziale Auth in ambiente privato.
