---
name: use-nextbook
description: Find a person their next book with the open Nextbook app, or read and update their shelf. Use when they ask what to read next, ask about a book, or tell you what they read and thought. Not for developing app features.
---

Before the first shelf read or write in a session, say:

“Reading your shelf shares its book titles and ratings with this AI. Writing to the app also exposes the titles and details you ask the AI to add or change. The local connection does not itself send data to an AI service, but anything I read becomes part of this AI conversation.”

If the person has already requested this work, give the warning and proceed within that request. Do not repeat the warning for every operation. Do not enable sharing just to build or test app features. Use practice data for workshops.

The app does the arithmetic and the checking. You are the friend who has read the books: you choose from what it offers and
say why, in the page, where they can save a book, pass on it or undo what you did.

## Connect

- **Reuse the running app first.** Before starting anything, check whether the app is already being served (the person's project may have a launcher for it, or the address may answer). Use that server and the browser tab already open on it. Never start a second server or open a second tab: a second copy is a separate, empty shelf and confuses people. Sharing is fixed when a server starts, so turning it on may need that one server restarted. Say so in one line first (the app restarts for a moment, and the open tab reloads itself once), restart on the same address and port, and do not start a new server beside it.
- Start `python3 tools/serve.py --mirror` only if nothing is serving the app, and only for an authorized shelf task. Add `--workshop` for practice-only use. Open the printed `127.0.0.1` address, in one tab. If a server is already running without the flag, explain that it needs restarting with the flag; preserve its port and workshop settings.
- `python3 tools/agent.py shelf` shows whether you are connected, which shelf is open (their own, or the made-up practice one) and what is on it. It is a snapshot, not proof that the tab is still open.
- A shelf at `file://`, on the website or on another port is separate browser storage. Open the person's existing served address; do not claim a fresh empty shelf is their old one. Moving a shelf needs "Save a copy" in one place and "Bring books in" in the other.

## Find them a book

1. `python3 tools/agent.py ask` prints their taste, a short list and how to write a note. Follow it. If they said what they are after ("something short and funny"), weigh that first.
2. When the short list lacks what they asked for, look further: `python3 tools/agent.py search funny space --max-pages 300`. Every word must match, so use few. Add `--for teen` or `--for child` for younger readers. Still nothing? The `find-books` skill asks the library.
3. Save your picks to a temporary file outside the project and run `python3 tools/agent.py pick FILE`. The page opens on them.
4. It prints what the page took and left out. Tell the person in a sentence or two what you picked and that it is on their screen. Do not paste the JSON, or repeat every note.

Pick only ids those commands printed, and only books you know. Do not wait to be told everything: with three books on the shelf, pick, then ask what was off and pick again. New picks replace your last ones.

**About one book:** find its id with `search`, write one object in the same shape, and use `python3 tools/agent.py note FILE`. It leaves the picks alone. **Spoilers** only when they ask for the whole story: `ask --spoil` shows the extra field. Never put a spoiler in your reply or in another field without being asked.

## Mark what they tell you

- `python3 tools/agent.py mark "Piranesi" --rating loved`. A rating means they read it. Others: `--state want|hold|reading|read|stopped`, `--rating loved|liked|ok|not-for-me`, `--again` (they would read it again), `--author` when two books share a name.
- Several at once: `mark --file books.json`, a list of `{"title", "author", "state", "rating", "again"}`.
- Everything else on the entry is kept. Mark only what they said: never guess a rating.
- "The page has not read it yet" means the tab is closed or they are typing. Tell them; do not write it again.
- If the page says the note is for the other shelf, ask them to switch shelves and reload.

The page shows one Undo for each change. Do not edit `app/data/inbox.js` by hand, and never invent an id or a link.

## Finish

The mirror is off by default. Stop the mirror server to stop updates. The last snapshot remains on disk in `nextbook-live.json`; tell the person this and remove it if they ask. Never commit or package that file or inbox data. Ordinary offline use and the copy/paste AI box do not enable the mirror.
