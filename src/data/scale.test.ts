import { describe, expect, it } from 'vitest'
import { demoRecipes } from './demo'
import { type Recipe } from './model'
import { scaleIngredientLine, scaleMethodText, scaleSourceNotes } from './scale'

const cake: Recipe = {...demoRecipes[2], servings:8, moldDiameterCm:22}

describe('derived quantities preserve source text', () => {
  it('scales the apple row, qualified weights and ranges in both languages', () => {
    expect(scaleIngredientLine('Mele Golden o Renette – 900 g (peso intero)',8,10,'it')).toBe('Mele Golden o Renette – 1125 g (peso intero)')
    expect(scaleIngredientLine('Golden apples – 900 g (whole weight)',8,10,'en')).toBe('Golden apples – 1,125 g (whole weight)')
    expect(scaleIngredientLine('Castagne – 400 g (circa 250 g pulite)',4,8,'it')).toBe('Castagne – 800 g (circa 500 g pulite)')
    expect(scaleIngredientLine('Anatra – 700–800 g',3,6,'it')).toBe('Anatra – 1400–1600 g')
    expect(scaleIngredientLine('Scalogno – 1 grande (50 g)',3,6,'it')).toBe('Scalogni – 2 grandi (100 g)')
    expect(scaleIngredientLine('Carota – 1 piccola (60 g)',3,6,'it')).toBe('Carote – 2 piccole (120 g)')
    expect(scaleIngredientLine('Bay leaves – 2',3,6,'en')).toBe('Bay leaves – 4')
    expect(scaleIngredientLine('Lemon zest – zest of 1 lemon',8,16,'en')).toBe('Lemon zest – zest of 2 lemons')
    expect(scaleIngredientLine('Fiori – 0,001 g',8,12,'it')).toBe('Fiori – 0,0015 g')
    expect(scaleIngredientLine('Farina 00 – 5 g, facoltativa',3,6,'it')).toBe('Farina 00 – 10 g, facoltativa')
    expect(scaleIngredientLine('Aglio – 1 piccolo spicchio', 2, 4, 'it')).toBe('Aglio – 2 piccoli spicchi')
    expect(scaleIngredientLine('Farina 00 – 1 cucchiaino raso (3 g circa)', 2, 4, 'it')).toBe('Farina 00 – 2 cucchiaini rasi (6 g circa)')
    expect(scaleIngredientLine('Mele – 900 g',8,8,'it')).toBe('Mele – 900 g')
  })
  it('updates measured method amounts and the pan in IT/EN but leaves times, heat and per-piece weights', () => {
    const itSource = 'Imburrare uno stampo a cerniera da 22 cm di diametro. Unire 50 g di zucchero; cuocere 60–70 minuti a 180 °C.'
    const enSource = 'Line a 22 cm diameter springform pan. Add 50 g sugar; bake 60–70 minutes at 180 °C.'
    const target = 8 * (44 / 22) ** 2
    expect(scaleMethodText(itSource,cake,target,'it',44)).toBe('Imburrare uno stampo a cerniera da 44 cm di diametro. Unire 200 g di zucchero; cuocere 60–70 minuti a 180 °C.')
    expect(scaleMethodText(enSource,cake,target,'en',44)).toBe('Line a 44 cm diameter springform pan. Add 200 g sugar; bake 60–70 minutes at 180 °C.')
    expect(scaleMethodText('Dividere l’impasto in pezzi da 120 g (peso crudo). Aggiungere 15 g di burro.',cake,16,'it')).toBe('Dividere l’impasto in pezzi da 120 g (peso crudo). Aggiungere 30 g di burro.')
    expect(scaleMethodText(itSource,cake,8,'it',22)).toBe(itSource)
    expect(cake.steps[0].text.it).toBe(demoRecipes[2].steps[0].text.it)
  })
  it('leaves genuinely unknown yields unchanged', () => {
    expect(scaleMethodText('Usa 20 g di farina.', {...cake, servings:null}, null, 'it')).toBe('Usa 20 g di farina.')
    expect(scaleIngredientLine('Farina – 20 g', null, 2, 'it')).toBe('Farina – 20 g')
  })
  it('updates alternative ingredients and information tables without changing heat or time', () => {
    const source = '## INFORMAZIONI\n|Porzioni|8|\n|Stampo|22 cm|\n|Tempo cottura|60–70 min|\nSostituire 30 g di noci con 30 g di noci pecan. Cuocere a 180 °C.'
    const en = '## INFORMATION\n| Servings | 8 |\n| Cake pan | 22 cm |\n| Cooking time | 60–70 min |\nReplace 30 g walnuts with 30 g pecans. Bake at 180 °C.'
    const target = 8 * (44 / 22) ** 2
    expect(scaleSourceNotes(source,cake,target,'it',44)).toBe('## INFORMAZIONI\n|Porzioni|circa 32|\n|Stampo|44 cm|\n|Tempo cottura|60–70 min|\nSostituire 120 g di noci con 120 g di noci pecan. Cuocere a 180 °C.')
    expect(scaleSourceNotes(en,cake,target,'en',44)).toBe('## INFORMATION\n| Servings | about 32 |\n| Cake pan | 44 cm |\n| Cooking time | 60–70 min |\nReplace 120 g walnuts with 120 g pecans. Bake at 180 °C.')
    const muesli = {...cake, servings:10, moldDiameterCm:undefined}
    expect(scaleSourceNotes('|Quantity|500 g|\n|Servings|10 of 50 g each|\n|Cooking time|15–20 min|',muesli,20,'en'))
      .toBe('|Quantity|1,000 g|\n|Servings|20 of 50 g each|\n|Cooking time|15–20 min|')
    expect(cake.notes.it).toBe(demoRecipes[2].notes.it)
  })
})
