# Audit in sola lettura — 27 ricette pubblicate

Data: 3 dicembre 2026. Fonte: query SELECT sul progetto Supabase del Ricettario. I conteggi mostrano i record archiviati, **non** gli ingredienti effettivamente corretti o collaudati dalla PR. Nessun aggiornamento SQL eseguito.

| Ricetta | Tempo totale nella fonte | Ingredienti | Senza quantità numerica | Misure metriche nel testo |
|---|---|---:|---:|---:|
| Arista di maiale alle prugne, Porto e scalogni | 105–135' | 15 | 4 | 3 |
| Arrosto di vitello al latte con scalogno e timo | 1 h 50'–2 h 20', compreso il riposo | 13 | 4 | 3 |
| Bun di patate per Hamburger | 140' | 10 | 3 | 0 |
| Carbonara | 25' | 7 | 3 | 0 |
| Cheesecake | 90' | 14 | 1 | 0 |
| Erbe & Miele Rustica | Non indicato | 9 | 6 | 0 |
| Finocchi arrosto al limone, aglio e timo | 45' | 7 | 3 | 0 |
| Focaccine Esselunga | 3 h 30' | 10 | 0 | 0 |
| Guancia o sorra di manzo brasata al vino rosso e timo | Circa 3 ore e 30'–4 ore e 30' | 15 | 7 | 5 |
| Marinatura BBQ Piccante | 5' | 5 | 0 | 0 |
| Mezzi paccheri saltati alla crema di arrosto al latte, funghi e timo | 30' | 11 | 4 | 0 |
| Minestra di ceci, castagne e patate con guanciale croccante e crostini dorati | 85' | 13 | 3 | 1 |
| Minestra di farro, borlotti, cavolo nero e guanciale al timo | 2–3 ore, escluso ammollo | 17 | 6 | 4 |
| Muesli fatto in casa croccante | 30' | 10 | 0 | 0 |
| Paccheri cremosi con gorgonzola, speck e noci | 25' | 10 | 3 | 0 |
| Pappardelle al ragù bianco d’anatra, timo e ginepro | 140–170' circa | 15 | 4 | 2 |
| Roast-beef in crosta di erbe aromatiche con burro nocciola al limone | 80–120' | 14 | 7 | 2 |
| Rosticciana a Bassa Temperatura | 280' | 4 | 4 | 1 |
| Rosticciana alla toscana al forno | 170–195' + marinatura | 9 | 1 | 0 |
| Schiacciata ad alta idratazione 75% – metodo rapido 3h30 | 3 h 30' | 8 | 0 | 0 |
| Schiacciata croccante ad alta idratazione 75% – metodo lungo 24h | 21 h | 8 | 0 | 0 |
| Schiacciata croccante ad alta idratazione 75% – metodo poolish 48h | 48 h | 12 | 0 | 0 |
| Sovracosce di pollo alla Leffe Brune, scalogni e timo | 75' | 14 | 4 | 3 |
| Spezzatino di pollo al lime | 40' | 10 | 6 | 2 |
| Stinco di maiale alla birra scura, scalogni e timo | 200–230' circa | 15 | 4 | 3 |
| Torta di mele cremosa al burro e vaniglia con crumble croccante alle noci | 3 h 30'–4 h 30' | 18 | 2 | 1 |
| Zuppa rustica d'orzo, porri, patate, verza e pancetta | 70' | 15 | 4 | 1 |

**Interpretazione:** «senza quantità numerica» include q.b., pezzi, intervalli e quantità approssimative. Non convertire automaticamente un'indicazione qualitativa in grammi. Le misure rimaste nel testo richiedono recupero sicuro o revisione editoriale; le durate assenti vanno chieste all'autore, non stimate. La PR #23 recupera solo quantità metriche bilingui identiche e intervalli metrici non ambigui e visualizza i tempi originali, senza riscrivere il database.

**Gate residui:** CI all'ultimo SHA; confronto dell'interfaccia contro ogni ricetta sul catalogo reale; revisione dei casi non recuperabili; test Bring! e modalità offline; autorizzazione distinta per merge, SQL remoto o deploy.
