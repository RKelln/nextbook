#!/usr/bin/env python3
"""Check the model's tags against two outside sources and write the list.  Run: python3 tools/starter/verify.py

Writes data/starter/books.json (what the app uses) and data/starter/review.json (what a person should look at).
A book's "checked" says who agrees with its form and at least one genre: "library" (a public library's subject
headings), "openlibrary", or "" for the model's word alone. Topics, mood and pace are never called checked.
"""
import collections
import json
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA, CACHE = ROOT / "data" / "starter", ROOT / ".cache" / "starter"
KW = {
    "mystery": r"myster|detective|whodunit|private investigat|murder", "thriller": r"thriller|suspense|spy|espionage",
    "romance": r"romance|love stor|romantic|man.woman relation", "fantasy": r"fantas|magic|wizard|dragon|fairy|imaginary places|paranormal",
    "science fiction": r"science fiction|dystopia|time travel|space colon|sci.fi", "horror": r"horror|ghost|supernatural|vampire",
    "historical": r"historical fiction|fiction,? historical|\d{4} \d{4} fiction|history .*fiction|world war", "humour": r"humor|wit and humo|satir|comed",
    "comics": r"comic|graphic novel|cartoon|manga", "poetry": r"poetry|poems|stories in rhyme", "plays": r"drama|plays",
    "short stories": r"short stor", "memoir": r"memoir|autobiograph|biograph|personal narrative", "biography": r"biograph",
    "history": r"histor", "science": r"scien|physic|biolog|evolution|neuro|mathemat|astronom|medicine|brain", "nature": r"nature|natural history|animals|plants|trees|birds|ecolog|environment|ocean|climat",
    "politics": r"politic|government|democra|fascis|international relation", "society": r"social|race|racism|sociolog|feminis|econom|poverty|class|minorit|women|civil rights|culture|technolog",
    "business": r"business|management|leadership|success|entrepreneur|econom|finance|invest|marketing|corporat", "self-help": r"self.help|conduct of life|self.actual|success|habit|happiness|self.esteem|self.improve|motivat|self.realiz|mindful|interpersonal",
    "health": r"health|medic|disease|sleep|diet|nutrition|aging|exercise|psychotherap|trauma|menopause|psycholog", "food": r"cook|food|baking|recipes|gastronom",
    "art": r"\bart|drawing|design|photograph|fashion", "music": r"music|singers|rock", "sports": r"sport|athlet|running|baseball|basketball|surf|mountaineer",
    "travel": r"travel|voyage|description and travel", "philosophy": r"philosoph|ethic|stoic|conduct of life|meaning", "religion": r"relig|christian|buddh|spiritual|bible|islam|faith|judais|god",
    "true crime": r"murder|crime|criminal|serial|fraud", "picture book": r"picture book|juvenile fiction|stories in rhyme|juvenile literature|readers", "essays": r"essay",
    "crafts and home": r"craft|house|garden|clean|orderli|knit|sew|decorat|home", "parenting": r"parent|child rearing|child development|pregnan",
    "literary": r"psychological fiction|domestic fiction|literary|bildungsroman|social problem fiction|experimental fiction",
}


def norm(text):
    text = unicodedata.normalize("NFKD", text or "")
    return re.sub(r"\s+", " ", re.sub(r"[^\w ]", " ", "".join(c for c in text if not unicodedata.combining(c)).lower())).strip()


def form_of(subjects):
    """fiction / nonfiction / None when the headings do not say, or say both."""
    j = " ; ".join(subjects).lower()
    real = re.search(r"nonfiction|non-fiction|biograph|juvenile literature|personal narrative|\bessays\b", j)
    bare = re.sub(r"nonfiction|non-fiction|history and criticism|fictitious", "", j)
    made = re.search(r"\bfiction\b|\bnovels\b|\bstories\b|fairy tales", bare)
    return "fiction" if made and not real else "nonfiction" if real and not made else None


def capitals(ours, theirs):
    """The loan list writes 'The berry pickers'. Take the other source's capitals when the words are the same."""
    if theirs and norm(ours) == norm(theirs) and theirs != theirs.upper():
        return max(ours, theirs, key=lambda t: (sum(c.isupper() for c in t), t == ours))
    return ours


def main():
    v = json.loads((DATA / "vocab.json").read_text())
    tags = {tuple(r["ask"]): r for f in (CACHE / "tags").glob("*.json") for r in json.loads(f.read_text())}
    ol = {tuple(r["ask"]): r["ol"] for f in (CACHE / "ol").glob("*.json") for r in json.loads(f.read_text())}
    books, review, seen, tally = [], [], {}, collections.Counter()

    def flag(b, why, detail):
        review.append({"title": b["title"], "author": b["author"], "why": why, "detail": detail})
        tally["review: " + why] += 1

    for c in json.loads((DATA / "candidates.json").read_text()):
        ask = (c["title"], c["author"])
        t, o = tags.get(ask), ol.get(ask) or {}
        if not t or t["known"] == "no":
            tally["dropped: the model does not know it"] += 1
            flag(c, "not known", "in " + ", ".join(c["from"]))
            continue
        for field in ("genres", "topics", "mood"):
            bad = [x for x in t.get(field) or [] if x not in v[field]]
            tally["words off the list"] += len(bad)
            t[field] = [x for x in t.get(field) or [] if x in v[field]]
        if t.get("form") not in v["form"] or t.get("audience") not in v["audience"] or not t["genres"]:
            tally["dropped: incomplete answer"] += 1
            continue
        fix = t.get("fix") or {}
        title, author = fix.get("title") or c["title"], fix.get("author") or c["author"]
        title = capitals(title, o.get("title"))
        if "poetry" in t["genres"] and "picture book" not in t["genres"]:
            t["form"] = "poetry"       # neither fiction nor nonfiction, and the sources disagree about it
        k = re.sub(r"^(the|a|an) ", "", norm(title)) + "|" + (norm(author).split() or [""])[-1]
        if k in seen:
            tally["dropped: same book twice"] += 1
            continue
        by = ""
        for name, subjects in (("library", c["headings"]), ("openlibrary", o.get("subject") or [])):
            if len(subjects) < 2:
                continue
            j = " ; ".join(subjects).lower()
            said = form_of(subjects)
            backed = [g for g in t["genres"] if re.search(KW[g], j)]
            if said and t["form"] != "poetry" and said != t["form"]:
                flag(c, f"form differs from {name}", {"ours": t["form"], "theirs": subjects[:6]})
            elif not backed and name == "library":
                flag(c, "no genre backed by library", {"ours": t["genres"], "theirs": subjects[:6]})
            elif backed and not by:
                by = name
        years = [y for y in (t.get("year"), o.get("first_publish_year")) if isinstance(y, int)]
        if len(years) == 2 and abs(years[0] - years[1]) > 3:
            tally["years differ by more than 3"] += 1
        seen[k] = True
        book = {"title": title, "subtitle": "" if fix.get("title") else c["subtitle"], "author": author,
                "year": years[0] if years else None, "form": t["form"], "audience": t["audience"], "genres": t["genres"],
                "topics": t["topics"], "mood": t["mood"], "pace": t.get("pace"), "checked": by, "from": c["from"]}
        s = t.get("series")
        if isinstance(s, list) and len(s) == 2 and s[0]:
            book["series"] = s
        if o.get("cover_i"):
            book["cover"] = o["cover_i"]
        if o.get("key"):
            book["ol"] = o["key"].split("/")[-1]
        if o.get("number_of_pages_median"):
            book["pages"] = o["number_of_pages_median"]
        books.append(book)
        tally["checked by: " + (by or "nobody yet")] += 1
    (DATA / "books.json").write_text("[\n" + ",\n".join(json.dumps(b, ensure_ascii=False) for b in books) + "\n]\n")
    (DATA / "review.json").write_text("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False) for r in review) + "\n]\n")
    print(len(books), "books")
    for key, n in sorted(tally.items()):
        print(f"  {n:5} {key}")


if __name__ == "__main__":
    main()
