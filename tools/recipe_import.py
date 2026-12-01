#!/usr/bin/env python3
"""Convert a PRIVATE local manifest of Obsidian Markdown into reviewable JSON.

No network calls, writes to Supabase, or remote archive mutations. Input/output
must remain outside a public checkout. English text is supplied separately by a
reviewer; absent translations remain drafts and cannot be published.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import tempfile
import re
import unicodedata
from collections import Counter
from pathlib import Path

if __package__:
    from .private_paths import private_path
else:
    from private_paths import private_path

CATEGORIES = {
    "Antipasti": "antipasti",
    "Zuppe e Minestre": "zuppe-minestre",
    "Primi": "primi",
    "Secondi": "secondi",
    "Contorni": "contorni",
    "Pane e Schiacciata": "pane-schiacciata",
    "Marinature": "marinature",
    "Dessert": "dessert",
}
HEADING = re.compile(r"^#{2,6}\s+(.+?)\s*$", re.M)
LINK = re.compile(r"\[\[([^\]|]+)(?:\|[^\]]+)?\]\]")
QUANTITY = re.compile(r"(\d+(?:[,.]\d+)?)\s+([^\W\d_]+)", re.U)
NUMBER = re.compile(r"\d+(?:[,.]\d+)?")
PARTS = re.compile(r"\s+[–—-]\s+")
BAD_LINE = re.compile(r"^\s*(?:[-*]\s+)?(?:\|[-: ]+\|)+\s*$")


def clean_heading(value: str) -> str:
    return re.sub(r"[*_\[\]]", "", value).replace("\u00a0", " ").strip()


def slugify(value: str) -> str:
    normalized = unicodedata.normalize("NFKD", value).casefold()
    normalized = "".join(c for c in normalized if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", "-", normalized).strip("-")


def sections(markdown: str) -> tuple[str, list[dict]]:
    matches = list(HEADING.finditer(markdown))
    result = []
    for index, match in enumerate(matches):
        end = matches[index + 1].start() if index + 1 < len(matches) else len(markdown)
        result.append({
            "heading": clean_heading(match.group(1)),
            "level": len(match.group(0)) - len(match.group(0).lstrip("#")),
            "raw": markdown[match.start():end],
        })
    preamble = markdown[:matches[0].start()] if matches else markdown
    assert preamble + "".join(s["raw"] for s in result) == markdown
    return preamble, result


def section_named(parts: list[dict], name: str) -> str:
    start = next((i for i, part in enumerate(parts)
                  if part["level"] == 2 and name in part["heading"].upper()), None)
    if start is None:
        return ""
    end = next((i for i in range(start + 1, len(parts))
                if parts[i]["level"] <= 2), len(parts))
    return "".join(part["raw"] for part in parts[start:end])


def info(markdown: str) -> dict[str, str]:
    data = {}
    for line in markdown.splitlines():
        if not line.strip().startswith("|") or BAD_LINE.match(line):
            continue
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        if len(cells) >= 2 and cells[0] and cells[1] and cells[0].casefold() not in (
                "informazione", "valori", "nutriente", "macro"):
            data[cells[0]] = cells[1]
    return data


def parse_ingredients(markdown: str) -> list[dict]:
    items = []
    group = ""
    for line in markdown.splitlines()[1:]:
        stripped = line.strip().rstrip()
        if not stripped:
            continue
        if stripped.startswith("#"):
            group = clean_heading(stripped.lstrip("#"))
            continue
        if stripped.startswith("|") or stripped in ("---", "***"):
            continue
        stripped = re.sub(r"^[-*]\s+", "", stripped).strip()
        if not stripped:
            continue
        parts = PARTS.split(stripped, maxsplit=1)
        # Free-form notes inside the ingredients section remain in the lossless
        # Markdown sections, but are not an ingredient or a scaling operand.
        if len(parts) < 2:
            continue
        amount = QUANTITY.fullmatch(parts[1].strip())
        items.append({
            "ordinal": len(items), "group_it": group, "group_en": "",
            "text_it": stripped, "text_en": "",
            "quantity": amount.group(1).replace(",", ".") if amount else None,
            "unit": amount.group(2) if amount else None,
            "scalable": bool(amount),
        })
    return items


def number_inventory(markdown: str) -> Counter:
    """Fidelity check for amounts, times, temperatures and nutrition figures."""
    return Counter(token.replace(",", ".") for token in NUMBER.findall(markdown))


def table_numbers(markdown: str) -> list:
    return [[number_inventory(cell) for cell in line.strip().strip("|").split("|")]
            for line in markdown.splitlines() if line.strip().startswith("|")]


def parse_recipe(entry: dict, translations: dict | None = None) -> dict:
    source = Path(entry["path"])
    raw_bytes = source.read_bytes()
    raw = raw_bytes.decode("utf-8")
    preamble, parts = sections(raw)
    source_key = entry["source_key"]
    translated = (translations or {}).get(source_key) or {}
    ingredients = parse_ingredients(section_named(parts, "INGREDIENTI"))
    info_section = section_named(parts, "INFORMAZIONI")
    details = info(info_section)
    portions = details.get("Porzioni", "")
    yield_match = re.fullmatch(r"\s*(\d+(?:[,.]\d+)?)(?:\s+(.+?))?\s*", portions)
    # A yield may specify a weight or pan dimensions after the count. Only the
    # count is the denominator; preserve its entire unit for display.
    if yield_match:
        unit = yield_match[2] or ""
        ambiguous = (re.match(r"[-–—/±~]|(?:o|a|oppure)\b", unit, re.I) or
                     re.search(r"\b(?:circa|abbondanti|scarse)\b", unit, re.I))
        if float(yield_match[1].replace(",", ".")) <= 0 or ambiguous:
            yield_match = None
    difficulty = re.match(r"^\s*([1-5])\s*/\s*5", details.get("Difficoltà", ""))
    english_ingredients = translated.get("ingredients", [])
    if english_ingredients and len(english_ingredients) != len(ingredients):
        raise ValueError(f"ingredient translation count differs: {source.name}")
    for i, item in enumerate(ingredients):
        if yield_match is None:
            item["scalable"] = False
        if english_ingredients:
            item["text_en"] = english_ingredients[i]["text"]
            item["group_en"] = english_ingredients[i].get("group", "")
    en_complete = bool(
        translated.get("reviewed") is True and translated.get("title")
        and translated.get("markdown") and english_ingredients
        and len(translated["title"].strip()) >= 2 and len(translated["markdown"].strip()) >= 30
        and all(item["text_en"].strip() for item in ingredients)
    )
    number_match = (number_inventory(raw) == number_inventory(translated["markdown"])
                    if translated.get("markdown") else False)
    structure_match = False
    link_match = False
    english_preamble = ""
    if translated.get("markdown"):
        english_preamble, english_parts = sections(translated["markdown"])
        english_lines = parse_ingredients(section_named(english_parts, "INGREDIENTS"))
        # Totals alone would accept swapped quantities or nutrition columns.
        number_match = (number_match and
                        all(number_inventory(it["text_it"]) == number_inventory(it["text_en"])
                            for it in ingredients) and
                        all(number_inventory(it["raw"]) == number_inventory(en["raw"])
                            and table_numbers(it["raw"]) == table_numbers(en["raw"])
                            for it, en in zip(parts, english_parts)))
        structure_match = (bool(preamble.strip()) == bool(english_preamble.strip())
                           and len(parts) == len(english_parts)
                           and [p["level"] for p in parts] == [p["level"] for p in english_parts]
                           and all(not it["raw"].partition("\n")[2].strip() or
                                   en["raw"].partition("\n")[2].strip()
                                   for it, en in zip(parts, english_parts))
                           and len(english_lines) == len(ingredients)
                           and all(a["text_en"] == b["text_it"] and
                                   a["group_en"] == b["group_it"]
                                   for a, b in zip(ingredients, english_lines)))
        link_match = Counter(LINK.findall(raw)) == Counter(LINK.findall(translated["markdown"]))
    if not (number_match and structure_match and link_match):
        en_complete = False
    return {
        "slug": slugify(entry["title"]),
        "category": CATEGORIES[entry["category"]],
        "source_key": source_key,
        "source_sha256": hashlib.sha256(raw_bytes).hexdigest(),
        "original_markdown": raw,
        "base_yield": yield_match.group(1).replace(",", ".") if yield_match else None,
        "yield_unit": (yield_match.group(2) or "porzioni") if yield_match else portions or None,
        "difficulty": int(difficulty.group(1)) if difficulty else None,
        "metadata": {
            "info_raw": info_section,
            "nutrition_raw": section_named(parts, "VALORI NUTRIZIONALI"),
            "portions_raw": portions,
        },
        "it": {
            "title": entry["title"], "description": preamble.strip(),
            "sections": parts,
        },
        "en": ({
            "title": translated["title"],
            "description": translated.get("description") or english_preamble.strip(),
            "markdown": translated["markdown"],
            "translation_state": "reviewed" if en_complete else "pending",
            "sections": sections(translated["markdown"])[1],
        } if translated.get("title") and translated.get("markdown") else None),
        "ingredients": ingredients,
        "links": [{"ordinal": i, "target_title_it": title.strip()}
                  for i, title in enumerate(LINK.findall(raw))],
        "photos": translated.get("photos", []),
        "_translation_numbers_match": number_match,
        "_translation_structure_match": structure_match,
        "_translation_links_match": link_match,
        "_can_publish": en_complete,
    }


def build(manifest: list[dict], translations: dict | None = None) -> tuple[list[dict], dict]:
    recipes, issues = [], []
    keys, slugs = set(), {}
    duplicates = set()
    for entry in manifest:
        key = entry.get("source_key") if isinstance(entry, dict) else None
        if not isinstance(key, str) or not key.strip():
            issues.append({"kind": "conversion_error", "detail": "missing source key"})
            continue
        if key in keys:
            issues.append({"kind": "duplicate_source", "source_key": key})
            duplicates.add(key)
            continue
        keys.add(key)
        try:
            recipe = parse_recipe(entry, translations)
            if not recipe["slug"] or len(recipe["it"]["title"].strip()) < 2:
                raise ValueError("invalid Italian title or slug")
        except (KeyError, TypeError, UnicodeError, OSError, ValueError) as exc:
            issues.append({"kind": "conversion_error", "source_key": key, "detail": str(exc)})
            continue
        if recipe["slug"] in slugs:
            issues.append({"kind": "duplicate_slug", "source_key": key})
            duplicates.update((slugs[recipe["slug"]], key))
            continue
        slugs[recipe["slug"]] = key
        recipes.append(recipe)
        if not recipe["ingredients"]:
            issues.append({"kind": "no_ingredients", "source_key": entry["source_key"]})
        if not recipe["_can_publish"]:
            issues.append({"kind": "english_translation_pending", "source_key": entry["source_key"]})
        if recipe["en"] and not recipe["_translation_numbers_match"]:
            issues.append({"kind": "translation_number_mismatch", "source_key": entry["source_key"]})
        if recipe["en"] and not recipe["_translation_structure_match"]:
            issues.append({"kind": "translation_structure_mismatch", "source_key": entry["source_key"]})
        if recipe["en"] and not recipe["_translation_links_match"]:
            issues.append({"kind": "translation_link_mismatch", "source_key": entry["source_key"]})
        if not recipe["base_yield"]:
            issues.append({"kind": "non_numeric_yield", "source_key": entry["source_key"]})
    for field in ("source_sha256", "english_title"):
        seen = {}
        for recipe in recipes:
            value = (recipe[field] if field == "source_sha256" else
                     (recipe["en"] or {}).get("title", "").strip().casefold())
            if not value:
                continue
            if value in seen:
                issues.append({"kind": "duplicate_" + field, "source_key": recipe["source_key"]})
                duplicates.update((recipe["source_key"], seen[value]))
            seen[value] = recipe["source_key"]
    by_title = {slugify(r["it"]["title"]): r for r in recipes}
    for recipe in recipes:
        if recipe["source_key"] in duplicates:
            recipe["_can_publish"] = False
        for link in recipe["links"]:
            target = by_title.get(slugify(link["target_title_it"]))
            if not target:
                recipe["_can_publish"] = False
                issues.append({"kind": "unresolved_link",
                               "source_key": recipe["source_key"],
                               "target_title_it": link["target_title_it"]})
            else:
                link["target_source_key"] = target["source_key"]
                if target["source_key"] in duplicates:
                    recipe["_can_publish"] = False
    counts = dict(Counter(r["category"] for r in recipes))
    report = {"sources": len(manifest), "converted": len(recipes),
              "source_bytes_verified": sum(len(r["original_markdown"].encode("utf-8")) for r in recipes),
              "ready_for_publication": sum(r["_can_publish"] for r in recipes),
              "categories": counts, "anomalies": issues}
    return recipes, report


def main() -> None:
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("manifest", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("--translations", type=Path)
    args = cli.parse_args()
    try:
        output = private_path(args.output)
    except ValueError as exc:
        cli.error(str(exc))
    os.umask(0o077)
    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    translations = (json.loads(args.translations.read_text(encoding="utf-8"))
                    if args.translations else None)
    converted, report = build(manifest, translations)
    output.mkdir(mode=0o700, parents=True, exist_ok=True)
    inputs = {args.manifest.resolve(), *(Path(e["path"]).resolve() for e in manifest
                                          if isinstance(e, dict) and isinstance(e.get("path"), str))}
    if args.translations:
        inputs.add(args.translations.resolve())
    files = {"converted.json": converted, "report.json": report}
    if any((output / name).resolve() in inputs for name in files):
        cli.error("output would overwrite an input file")
    for name, value in files.items():
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=output, delete=False) as out:
            json.dump(value, out, ensure_ascii=False, indent=2)
        os.replace(out.name, output / name)
    print(json.dumps({k: v for k, v in report.items() if k != "anomalies"}, ensure_ascii=False))


if __name__ == "__main__":
    main()
