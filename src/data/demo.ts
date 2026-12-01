import { categories, pair, type Ingredient, type IngredientGroup, type Recipe, type Step } from './model'

const asset = (name: string) => import.meta.env.BASE_URL + 'assets/' + name
function category(id: string) {
  const found = categories.find(item => item.id === id)
  if (!found) throw new Error('Unknown sample category')
  return found
}
function ingredient(amount: number, unit: string, it: string, en: string): Ingredient {
  return {id: it, amount, unit: pair(unit, unit), name: pair(it, en), scalable: true}
}
const group = (it: string, en: string, items: Ingredient[]): IngredientGroup => ({ title: pair(it, en), items })
const step = (it: string, en: string, textIt: string, textEn: string, timer: number): Step =>
  ({ title: pair(it, en), text: pair(textIt, textEn), timer })
const photograph = pair('Fotografia reale illustrativa', 'Illustrative photograph')

const samples = [
    {
      id: 'pasta', title: pair('Tagliatelle al ragù', 'Tagliatelle with ragù'), category: category('primi'),
      description: pair('Il ragù sobbolle piano, finché il pomodoro si stringe intorno alla carne. La sfoglia all’uovo raccoglie il sugo nelle sue pieghe.', 'The ragù simmers until the tomato clings to the meat. Ribbons of egg pasta catch the sauce in their folds.'),
      image: asset('pasta.webp'), thumbnail: asset('pasta-thumb.webp'), imageCredit: photograph, minutes: 150, servings: 4, level: pair('Media', 'Moderate'), nutrition: null,
      ingredients: [
        group('Per il ragù', 'For the ragù', [ingredient(400, 'g', 'Carne macinata', 'Minced beef'), ingredient(300, 'g', 'Passata di pomodoro', 'Tomato passata'), ingredient(1, '', 'Cipolla', 'Onion'), ingredient(20, 'g', 'Olio extravergine di oliva', 'Extra virgin olive oil')]),
        group('Per la pasta', 'For the pasta', [ingredient(320, 'g', 'Tagliatelle all’uovo', 'Egg tagliatelle')]),
      ],
      steps: [
        step('Il soffritto', 'Soften the onion', 'Trita la cipolla. Scalda l’olio in una casseruola e fai appassire la cipolla a fuoco dolce, finché diventa trasparente.', 'Finely chop the onion. Warm the oil in a heavy pan and soften the onion over low heat until translucent.', 300),
        step('La cottura lenta', 'Simmer the ragù', 'Unisci la carne e rosolala, separandola con un cucchiaio. Aggiungi la passata e cuoci a fuoco basso per circa due ore. Mescola ogni tanto, aggiungendo poca acqua se il sugo si asciuga.', 'Add the beef and brown it, breaking it up with a spoon. Stir in the passata and simmer gently for about two hours. Stir occasionally and add a splash of water if needed.', 7200),
        step('La mantecatura', 'Toss and serve', 'Cuoci le tagliatelle in acqua salata seguendo il tempo sulla confezione. Scolale al dente, conserva poca acqua di cottura e saltale con il ragù.', 'Cook the tagliatelle in salted water according to the packet. Drain al dente, reserving a little cooking water, and toss with the ragù.', 0),
      ], related: ['dessert', 'bread'],
    },
    {
      id: 'bread', title: pair('Schiacciata al rosmarino', 'Rosemary focaccia'), category: category('pane-schiacciata'),
      description: pair('Olio nelle fossette, aghi di rosmarino e una crosta che crepita appena. Da spezzare con le mani quando è ancora tiepida.', 'Olive oil pools in the dimples beneath needles of rosemary and a crackling crust. Tear into it while it’s still warm.'),
      image: asset('bread.webp'), thumbnail: asset('bread-thumb.webp'), imageCredit: photograph, minutes: 180, servings: 4, level: pair('Media', 'Moderate'), nutrition: null,
      ingredients: [
        group('Per l’impasto', 'For the dough', [ingredient(500, 'g', 'Farina di grano tenero', 'Wheat flour'), ingredient(350, 'ml', 'Acqua', 'Water'), ingredient(3, 'g', 'Lievito secco', 'Dry yeast'), ingredient(10, 'g', 'Sale', 'Salt')]),
        group('Per la superficie', 'For the top', [ingredient(30, 'g', 'Olio extravergine di oliva', 'Extra virgin olive oil'), ingredient(4, 'g', 'Rosmarino fresco', 'Fresh rosemary')]),
      ],
      steps: [
        step('L’impasto', 'Mix the dough', 'Mescola farina, acqua e lievito. Incorpora il sale e lavora fino a ottenere un impasto omogeneo. Copri e lascia lievitare fino al raddoppio, indicativamente due ore.', 'Mix the flour, water and yeast. Work in the salt until the dough is smooth. Cover and leave until doubled, about two hours.', 7200),
        step('Le fossette', 'Dimple the dough', 'Stendi l’impasto in una teglia oliata. Lascialo riposare per 25 minuti. Affonda i polpastrelli, distribuisci l’olio rimasto e gli aghi di rosmarino.', 'Stretch the dough into an oiled baking tin and rest for 25 minutes. Press dimples into the surface, then scatter with rosemary and drizzle with the remaining oil.', 1500),
        step('Il forno', 'Bake until golden', 'Cuoci in forno preriscaldato a 220 °C per circa 25 minuti, fino a doratura. Trasferisci la schiacciata su una griglia prima di tagliarla.', 'Bake in a preheated oven at 220 °C for about 25 minutes until golden. Transfer to a rack before slicing.', 1500),
      ], related: ['pasta'],
    },
    {
      id: 'dessert', title: pair('Tiramisù', 'Tiramisu'), category: category('dessert'),
      description: pair('Il cacao amaro apre il cucchiaio. Sotto, crema al mascarpone e savoiardi appena passati nel caffè freddo.', 'The first spoonful cuts through bitter cocoa into soft mascarpone and sponge fingers dipped in cold coffee.'),
      image: asset('dessert.webp'), thumbnail: asset('dessert-thumb.webp'), imageCredit: photograph, minutes: 150, servings: 4, level: pair('Facile', 'Easy'), nutrition: null,
      ingredients: [
        group('Per la crema', 'For the cream', [ingredient(250, 'g', 'Mascarpone', 'Mascarpone'), ingredient(150, 'ml', 'Panna fresca', 'Double cream'), ingredient(35, 'g', 'Zucchero', 'Sugar')]),
        group('Per gli strati', 'For the layers', [ingredient(200, 'g', 'Savoiardi', 'Sponge fingers'), ingredient(150, 'ml', 'Caffè freddo', 'Cold coffee'), ingredient(8, 'g', 'Cacao amaro', 'Unsweetened cocoa')]),
      ],
      steps: [
        step('La crema', 'Whisk the cream', 'Lavora il mascarpone con lo zucchero. Monta la panna fredda e incorporala con una spatola, con movimenti dal basso verso l’alto.', 'Beat the mascarpone with the sugar. Whip the cold cream and fold it in gently with a spatula.', 0),
        step('Gli strati', 'Build the layers', 'Immergi brevemente i savoiardi nel caffè. Alternali con la crema in una pirofila, terminando con uno strato di mascarpone.', 'Dip the sponge fingers briefly in coffee. Alternate them with the cream in a dish, finishing with mascarpone.', 0),
        step('Il riposo', 'Chill and finish', 'Copri e lascia riposare in frigorifero per almeno due ore. Setaccia il cacao in superficie poco prima di servire.', 'Cover and refrigerate for at least two hours. Sift the cocoa over the top just before serving.', 7200),
      ], related: ['pasta'],
    },
  ] satisfies (Omit<Recipe, 'slug' | 'imageAlt' | 'yieldLabel' | 'notes' | 'revision' | 'related'> & {related: string[]})[]

export const demoRecipes: Recipe[] = samples.map(recipe => ({
  ...recipe, related: recipe.related.map(id => ({id, sourceTitle: ''})), slug: recipe.id, imageAlt: recipe.title, yieldLabel: pair('', ''), notes: pair('', ''), revision: 1,
}))
