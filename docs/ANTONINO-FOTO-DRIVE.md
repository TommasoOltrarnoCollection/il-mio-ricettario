# Antonino — fotografie approvate da Google Drive

## Problema
`carica_foto_ricetta` richiede l'intero file in Base64 nella chiamata MCP: per una fotografia reale (centinaia di KB o più) è impraticabile da claude.ai.

## Soluzione: `importa_foto_drive` + `associa_foto_ricetta` (solo Antonino)
Antonino passa solo l'**ID o il link Drive** della fotografia approvata. La funzione Supabase `antonino`:

1. legge i metadati del file con un **account di servizio Google** (scope `drive.readonly`); il file deve trovarsi direttamente in una delle cartelle elencate in `RICETTARIO_DRIVE_FOLDERS`; l'account vede solo ciò che Tommaso gli ha condiviso come Visualizzatore;
2. scarica il binario (massimo 20 MB, lunghezza e SHA-256 verificati);
3. riconosce il formato dal contenuto (JPEG, PNG, WebP); rifiuta HEIC, AVIF, SVG e qualunque altro file; limita a 16 megapixel, lato corto minimo 320 px;
4. applica l'orientamento EXIF, appiattisce la trasparenza su bianco, ridimensiona a 1600 px sul lato lungo e codifica in **WebP ≤ 1 MiB** (scala di qualità 82 → 62); nessun metadato (EXIF, GPS, XMP, ICC) passa nel risultato;
5. salva nel bucket privato `recipe-photos` con l'identità OAuth di chi chiama (RLS invariata), nel percorso deterministico `‹cartella editore›/mcp/‹ricetta›/‹chiave dall'originale›-‹impronta 20›.webp` già riconosciuto dal sito: importazioni ripetute o simultanee dello stesso originale convergono sullo stesso oggetto, verificato per contenuto;
6. riconosce i **duplicati** senza riconvertire; un'associazione già salvata (anche con risposta persa) viene riconosciuta prima del controllo di revisione;
7. restituisce `object_path`, l'**impronta** SHA-256 completa del WebP e un'anteprima: la foto resta privata. Il collegamento avviene solo con `associa_foto_ricetta`, che verifica byte per byte l'oggetto archiviato contro l'impronta approvata (un file Drive sostituito produce un oggetto e un'impronta diversi e richiede una nuova approvazione). Per le ricette **pubblicate** serve `conferma_pubblicazione=true` dopo l'OK esplicito di Tommaso.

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
4. Supabase → progetto del ricettario → Edge Functions → Secrets: `RICETTARIO_DRIVE_SERVICE_ACCOUNT` = contenuto del file JSON. Poi eliminare il file JSON scaricato.

Revoca: eliminare la chiave o l'account di servizio, oppure togliere la condivisione della cartella.

## Collaudo
- Test: `tests/mcp_photo_test.ts` (link e ID Drive, formati, conversione, orientamento, codec alterati, token firmato in sola lettura, cartelle non approvate, 403/404, dimensioni e integrità, preparazione, duplicati, conferma per le pubblicate, ordine con copertina).
- Collaudo reale: fotografia della vellutata di piselli dalla cartella «Foto approvate Antonino», preparata senza associazione (la ricetta è già pubblicata).
