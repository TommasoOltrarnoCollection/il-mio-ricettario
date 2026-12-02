# Fotografie approvate · candidato isolato

Fonte: cartella Drive «Il mio ricettario / Foto». Al 2 dicembre 2026 sono presenti 25 PNG: 23 fotografie con approvazione esplicita e abbinate alle 27 ricette; Limoncello è approvato ma fuori catalogo; la guancia/sorra resta in revisione secondo il fascicolo. Il conteggio storico «24 del catalogo» include il file della guancia/sorra presente in cartella, ma la sua presenza non ne costituisce approvazione. Il PNG approvato rimane su Drive; nel repository ci sono solo derivati WebP a 480 px e massimo 1600 px, qualità 78/82, con metadati rimossi. I nomi incorporano i primi otto caratteri dello SHA-256 del PNG. Il file originale più grande, Schiacciata 24h, misura 4096 × 3072 px; gli altri misurano 766–1448 px di larghezza.

| Ricetta | ID file Drive | SHA-256 PNG (prefisso) |
| --- | --- | --- |
| Carbonara | 1OWqbj7wCc6Y87FXKWQhZ3Bz80wiwE6Iq | b85a2ca2 |
| Torta di mele cremosa | 1RWSX3Q-s7xooQMdLvdd1M3BR0wY1MeJO | 41420ef4 |
| Schiacciata croccante 24h | 1AjB4swP5ganV-mpuKRSO2pIA3xvy9DGV | a3d48b0e |
| Arista alle prugne e Porto | 1ArvRd7yG2jrC8okmAGCMV7m6FIbRql2F | 3ed0cd70 |
| Minestra di ceci e castagne | 1CL6KRYho6CVum12v0qxGljFp12il35Ku | bd12800f |
| Roast-beef alle erbe | 1V68278Le460D_1McnJ2-NMop3PPy7GOW | 0525060a |
| Finocchi arrosto | 1UXNt2HWXQCW2xQmjV4Qb5zAMhZGur0wt | 01faa7a5 |
| Pappardelle al ragù d’anatra | 1Lb8vG4h3zKHNNmdFa1yK_4jIk44c-lPJ | 7f04d780 |
| Cheesecake | 1bRcEoCwzLF8f-VnT0Tk4tIR6ELSQg5bS | fa5e6fa3 |
| Muesli croccante | 1r2Ys0dI4kv6EwBJf6HJJZ442KeGAEcsb | afb8c5d4 |
| Rosticciana alla toscana | 1Q8XHfWOvTG3AnvNN_0aOEHZD75bEdzMe | e12babcc |
| Spezzatino di pollo al lime | 14HTD4dHEvWdKObIfhq7RLJgttVrSQm9F | c923c91a |
| Focaccine Esselunga | 1c7cZg_7Ril9bExfdronxp0KxGEpz806x | fe278ea9 |
| Stinco alla birra scura | 1nDtJZyOa3jjra7NS6_yKNZWDmBHCy7Gf | 7f09498c |
| Mezzi paccheri alla crema di arrosto al latte | 1wplxYVk7GnlOQXA2wnQnf27QFVFJEhNR | 3e7e9442 |
| Minestra di farro, borlotti e cavolo nero | 1FjSpYodlg1Dxyl9vK99yWnSHOTvErUP9 | 0268b0b2 |
| Bun di patate per Hamburger | 1Rbpnl1yUFpezBw2GGp_RkK8oNLMkjvoA | 1d36b196 |
| Paccheri cremosi con gorgonzola, speck e noci | 1V5fD-EZO8hld_q5MJCJjVsxG00QOS4jT | 9cda6e54 |
| Zuppa rustica d'orzo, porri, patate, verza e pancetta | 1sQRr-dOlJ_BO-VrTH78sO2zkBgB1SG0b | e736eb93 |
| Sovracosce alla Leffe Brune | 1mFmn4_ISg0bbaU-MHzGarcyx3NBv5WgR | 4b875df7 |
| Arrosto di vitello al latte | 1PdMi_qhCbxg07aMiosn2mVRLgYypyc3w | fd8a8b17 |
| Rosticciana a bassa temperatura | 1Z4N4PlAZwoL6vTeAobLgjt6RWXtWJXbB | 550dd8b1 |
| Schiacciata metodo rapido 3h30 | 1KRHv7ASmZmbJm6MZtC6mJwqfxMUUL1Lx | 78b03ed1 |

«Limoncello.png» non corrisponde a una delle 27 ricette pubblicate e non è incluso. La foto della guancia/sorra brasata è ancora in revisione nella roadmap fotografica e non viene importata, anche se compare nella cartella. I mezzi paccheri sono il ritaglio autentico approvato e la minestra di farro la nuova versione approvata, entrambi registrati nel fascicolo. Le immagini dimostrative restano escluse dalla build Pages. Quando Tommaso approva una nuova fotografia, verificare file e ricetta, generare derivati da quel file, aggiungere il manifest `src/data/approved-photos.json`, ripetere build e collaudo responsive. Non importare file ancora in revisione. La copia offline dei derivati richiede un'azione esplicita, è eliminabile e usa URL versionati per evitare di servire immagini superate.

Questi asset non sono ancora pubblicati: sono soltanto nel ramo candidato. Nessuna fotografia è stata caricata nel bucket Supabase.

## Inventario del 2 dicembre 2026

Le sette nuove foto sono state lette direttamente dagli originali Drive, identificate per ID, firmate SHA-256 e convertite in 14 WebP tramite `tools/integrate_approved_photos.py`. Il manifesto contiene 23 coppie e il gate Pages confronta lo SHA-256 di ciascun derivato nel pacchetto. Il CSS Brace applica la dissolvenza nella pagina ricetta, il componente `Photo` imposta il `srcset` a 480 px e alla larghezza massima del derivato, e la cache facoltativa usa URL versionati. Il PNG della guancia/sorra non è importato: il fascicolo registra il rifiuto della versione con contorno di purè; una diversa approvazione specifica deve precedere l'integrazione.

Se si sostituisce una foto già approvata, verificare la nuova approvazione, rigenerare il manifest e rimuovere soltanto i due derivati obsoleti della stessa ricetta dal ramo: il gate Pages rifiuta file non più presenti nel manifest. Il download facoltativo delle 46 immagini è limitato a quattro richieste contemporanee e a una sincronizzazione attiva per pagina; una singola immagine non disponibile non impedisce la copia offline del catalogo. Provare la disponibilità delle foto desiderate sul dispositivo durante il collaudo.
