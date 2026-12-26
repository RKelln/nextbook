#!/usr/bin/env python3
"""Match each candidate to Open Library for a cover id, a page count and its subjects.  Run: python3 tools/starter/covers.py

Batched searches (20 books in one request, one request a second), as openlibrary.org/developers/api asks. Kept in
.cache/starter/ol/ so a second run asks only for what is missing. The site is a check and a picture source here; its
subjects are never shown.
"""
import difflib
import hashlib
import json
import re
import time
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / ".cache" / "starter" / "ol"
FIELDS = "key,title,author_name,first_publish_year,edition_count,subject,cover_i,number_of_pages_median"
SIZE = 20


def norm(text):
    text = unicodedata.normalize("NFKD", text or "")
    return re.sub(r"\s+", " ", re.sub(r"[^\w ]", " ", "".join(c for c in text if not unicodedata.combining(c)).lower())).strip()


def best(book, docs):
    """The most-published record whose author matches and whose title is the same or starts the same way."""
    t = norm(book["title"])
    last = (norm(book["author"]).split() or [""])[-1]
    fits = []
    for d in docs:
        dt = norm(d["title"])
        like = difflib.SequenceMatcher(None, t, dt).ratio()
        if any(last in norm(a).split() for a in d.get("author_name") or []) and (like > .85 or dt.startswith(t + " ") or t.startswith(dt + " ")):
            fits.append((like > .85, d.get("edition_count", 0), like, d))
    return max(fits, key=lambda f: f[:3])[3] if fits else None


def main():
    CACHE.mkdir(parents=True, exist_ok=True)
    books = json.loads((ROOT / "data/starter/candidates.json").read_text())
    have = {tuple(x["ask"]) for f in CACHE.glob("*.json") for x in json.loads(f.read_text())}
    todo = [b for b in books if (b["title"], b["author"]) not in have]
    failed = 0
    for i in range(0, len(todo), SIZE):
        chunk = todo[i:i + SIZE]
        parts = [f'(title:"{norm(b["title"])}" AND author:"{(norm(b["author"]).split() or [""])[-1]}")' for b in chunk]
        url = "https://openlibrary.org/search.json?" + urllib.parse.urlencode({"q": " OR ".join(parts), "limit": 200, "fields": FIELDS})
        start = time.time()
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "nextbook-starter-list/1.0"})
            docs = json.load(urllib.request.urlopen(req, timeout=40))["docs"]
        except (OSError, ValueError) as err:
            failed += 1
            print("batch", i, "failed:", err)
            if failed >= 4:
                print("stopping: the site is not answering")
                break
            time.sleep(5)
            continue
        rows = [{"ask": [b["title"], b["author"]], "ol": best(b, docs)} for b in chunk]
        name = hashlib.sha1("".join(parts).encode()).hexdigest()[:12]
        (CACHE / f"{name}.json").write_text(json.dumps(rows, ensure_ascii=False))
        time.sleep(max(0, 1 - (time.time() - start)))
    rows = [x for f in CACHE.glob("*.json") for x in json.loads(f.read_text())]
    print(len(rows), "asked,", sum(bool(x["ol"]) for x in rows), "matched,", sum(bool((x["ol"] or {}).get("cover_i")) for x in rows), "with a cover,", failed, "failed batches")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
