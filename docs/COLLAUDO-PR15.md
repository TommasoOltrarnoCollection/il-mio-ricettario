# Collaudo PR #15 · Il mio ricettario

Stato 2 dicembre 2026: candidato in bozza, **non pubblicato**. Compilare questa scheda soltanto sul candidato identificato dal commit della PR e dal digest del service worker effettivamente servito. La beta attuale è un'altra versione; provarla non chiude questo collaudo.

## Preparazione

1. Verificare che entrambe le CI siano verdi sul commit finale, che la PR resti draft e che la revisione indipendente non abbia blocchi. Annotare commit, build, URL di collaudo, digest SHA-256 di `/sw.js`, data e dispositivo. Per una build Pages usare la vera chiave **pubblicabile** del progetto dedicato; il digest della build locale con chiave sintetica è soltanto una prova tecnica.
2. Aprire il candidato in un profilo pulito e in un profilo che abbia già usato la beta. Non usare dati di produzione o condividere credenziali nell'esito. Il primo profilo controlla assenza di dati pregressi; il secondo controlla sostituzione delle cache dopo chiusura e riapertura completa della PWA.
3. Tenere separati i gate: login editoriale, backup del remoto e prova di ripristino non sono soddisfatti dalla visita pubblica del sito.

## iPhone · Safari e PWA dalla Home

- Aprire archivio e una ricetta in italiano e inglese; verificare barre, area sicura, ricerca per ingrediente e nome, filtri, preferiti, condivisione e VoiceOver su titoli, quantità e pulsanti.
- Carbonara: a tre porzioni controllare 150 g di uova e 25,5 g di tuorli, con conteggi interi indicativi. Torta di mele: cambiando da 22 cm verificare che anche i 900 g di mele si ridimensionino. Cheesecake: 28→29 cm, dosi e stima delle persone aumentano; tempi di cottura restano indicativi e invariati.
- Aprire una delle sette foto nuove, controllare resa, dissolvenza, `srcset` a 480 px e piena risoluzione e alt IT/EN. Nessuna foto della guancia/sorra o Limoncello deve apparire nel catalogo.
- Attivare «Rendi disponibile offline» con rete attiva, aspettare il completamento del catalogo, poi togliere la rete e riaprire dalla Home. Controllare almeno una nuova foto già scaricata. Una singola foto non scaricabile non invalida il catalogo offline: registrarla come anomalia. Revocare la copia e verificare che il catalogo offline non sia più disponibile.
- Provare modalità cucina, spunte, timer e schermo acceso; chiudere e riaprire la PWA. Verificare aggiornamento di una vecchia installazione dopo ritorno online.

## iPad · Safari e PWA

- Ripetere archivio, ricetta, ricerca, condivisione e modalità cucina in verticale e orizzontale, anche con testo ingrandito e VoiceOver.
- Verificare i selettori di porzioni/diametro, la resa delle foto responsive e la consultazione offline dopo riapertura. Controllare che la scelta offline sia revocabile e che «Cancella i dati locali» rimuova preferiti, timer, spunte e copia del catalogo.

## Desktop · browser pulito e browser già usato

- Aprire URL diretti di una ricetta in IT/EN, cercare, filtrare, usare tastiera e focus visibile; controllare console, link, foto e informativa. Ripetere su un browser con cache precedente e dopo ricarica completa.
- Verificare che HTTP porti a HTTPS, che `/sw.js` corrisponda al digest della build del candidato, che il pacchetto non contenga demo né segreti e che il catalogo presenti esattamente 27 ricette pubblicate con testo EN revisionato.
- In profilo pulito registrare **nomi e domini** dei cookie, non valori o token; controllare richieste a terzi, localStorage, Cache Storage, service worker e banner. Confermare che nessun cookie del dominio padre sia trasmesso al sottodominio. Ripetere dopo scelta offline, revoca e cancellazione. Il codice non include analytics o pubblicità; verificare sul dominio effettivo.

## Accesso editoriale e recupero

- L'invito Auth a `info@oltrarnocollection.it` deve essere accettato tramite il canale sicuro; verificare `confirmed_at` e `last_sign_in_at`. Usare poi un token di sessione breve soltanto nell'ambiente privato per creare una **bozza di prova chiaramente identificata** con `save_recipe`, rileggere ID/revisione, controllare che anon non possa mutarla, e pubblicare soltanto con la separata autorizzazione prevista. Non creare dati fittizi pubblici per il collaudo. Non concedere ad Antonino permessi diversi da quelli autorizzati.
- Con accesso sicuro alle credenziali di progetto, congelare le scritture, eseguire `tools/backup_bundle.sh` fuori Git, verificare digest e apertura, ripristinare in stack isolato PostgreSQL 17 con `tools/restore_local.sh`, confrontare Auth, 27 fonti e ricette, grant/RLS e Storage. Conservare il cifrato e la passphrase separatamente; non allegarli alla PR o ai log CI. La prova locale precedente non sostituisce questa prova sul remoto.

## Esito

Registrare per ciascun dispositivo modello, sistema/browser, commit, URL, digest, pass/fail, screenshot privati se utili e difetti riproducibili. Chiudere il gate soltanto se i tre dispositivi, l'identità editoriale, il backup/ripristino e la verifica privacy sono completati. Il merge e il deploy definitivo richiedono l'autorizzazione separata di Tommaso.
