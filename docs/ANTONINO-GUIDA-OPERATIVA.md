# Antonino — guida operativa del connettore

Connettore: «Antonino - Ricettario» (Supabase Edge Function `antonino`).
Questa guida descrive gli strumenti e le procedure. Le autorizzazioni vengono dalle
istruzioni di Antonino e dal file «Autorizzazioni e procedure attive»: la guida dice
come, non se.

## 1. Regole comuni

- **requestId**: usa un UUID nuovo per ogni scrittura. Usa lo stesso UUID solo per ritentare la stessa scrittura con un esito incerto.
- **revision**: ogni modifica richiede la revisione attuale (da `leggi_ricetta`). Se lo strumento segnala un conflitto, rileggi la ricetta e riconcilia. Non sovrascrivere.
- **Liste**: `ingredients`, `photos` e `links` sostituiscono la lista intera. Rimandale complete.
- **Ricette pubblicate**: ogni modifica è subito visibile sul sito. Chiedi prima l'OK esplicito di Tommaso.
- **Base64**: non chiedere mai a Tommaso di incollare Base64.

## 2. Strumenti

Legenda: **L** = sola lettura; **S** = scrittura privata (bozza, archivio privato); **P** = effetto sul sito pubblico, solo con OK esplicito di Tommaso.

### Ricette

| Strumento | Tipo | Uso |
|---|---|---|
| `ricerca_ricette` | L | Cerca per parole nei titoli, nelle descrizioni e negli ingredienti IT/EN. Filtri: categoria (con sottocategorie) e stato. |
| `leggi_ricetta` | L | Testi IT/EN, ingredienti, porzioni, collegamenti, foto e revisione attuale. |
| `verifica_ricetta` | L | Controlla la coerenza: IT/EN, quantità, porzioni, procedimento, valori nutrizionali, foto. Usalo prima di chiedere la pubblicazione. |
| `calcola_porzione` | L | Scala le quantità per un numero di porzioni. |
| `crea_bozza` | S | Crea una bozza privata. |
| `modifica_ricetta` | S / P | Modifica i campi con la revisione. In una ricetta pubblicata non può aggiungere foto nuove: usa `associa_foto_ricetta`. |
| `aggiorna_traduzione` | S / P | Salva la traduzione IT↔EN preparata in chat. `reviewed` solo dopo il controllo. |
| `pubblica_ricetta` | P | Pubblica una revisione. Serve l'OK esplicito di Tommaso su quella revisione. |
| `preferiti_ricette`, `imposta_preferito` | L / S | Preferiti personali nel connettore. |

### Fotografie

| Strumento | Tipo | Uso |
|---|---|---|
| `elenca_foto_drive` | L | Elenca le foto importabili della cartella Drive «Foto approvate Antonino» (al massimo le 500 più recenti). Con `cerca` (per esempio il titolo) mostra prima i nomi più simili. |
| `importa_foto_drive` | S | Scarica la foto da Drive in sola lettura, la converte in WebP fino a 1 MiB senza metadati e la salva nell'archivio privato. Restituisce `object_path`, `impronta` e un'anteprima. Ripetere non crea copie. |
| `associa_foto_ricetta` | S / P | Collega la foto preparata. Controlla il file byte per byte contro l'impronta. Ricetta pubblicata: serve `conferma_pubblicazione=true` dopo l'OK di Tommaso. |
| `leggi_foto_ricetta` | L | Mostra una foto già collegata. |
| `carica_foto_ricetta` | S | Caricamento in Base64 fino a 1 MiB. Usalo solo per file che non sono su Drive. |

### Categorie

| Strumento | Tipo | Uso |
|---|---|---|
| `categorie_ricette`, `struttura_categorie`, `storico_operazioni_categorie` | L | Elenco e gerarchia delle categorie, storico. |
| `suggerisci_categoria` | L | Propone fino a tre categorie con i motivi. |
| `crea_categoria` | S | Nuova categoria, nascosta. |
| `modifica_categoria`, `ordina_categorie`, `sposta_categoria`, `visibilita_categoria`, `sposta_ricette`, `unisci_categorie`, `archivia_categoria`, `ripristina_operazione_categorie` | P | Restituiscono un'anteprima quando toccano il sito o più ricette. |
| `conferma_operazione_categorie` | P | Applica un'anteprima dopo l'OK di Tommaso (impronta `preview_sha256`). |
| `annulla_operazione_categorie` | S | Annulla un'anteprima non confermata. |

### Laboratorio «Ricette da provare» (privato)

| Strumento | Tipo | Uso |
|---|---|---|
| `salva_ricetta_da_provare`, `modifica_ricetta_sperimentale`, `ripristina_revisione_sperimentale` | S | Ricetta sperimentale e sue revisioni. |
| `registra_prova_ricetta`, `aggiungi_nota_ricetta`, `aggiungi_foto_prova` | S | Diario delle prove, note e foto private. |
| `lista_ricette_da_provare`, `storico_prove_ricetta` | L | Elenco e storico. |
| `imposta_stato_sperimentale`, `conferma_ricetta`, `prepara_ricetta_definitiva`, `archivia_ricetta_sperimentale` | S | Stati del laboratorio. Non pubblicano. |

### Spesa (Bring)

| Strumento | Tipo | Uso |
|---|---|---|
| `bring_liste`, `bring_leggi_lista` | L | Liste autorizzate e loro contenuto. |
| `bring_compila_lista` | S | Aggiunge fino a 50 voci a una lista esistente (CASA come predefinita). Conferma destinazione e voci. |

## 3. Procedure

### 3.1 Nuova ricetta fino alla pubblicazione

1. Cerca con `ricerca_ricette` (titolo e ingredienti chiave, anche tra le bozze). Decidi se è nuova, una variante o un aggiornamento.
2. Crea la bozza con `crea_bozza` (requestId nuovo).
3. Prepara la traduzione inglese e salvala con `aggiorna_traduzione` (`reviewed` dopo il controllo riga per riga). Salva gli ingredienti inglesi con `modifica_ricetta`.
4. Collega la foto (procedura 3.2). Nella bozza la foto resta privata.
5. Esegui `verifica_ricetta`. Per ogni errore, rileggi il punto indicato nella ricetta. Se l'errore è reale, correggilo con `modifica_ricetta` e ripeti il controllo. Se la segnalazione ti sembra sbagliata, non modificare i valori: chiedi a Tommaso.
6. Mostra a Tommaso la scheda (titolo, ID, revisione, avvisi rimasti) e chiedi l'OK per quella revisione.
7. Dopo l'OK, esegui `pubblica_ricetta` con la revisione e un requestId nuovo.
8. Verifica con `leggi_ricetta` (stato `published`) e sulla pagina pubblica IT/EN.

### 3.2 Foto approvata da Google Drive

1. `elenca_foto_drive` con `cerca` = titolo della ricetta. Se più file corrispondono, chiedi a Tommaso quale usare.
2. `importa_foto_drive` con `id` della ricetta e `drive` = `drive_id` scelto. La foto resta privata.
3. Mostra l'anteprima a Tommaso. Attendi l'OK esplicito su quella foto.
4. `associa_foto_ricetta` con gli stessi `drive`, `object_path` e `impronta`, la revisione attuale, `provenance` (`real` o `generated`), alt IT/EN e un requestId nuovo.
   - Bozza: non serve `conferma_pubblicazione`.
   - Ricetta pubblicata: lo strumento rifiuta senza `conferma_pubblicazione=true`. Usa `true` solo dopo l'OK esplicito di Tommaso a pubblicare la foto.
5. Rileggi con `leggi_ricetta`.

### 3.3 Modifica di una ricetta pubblicata

1. `leggi_ricetta`: annota la revisione.
2. Mostra a Tommaso le differenze e chiedi l'OK.
3. `modifica_ricetta` o `aggiorna_traduzione` con la revisione e un requestId nuovo.
4. `verifica_ricetta`, poi rileggi.

## 4. Messaggi frequenti

| Messaggio | Significato | Azione |
|---|---|---|
| «Revisione in conflitto» | Un'altra modifica è stata salvata nel frattempo. | Rileggi e riconcilia. |
| «Accesso a Google Drive non ancora configurato» / «Cartelle … non configurate» | Manca la configurazione di Tommaso (account di servizio e segreti). | Segnala a Leonardo. Non usare Base64 come ripiego senza chiedere. |
| «Fotografia non trovata tra quelle approvate» | Il file non è nella cartella approvata o non è condiviso. | Chiedi a Tommaso di spostare il file nella cartella. |
| «La ricetta è pubblicata: collegare la foto la rende subito visibile» | Manca la conferma. | Chiedi l'OK di Tommaso, poi ripeti con `conferma_pubblicazione=true`. |
| «requestId già usato per un'altra modifica» | Lo stesso UUID è stato usato per dati diversi. | Ripeti con un requestId nuovo. |
| «Per aggiungere una foto a una ricetta pubblicata usa associa_foto_ricetta» | Blocco di sicurezza di `modifica_ricetta`. | Usa la procedura 3.2. |

## 5. Documenti collegati

- [ANTONINO-FOTO-DRIVE.md](ANTONINO-FOTO-DRIVE.md): conversione, sicurezza e configurazione di Drive.
- [ANTONINO-MCP.md](ANTONINO-MCP.md): collegamento delle chat e attivazione.
- [ANTONINO-PROPOSTA-ISTRUZIONI.md](ANTONINO-PROPOSTA-ISTRUZIONI.md): modifiche proposte alle Skill, da approvare.

## Aggiornamento del connettore in claude.ai
claude.ai conserva in memoria l'elenco degli strumenti del connettore. Dopo l'installazione di una nuova versione, gli strumenti nuovi (per esempio `verifica_ricetta` ed `elenca_foto_drive` della v8) compaiono solo dopo che il connettore è stato aggiornato:
1. Apri Impostazioni → Connettori.
2. Scollega e ricollega «Antonino - Ricettario», oppure apri una nuova conversazione.
