// Usage: node scripts/qa/audit-recipes.mjs recipes.json [report.md]
// Read-only audit: runs checkRecipe over a JSON array of PostgREST recipe rows.
// Needs Node >= 22.18 (type stripping) or `--experimental-strip-types` on older 22.x.
import { readFileSync, writeFileSync } from 'node:fs'
import { checkRecipe } from '../../src/data/recipeCheck.ts'

const [input, output] = process.argv.slice(2)
if (!input) {
  console.error('Uso: node scripts/qa/audit-recipes.mjs <recipes.json> [rapporto.md]')
  process.exit(2)
}
const parsed = JSON.parse(readFileSync(input, 'utf8'))
const recipes = Array.isArray(parsed) ? parsed : [parsed]
const results = recipes.map(row => ({ slug: row?.slug ?? '(senza slug)', findings: checkRecipe(row) }))
const count = level => results.reduce((n, r) => n + r.findings.filter(f => f.livello === level).length, 0)
const withErrors = results.filter(r => r.findings.some(f => f.livello === 'errore'))

const lines = [
  '# Rapporto di coerenza delle ricette', '',
  `- Ricette controllate: ${results.length}`,
  `- Ricette con almeno un errore: ${withErrors.length}`,
  `- Ricette senza alcun rilievo: ${results.filter(r => !r.findings.length).length}`,
  `- Errori: ${count('errore')}`, `- Avvisi: ${count('avviso')}`, '',
]
const byField = new Map()
for (const { findings } of results) for (const f of findings) {
  const key = `${f.livello} ${f.campo.replace(/\.\d+/g, '.N')}`
  byField.set(key, (byField.get(key) ?? 0) + 1)
}
lines.push('## Riepilogo per tipo di controllo', '', '| Livello e campo | N |', '|---|---|')
for (const [key, n] of [...byField].sort((a, b) => b[1] - a[1])) lines.push(`| ${key} | ${n} |`)
lines.push('', '## Dettaglio per ricetta', '')
for (const { slug, findings } of results) {
  if (!findings.length) continue
  lines.push(`### ${slug}`, '')
  for (const f of [...findings].sort((a, b) => a.livello.localeCompare(b.livello)))
    lines.push(`- **${f.livello}** \`${f.campo}\`: ${f.messaggio}`)
  lines.push('')
}
const report = lines.join('\n')
if (output) writeFileSync(output, report + '\n')
else console.log(report)
