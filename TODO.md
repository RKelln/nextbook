# TODO

## WebMCP: let an AI in the browser use the hosted page

Waiting for the final API, expected in January 2027. Do not build against the trial.

- Offer the four things `tools/agent.py` does as page tools: read taste (`ask`), search, pick or note, and mark. The page
  half exists: `Nextbook.screens.share` and `Nextbook.screens.take`. `search` and `mark` are in Python and need a page version.
- Off until the person turns on "Let my AI use this page". Say that their AI company sees what it reads. Never in a
  workshop copy or on `file://`.
- Same checks and the same Undo as the local route. Copy and paste stays for everyone else.
- Before starting: read the current spec and Chrome's docs (the entry point moved from `navigator.modelContext` to
  `document.modelContext` during the trial), and check which AIs can use it. It changes rules 1 and 7 in `AGENTS.md`, so
  it needs a decision in `docs/DECISIONS.md`.

## Next for the app

- Matchmakers not built yet: From the news, From an event, What to put on hold, Swap with a friend, Book club, Make your own.
- Restricted book sources, for a downloaded copy only, behind a plain notice the person accepts.
- The Events screen in the new design.
- Try the hosted copy on a real iPhone, and the app with a real screen reader. Neither has been done.

## Harness-agnostic

Done (2026-11-19):
- `.agents/skills/` is the one source of the skills: `check`, `distance-map`, `find-books`, `new-mode`,
  `use-nextbook`. Only `name` and `description` frontmatter; no `$ARGUMENTS`; written to the agent, not "me".
- `tools/sync-skills.py` writes `.claude/skills/` (copies) and `.claude/commands/` (thin wrappers, so `/check` and the
  rest still work in Claude Code). `python3 tools/sync-skills.py --check` exits 1 on drift; `tests/test_sync_skills.py`
  runs it. Edit `.agents/skills/`, then run the script.
- `tools/commands/` (old command sources) removed. `AGENTS.md`, `README.md`, `docs/` and `tools/build.py` say "the
  `use-nextbook` skill", not a `.claude/` path. The starter build carries `.agents/skills/` too.
- The `check` skill names both routes: `node tools/check-mode.js <id>`, and on a Mac with no Node
  `bash tools/check.sh <id>` (osascript); on other computers it says Node is needed and offers to help install it.
  `tools/check.sh` is unchanged.

Left:
- `docs/modes/README.md` talks about workshop sizing. That is general guidance, left as it is on purpose.
- `CLAUDE.md` is just `@AGENTS.md`; other agents read `AGENTS.md` directly. Nothing to do unless one needs its own file.
- `opencode.jsonc` has no allow rule for `python3 tools/sync-skills.py`; add one if OpenCode users should run it
  without a prompt.
- Other agents' commands (Gemini CLI `.toml` etc.) are not generated; they read the skills. Add them to
  `tools/sync-skills.py` if someone needs them.
