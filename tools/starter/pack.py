#!/usr/bin/env python3
"""Turn data/starter/books.json into data/starter.json, the shape the app reads.  Run: python3 tools/starter/pack.py

Then `python3 tools/gen_data.py` writes app/data/starter.js. Only facets that at least two books carry are kept.
Sections are our guess at the part of the library a book is shelved in, worked out from form and genre. They are not
call numbers, and a catalogue record found later adds the real one.
"""
import collections
import json
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FETCHED = "2026-12-25"
# Where the reading pack already has a word for a genre, use it, so the two lists match each other.
GENRE = {"science fiction": "speculative", "philosophy": "ideas"}
GENRE_LABEL = {"speculative": "speculative fiction", "ideas": "big ideas", "art": "the arts", "food": "food and cooking",
               "humour": "funny books", "historical": "historical fiction", "memoir": "memoirs", "biography": "life stories",
               "society": "how we live together", "health": "health and the body", "comics": "comics and graphic novels",
               "picture book": "picture books", "crafts and home": "crafts and home"}
SECTION_LABEL = {
    "100": "the philosophy shelves (100s)", "200": "the religion shelves (200s)",
    "300": "the shelves about people and society (300s)", "500": "the science shelves (500s)",
    "600": "the shelves about how things are made (600s)", "700": "the art shelves (700s)",
    "800": "the poetry and essay shelves (800s)", "900": "the history shelves (900s)", "comics": "the comics shelves",
    "children": "the children's shelves", "teen": "the teen shelves"}
SECTION_OF = {"mystery": "mystery", "thriller": "mystery", "romance": "romance", "fantasy": "fantasy",
              "science fiction": "science-fiction", "horror": "horror"}
SHELF_OF = {"philosophy": "100", "self-help": "100", "religion": "200", "politics": "300", "society": "300",
            "true crime": "300", "science": "500", "nature": "500", "health": "600", "food": "600", "business": "600",
            "parenting": "600", "crafts and home": "600", "art": "700", "music": "700", "sports": "700", "poetry": "800",
            "essays": "800", "plays": "800", "humour": "800", "travel": "900", "memoir": "900", "biography": "900",
            "history": "900"}
SUFFIX = {"jr", "jr.", "sr", "sr.", "ii", "iii", "iv"}
PARTICLE = {"le", "la", "van", "von", "de", "del", "della", "der", "di", "du", "da", "dos", "das", "bin", "ibn"}


def slug(text):
    text = unicodedata.normalize("NFKD", text)
    text = "".join(c for c in text if not unicodedata.combining(c)).lower()
    return re.sub(r"[^a-z0-9]+", "-", text).strip("-")


def author_key(name):
    """The same rule as core/slice.js authorKeys: surname with its particles, then the first initial."""
    words = re.split(r"\s+(?:and|&)\s+|,", name)[0].split()
    while len(words) > 1 and words[-1].lower() in SUFFIX:
        words.pop()
    if not words:
        return ""
    i = len(words) - 1
    while i - 1 >= 1 and words[i - 1].lower() in PARTICLE:
        i -= 1
    return " ".join(words[i:]).lower().rstrip(". ") + ", " + words[0][0].lower()


def section(book):
    if book["audience"] != "adult":
        return "children" if book["audience"] == "child" else "teen"
    if "comics" in book["genres"]:
        return "comics"
    if book["form"] == "fiction":
        return next((SECTION_OF[g] for g in book["genres"] if g in SECTION_OF), "fiction")
    return next((SHELF_OF[g] for g in book["genres"] if g in SHELF_OF), "300")


def main():
    books = json.loads((ROOT / "data/starter/books.json").read_text())
    works, facets, ids = [], collections.OrderedDict(), collections.Counter()
    for b in books:
        name = slug(b["title"])[:48].strip("-") or "book"
        ids[name] += 1
        ident = "s-" + name + (f"-{ids[name]}" if ids[name] > 1 else "")
        keys = []

        def facet(kind, key, label):
            full = f"{kind}:{key}"
            if full not in keys:
                keys.append(full)
                facets.setdefault(full, {"label": label, "kind": kind, "works": 0})["works"] += 1

        for g in b["genres"]:
            g2 = GENRE.get(g, slug(g))
            facet("genre", g2, GENRE_LABEL.get(GENRE.get(g, g), g))
        for t in b["topics"]:
            facet("topic", slug(t), t)
        s = section(b)
        facet("section", s, SECTION_LABEL.get(s, f"the {s.replace('-', ' ')} shelves"))
        for m in b["mood"]:
            facet("mood", m, m + " books")
        if b["pace"]:
            facet("pace", b["pace"], f"a {b['pace']} pace")
        w = {"id": ident, "groupKey": "starter:" + ident[2:], "title": b["title"], "subtitle": b["subtitle"] or None,
             "author": b["author"], "authorKey": author_key(b["author"]), "year": b["year"], "formats": [],
             "contentType": "FICTION" if b["form"] == "fiction" else "NONFICTION",
             "audience": {"adult": "ADULT", "teen": "TEEN", "child": "JUVENILE"}[b["audience"]],
             "language": None, "callNumber": None, "series": [b["series"][0]] if b.get("series") else [], "facets": keys,
             "checked": b["checked"]}
        for k in ("cover", "pages"):
            if b.get(k):
                w[k] = b[k]
        if b.get("series") and b["series"][1] is not None:
            w["seriesNumber"] = b["series"][1]
        works.append(w)
    keep = {k for k, f in facets.items() if f["works"] >= 2}
    for w in works:
        w["facets"] = [f for f in w["facets"] if f in keep]
    out = {"schema": "nextbook/starter-1", "fetched": FETCHED, "facets": {k: facets[k] for k in sorted(keep)}, "works": works}
    path = ROOT / "data" / "starter.json"
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")).replace('},{"id"', '},\n{"id"') + "\n")
    print(f"{len(works)} works, {len(keep)} facets, {path.stat().st_size // 1024} KB -> data/starter.json")


if __name__ == "__main__":
    main()
