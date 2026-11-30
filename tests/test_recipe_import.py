import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from tools.recipe_import import build, parse_recipe, sections


FIXTURE = """Short introduction.
## INFORMAZIONI
|Tempo preparazione|20'|
|---|---|
|Porzioni|4|
|Difficoltà|2/5|
## VALORI NUTRIZIONALI
|Valori|x 100 g|x porzione|
|---|---|---|
|Kcal|100|300|
## INGREDIENTI
#### Per la salsa
Pomodori – 150 g
Sale – q.b.
## PREPARAZIONE
###### 1. Tagliare
Tagliare i pomodori.
## CONSIGLI
Servire con [[Pane]].
"""


class ImportTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.source = Path(self.tmp.name) / "recipe.md"
        self.source.write_text(FIXTURE, encoding="utf-8")
        self.entry = {"path": str(self.source), "title": "Pomodori",
                      "category": "Contorni", "source_key": "opaque-source-id"}

    def test_lossless_source_and_scaling(self):
        item = parse_recipe(self.entry)
        self.assertEqual(item["original_markdown"], FIXTURE)
        self.assertEqual(item["source_sha256"], hashlib.sha256(FIXTURE.encode()).hexdigest())
        self.assertEqual(item["base_yield"], "4")
        self.assertEqual(item["difficulty"], 2)
        self.assertEqual(item["metadata"]["nutrition_raw"].count("Kcal"), 1)
        self.assertEqual(item["ingredients"][0]["quantity"], "150")
        self.assertTrue(item["ingredients"][0]["scalable"])
        self.assertFalse(item["ingredients"][1]["scalable"])
        self.assertEqual(item["links"][0]["target_title_it"], "Pane")
        self.assertEqual(item["it"]["sections"][0]["heading"], "INFORMAZIONI")
        self.assertEqual(item["it"]["description"], "Short introduction.")
        self.assertEqual(item["_can_publish"], False)

    def test_duplicate_and_link_reconciliation(self):
        sibling = {"path": str(self.source), "title": "Pane",
                   "category": "Pane e Schiacciata", "source_key": "second-id"}
        recipes, report = build([self.entry, sibling, self.entry])
        self.assertEqual(report["converted"], 2)
        self.assertEqual(recipes[0]["links"][0]["target_source_key"], "second-id")
        self.assertIn("duplicate_source", [a["kind"] for a in report["anomalies"]])
        self.assertNotIn("unresolved_link", [a["kind"] for a in report["anomalies"]])

    def test_translation_requires_complete_review(self):
        english = (FIXTURE.replace("INGREDIENTI", "INGREDIENTS")
                   .replace("Per la salsa", "For the sauce")
                   .replace("Pomodori – 150 g", "Tomatoes — 150 g")
                   .replace("Sale – q.b.", "Salt — to taste")
                   .replace("Tagliare", "Slice"))
        translation = {"opaque-source-id": {
            "title": "Tomatoes", "markdown": english,
            "reviewed": True,
            "ingredients": [{"text": "Tomatoes — 150 g", "group": "For the sauce"},
                            {"text": "Salt — to taste", "group": "For the sauce"}]}}
        item = parse_recipe(self.entry, translation)
        self.assertTrue(item["_can_publish"])
        self.assertEqual(item["en"]["translation_state"], "reviewed")
        self.assertEqual(item["en"]["description"], "Short introduction.")
        translation["opaque-source-id"]["markdown"] = translation["opaque-source-id"]["markdown"].replace("150", "250")
        self.assertFalse(parse_recipe(self.entry, translation)["_can_publish"])
        translation["opaque-source-id"]["markdown"] = english
        translation["opaque-source-id"]["markdown"] = english.replace("[[Pane]]", "[[Bread]]")
        self.assertFalse(parse_recipe(self.entry, translation)["_can_publish"])
        translation["opaque-source-id"]["markdown"] = english
        translation["opaque-source-id"]["ingredients"].pop()
        with self.assertRaisesRegex(ValueError, "ingredient translation count"):
            parse_recipe(self.entry, translation)

    def test_exact_reconstruction_for_odd_headings(self):
        preamble, parts = sections("Before\n## **INGREDIENTI**\nA\n###### 1. X\nB")
        self.assertEqual(preamble + "".join(p["raw"] for p in parts),
                         "Before\n## **INGREDIENTI**\nA\n###### 1. X\nB")

    def test_ambiguous_or_missing_portions_disable_scaling(self):
        for value in ("2-3", "2–3", ""):
            with self.subTest(value=value):
                self.source.write_text(FIXTURE.replace("|Porzioni|4|", f"|Porzioni|{value}|"))
                recipe = parse_recipe(self.entry)
                self.assertIsNone(recipe["base_yield"])
                self.assertEqual(recipe["metadata"]["portions_raw"], value)
                self.assertFalse(recipe["ingredients"][0]["scalable"])
                self.assertEqual(recipe["ingredients"][0]["quantity"], "150")

    def test_ingredient_section_prose_stays_in_source_not_scaling(self):
        source = FIXTURE.replace("## PREPARAZIONE", "You may replace 30 g of nuts with 30 g of pecans.\n## PREPARAZIONE")
        self.source.write_text(source, encoding="utf-8")
        recipe = parse_recipe(self.entry)
        self.assertEqual(len(recipe["ingredients"]), 2)
        self.assertIn("30 g of pecans", recipe["original_markdown"])
        self.assertIn("30 g of pecans", "".join(p["raw"] for p in recipe["it"]["sections"]))


if __name__ == "__main__":
    unittest.main()
