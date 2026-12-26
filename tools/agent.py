#!/usr/bin/env python3
"""The person's own agent, working beside the open app: read their taste, choose, hand back picks, mark books (D59).

    python3 tools/agent.py shelf [WORDS]             the books they know, and what they thought
    python3 tools/agent.py ask [--spoil]             the question the app would ask: their taste, a short list, the rules
    python3 tools/agent.py search funny space --max-pages 300     other books in this copy, by word, length or mood
    python3 tools/agent.py pick picks.json           hand back up to six picks, each with a note ("-" reads stdin)
    python3 tools/agent.py note note.json            the same for books they asked about, leaving their picks alone
    python3 tools/agent.py mark "Piranesi" --rating loved         one book they told you about
    python3 tools/agent.py mark --file books.json    several: [{"title", "author", "state", "rating", "again"}]

It needs the app open from `python3 tools/serve.py --mirror`. That server copies what the page shares to
nextbook-live.json, which this reads. Changes go in app/data/inbox.js (tools/inbox.py), which the page reads once, checks
and can undo. Every write waits for the page and prints what it took and what it left out.

Only the page scores, chooses and checks; nothing here decides what fits the person. Standard library only, no network.
Give the notice in the use-nextbook skill before the first read or write.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
if str(TOOLS) not in sys.path:
    sys.path.insert(0, str(TOOLS))

import inbox  # noqa: E402  the one writer for the page's inbox, and the app's way of spelling a key

ROOT = TOOLS.parent
MIRROR = ROOT / "nextbook-live.json"
KNOWN = ("read", "reading", "stopped")
AUDIENCE = {"adult": "ADULT", "teen": "TEEN", "child": "JUVENILE"}
WAIT = 12.0                      # seconds: the page looks for changes every second, every two in a hidden tab


class AgentError(ValueError):
    """Nothing was changed; the message is one plain sentence."""


# --- what the page shares --------------------------------------------------------------------

def shared(path=None) -> dict:
    try:
        doc = json.loads(Path(path or MIRROR).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        doc = None
    if not isinstance(doc, dict) or doc.get("schema") != "nextbook/shelf-1" or not isinstance(doc.get("entries"), list):
        raise AgentError("The app is not sharing a shelf. Run `python3 tools/serve.py --mirror` and open the address it prints.")
    return doc


def said(entry) -> str:
    words = [entry.get("state") or "", {"not-for-me": "not for me"}.get(entry.get("rating"), entry.get("rating") or "")]
    return ", ".join([w for w in words if w] + (["would read again"] if entry.get("again") is True else []))


def shelf_lines(doc, words="", state=None, limit=40) -> list:
    entries = [e for e in doc["entries"] if (not state or e.get("state") == state)
               and inbox.norm_text(words) in inbox.norm_text(f"{e.get('title', '')} {e.get('author', '')}")]
    lines = [f"{'Practice shelf (made up)' if doc.get('which') == 'practice' else 'Their own shelf'}: {len(entries)} books."]
    lines += [f"{e.get('title', '')} | {e.get('author', '')} | {said(e)}" for e in entries[:limit]]
    if len(entries) > limit:
        lines.append(f"... and {len(entries) - limit} more. Use --limit, or name a book.")
    return lines


def question(doc, spoil=False) -> str:
    text = (doc.get("finder") or {}).get("askSpoil" if spoil else "ask")
    if not text:
        raise AgentError("This page has not shared a short list. Reload it, and check that it has the Find a book screens.")
    return text + ("\n\nYou are working beside the app, so do not show the person the JSON. Save it to a temporary file and run:"
                   "\n  python3 tools/agent.py pick THAT_FILE\nThe page checks it, shows the picks and says what it left out. If "
                   "they asked for something this list lacks,\nlook further with `python3 tools/agent.py search WORDS`: any id it "
                   "prints may be picked too.")


# --- the books in this copy ------------------------------------------------------------------

def load(name) -> dict:
    try:
        doc = json.loads((ROOT / "data" / name).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return doc if isinstance(doc, dict) else {}


def every_work() -> list:
    """Every book in this copy, with its subjects, mood and pace as plain words."""
    labels = {**(load("starter.json").get("facets") or {}), **(load("slice.json").get("facets") or {})}
    tags = load("tags.json").get("works") or {}
    out = []
    for work in (w for works in inbox.works_by_title().values() for w in works):
        tag = tags.get(work.get("groupKey")) or {}
        about = [str(f).split(":", 1)[-1].replace("-", " ") if str(f).startswith(("mood:", "pace:")) or f not in labels
                 else labels[f].get("label") or "" for f in work.get("facets") or []]
        out.append({**work, "about": list(dict.fromkeys(about + (tag.get("mood") or []) + ([tag["pace"]] if tag.get("pace") else [])))})
    return out


def words_of(work) -> str:
    facets = work.get("about") or []
    return " " + inbox.norm_text(" ".join([str(work.get("title")), str(work.get("author")), str(work.get("contentType") or ""), *facets])) + " "


def search(works, words, doc=None, max_pages=None, limit=25, audience=None) -> list:
    """Works that hold every word, minus what the person knows or has passed on. In list order: nothing is scored here."""
    wanted = inbox.norm_text(" ".join(words)).split()
    have = {inbox.norm_text(e.get("title")) for e in (doc or {}).get("entries", [])}
    passed = set(((doc or {}).get("finder") or {}).get("passed") or [])
    out = []
    for work in works:
        text = words_of(work)
        if inbox.norm_text(work.get("title")) in have or work.get("id") in passed or any(" " + w not in text for w in wanted):
            continue
        if audience and work.get("audience") != audience:
            continue
        if max_pages and not 0 < int(work.get("pages") or 0) <= max_pages:
            continue
        out.append(work)
    return out[:limit]


def work_line(work) -> str:
    pages = f"{work['pages']} pages" if work.get("pages") else "length unknown"
    return " | ".join([str(work.get("id")), str(work.get("title")), str(work.get("author")), pages, ", ".join(work.get("about") or [])])


# --- handing something back ------------------------------------------------------------------

def marked(doc, title, author="", state=None, rating=None, again=None, index=None) -> dict:
    """The whole entry to write: what the shelf already says, with only the named things changed."""
    index = inbox.works_by_title() if index is None else index
    name, by = inbox.norm_text(title), inbox.norm_text(author)
    if not name:
        raise AgentError("A book needs a title.")
    if state and state not in inbox.STATES:
        raise AgentError(f"{state} is not a state. Use one of: {', '.join(inbox.STATES)}.")
    if rating and rating not in inbox.RATINGS:
        raise AgentError(f"{rating} is not a rating. Use one of: {', '.join(inbox.RATINGS)}.")
    mine = [e for e in doc["entries"] if inbox.norm_text(e.get("title")) == name and (not by or inbox.norm_text(e.get("author")) in ("", by))]
    if len(mine) > 1:
        raise AgentError(f"More than one book on the shelf is called {title}. Say who wrote it with --author.")
    if mine:
        entry = dict(mine[0])
    else:
        work = inbox.match_work(title, author, index)
        if not work and not by and len(index.get(name) or []) > 1:
            raise AgentError(f"More than one book is called {title}: by " + ", ".join(str(w.get("author")) for w in index[name]) + ". Say which with --author.")
        entry = inbox.record_for(work["title"] if work else title, work["author"] if work else author, state="want", work_id=work["id"] if work else None)
        if work:
            entry["groupKey"] = work.get("groupKey")
    if rating or again:
        # An opinion means it was read, unless they are partway through it or gave it up.
        entry["state"] = state or (entry.get("state") if entry.get("state") in KNOWN else "read")
    elif state:
        entry["state"] = state
    if rating:
        entry["rating"] = rating
    if again is True:
        entry["again"] = True
        entry["rating"] = entry.get("rating") or "loved"
    elif again is False or entry.get("rating") == "not-for-me":
        entry.pop("again", None)
    return entry


def answer(text) -> list:
    """The notes in an answer: a JSON list, or one object."""
    try:
        value = json.loads(text)
    except ValueError:
        raise AgentError("That is not valid JSON, so nothing was handed over.") from None
    value = [value] if isinstance(value, dict) else value
    if not isinstance(value, list) or not value or any(not isinstance(v, dict) or not v.get("id") for v in value):
        raise AgentError('That needs to be a JSON list of picks, each with an "id" from the list.')
    return value


def waiting(doc, out_dir=None) -> "dict | None":
    """A note written earlier that the page has not read yet. Writing over it would lose it."""
    try:
        text = (Path(out_dir or inbox.OUT_DIR) / "inbox.js").read_text(encoding="utf-8")
        old = json.loads(text[text.index("{"):text.rindex("}") + 1])
    except (OSError, ValueError):
        return None
    if old.get("id") in (doc.get("applied") or []) or old.get("which", doc.get("which")) != doc.get("which"):
        return None
    return old


def hand_over(doc, records=(), picks=None, notes=None, out_dir=None) -> dict:
    new = inbox.build(list(records))
    new["which"] = doc.get("which")
    old = waiting(doc, out_dir)
    if old:
        keys = {r["key"] for r in new["records"]}
        new["records"] = [r for r in old.get("records") or [] if r.get("key") not in keys] + new["records"]
        if not picks and not notes:
            picks, notes = old.get("picks"), old.get("notes")
    if picks:
        new["picks"] = picks
    if notes:
        new["notes"] = notes
    inbox.write_doc(new, out_dir)
    return new


def outcome(note_id, path=None, wait=WAIT) -> "dict | None":
    """What the page said about this note, or None when it has not read it in time."""
    end = time.monotonic() + wait
    while True:
        try:
            helper = shared(path).get("helper") or {}
        except AgentError:
            helper = {}
        if helper.get("id") == note_id:
            return helper
        if time.monotonic() >= end:
            return None
        time.sleep(0.3)


def outcome_lines(seen) -> list:
    if seen is None:
        return ["Written, but the page has not read it yet. It will when it is next loaded: the tab may be closed, or showing "
                "“New version ready” because the person is typing. Do not write it again."]
    if seen.get("error"):
        return ["The page did not take it: " + seen["error"]]
    lines = []
    if seen.get("count"):
        lines.append(f"Changed on the shelf: {seen['count'] - seen.get('kept', 0)}.")
    if seen.get("picked"):
        lines.append(f"On the page now, with your words: {seen['picked']}.")
    lines += ["Left out: " + r for r in seen.get("reasons") or []]
    return (lines or ["The page found nothing it could use."]) + ["The page has an Undo."]


# --- the command -----------------------------------------------------------------------------

def read_input(name) -> str:
    try:
        return sys.stdin.read() if name == "-" else Path(name).read_text(encoding="utf-8")
    except OSError as err:
        raise AgentError(f"{name} could not be read: {err.strerror or err}") from None


def parser():
    ap = argparse.ArgumentParser(prog="python3 tools/agent.py", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="do", required=True)
    p = sub.add_parser("shelf", help="the books they know, and what they thought")
    p.add_argument("words", nargs="*")
    p.add_argument("--state", choices=inbox.STATES)
    p.add_argument("--limit", type=int, default=40)
    p = sub.add_parser("ask", help="their taste, a short list and the rules for a note")
    p.add_argument("--spoil", action="store_true", help="they asked for the whole story")
    p = sub.add_parser("search", help="other books in this copy")
    p.add_argument("words", nargs="*", help="a title, author, subject, kind or mood; every word must match")
    p.add_argument("--max-pages", type=int)
    p.add_argument("--for", dest="audience", choices=("adult", "teen", "child"), default="adult")
    p.add_argument("--limit", type=int, default=25)
    for name, text in (("pick", "hand back up to six picks"), ("note", "words about books they asked about")):
        sub.add_parser(name, help=text).add_argument("file", help='the JSON answer, or "-"')
    p = sub.add_parser("mark", help="what they told you about a book")
    p.add_argument("title", nargs="?")
    p.add_argument("--author", default="")
    p.add_argument("--state", choices=inbox.STATES)
    p.add_argument("--rating", choices=inbox.RATINGS)
    p.add_argument("--again", action=argparse.BooleanOptionalAction, help="they would (or would not) read it again")
    p.add_argument("--file", help="a JSON list of books instead of one title")
    return ap


def run(args) -> list:
    doc = shared()
    if args.do == "shelf":
        return shelf_lines(doc, " ".join(args.words), args.state, max(1, args.limit))
    if args.do == "ask":
        return [question(doc, args.spoil)]
    if args.do == "search":
        found = search(every_work(), args.words, doc, args.max_pages, max(1, args.limit), AUDIENCE[args.audience])
        return [work_line(w) for w in found] or ["Nothing in this copy has all of those words. Try fewer, or the find-books skill to ask the library."]
    if args.do == "mark":
        if bool(args.title) == bool(args.file):
            raise AgentError("Name one book, or give --file.")
        index = inbox.works_by_title()
        if args.file:
            books = answer_books(read_input(args.file))
            records = [marked(doc, b.get("title"), b.get("author") or "", b.get("state"), b.get("rating"), b.get("again"), index) for b in books]
        else:
            if not args.state and not args.rating and args.again is None:
                raise AgentError("Say what to change: --state, --rating or --again.")
            records = [marked(doc, args.title, args.author, args.state, args.rating, args.again, index)]
        note = hand_over(doc, records)
    else:
        notes = answer(read_input(args.file))
        note = hand_over(doc, picks=notes) if args.do == "pick" else hand_over(doc, notes=notes)
    return outcome_lines(outcome(note["id"]))


def answer_books(text) -> list:
    try:
        books = json.loads(text)
    except ValueError:
        books = None
    if not isinstance(books, list) or not books or any(not isinstance(b, dict) for b in books):
        raise AgentError("That file is not a JSON list of books, so nothing was written.")
    return books


def main(argv=None) -> int:
    try:
        print("\n".join(run(parser().parse_args(argv))))
    except (AgentError, inbox.InboxError, OSError) as err:
        print(f"agent: {err}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
