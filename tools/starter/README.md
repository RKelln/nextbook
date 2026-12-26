# The starter list

About 1,650 books people really borrow, tagged so the app has something to suggest on the first visit.

| Step | Script | What it does |
|---|---|---|
| 1 | (sources, below) | JSON files in `.cache/starter/`, not committed |
| 2 | `choose.py` | picks the books: `data/starter/candidates.json` |
| 3 | `tag.py` | asks a model what it knows about each book, without the web and without showing it the headings |
| 3 | `covers.py` | matches each book to Open Library for a cover id, a page count and subjects to check against |
| 4 | `verify.py` | checks the tags against both sources: `books.json`, and `review.json` for a person to read |
| 5 | `english.py` | finds each cover again on an English edition with our title: `data/starter/covers.json`. Run it until it says 0 still to ask |
| 6 | `pack.py` | writes `data/starter.json`. Then `python3 adapters/pack/pack_to_slice.py`, which takes the same covers for the reading pack, and `python3 tools/gen_data.py` |

**Sources, fetched 2026-12-25.** Loans and subject headings: Seattle Public Library, "Checkouts by Title"
(`data.seattle.gov`, dataset `tmmm-ytt6`, public domain), physical books, the 1,500 most borrowed of each year 2014-2024
and of each quarter of 2025. Canadian books: Wikidata (CC0), books with a Giller, Canada Reads or Governor General's
award, and Open Library's `collection:canada_reads`. Favourites: Open Library, sorted by reading log. Nothing comes
from the library's own catalogue: its platform's terms do not allow automated collection.

**What the tags are.** Genre, topics, mood and pace are a model's memory, picked from `data/starter/vocab.json`.
`checked` says who agrees with the form and at least one genre: `library`, `openlibrary`, or nobody yet. Topics, mood
and pace are opinions and are never called checked. The model may answer "I do not know this book", and those are dropped.
