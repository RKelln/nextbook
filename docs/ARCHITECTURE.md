# Architecture

Thin on purpose. The app decides and routes; the library owns the record. Rewritten 2026-11-03 from the first draft:
same thesis, now with the shapes pinned down so a task can be built without making a design call. Brought up to date
2026-12-25 for the matchmaker screens (D47 to D59).

## The picture

```
 build time (a developer's machine, network on)          run time (anyone's browser, works offline)

 adapters/bibliocommons/ ─fetch search pages─▶ .cache/          app/index.html
      │            (robots.txt; paced, cached)             ├─ core/      the matchmakers and the foundation
      ▼                                                    ├─ modes/     one file each: choose six, say why
 data/slice.json  ◀── normalise, dedupe, drop blurbs       ├─ data/      starter, slice, tags... (generated .js)
 data/tags.json   ◀── our own words, by hand               └─ localStorage: two shelves, never mixed
 data/practice.json                                                │
      │                                                            ▼
      └── tools/gen_data.py ──▶ app/data/*.js          a link out to the library's own page for the book
```

Nothing at run time talks to the library's catalogue. It cannot: the catalogue sends no CORS header (measured,
`RESEARCH.md`). `core/net.js` makes the only two kinds of request there are: Open Library, for covers and for a title a
person looks up (D52), and the library's events service, after a button press (D45). Each can be turned off.

## The data files

Canonical JSON in `data/` (`starter`, `slice`, `tags`, `practice`, `services`, and when present `found` and `events`), validated by
`data/*.schema.json`, and turned into
`app/data/<name>.js` (`Nextbook.data.put('<name>', {...})`) by `tools/gen_data.py` so the folder works from
`file://`. `tools/build.py` inlines them as `<script type="application/json" id="nb-<name>">` blocks instead.
`Nextbook.data.get(name)` reads whichever is present, inside `try`/`catch`, and returns `null` on failure; the shell
then shows a plain sentence ("The book list did not load. The rest of the app still works.").

### `slice.json`, the starting list

**For now (D28) it is made from the 60-book pack** by `adapters/pack/pack_to_slice.py`: 60 real books with our own facets,
search links instead of record links (`library.recordUrl` is `null`), `section:` and `contentType` derived from the
pack's genres through one table, and `formats: []`. Every mode on the menu runs on it. Real catalogue records join it
when a person's helper finds books (`found.json`, below), and a found record of a pack book enriches that book (its
record id, call number, formats, subjects) instead of adding a second copy.

**Later (T8.11)** a batch slice from catalogue search pages has the same shape, built by
`adapters/bibliocommons/build_slice.py`. The example below is that shape. Never edited by hand, either way.

```json
{
  "schema": "nextbook/slice-1",
  "library": {
    "name": "Toronto Public Library",
    "recordUrl": "https://tpl.bibliocommons.com/v2/record/{id}",
    "searchUrl": "https://tpl.bibliocommons.com/v2/search?searchType=keyword&query={q}",
    "idPattern": "^S\\d+C\\d+$"
  },
  "fetched": "2026-11-10",
  "sources": [{ "url": "https://tpl.bibliocommons.com/v2/search?...", "fetched": "2026-11-10", "bibs": 63, "works": 20 }],
  "facets": {
    "topic:wizards":        { "label": "wizards",                 "kind": "topic",   "works": 7 },
    "bisac:science-fiction":{ "label": "science fiction",         "kind": "bisac",   "works": 31 },
    "section:500":          { "label": "the science shelves (500s)", "kind": "section", "works": 12 }
  },
  "works": [
    {
      "id": "S234C4805630",
      "groupKey": "turbulent_sun_...",
      "title": "The Turbulent Sun",
      "subtitle": "A Natural History of Our Cosmic Origins and Future",
      "author": "Leon Golub",
      "authorKey": "golub, l",
      "year": 2026,
      "formats": ["BK"],
      "contentType": "NONFICTION",
      "audience": "ADULT",
      "language": "eng",
      "callNumber": "523.58 GOL",
      "series": [],
      "facets": ["topic:heliosphere-astrophysics", "topic:solar-activity", "topic:sun", "section:500", "genre:history"]
    }
  ]
}
```

- **One entry per work** (`groupKey`). `id` is the record of the preferred manifestation: `BK`, then `LPRINT`, then
  `EBOOK`, then `EAUDIOBOOK`, then anything. `formats` lists every format seen for the work.
- **`facets` is a dictionary** of every facet that survived, with a display `label` (used in reason sentences) and how
  many works carry it. A facet carried by only one work cannot match anything and is dropped at build time.
- **`sources` says where the works came from.** A catalogue search gives `{url, fetched, bibs, works}` with a URL; the
  pack gives `{kind, name, version, fetched, books, works}`, because it has no URL (D28). The app never reads it; it is
  there so a slice can say how old it is and what it was built from.
- **The URL templates live in the slice**, not in the app. That is what keeps the app library-generic (D10). The app
  never contains `bibliocommons`.
- **No `description`, no `jacket`, no `rating`.** The build fails if any appears.

How raw subject headings become facets is specified in `DATA.md`, "From headings to facets".

### `tags.json`, our own words

Hand-written, keyed by `groupKey`. This is where the things the catalogue does not carry live: mood, pace, and a
one-line note in our own words. Seeded from the reading pack (books with mood, pace and a note, written for the
workshop rather than copied from a publisher).

```json
{
  "schema": "nextbook/tags-1",
  "vocab": { "mood": ["quiet","dark","hopeful","funny","tense","warm","strange","sad"], "pace": ["slow","steady","fast"] },
  "works": {
    "dispossessed_...": { "mood": ["quiet","strange"], "pace": "slow",
                          "note": "Two worlds, one that owns things and one that does not, and a physicist stuck between them." }
  }
}
```

At load, tags become facets on the work (`mood:quiet`, `pace:slow`) with labels "quiet books", "a slow pace". Modes that
need mood or pace (challenge, time-box) work only on tagged works and must say how many untagged works they skipped.

### `starter.json`, the big list (D47 to D50)

1,653 books people borrow, in the shape of a slice work plus `cover` (an Open Library cover number), `pages`, and `checked`
(`library`, `open` or none: where the kind of book was confirmed). Mood, pace and subjects are a model's tags, and the page
says so. A book the slice also has is folded into the slice's entry, which leaves 1,679 in all. `tools/starter/README.md`
says how it was made. A workshop starter leaves it out, and the app works without it.

### `services.json`, the outside addresses (D52)

The Open Library search and cover templates, and the links to three AI chats. Page code holds no address of its own.

### `found.json`, books found on request (D26)

The slice is what the app knows before anyone asks. `found.json` is what a person's agent fetched because they asked:
"find me books about birds", "find this book I typed". `tools/find.py` runs one catalogue search through the adapter
(paced as on demand, `DATA.md`), normalises the records with the same rules as the slice, and merges them in:

```json
{ "schema": "nextbook/found-1", "searches": [{ "query": "birds toronto", "fetched": "2026-11-07T11:40:00Z", "works": 18 }],
  "facets": { "topic:birds": { "label": "birds", "kind": "topic", "works": 9 } },
  "works": [ { "...same shape as a slice work...": "", "found": { "query": "birds toronto" } } ] }
```

At load, found works join the pool (`ctx.works`) beside the slice, each marked with `found`, and their facets join the
dictionary. Singletons are kept here: a found book is there because of this person. A work already in the slice is not
duplicated. The shelf screen says "Your helper found 18 books for 'birds toronto'" with a Clear button, and typed books
whose title and author now match a found work are linked to it, so they gain subjects.

This is the workshop's route to real, context-driven requests: the person asks in words, the agent fetches, the page
reloads. It needs an agent with a terminal, so the hosted copy does not have it; there, "Look in Open Library" beside a search
box finds a book the list lacks (D52).

### `practice.json`, the practice shelf

A list of shelf entries (shape below) pointing at slice works, with states and ratings already set, so the app has
something to show in its first second. Twelve of the pack's books.

### `events.json`, the events snapshot (last in priority, D30)

A dated snapshot of one branch's events from the library's feed, made ahead by `adapters/bibliocommons/events.py`
(the feed has no CORS either): `{fetched, branch, window, source, events: [{id, title, start, end, branch, virtual,
categories, summary, url}]}`. `summary` is the library's own event text, at most 300 characters, shown with a link to
the event page. The app always shows the snapshot's date. It is the list a copy opens with, the offline list, and the
fallback when the latest list cannot be had (D45). The snapshot is one branch's; events from every branch are live only.

### The latest list (D45)

`core/net.js` is the only network code in the app. The slice's `library.events` says where the list lives
(`{service: "togather", apiUrl, organizerIds, days}`), so no library is named in code and another library is one
file. The screen's button turns it on; the choice is `nextbook1:events-live` in `localStorage`, and the saved list
(`nextbook1:events`, trimmed to the event shape, fresh for 12 hours) is read back before any request. One request chain
per organiser id, one at a time, pages of 200 followed by `next_cursor`, repeats removed by id; one chain that fails does
not sink the rest, and a partial result is used and re-asked next time. Each item becomes the snapshot's event shape:
local wall-clock times, a tidied place name as `branch`, `summary` at most 300 characters with a leading "More info:"
pointer dropped, `url` the event's own page on the service (the list carries no source link). "Stop" aborts the requests on their way and nothing fetched afterwards is saved. Today, the query window and the stamp
use the library's time zone (`library.events.timeZone`). Event links must be on the events host (an online event's own page
may be on one of the library's hosts named in the slice), also when read back from the saved list. Requests send no
referrer and one refresh has a two-minute deadline. A chain cut short by a page or event cap is reported as partial.
Any failure shows the saved list, then the snapshot, with one plain line. `ctx.events` and the event picker read the same current list through the
shell; a mode gets `ctx.events` and nothing to ask with, and the contract check fails a mode that names the network module
(it is a lint on honest code, not a sandbox). The picker lists what the screen is looking at (its branch and
week), at most 150 options and always the chosen event (D35), and says when it is a part.

In a workshop copy `net.js` reports itself unavailable: the screen shows no button and nothing is ever requested. The
one-file build carries a Content-Security-Policy (`tools/build.py`): each inline script by its hash, `connect-src` the
events host from the slice (or `'none'`), no frames, no network images. A file built in a workshop folder allows inline
scripts instead of listing hashes, because a person changes that file by hand and a hash would blank the page at the first
edit; the connection rule is the same. A folder copy has none, because a policy for `file://` buys little and breaks easily.

### Travel times (D45)

`tools/distance-map.py` writes `data/distance-map.json` and `app/data/distance.js` for one start point, and the events
screen reads them through `core/travel.js`: a folder copy loads `app/data/distance.js` by itself, and any copy can take the
JSON with "Add your travel times", kept as the cleaned map in `nextbook1:travel` of that browser only. The file is read as
untrusted input (known fields only, numbers range-checked, text shown as text, the start point dropped). Event places are
matched to branches by normalised name or a listed alias, nothing fuzzier; an event with no match or no time is kept and
says so. The files are gitignored, never packed into any build, never copied to the starter, and never in a shelf export or
a mirror file, because times from one point show where the point is.

## The shelf

Kept in `localStorage`. Three keys, never mixed (what the matchmakers remember is separate, below):

- `nextbook-own-v1`, the person's own shelf.
- `nextbook-practice-v1`, the practice shelf: filled from `practice.json` on first use, with a banner that says it is
  practice, a switch to the own shelf, and a reset that refills it. Reset never touches the other keys.
- `nextbook-others-v1`, friends' shelves: each an exported shelf file added with "Add a friend's shelf" and a name.
  Never merged into the person's own; swap and club season read them as `ctx.others`.

A fourth key, `nextbook-which-v1`, holds one value: which shelf the person was last using, so a reload lands where
they left off. In a workshop copy it always says practice. It is not a shelf and is never merged with one.

**In a workshop copy** (`app/data/workshop.js` sets the flag) the practice shelf is the only shelf: the switch is
replaced by "On this computer, use the practice shelf. Your own books go in at home, on your own computer.", and the
library import is off. The app says this itself, so the rule does not depend on the agent's brief.

**When storage fails** (some browsers on `file://`, private windows), the store keeps the shelf in memory and the page
says "This browser is not saving. Export before you close it." It never shows a blank page.

Each mode's last inputs and its shuffle seed are kept too, so blind date shows the same three after a reload until
"Shuffle".

```json
{
  "schema": "nextbook/shelf-1",
  "exported": "2026-11-10T14:03:00Z",
  "entries": [
    { "key": "w:dispossessed_...", "id": "S1234C567", "groupKey": "dispossessed_...",
      "title": "The Dispossessed", "author": "Ursula K. Le Guin",
      "state": "read", "rating": "loved", "updated": "2026-11-10T14:00:00Z" }
  ]
}
```

- `state` is one of `want`, `hold`, `reading`, `read`, `stopped`. `rating` is `loved`, `liked`, `ok`, `not-for-me` or `null`.
- Optional `again: true` means read, and would read again (D53). It counts as loved unless rated otherwise.
- Optional `from` says where an entry came from when it was imported (`tpl-shelf`, `goodreads`, ...), and optional
  `stars` keeps a 1 to 5 rating exactly as the other system gave it. Neither changes the weights; they keep an import
  honest and reversible. Unknown keys on an entry are kept and exported untouched.

### Lining up with the library's own shelves

BiblioCommons (TPL's catalogue, and many other libraries') already keeps shelves for a signed-in person, so ours must
line up with theirs without a lookup table nobody wrote down:

| Library shelf | Our `state` | Library stars | Our `rating` |
|---|---|---|---|
| For Later | `want` | 5 | `loved` |
| In Progress | `reading` | 4 | `liked` |
| Completed | `read` | 3 | `ok` |
| (none) | `stopped` | 1 or 2 | `not-for-me` |
| (none: a hold is not a shelf) | `hold` | | |

Measured on a saved shelf page (`DATA.md`): the codes are `for_later`, `in_progress`, `completed`, and `rating` is out of
10 (stars times two; `0` is unrated). The number is kept exactly; only its bucket is compared. A half star has no
separate bucket, so it lands on the nearer one of the ten — 9 is loved, 7 is liked, 5 is ok — which is the rule the
import readers use too.

`hold` is ours alone (D42). The library keeps holds apart from its shelves, and a held book usually sits on For Later
too, so when the merge compares with the library a `hold` counts as `want`: For Later unchanged never undoes a hold,
and a book the library moved to In Progress or Completed takes the library's answer. Only the person sets `hold`, by
hand, with "Yes, it's on hold" after "Sign in and hold", or by bringing in a saved On Hold page (D43): a held
book becomes `hold` unless it is past `want` here, and from a whole list a `hold` the list lacks goes back to `want`.

In code this is one table, `Nextbook.library` in `app/core/base.js`: each shelf's code, its state, the key of its
address in the library's `account` block, and its words; plus `seenAs`, which says how a state with no shelf of its
own (`hold`) looks there. The readers, the merge, the export and the shell all ask it, so a page added to the library's
side is one row there, not five edits. The table is BiblioCommons', not TPL's: every BiblioCommons library has the same
pages, and only their addresses (the slice's `library.account`) differ.

The pages it does not cover yet, with what each could mean here. My Collections is the three shelves above. My
Borrowing is three more lists, and Lists are the person's own:

| Library page | Could mean | Which way |
|---|---|---|
| My Borrowing: On Hold | `hold`, set and cleared by an import: **read since D43** | in only: the app never places a hold |
| My Borrowing: Checked Out | a question, "set these to Reading?" (borrowed is not reading) | in only |
| My Borrowing: Borrowing History | a question, "did you read these?"; only kept if the person turned history on | in only |
| Lists (made and shared by the person) | no state; perhaps a second shelf for swap or club-season | link only for now |

Only On Hold is read (D43, `readHolds` in `app/core/library-shelf.js`, applied by `applyHolds` in `merge.js`); it is
not a shelf, so it is not a row of `Nextbook.library`. Each of the others needs a saved page measured first (`DATA.md`),
read for its shape only.

Entries from the slice are keyed by the library's own `groupKey` and record id, so a shelf brought in from the library
lands on the same works with no fuzzy matching — which is what `app/core/library-shelf.js` relies on. The shapes were
fixed before it was built, so it needed no migration.
- `key` is `w:<groupKey>` for a book from the slice, and `t:<normalised title>|<normalised author>` for a book typed in.
  A typed book that matches a slice work (same normalised title and author) is linked to it on entry.
- A typed book with no match keeps `id` and `groupKey` null. It has no facets, so it does not move the profile, and it
  still gets a link: the library's search page for its title and author.
- **Two addresses are two shelves.** `localStorage` belongs to the page's address, so the folder opened as a file, the
  same folder served by `tools/serve.py`, and the one-file take-home each have their own shelves. Move a shelf between
  them with export and import, and say so wherever the app is handed over (a Search Desk lesson).
- **Export** writes this shape to `nextbook-shelf-<date>.json`. **Import** merges by `key`; on a clash, the newer
  `updated` wins, and the app says how many it added, changed and kept.

### Weights

| Entry | Weight |
|---|---|
| rating `loved` | 3 |
| rating `liked` | 2 |
| rating `ok`, or state `read` with no rating | 1 |
| state `reading` | 0.5 |
| state `stopped` with no rating | -1 |
| rating `not-for-me` (any state) | -2 |
| state `want` | 0 (it is a wish, not evidence; modes may use it as a target) |
| state `hold` | 0 (on hold at the library: still a wish, one step nearer) |

## The scoring core (`core/score.js`, pure)

No embeddings (D5). Everything here is a plain function with a unit test.

- `profile(entries)` returns `{ weights: {facet: number}, authors: {authorKey: number}, evidence: {facet: [entry...]}, rated: n }`.
  Each entry adds its weight to every facet of its work, and to its author. `evidence` remembers which shelf entries
  produced each facet, so a reason can name a book.
- `score(work, profile)` returns `{ score, parts: [{facet, label, weight}] }`. The facet part is the sum of
  `profile.weights[f] * kindWeight(f)` over the work's facets, divided by `sqrt(number of facets)` so a heavily
  catalogued work does not win on label count (the first draft divided by the count, which punished well-catalogued
  books too hard). The author part is `2 * profile.authors[authorKey]`, as its own entry in `parts`. Negative parts
  are kept: they explain a low score.
- `kindWeight`: `topic` 1, `genre` 1, `bisac` 0.75, `series` 1.5, `mood` 1, `pace` 0.5, `section` 0.5,
  `audience` 0. One table in one place, so a participant can change it and see what moves.
- `similar(a, b)` returns `{ score, shared: [facet...] }` between two works: the same weighted overlap, symmetric. Used
  by walks (journey, ladder).
- `sections(works)` groups works by their `section:` facet (Dewey hundreds, or the fiction shelf words). Survey and
  blind date use it, because "a part of the library you never visit" is literally a shelf.

Ties break by `id`, so the same shelf always gives the same six.

## Reasons (`core/reason.js`, pure)

`reason(parts, opts)` turns the two strongest positive parts into one sentence:

- author: "You rated Ursula K. Le Guin well already."
- two facets: "Matches books about wizards and science fiction on your shelf."
- one facet with evidence: "Shares the Earthsea series with A Wizard of Earthsea, which you loved."
- negative evidence, when a mode asks for it: "Not much like your shelf, which is the point: you have no history."

Modes may write their own sentence, but it must name evidence (a facet label, a book, an author or a rule). The
contract check rejects an empty `why` and the stock phrase "a small match". A reason is at most 200 characters.

## Modes (`app/modes/`, the participants' slot)

A mode is one file that registers one object. The full contract, with an example, is `docs/CONTRACT.md`; the shape:

```js
Nextbook.mode({
  id: 'more-by', name: 'More by them', purpose: 'Other books by authors you rated well.',
  shape: 'list',                 // 'list' or 'path'
  allowShelf: false,             // optional: true when picks may already be on the shelf
  inputs: [],                    // optional: [{id:'seed', kind:'book'|'shelf-book'|'facet'|'facets'|'text'
                                 //   |'number'|'choice'|'event', label}]
  strings: { ... },
  logic: { ... },                // pure helpers, tested by the mode's check file
  choose(ctx, input) { return { picks: [{ id, why, group?, step? }], note?, ask?: { question, books } }; }
});
```

A mode **does not draw anything**. The shell draws every result the same way: six cards (or an ordered path), the
reason on each, the library link, the model box. That keeps a beginner's file small, makes every mode comparable at
show-and-tell, and lets the shell enforce the rules instead of trusting each mode:

- every `id` must exist in the slice; unknown ids are dropped and named on screen;
- every pick needs a `why`; a pick without one is dropped and named;
- at most six picks, list or path, no repeats, nothing already on the shelf unless the mode says `allowShelf`;
- no picks and no `note` is an error the person sees: "This mode found nothing and did not say why."

`ctx` is the only thing a mode touches: the slice, the shelf, the profile, `score`, `similar`, `reason`, `sections`,
`labelOf`, `tagsOf`, a seeded `random()` (so blind date is repeatable in a test), other imported shelves (swap, club),
and `t()` for strings. It has no DOM and no storage.

`app/modes/list.js` lists the modes to load, and nothing else. The menu of ideas is `docs/modes/`, read by people
and their agents; the app never shows modes that are not built. A listed mode whose file is missing or throws shows a
card saying it did not load, and the rest of the app carries on (Search Desk's "missing is fine").

Around every result the shell adds what no mode should rewrite: the cards and links, "Want to read" and "Read it"
buttons on each card (the mode runs again after either), the mode's last inputs remembered in this browser, and the
model box. `CONTRACT.md` section 8.

The contract code is ported from Search Desk's `core/contract.js`: the banned-word scan runs over every function of
the registered mode (`fn.toString()`, comments stripped), which works in a page with no file access, and
`Nextbook.check(id, (t, mode) => ...)` with `t.ok` and `t.eq` is the same check API. The command-line runner is
ported from `checks/run.js` and `checks/check.sh`, so it runs under Node and under `osascript` on a Mac with no
Node.

## Bringing in the library's shelf: one-way sync (D20, D23, D25)

The library's shelves flow **into** the app, as often as the person likes; nothing flows back. Where the two disagree
because of something the person did here, the app lists it so they can fix it at the library with one click, which is
the only way anything changes there.

### The memory that makes it smart

Every entry that came from the library keeps what the library said **the last time it was brought in**:

```json
"library": { "itemId": 2997315199, "id": "S234C4805630", "shelf": "completed", "rating10": 8,
             "dateAdded": "2026-04-07", "seen": "2026-11-03T16:44:00Z", "ignore": null }
```

On the next import each book has three values: **B**, the library's last time (`library`); **L**, the library now;
**A**, the app now. States and ratings compare through the table in "Lining up with the library's own shelves", with
ratings compared in buckets (5 = loved, 4 = liked, 3 = ok, 1 to 2 = not-for-me), so 9/10 and "loved" agree.

| What happened | Rule | The person sees |
|---|---|---|
| New at the library, not here | add it, `from: library-shelf` | counted in "Added" |
| Changed at the library, not here (`L ≠ B`, `A = B`) | follow the library, quietly | counted in "Updated from the library" |
| Changed here, not at the library (`L = B`, `A ≠ B`) | keep ours | listed in **Tidy up at the library** |
| Changed in both, differently (`L ≠ B`, `A ≠ B`, `A ≠ L`) | keep ours for now | listed in **Which is right?**, with both sides |
| Changed in both, the same way (`A = L`) | nothing to do | nothing |
| Gone from the library shelf | keep it, mark it | listed only if the import was complete (below), as "No longer on your library shelf" |
| On the app's shelf, never at the library | nothing to do | optionally listed under "Not at the library yet" |
| First import, and the book is already here from the slice | treat ours as A with no B | same as "changed in both" when they disagree |

The memory B is updated to L on every import, whatever the person decides, so a difference is asked about once.

### What the person sees

- **One button on the shelf screen:** "Bring in my library shelf". It says plainly: save your shelf pages from the
  library's site, choose the files, delete them afterwards. The import reads the shelf and the book records and
  nothing else in the file.
- **A report in words, with one Undo for the whole import** (a Search Desk lesson: every bulk change can be undone):
  "Added 12. Updated 3 that changed at the library. 2 are different here. 1 needs you to choose."
- **"Tidy up at the library (N)"** on the shelf screen: each book with "Here: read, loved. At the library: For Later."
  and three choices: **Open at the library** (the record page, where the shelf buttons are), **Use the library's**
  (copy L into the app), **Leave it** (remembered in `ignore` until either side changes again, so the list never nags).
- **"Which is right? (N)"**: the same row with both sides, and "Keep mine" or "Use the library's".
- **"Last brought in from the library: Nov 3"** next to the button. It is a snapshot, and the page never pretends
  otherwise.

### The edges

- **Partial files.** A saved page may carry each shelf's total; measured pages do not (DATA.md, 2026-11-04). When a
  total is there and the items fall short, the merge says "Your Completed shelf was not fully saved, so nothing was taken off it." When no total is there at
  all, the shelf is **unknown**: the import says nothing about it, and still **nothing is treated as removed from an
  incomplete or uncounted shelf.**
- **Editions.** Match on `groupKey`, not on record id: the library shelf may hold the e-book and the app the paper
  copy. Two editions of one work on the library shelf become one entry with the furthest-along state.
- **"Stopped".** The library has no such shelf. An app `stopped` against a library `in_progress` is listed under
  tidy-up as information ("The library still has this as In Progress"), and "Leave it" is a fine answer.
- **Ratings in half stars.** `rating10` is kept exactly; only the bucket is compared.
- **The practice shelf never takes a real import,** and the import is switched off in a workshop copy: a shared
  library computer is not the place for anyone's reading history. It says so in a sentence.
- **Other platforms** produce the same thing, `{entries, works, complete: {shelf: true|false}}`, from their own reader
  in their own adapter. Goodreads and StoryGraph CSVs go through the same merge, with their own codes in `from`.

## The matchmakers (`core/finder.js`, `core/match.js`, `core/friend.js`)

`finder.js` draws the screens; the other two are pure. The shell lends it the store, the pool and the router, and calls
`Nextbook.screens.draw(route, arg, lent)`. Without `finder.js` the app falls back to `#find` and the modes.

- `match.js` holds each matchmaker's arithmetic: pairs, paths, short reads, unvisited shelves, arguments, four steps. Every
  function takes data and returns works with a reason in words.
- `friend.js` makes the short list of up to 40, writes the question for the person's own AI, and reads the answer: up to six
  notes, each for a book that was offered. Anything else is dropped and named (D51).
- `nextbook-finder-v1:<own|practice>` in `localStorage` holds, per shelf: the AI's `notes`, its `picks`, the books `passed` on,
  what was last `asked`, and the chosen `view` of My books. It is not exported with the shelf.
- Only `#book/<id>` and `#ask/<id>` put a book in the address, so a blind date never gives itself away.

## The model seam (`core/seam.js`)

This is the modes' route to a model. The matchmakers' own is `friend.js`, above, which can carry shelf titles because it shows
them first. Optional everywhere. The app is complete with the box never touched. No keys and no API calls: the route is copy a
prompt, paste it into any chat, paste the answer back. Two jobs, one guard.

1. **Argue between finalists.** `finalistsPrompt(result, profile, pool, shelf)` writes the candidates as lines of
   `id | title | author | year | facet labels | facts`, where `facts` is `factsClause()`: the same evidence as the
   reason, in words that name no shelf book. **Never `reason()`**, which may name one ("Shares the Earthsea series
   with A Wizard of Earthsea, which you loved"): the reason is for the person's eyes. Plus the
   shelf as numbers (`shelfSummary()`, D46: counts, subjects, parts of the library, never a title, author or series;
   the facts leave out author and series parts too). **A candidate that is on the person's shelf is dropped from the prompt** — matched by work id,
   `groupKey`, `recordId` and normalised title, so a typed book that never matched the slice is caught too — because
   a title that is not on the shelf is public catalogue data and a title that is, is the reading list. The call
   returns `{text, excluded}`, and the box says how many it left out. It asks for one line per candidate,
   `<id>: <one sentence>`, and ends "Answer with N lines. Do not change any files.", because the prompt may be pasted
   into an agent's tab rather than a chat. No title from the shelf is ever in a mode's prompt, so a workshop's "do not type
   your reading history into an AI" and the app tell the same truth.
2. **Text to facets.** `labelsPrompt(text, facetLabels)` asks a model to choose up to four labels **from the slice's
   own facet list** for a piece of text (an event, a headline, a wish). Event hook and news diet use it.
3. **Let a chat choose (D46).** A mode returns `ask: { question, books }` (up to forty ids). `askPrompt(ask, shelf, pool)`
   writes the question, the shelf as `shelfSummary()` and the books in the list's own words; `parseAsk(answer, ask,
   idPattern)` keeps up to six offered ids, each with the chat's sentence, and the shell shows them as cards marked as
   the chat's. `contract.validate` refuses a question that names a shelf title or author.

`parseFinalists(answer, result, idPattern)` and `parseLabels(answer, facets)` keep what matches and return
`{ kept, dropped, reason }`. Anything that looks like an id but is not one of the six is dropped and named. An answer
with nothing valid says so. Titles, authors, years and links in the answer are ignored: the card shows the slice's.

## Links (`core/links.js`, pure)

- A work in the slice: `library.recordUrl` with `{id}`. That page holds availability, formats, the hold button, and
  the library's own suggestions, and the app says so once, near the results.
- A typed book: `library.searchUrl` with `{q}` = title and author, URL-encoded.
- A pack work (`library.recordUrl` is `null`): the search URL, as for a typed book, until a find enriches it with a
  `recordId`, and then the record URL from `library.recordIdUrl`, the template for a real record id. A book a find
  brought in has its record id as its `id`, and links the same way.
- The library account (T8.12): `library.account` holds the sign-in template, `signIn` with `{path}`, and the paths
  of the person's own pages (`holds`, `forLater`, `checkedOut`). `accountLink(library, page)` is the sign-in page
  with that page as its return address; `holdLink(work, library)` is the sign-in page returning to the book's
  record, for a book with a record id only. The return address is only ever a path on the library's host. The app
  never requests any of these pages and never knows whether anyone is signed in.

Never stored; always derived.

## The shell (`core/shell.js`)

Screens behind the address hash, so a link or a reload lands in the same place:

- `#home` (the default) and the other matchmaker screens, which `core/finder.js` draws and lists at its top.
- `#shelf` (My books): a wall of covers or a list, and under it the ways to bring books in, save a copy or import one.
- `#pile` (Every book in this copy): the whole list, to browse and search.
- `#find` (the default without `finder.js`): the loaded modes as cards, the chosen mode's inputs, its result, the model box.
- `#selftest`: runs every loaded mode's checks and the standard shelves in the browser, and lists data load status.
- `#events` (when there is a list, or this copy may ask for the latest one): the events with the source and its date; the
  button for the latest list from every branch; filters for branch, week and travel; a page of 50 at a time.

## Packing

- `tools/build.py` writes `dist/nextbook.html`: one file, every script and style inlined, data in JSON blocks. Its
  policy lets it reach the hosts named in the data and no others.
- `tools/build.py --site` writes `dist/site/`: that page with a manifest, icons and a service worker, to host over https (D58).
- `tools/build.py --starter` writes `dist/starter/`, the workshop folder: the app with only the example mode listed
  and the workshop flag set, no found books, the contract, the mode briefs, and the tools a participant needs (check,
  build, serve, find). The exact list is `BUILD.md` T5.2, and what anything built on it may rely on is `BUILD.md`, "What the starter
  guarantees". A workshop's own brief is added by that workshop, not by this repo.
- `tools/build.py --demo` writes `dist/demo.html` with the reference modes loaded, for the projector.

## Hosted copy

`dist/site/` on a static host. `.github/workflows/pages.yml` builds and publishes it on a push to `main`
(`.github/PAGES.md`). It can be put on a phone or a computer, and opens with no connection: `site/sw.js` keeps the site's own
files, asks for the page fresh each time, and uses the kept copy when there is no answer in four seconds. It leaves every
other address alone. `core/install.js` offers to install it, and does nothing in any other copy.

## What the app deliberately lacks

Publishers' blurbs, availability counts and live catalogue search. Each is on the library's page, one click away, and each is
a copyright or a scraping problem we do not need to have. Covers are shown from Open Library, never stored here.

## Optional local agent connection (D44, D59)

`serve.py --mirror` injects a polling helper; `Nextbook.shell.shelfSnapshot()` supplies a detached
copy of the active store, including unsaved in-memory changes. The helper sends changes to a
token-protected localhost route; the server writes `nextbook-live.json` outside `app/`. Normal
serving and offline builds inject nothing. Agent reads and inbox writes follow the disclosure in
the `use-nextbook` skill. This is an explicit exception to browser-only shelf storage.

The snapshot also carries what an agent needs to choose (D59): `finder` (the friend question over the current short list,
with and without spoilers, plus the notes, picks and passed books, from `Nextbook.screens.share`), `applied` (the inbox
ids already read) and `helper` (what became of the last note). An inbox may carry `which`, `picks` and `notes` beside
`records`; `Nextbook.screens.take` checks them with `friend.read` against the whole list. `tools/agent.py` is the
command over all of it: it waits for its own note's id in `helper`, so an agent reports what the page did.
