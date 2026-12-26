"""tools/starter: the capitals, the page counts, and which edition's cover is taken."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools" / "starter"))
import english  # noqa: E402
import pack  # noqa: E402


class PackTest(unittest.TestCase):
    def test_capitals(self):
        for was, now in (("The marriage portrait", "The Marriage Portrait"), ("Drive your plow over the bones of the dead", "Drive Your Plow over the Bones of the Dead"),
                         ("Kristy's big day", "Kristy's Big Day"), ("Life of Pi", "Life of Pi"), ("SPQR", "SPQR"), ("Babymouse. [1], Queen of the world!", "Babymouse: Queen of the World!"), ("Educated: a memoir", "Educated: A Memoir")):
            self.assertEqual(pack.title_case(was), now)

    def test_page_counts_that_cannot_be_true_are_left_out(self):
        self.assertIsNone(pack.real_pages(1, "ADULT"))
        self.assertIsNone(pack.real_pages(None, "ADULT"))
        self.assertEqual(pack.real_pages(48, "ADULT"), 48)
        self.assertEqual(pack.real_pages(32, "JUVENILE"), 32)

    def test_the_two_tools_name_a_book_the_same_way(self):
        for title, author in (("Salt, Fat, Acid, Heat", "Samin Nosrat"), ("The Food Lab", "J. Kenji López-Alt"), ("Dr. Seuss's ABC", "Dr. Seuss")):
            self.assertEqual(pack.book_key(title, author), english.key({"title": title, "author": author}))


class EditionTest(unittest.TestCase):
    def take(self, edition):
        out, look = {}, []
        english.take({"title": "Never Let Me Go", "author": "Kazuo Ishiguro"}, {"key": "/works/OL1W", "editions": {"docs": [edition]}}, out, look)
        return out, look

    def test_an_edition_filed_as_english_with_another_title_is_looked_at_again(self):
        out, look = self.take({"title": "Nunca me abandones", "cover_i": 5, "language": ["eng"]})
        self.assertEqual((out, len(look)), ({}, 1))

    def test_our_title_in_english_is_taken(self):
        out, look = self.take({"title": "Never let me go", "cover_i": 5, "language": ["eng"]})
        self.assertEqual((list(out.values()), look), ([{"cover": 5}], []))

    def test_an_article_or_a_subtitle_does_not_matter_but_another_book_does(self):
        self.assertTrue(english.same("The Glass Hotel", "Glass Hotel"))
        self.assertTrue(english.same("Educated", "Educated: A Memoir"))
        self.assertFalse(english.same("It", "Italy"))


if __name__ == "__main__":
    unittest.main()
