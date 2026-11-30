# Brace · design approvato

Il 30 novembre 2026 il proprietario ha approvato **Brace** come design definitivo di Il mio ricettario. Il riferimento locale F1 è la revisione `d741cf0`. La copertina della schiacciata, il carattere condensato e l’ingresso diretto al primo passo sono le scelte da preservare nelle revisioni del frontend.

| Elemento | Decisione |
| --- | --- |
| Colori | Fondo carbone `#181719`, superficie `#232123`, testo avorio `#faf3e8`, testo secondario `#c9bcad`, azione rame `#ffab81` con testo `#201914`. |
| Tipografia | Barlow Condensed per copertina e titoli. Carattere di sistema per navigazione, lettura e comandi. Il font è incluso nel pacchetto. |
| Copertina | Fotografia a tutta larghezza, ombra sulla zona del titolo, categoria e tempi, azione primaria per cucinare e collegamento alla scheda. |
| Scheda e cucina | Ingredienti e metodo affiancati quando c’è spazio. Un solo passo in evidenza in cucina, con avanzamento, checklist condivisa e timer persistenti. |
| Navigazione | Sul telefono i comandi principali sono raggiungibili nella barra inferiore. Su desktop stanno nell’intestazione. Limiti di larghezza adattivi, spazi per le safe area e focus visibile. |
| Interazione | Aree tattili principali da 44 px, stato di pressione, riduzione del movimento secondo le impostazioni del browser. IT/EN condividono percorsi e identificatori. |

Impeccable ha guidato gerarchia e stati dell’interfaccia, Design Taste Frontend la fedeltà delle composizioni responsive, Emil Design Engineering il feedback dei controlli e il movimento ridotto. Fotografie dimostrative reali e caratteri sono accompagnati dai crediti nel piè di pagina. Per le fotografie del catalogo tecnico, la scheda indica la provenienza registrata dal modello dati.

## Revisione del candidato F3

Tre schermate della build locale mostrano la copertina su desktop, le categorie su iPad e l’archivio in inglese su iPhone. La seconda e la terza cattura usano WebKit emulato.

![Copertina con schiacciata al rosmarino, indice delle categorie e archivio inglese con filtri e prima ricetta](evidence/brace-viewport.webp)

| Prima (Before) | Dopo (After) | Verifica |
| --- | --- | --- |
| A 320 px i filtri occupavano 313 px in italiano. La prima ricetta iniziava a 622 px dal bordo superiore. | Sul telefono categoria e ordinamento usano due selettori nativi. La prima ricetta inizia a 413 px in entrambe le lingue. | Su iPhone a 390 px la prima scheda inizia a 414 px. Entrambi i controlli hanno un’altezza misurata di 44 px su WebKit. Il tablet e il desktop conservano i filtri a pulsante. |
| Le due foto in miniatura del menu usavano i file a piena risoluzione. La copertina e le due miniature richiedevano 760.009 byte. | La copertina usa la stessa foto ricodificata in WebP. Il menu carica immagini larghe 240 px. Le tre risorse pesano 182.550 byte. | Su Chrome, viewport di 390 px, tre caricamenti a cache vuota hanno dato una mediana LCP di 1,92 s contro 4,12 s iniziali. Simulazione su loopback con risposte compresse, latenza di 80 ms, 2 Mbit/s e CPU rallentata di quattro volte. |
| A 320 px con testo al 200% la testata spingeva il selettore lingua oltre il margine. | Marchio e voci di navigazione vanno a capo e i selettori dell’archivio possono disporsi su due righe. | Otto schermate in ciascuna lingua, larghezza di pagina pari al viewport in tutte e sedici le verifiche con testo ingrandito. |

Il confronto geometrico con il prototipo Brace su viewport da 320, 390, 820 e 1440 px ha misurato uno scarto di 0 px su posizione e altezza della copertina, posizione e larghezza del titolo italiano e inizio di «In carta», arrotondando al pixel CSS. Su questi quattro viewport, otto schermate in italiano e inglese hanno superato la verifica dei margini orizzontali. La prova da tastiera dell’archivio e dei preferiti e il caso del link a una categoria assente si trovano in [catalog.spec.ts](../e2e/catalog.spec.ts).
