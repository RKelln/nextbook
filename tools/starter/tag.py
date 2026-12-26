#!/usr/bin/env python3
"""Ask a model what it knows about each candidate book.  Run: python3 tools/starter/tag.py [--jobs 8] [--limit N]

Uses the `claude` command with no tools and no web, so the answer is what the model remembers. It is told to say "no"
when it does not know a book, and it never sees the library's own headings, so tools/starter/verify.py can check one
against the other. Answers are kept per batch in .cache/starter/tags/ and a second run asks only for what is missing.
"""
import argparse
import hashlib
import json
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data" / "starter"
CACHE = ROOT / ".cache" / "starter" / "tags"
MODEL = "claude-opus-5-6"
SIZE = 42


def prompt(books, v):
    return f"""For each book below, answer from what you know about the book itself. Use only the allowed words.
Do not guess from the title. If you do not recognise the book, set "known" to "no" and leave the rest out.
known: {" | ".join(v["known"])}
form: {" | ".join(v["form"])}
audience: {" | ".join(v["audience"])}
genres (1-2): {", ".join(v["genres"])}
topics (2-4, most central first): {", ".join(v["topics"])}
mood (0-2): {", ".join(v["mood"])}
pace: {" | ".join(v["pace"])}
year: first publication year of the work, or null
series: [name, number] if it belongs to a numbered series, else leave out
fix: {{"title": ..., "author": ...}} ONLY if the title below is not the usual English title, or the author's name is
wrong or garbled; else leave out. Keep an English subtitle out of the title.
Reply with ONLY a compact JSON array on as few lines as you can, one object per book,
keys: n, known, form, audience, genres, topics, mood, pace, year, series, fix.

""" + "\n".join(f'{b["n"]}. {b["title"]} by {b["author"]}' for b in books)


def ask(job):
    name, books, v = job
    out = CACHE / f"{name}.json"
    if out.exists():
        return name, "cached", 0.0
    with tempfile.TemporaryDirectory() as empty:      # an empty folder, so no project instructions are read
        r = subprocess.run(["claude", "-p", "--model", MODEL, "--tools", "", "--strict-mcp-config", "--setting-sources",
                            "", "--no-session-persistence", "--output-format", "json"], input=prompt(books, v),
                           text=True, capture_output=True, timeout=240, cwd=empty)
    try:
        answer = json.loads(r.stdout)
        text = answer["result"]
        rows = json.loads(text[text.index("["):text.rindex("]") + 1])
    except (ValueError, KeyError) as err:
        return name, f"FAILED {err} {r.stdout[:200]} {r.stderr[:200]}", 0.0
    if {row["n"] for row in rows} != {b["n"] for b in books}:
        return name, "FAILED: the answer does not cover the same books", answer.get("total_cost_usd", 0)
    # Keyed by title and author, so the list can be reordered without asking again.
    by_n = {b["n"]: b for b in books}
    for row in rows:
        b = by_n[row.pop("n")]
        row["ask"] = [b["title"], b["author"]]
    out.write_text(json.dumps(rows, ensure_ascii=False))
    return name, "ok", answer.get("total_cost_usd", 0)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--jobs", type=int, default=8)
    ap.add_argument("--limit", type=int, help="ask for at most this many batches")
    args = ap.parse_args()
    CACHE.mkdir(parents=True, exist_ok=True)
    v = json.loads((DATA / "vocab.json").read_text())
    have = {tuple(row["ask"]) for f in CACHE.glob("*.json") for row in json.loads(f.read_text())}
    todo = [b for b in json.loads((DATA / "candidates.json").read_text()) if (b["title"], b["author"]) not in have]
    batches = [todo[i:i + SIZE] for i in range(0, len(todo), SIZE)][:args.limit]
    jobs = [(hashlib.sha1(json.dumps([b["title"] + b["author"] for b in bs]).encode()).hexdigest()[:12], bs, v)
            for bs in batches]
    print(f"{len(have)} answered already, {len(todo)} to ask, {len(jobs)} batches")
    spent = bad = 0
    with ThreadPoolExecutor(args.jobs) as pool:
        for name, state, cost in pool.map(ask, jobs):
            spent += cost
            if state != "ok":
                bad += 1
                print(name, state)
    print(f"done, {bad} batches failed, about ${spent:.2f} at API prices")
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
