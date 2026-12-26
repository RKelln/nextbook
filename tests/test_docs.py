"""The documents name files that are there. A renamed tool once left three of them pointing at nothing."""
import re
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
DOCS = ["README.md", "AGENTS.md", "TODO.md", ".github/PAGES.md", "tests/DATA-TEST.md",
        *("docs/%s.md" % n for n in ("ARCHITECTURE", "CONTRACT", "DATA", "DESIGN", "WORKSHOP")),
        *(str(p.relative_to(REPO)) for p in sorted((REPO / ".agents/skills").glob("*/SKILL.md")))]
# One machine's own files, never in the repository, and the batch slice builder that was planned and not built (T8.11).
ABSENT = {"app/data/distance.js", "app/data/found.js", "app/data/inbox.js", "app/data/workshop.js", "data/distance-map.json",
          "data/distance-transit-cache.json", "data/found.json", "adapters/bibliocommons/build_slice.py"}
PATH = re.compile(r"(?<![\w/.-])(?:tools|docs|app|site|data|tests|adapters|reference|\.agents)/[\w./-]+\.(?:py|js|md|json|sh|html|css|webmanifest)\b")


class DocsTest(unittest.TestCase):
    def test_every_file_a_document_names_is_there(self):
        for doc in DOCS:
            for named in set(PATH.findall((REPO / doc).read_text(encoding="utf-8"))) - ABSENT:
                with self.subTest(doc=doc, named=named):
                    self.assertTrue((REPO / named).exists())


if __name__ == "__main__":
    unittest.main()
