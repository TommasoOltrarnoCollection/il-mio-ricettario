# Antonino — fotografie approvate da Google Drive

## Problema
`carica_foto_ricetta` richiede l'intero file in Base64 nella chiamata MCP: per una fotografia reale (centinaia di KB o più) è impraticabile da claude.ai.

## Soluzione: `elenca_foto_drive` + `importa_foto_drive` + `associa_foto_ricetta` (solo Antonino)
`elenca_foto_drive` elenca in sola lettura le immagini JPEG, PNG e WebP che stanno direttamente nelle cartelle approvate, dalla più recente. Con `cerca` ordina i file per parole in comune con il nome (per esempio il titolo della ricetta). Mostra solo i file che `importa_foto_drive` accetta (non vuoti, al massimo 20 MB) e al massimo i 500 più recenti di tutte le cartelle: se ce ne sono di più, la risposta contiene `troncato: true`. Richiede lo stesso permesso di caricamento di `importa_foto_drive` e lo controlla prima di contattare Drive. Tommaso non deve più copiare il link della foto.


Antonino passa solo l'**ID o il link Drive** della fotografia approvata. La funzione Supabase `antonino`:

1. legge i metadati del file con un **account di servizio Google** (scope `drive.readonly`); il file deve trovarsi direttamente in una delle cartelle elencate in `RICETTARIO_DRIVE_FOLDERS`; l'account vede solo ciò che Tommaso gli ha condiviso come Visualizzatore;
2. scarica il binario (massimo 20 MB, lunghezza e SHA-256 verificati);
3. riconosce il formato dal contenuto (JPEG, PNG, WebP); rifiuta HEIC, AVIF, SVG e qualunque altro file; limita a 12,6 megapixel (4096×3072), lato corto minimo 320 px;
4. applica l'orientamento EXIF (JPEG, PNG e WebP), appiattisce la trasparenza su bianco, ricampiona per media d'area a 1600 px sul lato lungo e codifica in **WebP ≤ 1 MiB** (scala di qualità 82 → 62); nessun metadato (EXIF, GPS, XMP, ICC) passa nel risultato. I PNG sono decodificati a flusso con riduzione riga per riga; JPEG e WebP usano un decodificatore nuovo per ogni foto, rilasciato subito dopo;
5. salva nel bucket privato `recipe-photos` con l'identità OAuth di chi chiama (RLS invariata), nel percorso deterministico `‹cartella editore›/mcp/‹ricetta›/‹chiave dall'originale›-‹impronta 20›.webp` già riconosciuto dal sito: importazioni ripetute o simultanee dello stesso originale convergono sullo stesso oggetto, verificato per contenuto;
6. riconosce i **duplicati** senza riconvertire; un'associazione già salvata (anche con risposta persa) viene riconosciuta prima del controllo di revisione;
7. restituisce `object_path`, l'**impronta** SHA-256 completa del WebP e un'anteprima: la foto resta privata. Il collegamento avviene solo con `associa_foto_ricetta`, che verifica byte per byte l'oggetto archiviato contro l'impronta approvata (un file Drive sostituito produce un oggetto e un'impronta diversi e richiede una nuova approvazione). `associa_foto_ricetta` richiede anche l'ID Drive e verifica che il nome dell'oggetto derivi dall'originale approvato che Drive serve in quel momento: oggetti caricati per altre vie o di un file sostituito sono rifiutati. I nomi delle importazioni Drive hanno la cifra di versione UUID a 0, che `carica_foto_ricetta` non accetta come requestId: le due vie non possono produrre lo stesso nome. Una richiesta ripetuta con la stessa foto riesce solo se dati e posizione (copertina) coincidono; dopo il salvataggio lo strumento rilegge la ricetta e segnala un requestId già usato per un'altra modifica. Per le ricette **pubblicate** serve `conferma_pubblicazione=true` dopo l'OK esplicito di Tommaso; in Antonino `modifica_ricetta` non può aggiungere foto nuove a una ricetta pubblicata (può riordinarle, toglierle o aggiornarne i testi).

Il risultato contiene percorso, dimensioni, qualità, impronte e una piccola anteprima (≈ 5–40 KB) da mostrare a Tommaso. Nessun Base64 fornito dal modello.

I codec WebAssembly (`@jsquash/*`, Apache-2.0) vengono scaricati una volta per istanza da jsDelivr o unpkg e accettati solo se lo SHA-256 coincide con quello fissato in `photo-webp.ts` (calcolato dai pacchetti npm).

## Configurazione (una volta, Tommaso)
Segreti della funzione Edge, mai nel repository, in chat o nei log:

| Segreto | Contenuto |
|---|---|
| `RICETTARIO_DRIVE_SERVICE_ACCOUNT` | chiave JSON dell'account di servizio |
| `RICETTARIO_DRIVE_FOLDERS` | ID delle cartelle approvate, separati da virgola (non segreto) |

1. Google Cloud Console → nuovo progetto dedicato (gratuito) → abilitare **Google Drive API**.
2. IAM → Account di servizio → crearne uno («ricettario-drive»), **nessun ruolo** sul progetto → Chiavi → Aggiungi chiave JSON.
3. Drive: condividere la cartella delle foto approvate con l'email dell'account di servizio, ruolo **Visualizzatore**, senza notifica.
4. Supabase → progetto del ricettario → Edge Functions → Secrets: `RICETTARIO_DRIVE_SERVICE_ACCOUNT` = contenuto del file JSON; `RICETTARIO_DRIVE_FOLDERS` = ID della cartella «Foto approvate Antonino» (la parte finale del suo indirizzo Drive, dopo `/folders/`). Poi eliminare il file JSON scaricato.

Revoca: eliminare la chiave o l'account di servizio, oppure togliere la condivisione della cartella.

### Prima dell'attivazione: via libera di Security (R4(b), 17/12)
La configurazione dell'account di servizio attiva una credenziale reale. Richiede quindi il via libera di Security, oltre all'OK di Tommaso. Prima di caricare i segreti, Antonino MCP manda a Security queste 4 informazioni:
1. Lo scope: solo `https://www.googleapis.com/auth/drive.readonly`, fisso nel codice (`drive.ts`).
2. La visibilità: l'account di servizio non ha ruoli sul progetto Google e vede solo le cartelle condivise con lui come Visualizzatore. Per verificarlo, Claude controlla in sola lettura i permessi della cartella con `get_file_permissions`.
3. Il nome dei segreti in Supabase, senza il valore: `RICETTARIO_DRIVE_SERVICE_ACCOUNT` e `RICETTARIO_DRIVE_FOLDERS`.
4. La chiave JSON: non resta su disco, né sul server né sul Mac, dopo il caricamento. Tommaso la carica dalla console Supabase e poi elimina il file scaricato, anche dal Cestino. La chiave non passa mai dalla chat.

Dopo il caricamento, collaudo in sola lettura:
1. `elenca_foto_drive` con `cerca` = titolo della vellutata: la vellutata deve essere il primo risultato.
2. `importa_foto_drive` sulla vellutata: la foto viene preparata come bozza privata, senza associazione.
3. Ripetere `importa_foto_drive` sulla stessa foto: la risposta deve essere `duplicata: true`.
4. `associa_foto_ricetta` senza `conferma_pubblicazione`: deve essere rifiutato, perché la ricetta è pubblicata.

## Collaudo
- Test: `tests/mcp_photo_test.ts` (link e ID Drive, formati, conversione, orientamento, codec alterati, token firmato in sola lettura, cartelle non approvate, 403/404, dimensioni e integrità, preparazione, duplicati, conferma per le pubblicate, ordine con copertina).
- Collaudo reale: fotografia della vellutata di piselli dalla cartella «Foto approvate Antonino», preparata senza associazione (la ricetta è già pubblicata).

## Consumi misurati

Node 26 / V8, heap limitato a 96 MB, picco RSS campionato da un thread separato, una foto per processo; incremento rispetto al processo a riposo (circa 113 MB). Massimo osservato su più esecuzioni.

| Sorgente | Uscita | Memoria di picco | CPU |
|---|---|---|---|
| PNG 1024×1536 (foto generate) | 1024×1536 | +67 MB | 0,4–0,6 s |
| WebP 1024×1536 | 1024×1536 | +52 MB | 0,4–0,5 s |
| JPEG 6 MP | 1600×1067 | +99 MB | 0,7 s |
| JPEG 12 MP | 1600×1200 | +115 MB | 0,85 s |
| PNG 12 MP RGB | 1600×1200 | +106 MB | 1,0 s |
| PNG 12 MP RGBA | 1600×1200 | +130 MB | 1,05 s |
| PNG 3000×2000 | 1600×1067 | +109 MB | 0,85 s |

Limiti Supabase Edge: 256 MB di memoria e 2 s di CPU **per worker** (un worker può servire richieste consecutive o simultanee). Da confermare sul runtime ospitato: foto reale del collaudo, importazioni consecutive e simultanee, WebP da 12 MP e immagini difficili da comprimere.

I PNG sono validati in modo rigoroso prima di ogni allocazione: firma, IHDR primo e unico (13 byte), CRC di tutti i chunk, un solo tRNS coerente con il tipo di colore, IDAT consecutivi, IEND finale, al massimo 20.000 chunk; il flusso compresso deve terminare regolarmente senza dati in eccesso. La trasparenza tRNS è applicata anche ai PNG in scala di grigi e RGB, confrontata alla profondità originale.

## Limiti noti
- Il sito non mostra ancora la provenienza (reale/generata) delle foto: lacuna del frontend preesistente.
- Un autore può comunque caricare e associare foto alle **bozze** con `carica_foto_ricetta` e `modifica_ricetta`, come prima.
