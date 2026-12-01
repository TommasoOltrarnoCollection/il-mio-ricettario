# F7 · candidato cumulativo e gate di pubblicazione

Stato 1 dicembre 2026: preparato, non pubblicato. Progetto esclusivo Il mio ricettario.

## Catena delle PR

| PR | Base | Funzione |
| --- | --- | --- |
| #1 | main | F0 e CI |
| #2 | #1 | Schema, authoring, importatore |
| #3 | #2 | Brace e PWA |
| #4 | #3 | Revisione F6 |
| #5 | #4 | Attribuzione foto dimostrative nel codice di sviluppo |
| #6 | #5 | Allineamento delle versioni SQL già installate |
| #7 | #6 | Informativa, offline volontario, cancellazione e gate F7 |

I sette rami sono una storia cumulativa, con basi e head verificati su GitHub.
La PR #8 in bozza espone l'intera storia contro `main` per la revisione finale.
Nessuna PR è integrata in main. Non unire la catena mentre Pages serve main/root:
il ricettario remoto ha zero ricette pubblicate e il sito non deve essere
sostituito da una raccolta vuota o da contenuti dimostrativi. Il candidato
integrato verso main rimane in bozza fino ai gate qui sotto.

## Artefatto

La build Pages usa soltanto l'origine Supabase dedicata e una chiave
pubblicabile. Il controllo del pacchetto esclude segreti, fotografie illustrative
e testi delle ricette dimostrative; la PWA contiene l'informativa IT/EN nella
shell offline. Il digest SHA-256 del worker va registrato dopo il commit finale
e ricontrollato dalla workflow manuale. Un controllo immediatamente prima
dell'upload Pages richiede 27 ricette pubblicate, ID e slug distinti, testo IT
originale e EN revisionato. Un errore di rete o un conteggio diverso blocca
la distribuzione. Il confronto integrale con gli originali privati e le 12
relazioni rimane una verifica editoriale distinta.

## Gate residui

1. Accesso sicuro all'account Supabase Collection e identità editoriale
   dedicata con privilegi minimi; nessun ruolo ad Antonino.
2. 27 bozze dal pacchetto F7 privato, ricevute RPC e rilettura completa IT/EN,
   ingredienti, rese, nutrizione e link; pubblicazione senza foto solo dopo
   verifica. L'API pubblica oggi contiene zero ricette e Auth zero utenti.
3. Ruoli/condizioni effettivi dei fornitori e gestore della casella email;
   controllo dei cookie del dominio padre e del traffico del dominio servito.
   Prima del deploy sono verificabili il codice e i browser isolati; dopo il
   deploy ripetere su `ricette.oltrarnocollection.it`.
4. Revisione indipendente sullo SHA finale, controllo quota Free, impostazioni
   Pages HTTPS, Source GitHub Actions e reviewer del gate, digest definitivo.
   Merge ordinato soltanto quando il contenuto è pronto; workflow dispatch
   manuale e approvazione GitHub Pages restano separati.

Backup cifrato del remoto con prova di ripristino in F8 per decisione di
Tommaso. Test sui dispositivi fisici aperto. Nessun costo aggiuntivo, Lovable,
modifica Strength o permesso Antonino.

## Avanzamento dopo l'invito editoriale

I run CI del commit `9769e02` sono verdi per PR #7 e #8 (46634599160,
46634599307, 46634619053, 46634619048). L'invito Auth a
`info@oltrarnocollection.it` ha creato l'ID
`49931877-ed98-48c1-a5c5-9e7c5ce1c481`; il solo record applicativo
`private.recipe_authors` è abilitato con `can_publish=true`, requisito della
RPC per conservare gli originali anche nelle bozze. L'email non era ancora
confermata al controllo, e non esiste una sessione editoriale per l'import.

Il pacchetto F7 privato ha SHA-256
`d307e9967f2e858228ee78919523cc12ae709504535091fba0957572e706e889`.
Verificati 27 hash degli originali (96.809 byte), 308 ingredienti, 12 link,
sette categorie, 27 traduzioni EN revisionate e zero fotografie. Due rese
non numeriche non saranno scalabili. La configurazione Auth usa ancora
`http://localhost:3000` come Site URL e nessun redirect consentito: prima
dell'import occorrono conferma dell'invito e un flusso sicuro per la sessione
editoriale. Nessuna ricetta è stata inserita o pubblicata.

## Aggiornamento beta del 1 dicembre 2026

Il progetto remoto ora espone 27 ricette pubblicate, 54 testi IT/EN, 308 ingredienti e 12 link risolti; zero fotografie. Il controllo pubblico del catalogo ha superato il gate previsto. I paragrafi di stato precedente sopra sono storici. Le bozze e la pubblicazione sono state effettuate con la RPC `save_recipe` da una sessione SQL amministrativa che ha impostato il ruolo `authenticated` e l'ID dell'editor abilitato; questo non prova l'accesso interattivo dell'editor. L'invito non è arrivato e l'email non risulta confermata all'ultima verifica. La beta può essere letta pubblicamente senza login; l'authoring interattivo resta da collaudare.

La workflow effettua il primo deploy al merge autorizzato della PR #8 con titolo `[release-beta]`, usando SHA e digest fissati nel file; il dispatch manuale resta per aggiornamenti e rollback. Ogni altro push non attiva la pubblicazione. GitHub Pages Source è già GitHub Actions secondo il proprietario. Nessuna foto è requisito della beta.
