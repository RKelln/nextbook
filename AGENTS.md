# AGENTS.md

Read this before changing anything. `TODO.md` is what comes next. `docs/BUILD.md` is the plan the foundation and modes were built
from, with its task list, and `docs/DECISIONS.md` says why things are as they are (D47 on is the finished app). Open only the
documents your task names.

## What you are building

A small web app that helps one person find the next book they will, with luck, love, then links them to the library's own
page for it. It offers many ways to find one, called **matchmakers** on the page (D48). It runs from a folder in a browser,
with no install and no server, and works offline. Its two network uses are in rule 7.

`main` is the finished app. The copy used in workshops is the tag `workshop-2026` (D47).

The app has a **finished foundation** (the shelf, the data, the scoring core, the reason sentences, the model seam, the
links), the **matchmaker screens** (`core/finder.js`), and a **slot for modes**. A mode is one file that chooses up to six books and says why. The repo ships one
example mode and written briefs for more in `docs/modes/`. The menu is documentation for people and agents, not part of the app. Reference builds live in `reference/`.

## Rules that come from the project, not from taste

When two conflict, the earlier one wins.

1. **The person's shelf stays in their browser by default.** Explicitly requested agent shelf work may use
   `tools/serve.py --mirror` after the notice in the `use-nextbook` skill; this is an opt-in local
   copy, and reading it exposes the contents to the AI. Give the same notice before inbox writes.
   The ordinary app and its copy/paste prompts keep the protections below. No accounts, no remote shelf storage, no analytics, no telemetry. A
   model prompt carries the candidates' own titles and facet words — public catalogue data — and the shelf only as
   numbers (`seam.shelfSummary`, D46), with one exception, the "Ask your AI" screen (D50, D51): it shows the person the
   titles it would carry, lets them untick any, and does nothing until they press Copy. Everywhere else: never a title, an author or a series name from the person's shelf. A candidate
   that is on the shelf is left out of the prompt before it is built, and the box says how many it left out. A prompt
   is never built from a reason sentence, which may name one, and a mode's question that names one is refused.
2. **Never read NoveList with code.** The record page's "You may also like" is licensed to the library. Link to the
   record page; never fetch, parse, cache or copy the list. The catalogue's `robots.txt` disallows
   `/item/read_alike_list/` too.
3. **Never build a catalogue mirror.** Fetch search pages for a fixed list of queries, keep what comes back, cache by
   record id. Honour `robots.txt`: never a disallowed path; the batch slice build waits its `Crawl-delay: 120`; a
   search a person asked for is paced as in `docs/DATA.md` "Pacing". Never crawl to own a copy.
4. **Never store publisher blurbs.** A book record's `description` is the publisher's; no file that ships has a field
   by that name, and no work the app builds carries one. A test fixture may hold one **to prove the reader drops it**,
   and then its header says so (`tests/fixtures/tpl/README.md` is the example). An event's own text from the library is
   kept as `summary`; the blurb is seen on the library's page only.
5. **A model only ever chooses among things that exist.** Its answer is checked against the shortlist (or the facet
   list) before display. Anything it invents is dropped and named. Titles, authors, dates and links never come from a
   model.
6. **Every suggestion carries a reason in words** that names the evidence. A pick with no sentence is a bug, and the
   contract check fails it. Words written by an AI are labelled as such, with a way to say they are wrong.
7. **The app works offline from a folder**, and says in a plain sentence when it cannot do something. Two network uses
   are allowed, and exactly these. **The book catalogue** (D52), named in `data/services.json`: a search for the words a
   person typed, when they press the button, and cover pictures by number. The first visit says so beside the box, nothing
   is asked before they type, and "Work without it" turns both off. **The events list**: the events screen can ask the library's events service for the latest list.
   `app/core/net.js` is the only network code in the app. It makes GET requests, over https, to the hosts named in
   data (`library.events` in the slice, and `data/services.json`), with no cookies and no redirects, a time limit and a size
   cap, and it sends nothing about the person. The events request runs only after the person pressed the button on the
   events screen, the choice is remembered in their browser with a way to turn it off, and a workshop copy never shows
   the button and never fetches. A mode is told not to reach it: the contract check fails a mode that names the network
   module, the person's travel times or the browser's other ways out (`fetch`, `navigator`, `Image`, `sendBeacon`,
   `globalThis`...). That check is a lint on honest code, not a sandbox. The one-file build carries a policy that lets the page connect
   to those hosts and nothing else. A different host, a POST, a second module that fetches, or a request that
   carries shelf data is a change to this rule, and needs a decision in `docs/DECISIONS.md` first. The hosted copy also has a
   service worker (`site/sw.js`, D58): it keeps the site's own files for opening with no connection, and passes every
   other address by untouched.

## How the code is laid out

```
app/                    the app. Open app/index.html in a browser. Nothing to install.
  font.css              the one font, inside the file (SIL OFL, app/FONT-LICENSE.txt)
  core/                 finder.js is the matchmaker screens, match.js and friend.js their arithmetic and the AI prompt.
                        The foundation: shelf, data, scoring, reasons, links, contract, model seam, the
                        three-way merge, the CSV readers, the shelf-page reader, the inbox, the shell
                        install.js offers the hosted copy to a phone or computer; everywhere else it does nothing
  modes/                one file per mode, plus its check. list.js says which load. Nothing else.
  data/                 generated .js wrappers of data/*.json. Never edit by hand. workshop.js and
                        inbox.js are one machine's flag and one machine's message: gitignored, never packed
  PLAN.md               the empty plan a mode is written against (CONTRACT.md section 5, rule 8)
site/                   what only the hosted copy has: manifest, icons, service worker (tools/build.py --site)
data/                   the canonical data: slice.json, starter.json (the big list), services.json (outside addresses),
                        tags.json, practice.json, events.json, pack/books.json,
                        and a schema for each
adapters/bibliocommons/ the only code that knows the library's platform (BiblioCommons). Which library is one
                        file in libraries/ (tpl.json: subdomain, name, timezone, slice queries)
adapters/pack/          a reading pack (books, genres, mood, pace, a note) and the converter that makes the data
tools/                  build.py, distance-map.py (a person's travel times), serve.py, check-mode.js + check.sh (a mode's checks), gen_data.py, find.py,
                        packets.py (a paste packet per brief), agent.py (the person's own agent: read taste, search, hand back picks, mark books),
                        inbox.py (the one writer of the page's inbox), read-shelf.py,
                        screens.py (screenshots of every screen) and browser_test.py (three real browsers), both dev only,
                        starter/ (how the big list was made)
.agents/skills/         the one source of the agent skills: check, distance-map, find-books, new-mode, use-nextbook.
                        Edit them here, then run `python3 tools/sync-skills.py`; it rewrites .claude/skills/ (copies) and
                        .claude/commands/ (thin wrappers, so /check works in Claude Code). `--check` fails on drift
opencode.jsonc           OpenCode's permissions for this repo: ask before edits, commands and outside folders; allow the checks, the
                        build and read-only git; no model set
tests/                  Node tests for the core and the screens, Python tests for the adapters and the tools,
                        fixtures in tests/fixtures/ (catalogue pages, saved shelf pages, two CSV exports)
reference/modes/        finished demo modes. Never copied into the starter.
docs/                   design, data, contract, the build plan, the mode briefs, what the workshop takes from here
research/probes/        throwaway scripts that measured something. Never ship.
```

Classic scripts that attach to `window.Nextbook`, loaded in order by `<script src>` tags, so the folder works from
`file://`. No modules, no framework, no packages, no CDN, no TypeScript. Python is standard library only.

`tools/build.py` packs the folder into one HTML file (`dist/nextbook.html`) for carrying home or hosting, with the data
in `<script type="application/json">` blocks. Nothing needs it to **run**; it exists to **carry**.

## Commands

```sh
node --test tests/*.test.js              # core unit tests (Node 22 refuses a bare folder: keep the glob)
python3 -m unittest discover -s tests -p 'test_*.py'   # adapter tests
bash tools/check.sh <id>                 # one mode: its own checks plus the standard shelves (Node, or osascript on a Mac)
bash tools/check.sh --all                # every loaded mode
node tools/check-mode.js <id>            # the same, where there is no bash (Windows)
python3 tools/serve.py --workshop        # serve app/ with live reload, for a workshop or a demo
python3 tools/find.py "birds toronto"    # fetch one catalogue search a person asked for, add the books to the app
python3 tools/find.py --from-shelf s.json --limit 40  # match a saved shelf's books, one query at a time
python3 tools/distance-map.py --origin LAT,LON --label "a name"   # travel times to every branch; sends the start point to public routing servers
python3 tools/build.py                   # dist/nextbook.html, one file
python3 tools/build.py --demo            # dist/demo.html, with the reference modes loaded
python3 tools/build.py --starter         # dist/starter/, the folder a workshop hands out
python3 tools/packets.py                 # dist/packets/, one self-contained text per mode brief
python3 tools/serve.py --mirror                         # opt-in agent read connection; disclose first
python3 tools/agent.py ask                             # what an agent reads to choose their next book; `pick FILE` hands it back
python3 tools/agent.py mark "Piranesi" --rating loved   # one change; the page confirms it and can undo it
python3 tools/read-shelf.py --find "Piranesi"             # whole entries, as JSON, for a script
python3 adapters/pack/pack_to_slice.py   # rebuild the data from data/pack/books.json
uv run tools/screens.py                  # every screen, every size, light and dark: screens/index.html
uv run tools/screens.py --only shelf --sizes phone --viewport   # one shot, quickly
```

For UI work, run `tools/screens.py` before and after and look at the pictures: it also fails on sideways scroll, a
page error, or "undefined" on screen. It is the one tool that is not standard library (uv fetches Playwright for it;
first time: `uv run --with playwright==1.60.0 playwright install chromium`), and nothing in the app needs it. Add a
shot to its `SHOTS` table when a new state is worth seeing. Styles go in the matching layer of `app/nextbook.css`
(its header lists them); a mode's own look goes in the `modes` layer under `[data-mode="<id>"]`.

Before a release, or after changing a matchmaker screen, use the app in real browsers. It takes about half a minute,
needs no connection, and covers Chromium, Firefox and WebKit, the keyboard alone, accessibility rules and offline use:

    python3 tools/build.py --site && uv run tools/browser_test.py

In a browser, `app/index.html#selftest` runs the same mode checks with no tools at all.

Tests get objects from a `vm` realm, so compare them after a JSON round trip, not with `assert.deepStrictEqual`
against literals (a Search Desk lesson).

Run the checks for what you touched before you say a task is done, and paste the summary lines in your report.

## For a small or cheaper model

Most of this repo is built by models working one task at a time. These rules are for you.

1. Do **one task** from `docs/BUILD.md`. Read its "Read first" list and nothing else large. Do not work from memory of
   a document you did not open in this session.
2. Write the test with the code. Pure functions go in `core/` files as plain functions, tested in `tests/`.
3. Run the task's "Done when" checks. If a check fails, fix the code, not the check, unless the task says the
   behaviour changed.
4. If a document and the live catalogue disagree, the catalogue wins: correct the document line in place, and add a
   line to `docs/RESEARCH.md` with the URL and the date.
5. If the task is unclear or needs a decision the docs do not make, stop and write the question under "Open
   questions" at the bottom of `docs/BUILD.md`. Do not guess at a design call.
6. Never invent a catalogue field. `docs/DATA.md` lists what the library returns. Never invent a book in a fixture: use
   records from the slice or the adapter's fixtures.
7. **Escapes can be eaten.** Some edit tools turn a written `\` + `u003c` sequence into the character `<` on the way
   to disk. When code needs a JSON escape like that, build it from pieces (`'\\' + 'u003c'` in Python) and check the
   saved file with `grep`.
8. Tick the task's box in `docs/BUILD.md` in the same commit as the work. Commit message: `T<id>: <what, and why>`.
   Small commits. Do not push.

## Words on the page

User-facing words are about grade 6: short sentences, no jargon. Say "the library's page", not "record". Say "saved in
this browser" for `localStorage`; when the optional mirror is on, also say that the active shelf is copied
to a local file for the agent. Never say the app "knows you", "learns" or "recommends";
it has a list, a rule and a reason. All user-facing strings live in a `strings` table (core or the mode's own) — except
the three lines of shell copy in `app/index.html`, which are static so the page still says what it is with no
JavaScript at all.

## Safe by construction

Text from the catalogue, a model, an imported file or a person is shown as text. Never use `innerHTML`,
`outerHTML`, `insertAdjacentHTML`, `document.write`, `eval` or `new Function` anywhere in `app/`. Build elements with
`Nextbook.h()`. Modes have a longer banned list (no `document`, `window`, `fetch`, `localStorage`, `Math.random`,
`Date`, timers and more); the list is `docs/CONTRACT.md` section 5, and the check fails a mode that uses one.

## What not to do

- Do not add a dependency, a bundler, a framework or a network call to the app. The exceptions are `core/net.js`'s
  two (rule 7); do not widen them. Library-specific addresses and ids live in data (`library.events`), never in
  `app/` code. Travel-time files (`data/distance-map.json`, `app/data/distance.js`) are one person's: never commit them,
  never pack them into a build, never paste them anywhere.
- Do not edit `app/data/*.js` by hand; regenerate it from `data/*.json` with `python3 tools/gen_data.py`.
- Do not put workshop arrangements (dates, rooms, people, the session plan) in this repo. `docs/WORKSHOP.md` states the
  boundary.
- Do not copy a build from `reference/modes/` in as the answer when a person asks for a mode of their own. Build it with them
  (the `new-mode` skill is the recipe).
