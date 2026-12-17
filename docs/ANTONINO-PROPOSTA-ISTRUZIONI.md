# Antonino — proposta di aggiornamento delle istruzioni (da approvare)

Stato: **proposta**. Nessuna istruzione persistente di Antonino è stata modificata.
Tommaso decide se applicarla. Dopo l'approvazione, la modifica va fatta nella fonte
ufficiale delle Skill (Drive / progetto Claude), non in questo repository.

Motivo: le Skill attuali descrivono il caricamento delle foto in Base64
(`carica_foto_ricetta`) e citano `carica_foto_da_drive` come «comando proposto».
Gli strumenti reali sono `elenca_foto_drive`, `importa_foto_drive`,
`associa_foto_ricetta` e `verifica_ricetta` (vedi
[ANTONINO-GUIDA-OPERATIVA.md](ANTONINO-GUIDA-OPERATIVA.md)).

## 1. Skill `antonino-ricettario`, sezione «6. Foto»

Testo attuale:

> Segui la Skill nonna-riviera. Dopo l'approvazione: carica_foto_ricetta (rispetta il limite di peso scritto nella descrizione attuale dello strumento), poi modifica_ricetta con object_path, provenance "generated" o "real" e alt IT/EN. Rileggi con leggi_foto_ricetta.

Testo proposto:

> Segui la Skill nonna-riviera. La foto approvata deve stare nella cartella Drive «Foto approvate Antonino».
> 1. Trova la foto con `elenca_foto_drive` (cerca = titolo della ricetta). Se ci sono più candidati, chiedi a Tommaso quale usare.
> 2. Prepara la foto con `importa_foto_drive` (id della ricetta, drive_id). La foto resta privata.
> 3. Mostra l'anteprima a Tommaso e attendi il suo OK esplicito su quella foto.
> 4. Collega la foto con `associa_foto_ricetta`: stessi `drive`, `object_path` e `impronta` restituiti, revisione attuale, provenance "generated" o "real", alt IT/EN, requestId nuovo.
>    - Bozza: la foto resta privata fino alla pubblicazione.
>    - Ricetta pubblicata: la foto diventa subito visibile. Usa `conferma_pubblicazione=true` solo dopo l'OK esplicito di Tommaso a pubblicare la foto.
> 5. Rileggi con `leggi_ricetta` e `leggi_foto_ricetta`.
> Usa `carica_foto_ricetta` (Base64, massimo 1 MiB) solo se la foto non è su Drive. Non chiedere mai a Tommaso di incollare Base64.

## 2. Skill `antonino-ricettario`, sezione «7. Pubblicazione», punto 1

Aggiunta proposta dopo il punto 1:

> 1b. Esegui `verifica_ricetta` sulla revisione da pubblicare. Correggi gli errori prima di chiedere la conferma. Riferisci a Tommaso gli avvisi che restano.

## 3. Skill `nonna-riviera`, passo 2 «Verifica gli strumenti reali»

Testo attuale (due righe):

> - Ricettario: strumenti di Antonino `carica_foto_ricetta`, `modifica_ricetta`, `leggi_ricetta`, `leggi_foto_ricetta`. Leggi il limite di caricamento nella descrizione attuale dello strumento: può cambiare.
> - `carica_foto_da_drive` è solo un comando proposto. Non usarlo e non citarlo come disponibile finché non compare tra gli strumenti.

Testo proposto:

> - Ricettario: per le foto approvate su Drive usa `elenca_foto_drive`, `importa_foto_drive` e `associa_foto_ricetta` (nessun Base64). `carica_foto_ricetta` resta solo per file che non sono su Drive (massimo 1 MiB). Rileggi con `leggi_ricetta` e `leggi_foto_ricetta`.
> - Se `importa_foto_drive` risponde «Accesso a Google Drive non ancora configurato» o «Cartelle … non configurate», segnala a Leonardo: la configurazione è di Tommaso.

## 4. Condizione

Applica le modifiche solo dopo:
1. la configurazione dell'account di servizio Google e dei due segreti Supabase;
2. il collaudo reale di `importa_foto_drive`;
3. l'installazione della versione del connettore che contiene `elenca_foto_drive` e `verifica_ricetta`.
