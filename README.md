# Il mio ricettario

Ricettario bilingue IT/EN con frontend React, TypeScript, Vite e PWA. **Brace** è la direzione grafica approvata. [Specifiche grafiche](docs/BRACE.md) · [Roadmap](docs/ROADMAP.md)

## Avvio locale

Con Node 24 LTS e npm, eseguire `npm ci`, quindi `npm run dev`. Le tre ricette dimostrative sono incluse nel repository con fotografie illustrative. Nessun account è necessario.

Per provare l’uso offline, eseguire `npm run build`, poi `npm run preview`. Aprire nel browser l’indirizzo di loopback indicato. La voce **App e uso offline** nel piè di pagina indica quando la copia sul dispositivo è pronta. La modalità sviluppo usa il server di Vite. Il service worker è presente nella build di produzione.

## Catalogo e conservazione sul dispositivo

Schema, autorizzazioni e importazione provengono dalla [PR tecnica #2](https://github.com/TommasoOltrarnoCollection/il-mio-ricettario/pull/2). F3 legge via GET il catalogo pubblicato e le foto autorizzate dal bucket `recipe-photos`. Per una futura integrazione impostare entrambe le variabili `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` durante la build. I valori destinati al browser sono pubblici. La validazione del build accetta una chiave pubblicabile o il token anonimo compatibile. L’ambiente di collaudo usa dati sintetici locali.

Con la sorgente configurata, un catalogo vuoto resta vuoto. Dopo una lettura riuscita il browser mantiene una copia dei testi pubblicati e delle foto già consultate. Se la rete manca, indica la copia locale. In caso di rifiuto di accesso il frontend scarta lo snapshot del catalogo. Senza dati disponibili mostra il comando per riprovare. Il contenuto dimostrativo è una modalità separata, attiva se entrambe le variabili sono assenti.

Lingua, preferiti, checklist, porzioni, avanzamento e timer restano sul dispositivo. Le scadenze si basano sull’orologio e vengono verificate anche al ritorno nell’app. L’avviso viene mostrato nell’app aperta o al rientro. In modalità cucina il dispositivo può mantenere lo schermo acceso. Un controllo mostra lo stato e permette di disattivare la funzione o riprovare se il sistema la sospende. Quantità e porzioni mancanti o non numeriche conservano il testo originale. La scheda mostra la nutrizione disponibile per 100 g e per porzione.

Il manifest, le icone e il worker sono relativi alla directory del sito. A ogni build il worker identifica il pacchetto dal contenuto effettivo e prepara la cache della nuova versione prima di attivarla. La versione già in uso resta valida nelle schede aperte. La cache dell’app comprende solo file distribuiti con Brace.

## Verifiche riproducibili

```sh
npm ci
npm run lint
npm test
npm run build
npx --no-install playwright install chromium webkit
npm run test:e2e
npm run test:published
BRACE_QA_BROWSER=webkit npm run test:published
```

La suite avvia un’anteprima locale sotto `/ricettario/`. I progetti Playwright coprono desktop Chromium, iPhone WebKit e iPad WebKit, con verifiche axe in italiano e inglese. Per usare Chrome già installato, impostare `PLAYWRIGHT_CHROME_CHANNEL=chrome`. Il workflow `Brace frontend checks` esegue questi controlli su una PR e dispone di permessi di sola lettura. [Evidenza F3](docs/F3-VERIFICA.md)

Per il collaudo con Auth, PostgREST e Storage effettivi servono Docker, Supabase CLI 3.4.0, Python 3 e il client `psql`. Dalla radice del progetto, `bash scripts/qa/local-stack.sh` prepara un’istanza temporanea sulle porte di loopback 58420–58422 e la rimuove al termine. Usa il modello e i dati sintetici della PR #2. Il browser riceve solo la chiave pubblicabile o la chiave anonima compatibile. Le prove con il doppio HTTP restano riproducibili tramite `npm run test:published` e consentono di verificare anche errori, catalogo vuoto e recupero.

## Candidato F6 e rilascio

Il [verbale F6](docs/F6-REVISIONE.md) associa i requisiti alle prove e distingue il controllo sugli originali dal controllo delle traduzioni. La build per il dominio si prepara con `npm run build:pages` e si verifica con `node scripts/qa/check-pages.mjs`. Richiede la configurazione pubblica del progetto dedicato. Il [runbook di rilascio e ripristino](docs/RELEASE_RUNBOOK.md) descrive la sequenza per Pages, database, import e ritorno alla versione precedente.

## Connettori MCP

La [guida di Antonino MCP](docs/ANTONINO-MCP.md) descrive l’endpoint unico per il Ricettario e Bring e il collegamento a Claude e ChatGPT.

La [guida ai connettori MCP](docs/MCP-SUPABASE.md) descrive Ricettario MCP, Bring Connect, i permessi e il rilascio su Supabase.
