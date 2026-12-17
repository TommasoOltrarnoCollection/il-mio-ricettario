# Controllo di coerenza delle ricette pubblicate — 17/12/2026

- Fonte: lettura anonima (chiave pubblica del sito) delle 32 ricette pubblicate, alle 14:45 CET. Nessuna scrittura.
- Strumento: `scripts/qa/audit-recipes.mjs` con le regole di `src/data/recipeCheck.ts` (le stesse di `verifica_ricetta`), commit 87be2d4.
- Prima della correzione di `readNutrition`: 0 errori, 30 avvisi; 28 riguardavano il sito, che non leggeva le righe Pro/Cho e i grammi senza unità.
- Dopo la correzione (risultato sotto): 0 errori, 12 avvisi.

## Foto disponibili nella cartella «Foto approvate Antonino»

| Ricetta senza foto | File in cartella | Primo risultato di `elenca_foto_drive` (cerca = titolo) |
|---|---|---|
| patate-sabbiose | patate-sabbiose.webp | sì |
| filetto-di-maiale-in-crosta-di-pistacchi-con-riduzione-al-marsala | filetto-di-maiale-in-crosta-di-pistacchi.webp | sì |
| vellutata-di-piselli-e-gorgonzola-con-crostini | vellutata-di-piselli-e-gorgonzola-con-crostini.webp | sì |
| roast-beef-marinato-al-canarone-con-fondo-di-cottura | roast-beef-marinato-al-canarone.webp | sì |
| mezze-maniche-crema-broccoli-acciughe-crumble-limone | nessuno | — |

Le quattro ricette sono pubblicate: il collegamento rende la foto subito visibile e richiede l'OK di Tommaso per ogni foto.

---

## Rapporto di coerenza delle ricette

- Ricette controllate: 32
- Ricette con almeno un errore: 0
- Ricette senza alcun rilievo: 24
- Errori: 0
- Avvisi: 12

## Riepilogo per tipo di controllo

| Livello e campo | N |
|---|---|
| avviso foto | 5 |
| avviso nutrizione | 4 |
| avviso porzioni | 2 |
| avviso informazioni | 1 |

## Dettaglio per ricetta

### erbe-miele-rustica

- **avviso** `porzioni`: Resa non indicata (né base_yield, né portions_raw, né tabella Informazioni)
- **avviso** `informazioni`: Tabella Informazioni assente (tempi, porzioni e difficoltà non indicati)
- **avviso** `nutrizione`: Valori nutrizionali stimati assenti

### filetto-di-maiale-in-crosta-di-pistacchi-con-riduzione-al-marsala

- **avviso** `foto`: Pubblicata senza foto (né recipe_photos né foto approvata)

### marinatura-bbq-piccante

- **avviso** `nutrizione`: Valori nutrizionali stimati assenti

### mezze-maniche-crema-broccoli-acciughe-crumble-limone

- **avviso** `foto`: Pubblicata senza foto (né recipe_photos né foto approvata)

### patate-sabbiose

- **avviso** `foto`: Pubblicata senza foto (né recipe_photos né foto approvata)

### roast-beef-marinato-al-canarone-con-fondo-di-cottura

- **avviso** `foto`: Pubblicata senza foto (né recipe_photos né foto approvata)

### rosticciana-a-bassa-temperatura

- **avviso** `porzioni`: base_yield assente (resa «2-3»): le quantità non si possono scalare
- **avviso** `nutrizione`: Tabella nutrizionale italiana senza colonna «x 100 g»: nessun controllo incrociato possibile
- **avviso** `nutrizione`: Tabella nutrizionale inglese senza colonna «per 100 g»: nessun controllo incrociato possibile

### vellutata-di-piselli-e-gorgonzola-con-crostini

- **avviso** `foto`: Pubblicata senza foto (né recipe_photos né foto approvata)

