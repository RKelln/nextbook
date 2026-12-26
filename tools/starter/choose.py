#!/usr/bin/env python3
"""Choose the starter list: about 1,500 books people really borrow.  Run: python3 tools/starter/choose.py

Reads the source files in .cache/starter/ (tools/starter/README.md says where each comes from) and writes
data/starter/candidates.json. Pure selection: no network, no model. The same inputs give the same list.
"""
import collections
import glob
import json
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / ".cache" / "starter"
OUT = ROOT / "data" / "starter" / "candidates.json"

QUOTA = {"adult": 1000, "young": 260}        # from library loans
FAVOURITES = 260                             # from Open Library reading logs, not already in
AUTHOR_CAP = {"adult": 4, "young": 3}
SKIP = re.compile(r"^No, it is an original|uncataloged|study guide|summary of|workbook|test prep|\bGED\b|\bSAT\b|citizenship|lonely planet|"
                  r"rick steves|fodor|frommer|moon travel|driver|dictionary|\bIELTS\b|TOEFL|picture dictionary|"
                  r"dark psychology|speed reading|box(ed)? set|collection set|complete .* series", re.I)
SKIP_SUBJECT = re.compile(r"guidebooks|examinations|study guides|textbooks for foreign", re.I)
YOUNG = re.compile(r"juvenile|picture books|young adult|readers publications|board books|teenagers? .*fiction$", re.I)


# A record somebody typed a note into, at the source.
TITLE_FIX = {'No, original English-language work': "The Psychology of Money"}


def norm(text):
    text = unicodedata.normalize("NFKD", text or "")
    text = "".join(c for c in text if not unicodedata.combining(c)).lower().replace("&", " and ")
    return re.sub(r"\s+", " ", re.sub(r"[^\w ]", " ", text)).strip()


def split_title(raw):
    """'The berry pickers : a novel / Amanda Peters.' -> ('The berry pickers', 'a novel')"""
    head = re.split(r"\s/\s", raw)[0].strip(" .")
    parts = re.split(r"\s[:=;]\s", head, maxsplit=1)
    return parts[0].strip(" ."), (parts[1].strip(" .") if len(parts) > 1 else "")


def flip(creator):
    """'McBride, James, 1957-' -> 'James McBride'"""
    parts = [p.strip() for p in (creator or "").split("/")[0].split(",")]
    if len(parts) < 2 or re.match(r"^\d|^active|^approximately", parts[1]):
        return parts[0]
    given = re.sub(r"\(.*?\)", "", parts[1]).strip()
    return f"{given} {parts[0]}".strip()


def key(title, author):
    last = norm(author).split()
    title = re.sub(r"^(the|a|an) ", "", norm(title))
    return title + "|" + (last[-1] if last else "")


def loans():
    books = {}
    by_year = collections.defaultdict(list)
    for path in sorted(glob.glob(str(SRC / "spl20*.json"))):
        by_year[re.search(r"spl(\d{4})", path).group(1)] += json.loads(Path(path).read_text())
    for year, rows in sorted(by_year.items()):
        total = sum(int(r["n"]) for r in rows)
        for r in rows:
            if not r.get("creator") or SKIP.search(r["title"]) or SKIP_SUBJECT.search(r.get("subjects") or ""):
                continue
            title, sub = split_title(r["title"])
            author = flip(r["creator"])
            b = books.setdefault(key(title, author), {"title": title, "subtitle": sub, "author": author,
                                                      "share": 0.0, "years": set(), "subjects": []})
            b["share"] += int(r["n"]) / total      # a share of its year, so the 2020 closures do not count against a book
            b["years"].add(year)
            for s in (r.get("subjects") or "").split(","):
                s = s.strip()
                if s and s not in b["subjects"]:
                    b["subjects"].append(s)
    return books


def series_root(title):
    """Enough to stop one comic filling the list: 'Dog Man. Grime and punishment' -> 'dog man'."""
    root = re.split(r"[.,:]|\b\d+\b|\bvolume\b|\bbook\b|#", title, maxsplit=1, flags=re.I)[0]
    return norm(root)


def main():
    chosen, seen = [], set()

    def add(k, entry):
        if k in seen:
            return False
        seen.add(k)
        chosen.append(entry)
        return True

    books = loans()
    authors, series = collections.Counter(), collections.Counter()
    counts = collections.Counter()
    for k, b in sorted(books.items(), key=lambda kv: (-kv[1]["share"], kv[0])):
        group = "young" if YOUNG.search(" , ".join(b["subjects"])) else "adult"
        root = (series_root(b["title"]), norm(b["author"]))
        if counts[group] >= QUOTA[group] or authors[norm(b["author"])] >= AUTHOR_CAP[group] or series[root] >= 2:
            continue
        if add(k, {"title": b["title"], "subtitle": b["subtitle"], "author": b["author"], "from": ["loans"],
                   "group": group, "loanYears": len(b["years"]), "headings": b["subjects"]}):
            counts[group] += 1
            authors[norm(b["author"])] += 1
            series[root] += 1

    def headings_for(k):
        return books[k]["subjects"] if k in books else []

    def canadian(title, author):
        k = key(title, author)
        if k in seen:
            next(c for c in chosen if key(c["title"], c["author"]) == k)["from"].append("canada")
        else:
            add(k, {"title": title, "subtitle": "", "author": author, "from": ["canada"], "group": None,
                    "headings": headings_for(k)})

    for d in json.loads((SRC / "ol_canreads.json").read_text()):
        canadian(d["title"], flip((d.get("author_name") or [""])[0]))
    for d in json.loads((SRC / "wd.json").read_text()):
        if not re.match(r"^Q\d+$", d["w"]):
            canadian(d["w"], d["a"])

    n = 0
    for d in json.loads((SRC / "ol_fav.json").read_text()):
        title, author = TITLE_FIX.get(d["title"], d["title"]), flip((d.get("author_name") or [""])[0])
        k = key(title, author)
        if n >= FAVOURITES or not author or SKIP.search(title) or authors[norm(author)] >= 5:
            continue
        if k in seen:
            continue
        add(k, {"title": title, "subtitle": "", "author": author, "from": ["favourites"], "group": None,
                "headings": headings_for(k)})
        authors[norm(author)] += 1
        n += 1

    for i, c in enumerate(chosen):
        c["n"] = i
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(chosen, ensure_ascii=False, indent=1) + "\n")
    print(len(chosen), dict(collections.Counter(c["from"][0] for c in chosen)), "young", counts["young"],
          "with headings", sum(bool(c["headings"]) for c in chosen))


if __name__ == "__main__":
    main()
