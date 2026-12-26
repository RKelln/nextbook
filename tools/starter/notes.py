#!/usr/bin/env python3
"""Friend's notes and "you loved X" links for the starter list.

Run: python3 tools/starter/notes.py --trial [--kind notes|links|both] [--jobs 8] [--limit N]

--trial works on a fixed sample of about 100 books and writes to data/starter/trial/; without it, the whole list, to
data/starter/. --limit asks for at most N new batches of each kind, so the first answers can be read before the rest
are paid for. Uses the `claude` command with no tools and no web, like tag.py, so every word is the model's memory and
none of it is checked. Answers are kept per batch in .cache/starter/notes/ and a second run asks only for what is
missing. Every call's cost is added to a ledger there, and no call starts once --budget is nearly spent.
"""
import argparse
import hashlib
import json
import random
import re
import subprocess
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data" / "starter"
CACHE = ROOT / ".cache" / "starter" / "notes"
MODEL = "claude-opus-5-6"
EFFORT = "low"
VERSION = {"notes": "v2", "links": "v1"}  # change one when its prompt changes, so old answers are not reused
NOTES_SIZE = 11
LINKS_SIZE = 11
SEED = 20261225
COMPARE = ["Station Eleven", "The Left Hand of Darkness", "Braiding Sweetgrass", "Piranesi", "North Woods",
           "Say Nothing"]

NOTES_SYSTEM = """You write the short notes a well-read friend would give someone choosing their next library book.
For each numbered book give:
like: 2 short plain sentences. First, what the book is about as it opens. Second, what it is like to read.
skip: one honest sentence that starts "Skip it if", about pace, style, length or what is plain from the opening.
heavy: a list of a few plain words for hard subjects in the book, such as "suicide" or "child abuse"; [] when none.
  The reader opens this only if they ask, so put every such warning here and never in like or skip.
spoil: for a reader who asks for the whole story. 4 to 7 plain sentences: what happens, the turns, how it ends. For
  nonfiction, the main argument, the best examples and where it comes out. For a cookbook, comic strip or picture
  book, whatever fits, and shorter. If you are not sure how it ends, give "" and do not guess.
Rules:
- No spoilers in like or skip: nothing past the opening, the first few chapters at most.
- No hype or praise words: not powerful, charming, gripping, brilliant, moving. No awards or sales. Your own words.
- Plain English, about grade 6 to 8 reading level. Under 45 words for like and skip together.
- like and skip are also shown with the title hidden, as a guessing game. Use no word from the title and no close
  synonym of one, no author, series or main character's name. Say "a young pilot", not the name.
- Every detail must be something you are sure of. If unsure of a place, a name or a date, leave it out and say
  something more general. Do not guess from the title. If you do not know the book, give null for every field.
- Be kind. For children's books, write like and skip so a parent or the child could read them.
Reply with ONLY a JSON array, one object per book on its own line:
{"n": number, "like": "...", "skip": "...", "heavy": [], "spoil": "..."}"""

SMALL = set("the a an and or of in on at to for from with my your our his her its it is are be was who what how why when "
            "me you we us i all one two three new book novel story stories guide life love world day time little big "
            "not no do dont about after before between into up out over that this there".split())


def giveaways(book, note):
    """Words of the title, the author's surname, or a close form of one, that the note repeats."""
    words = lambda t: re.findall(r"[a-z]+", (t or "").lower().replace("'", ""))
    said = set(words(note.get("like")) + words(note.get("skip")))
    stem = lambda w: w[:-1] if len(w) > 4 and w.endswith("s") else w
    names = [w for w in words(book["title"]) if w not in SMALL and len(w) > 2] + words(book["author"])[-1:]
    return sorted({w for w in names if any(stem(w) == stem(x) or (len(w) > 6 and len(x) > 3 and x in w) for x in said)})

LINKS_SYSTEM = """You help someone find their next library book. Below is the whole list you may recommend from, one
book per line: number, title, author. You will be given seed books from it: books the person loved.
For each seed choose 6 books FROM THE LIST, by number, that someone who loved the seed might love next, and for each
write why: 1 or 2 short plain sentences, under 40 words, specific about BOTH books (name what they share or how they
differ), speaking to "you" where natural.
Rules:
- Only numbers from the list, and check that each number is the title you mean. Never the seed itself.
- At most 1 by the seed's own author, and at most 1 by any other author. No other volume of the seed's series.
- Keep to the same audience (children, teens, adults) unless there is a good reason.
- At least 1 of the 6 is a less obvious choice that you can still defend; mark it "stretch": true.
- Think about what the reader actually enjoyed (voice, feeling, pace, questions), not only the subject. Do not send
  everyone to the same few famous books when a closer match is in the list.
- State only facts you are sure of about each book; leave out a place or a movement you would have to guess. No spoilers past the opening. No hype, no "you'll love".
- If you do not know the seed book, give an empty list. Never recommend a book you do not know.
Reply with ONLY a JSON array, one object per seed, each link on its own line:
[{"n": seed number, "links": [{"b": number, "why": "...", "stretch": false}]}]

THE LIST
"""


def key(b):
    return [b["title"], b["author"]]


def trial_books(books):
    """Indices of the stratified trial sample; the same every run for the same books.json."""
    rng = random.Random(SEED)
    fixed = [next(i for i, b in enumerate(books) if b["title"] == t) for t in COMPARE]
    strata = [("fiction", "adult", 45), ("nonfiction", "adult", 25), (None, "child", 20), (None, "teen", 10)]
    minimums = [(lambda b: (b.get("year") or 0) >= 2024, 15),
                (lambda b: "canada" in b["from"], 10),
                (lambda b: b["checked"] == "", 15)]
    pools = []
    for form, audience, quota in strata:
        pool = [i for i, b in enumerate(books) if b["audience"] == audience and (form is None or b["form"] == form)
                and i not in fixed]
        rng.shuffle(pool)
        pools.append((pool, quota))
    chosen = [[] for _ in pools]
    # First meet each minimum, taking turns between the strata in proportion to their size.
    for test, least in minimums:
        while sum(test(books[i]) for c in chosen for i in c) < least:
            open_ = [(len(c) / q, s) for s, ((p, q), c) in enumerate(zip(pools, chosen))
                     if len(c) < q and any(test(books[i]) and i not in c for i in p)]
            if not open_:
                raise SystemExit("cannot meet a minimum")
            s = min(open_)[1]
            chosen[s].append(next(i for i in pools[s][0] if test(books[i]) and i not in chosen[s]))
    for (pool, quota), c in zip(pools, chosen):
        c.extend([i for i in pool if i not in c][:quota - len(c)])
    return sorted({i for c in chosen for i in c} | set(fixed))


class Budget:
    def __init__(self, limit):
        self.limit, self.ledger, self.lock = limit, CACHE / "ledger.jsonl", threading.Lock()
        self.running = 0

    def spent(self):
        if not self.ledger.exists():
            return 0.0
        return sum(json.loads(line)["cost"] for line in self.ledger.read_text().splitlines())

    def start(self):
        with self.lock:
            # Allow 0.35 for each call already in flight and for this one.
            if self.spent() + 0.35 * (self.running + 1) > self.limit:
                return False
            self.running += 1
            return True

    def end(self, record):
        with self.lock:
            self.running -= 1
            with self.ledger.open("a") as f:
                f.write(json.dumps(record) + "\n")


def objects(text):
    """The top-level JSON objects in an answer, one by one: a dropped comma between lines does not lose the batch."""
    rows, at, read = [], text.index("["), json.JSONDecoder().raw_decode
    while (at := text.find("{", at)) >= 0:
        row, at = read(text, at)
        rows.append(row)
    return rows


def call(system, user, kind, budget):
    if not budget.start():
        return None, "not asked: budget"
    cost, began, usage, raw = 0.0, time.time(), {}, ""
    try:
        with tempfile.TemporaryDirectory() as empty:  # an empty folder, so no project instructions are read
            r = subprocess.run(["claude", "-p", "--model", MODEL, "--effort", EFFORT, "--tools", "",
                                "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence",
                                "--output-format", "json", "--system-prompt", system],
                               input=user, text=True, capture_output=True, timeout=420, cwd=empty)
        answer = json.loads(r.stdout)
        cost, usage = answer.get("total_cost_usd", 0.0), answer.get("usage", {})
        raw = answer["result"]
        return objects(raw), "ok"
    except (ValueError, KeyError, subprocess.TimeoutExpired) as err:
        (CACHE / f"failed-{kind}-{int(began * 1000)}.txt").write_text(raw)
        return None, f"FAILED {err!r}"[:300]
    finally:
        budget.end({"kind": kind, "cost": cost, "seconds": round(time.time() - began, 1),
                    "in": usage.get("input_tokens"), "cache_write": usage.get("cache_creation_input_tokens"),
                    "cache_read": usage.get("cache_read_input_tokens"), "out": usage.get("output_tokens")})


def cache_dir(kind):
    d = CACHE / VERSION[kind] / kind
    d.mkdir(parents=True, exist_ok=True)
    return d


def answered(kind):
    return {tuple(row["ask"]): row for f in sorted(cache_dir(kind).glob("*.json"))
            for row in json.loads(f.read_text())}


def save(kind, rows):
    name = hashlib.sha1(json.dumps([r["ask"] for r in rows]).encode()).hexdigest()[:12]
    (cache_dir(kind) / f"{name}.json").write_text(json.dumps(rows, ensure_ascii=False))


def ask_notes(job):
    books, batch, budget = job
    user = "\n".join(f'{i}. {books[i]["title"]} by {books[i]["author"]} ({books[i].get("year") or "year unknown"}, '
                     f'{books[i]["audience"]} {books[i]["form"]})' for i in batch)
    rows, state = call(NOTES_SYSTEM, user, "notes", budget)
    if rows is None:
        return state
    if sorted(r.get("n", -1) for r in rows) != sorted(batch):
        return "FAILED: the answer does not cover the same books"
    # A note that gives its own title away is asked for once more, with the words it may not use.
    again = {r["n"]: g for r in rows if r.get("like") and (g := giveaways(books[r["n"]], r))}
    if again:
        lines = [f'{i}. {books[i]["title"]} by {books[i]["author"]}. Do not use: {", ".join(g)}' for i, g in again.items()]
        fixed, _ = call(NOTES_SYSTEM, "\n".join(lines), "notes", budget)
        better = {r.get("n"): r for r in fixed or [] if r.get("like") and r.get("n") in again
                  and len(giveaways(books[r["n"]], r)) < len(again[r["n"]])}
        rows = [better.get(r["n"], r) for r in rows]
    save("notes", [{"ask": key(books[r["n"]]), **{f: r.get(f) for f in ("like", "skip", "heavy", "spoil")}} for r in rows])
    return "ok"


def series_name(b):
    return b["series"][0].lower() if b.get("series") else None


def ask_links(job):
    books, audiences, batch, budget = job
    offered = {i for i, b in enumerate(books) if b["audience"] in audiences}
    system = LINKS_SYSTEM + "\n".join(f'{i} {books[i]["title"]} / {books[i]["author"]}' for i in sorted(offered))
    user = "Seeds:\n" + "\n".join(f'{i} {books[i]["title"]} / {books[i]["author"]} ({books[i]["audience"]})'
                                  for i in batch)
    rows, state = call(system, user, "links", budget)
    if rows is None:
        return state
    if sorted(r.get("n", -1) for r in rows) != sorted(batch):
        return "FAILED: the answer does not cover the same seeds"
    out = []
    for r in rows:
        seed, kept, dropped = books[r["n"]], [], []
        same_author, seen = 0, {r["n"]}
        for link in r.get("links") or []:
            i = link.get("b")
            b = books[i] if isinstance(i, int) and i in offered else None
            reason = ("bad index" if b is None else "self or duplicate" if i in seen
                      else "same series" if series_name(seed) and series_name(b) == series_name(seed)
                      else "same author twice" if b["author"] == seed["author"] and same_author else None)
            if reason:
                dropped.append({"b": i, "reason": reason, "why": link.get("why")})
                continue
            seen.add(i)
            same_author += b["author"] == seed["author"]
            kept.append({"to": key(b), "why": link.get("why"), "stretch": bool(link.get("stretch"))})
        out.append({"ask": key(seed), "links": kept, "dropped": dropped})
    save("links", out)
    return "ok"


def write(path, rows):
    path.write_text("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n]\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--trial", action="store_true")
    ap.add_argument("--kind", choices=["notes", "links", "both"], default="both")
    ap.add_argument("--jobs", type=int, default=8)
    ap.add_argument("--limit", type=int, help="ask for at most this many batches of each kind")
    ap.add_argument("--budget", type=float, default=4.0, help="dollars across all runs, at API prices")
    args = ap.parse_args()
    CACHE.mkdir(parents=True, exist_ok=True)
    books = json.loads((DATA / "books.json").read_text())
    picked = trial_books(books) if args.trial else list(range(len(books)))
    budget = Budget(args.budget)
    bad = 0

    def run(fn, jobs):
        nonlocal bad
        with ThreadPoolExecutor(args.jobs) as pool:
            for state in pool.map(fn, jobs[:args.limit]):
                print(state, flush=True)
                bad += state != "ok"

    if args.kind in ("notes", "both"):
        have = answered("notes")
        todo = [i for i in picked if tuple(key(books[i])) not in have]
        run(ask_notes, [(books, todo[x:x + NOTES_SIZE], budget) for x in range(0, len(todo), NOTES_SIZE)])
    if args.kind in ("links", "both"):
        have = answered("links")
        todo = [i for i in picked if tuple(key(books[i])) not in have]
        jobs = []
        # A shorter list is cheaper: adults are not offered children's books, nor children adults'.
        for audience, offered in (("adult", ("adult", "teen")), ("child", ("child", "teen")),
                                  ("teen", ("adult", "teen", "child"))):
            group = [i for i in todo if books[i]["audience"] == audience]
            jobs += [(books, offered, group[x:x + LINKS_SIZE], budget) for x in range(0, len(group), LINKS_SIZE)]
        run(ask_links, jobs)

    out = DATA / "trial" if args.trial else DATA
    out.mkdir(exist_ok=True)
    index = {tuple(key(b)): i for i, b in enumerate(books)}
    notes, links = answered("notes"), answered("links")
    write(out / "notes.json", [{"i": i, "title": books[i]["title"], "author": books[i]["author"],
                                **{f: notes[k].get(f) for f in ("like", "skip", "heavy", "spoil")}}
                               for i in picked if (k := tuple(key(books[i]))) in notes])
    write(out / "links.json", [{"i": i, "title": books[i]["title"], "links": [
        {"b": index[tuple(x["to"])], "title": x["to"][0], "why": x["why"], **({"stretch": True} if x["stretch"] else {})}
        for x in links[k]["links"] if tuple(x["to"]) in index]}
        for i in picked if (k := tuple(key(books[i]))) in links])
    left = [f'{books[i]["title"]}: {", ".join(g)}' for i in picked if (k := tuple(key(books[i]))) in notes
            and notes[k]["like"] and (g := giveaways(books[i], notes[k]))]
    print(f"{len(left)} notes still share a word with their title:", "; ".join(left))
    print(f"{len(picked)} books, {bad} batches failed or skipped, ${budget.spent():.2f} spent so far at API prices")
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
