import hashlib
import json
import os
import subprocess
import sys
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
        for value in ("2-3", "2–3", "2 — 3", "2 o 3 persone", "2 circa", "0", ""):
            with self.subTest(value=value):
                self.source.write_text(FIXTURE.replace("|Porzioni|4|", f"|Porzioni|{value}|"))
                recipe = parse_recipe(self.entry)
                self.assertIsNone(recipe["base_yield"])
                self.assertEqual(recipe["metadata"]["portions_raw"], value)
                self.assertFalse(recipe["ingredients"][0]["scalable"])
                self.assertEqual(recipe["ingredients"][0]["quantity"], "150")

    def test_measured_yield_keeps_count_and_dimensions(self):
        for portions, number, unit in (("4 teglie 10x20", "4", "teglie 10x20"),
                                      ("8 da 75 g", "8", "da 75 g")):
            self.source.write_text(FIXTURE.replace("|Porzioni|4|", f"|Porzioni|{portions}|"))
            recipe = parse_recipe(self.entry)
            self.assertEqual((recipe["base_yield"], recipe["yield_unit"]), (number, unit))

    def test_ingredient_section_prose_stays_in_source_not_scaling(self):
        source = FIXTURE.replace("## PREPARAZIONE", "You may replace 30 g of nuts with 30 g of pecans.\n## PREPARAZIONE")
        self.source.write_text(source, encoding="utf-8")
        recipe = parse_recipe(self.entry)
        self.assertEqual(len(recipe["ingredients"]), 2)
        self.assertIn("30 g of pecans", recipe["original_markdown"])
        self.assertIn("30 g of pecans", "".join(p["raw"] for p in recipe["it"]["sections"]))

    def test_translation_rejects_lost_prose_or_swapped_nutrition_columns(self):
        english = FIXTURE.replace("INGREDIENTI", "INGREDIENTS")
        entry = {"title": "Tomatoes", "reviewed": True,
                 "ingredients": [{"text": "Pomodori – 150 g", "group": "Per la salsa"},
                                 {"text": "Sale – q.b.", "group": "Per la salsa"}]}
        for broken in (english.replace("Tagliare i pomodori.", ""),
                       english.replace("|100|300|", "|300|100|")):
            item = parse_recipe(self.entry, {"opaque-source-id": dict(entry, markdown=broken)})
            self.assertFalse(item["_can_publish"])

    def test_publication_gate_blocks_unresolved_links_and_duplicates(self):
        translation = {"opaque-source-id": {"title": "Tomatoes", "reviewed": True,
                       "markdown": FIXTURE.replace("INGREDIENTI", "INGREDIENTS"),
                       "ingredients": [{"text": "Pomodori – 150 g", "group": "Per la salsa"},
                                       {"text": "Sale – q.b.", "group": "Per la salsa"}]}}
        recipes, report = build([self.entry], translation)
        self.assertEqual(report["ready_for_publication"], 0)
        self.assertFalse(recipes[0]["_can_publish"])
        duplicate = dict(self.entry, title="Pane", source_key="second")
        translation["second"] = translation["opaque-source-id"]
        _, report = build([self.entry, duplicate], translation)
        self.assertEqual(report["ready_for_publication"], 0)
        self.assertTrue({"duplicate_source_sha256", "duplicate_english_title"} <=
                        {issue["kind"] for issue in report["anomalies"]})

    def test_qualified_amount_preserves_entire_line_without_scaling(self):
        for quantity in ("150 g circa", "150 g + 10 g", "1 o 2 pezzi"):
            self.source.write_text(FIXTURE.replace("150 g", quantity), encoding="utf-8")
            ingredient = parse_recipe(self.entry)["ingredients"][0]
            self.assertEqual(ingredient["text_it"], "Pomodori – " + quantity)
            self.assertFalse(ingredient["scalable"])

    def test_private_export_outside_cwd_and_crlf_hash(self):
        script = Path(__file__).resolve().parents[1] / "tools/recipe_import.py"
        root = Path(self.tmp.name)
        checkout = root / "synthetic-checkout"
        (checkout / ".git").mkdir(parents=True)
        raw = FIXTURE.replace("\n", "\r\n").encode()
        self.source.write_bytes(raw)
        manifest = root / "manifest.json"
        manifest.write_text(json.dumps([self.entry]))
        command = [sys.executable, str(script), str(manifest)]
        blocked = subprocess.run([*command, str(checkout / "private")], cwd=root,
                                 capture_output=True)
        self.assertNotEqual(blocked.returncode, 0)
        self.assertFalse((checkout / "private").exists())
        output = root / "converted"
        subprocess.run([*command, str(output)], cwd=root, check=True, capture_output=True)
        result = json.loads((output / "converted.json").read_text())[0]
        self.assertEqual(result["source_sha256"], hashlib.sha256(raw).hexdigest())
        self.assertEqual(result["original_markdown"].encode(), raw)
        self.assertEqual(os.stat(output / "converted.json").st_mode & 0o777, 0o600)


if __name__ == "__main__":
    unittest.main()
