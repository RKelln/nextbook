#!/usr/bin/env python3
"""Find each book's cover on an English edition.  Run: python3 tools/starter/english.py

`covers.py` takes the cover of the whole work, which may be any edition in any language. This asks Open Library for the
English edition, and takes its cover only when that edition's title is ours too, because some editions are filed under
the wrong language. When it is not, the work's own list of editions is read. Writes data/starter/covers.json:
{"title|author": {"cover": id, "pages": n}}, which pack.py and adapters/pack/pack_to_slice.py lay over what they have.

One request a second, answers kept in .cache/starter/en/. It stops itself after about a minute; run it again to go on.
"""
import hashlib
import json
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from covers import best, norm  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / ".cache" / "starter" / "en"
OUT = ROOT / "data" / "starter" / "covers.json"
SITE = "https://openlibrary.org"
FIELDS = ("key,title,author_name,edition_count,cover_i,number_of_pages_median,"
          "editions,editions.title,editions.subtitle,editions.cover_i,editions.language")
UNTIL = time.time() + 65
LATE = []


def ask(url):
    """The answer from the cache, or from the site at one a second. None when time is up or it failed."""
    path = CACHE / (hashlib.sha1(url.encode()).hexdigest()[:16] + ".json")
    if path.exists():
        return json.loads(path.read_text())
    if time.time() > UNTIL or len(LATE) > 400:
        LATE.append(url)
        return None
    start = time.time()
    try:
        got = json.load(urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "nextbook-starter-list/1.0"}), timeout=40))
    except (OSError, ValueError) as err:
        print("failed:", err)
        LATE.append(url)
        got = None
    if got is not None:
        path.write_text(json.dumps(got, ensure_ascii=False))
    time.sleep(max(0, 1 - (time.time() - start)))
    return got


def bare(text):
    words = norm(text).split()
    return " ".join(words[1:] if len(words) > 1 and words[0] in ("the", "a", "an") else words)


def same(ours, theirs):
    a, b = bare(ours), bare(theirs)
    return bool(a and b) and (a == b or b.startswith(a + " ") or a.startswith(b + " "))


def words(text):
    """As the book has it, apostrophes kept: the site files O'Connor as one word. No quote marks or volume numbers."""
    return " ".join(w for w in text.replace('"', " ").replace("\\", " ").split() if not w.startswith("[")).strip(" .,!?:")


def key(book):
    return norm(book["title"]) + "|" + norm(book["author"])


def batches(books, size):
    for i in range(0, len(books), size):
        yield books[i:i + size]


def search(parts):
    q = {"q": "(" + " OR ".join(parts) + ") AND language:eng", "fields": FIELDS, "limit": 200, "lang": "en"}
    return (ask(SITE + "/search.json?" + urllib.parse.urlencode(q)) or {}).get("docs")


def take(book, doc, out, todo):
    """The English edition's cover when it is surely this book, or put the work on the list to look at closely."""
    ed = ((doc.get("editions") or {}).get("docs") or [{}])[0]
    if "eng" in (ed.get("language") or []) and ed.get("cover_i") and same(book["title"], ed.get("title", "")):
        out[key(book)] = {"cover": ed["cover_i"]}
    else:
        todo.append((book, doc["key"]))
    if doc.get("number_of_pages_median"):
        out.setdefault(key(book), {})["pages"] = doc["number_of_pages_median"]


def main():
    CACHE.mkdir(parents=True, exist_ok=True)
    books = json.loads((ROOT / "data/starter/books.json").read_text())
    have = {key(b) for b in books}
    books += [w for w in json.loads((ROOT / "data/slice.json").read_text())["works"] if key(w) not in have]
    out, close = {}, []
    known = [b for b in books if b.get("ol")]
    for chunk in batches(known, 50):
        docs = search([f'key:"/works/{b["ol"]}"' for b in chunk])
        by = {d["key"]: d for d in docs or []}
        for b in chunk:
            d = by.get("/works/" + b["ol"])
            if d:
                take(b, d, out, close)
            elif docs is not None:
                close.append((b, "/works/" + b["ol"]))
    for chunk in batches([b for b in books if not b.get("ol")], 4):
        docs = search([f'(title:"{words(b["title"])}" AND author:"{words(b["author"]).split()[-1]}")' for b in chunk])
        for b in chunk:
            d = best(b, docs or [])
            if d:
                take(b, d, out, close)
    for b, work in close:
        got = ask(f"{SITE}{work}/editions.json?limit=200")
        fits = []
        for e in (got or {}).get("entries", []):
            pics = [c for c in e.get("covers") or [] if isinstance(c, int) and c > 0]
            langs = [x.get("key", "")[-3:] for x in e.get("languages") or []]
            if pics and same(b["title"], e.get("title", "")) and (not langs or "eng" in langs):
                fits.append(("eng" in langs, bare(b["title"]) == bare(e["title"]), bool(e.get("isbn_13")), pics[0]))
        if fits:
            out.setdefault(key(b), {})["cover"] = max(fits)[3]
    OUT.write_text("{\n" + ",\n".join(f"{json.dumps(k, ensure_ascii=False)}: {json.dumps(v)}" for k, v in sorted(out.items())) + "\n}\n")
    print(len(books), "books,", sum("cover" in v for v in out.values()), "with an English cover,", len(close), "looked at closely,", len(LATE), "still to ask")
    none = [b["title"] for b in books if "cover" not in out.get(key(b), {})]
    print("none for", len(none), none[:25])
    return 1 if LATE else 0


if __name__ == "__main__":
    raise SystemExit(main())
