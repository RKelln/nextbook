"""tools/agent.py: what a person's own agent may read, and what it hands the page (D59). No browser, no network."""
import json
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import agent  # noqa: E402
import serve  # noqa: E402


def shelf(*entries, **more):
    return {"schema": "nextbook/shelf-1", "which": "own", "entries": list(entries), **more}


PIRANESI = {"key": "w:x", "id": "piranesi", "title": "Piranesi", "author": "Susanna Clarke", "state": "read", "rating": "liked", "hold": {"n": 1}}


class MarkTest(unittest.TestCase):
    def test_one_change_keeps_everything_else_the_shelf_says(self):
        got = agent.marked(shelf(PIRANESI), "piranesi", rating="loved")
        self.assertEqual(got, {**PIRANESI, "rating": "loved"})

    def test_an_opinion_means_read_unless_partway_or_given_up(self):
        for before, after in (("want", "read"), ("hold", "read"), ("reading", "reading"), ("stopped", "stopped")):
            self.assertEqual(agent.marked(shelf({**PIRANESI, "state": before}), "Piranesi", rating="ok")["state"], after)

    def test_again_counts_as_loved_and_not_for_me_clears_it(self):
        got = agent.marked(shelf(), "Educated", again=True)
        self.assertEqual((got["state"], got["rating"], got["again"], got["id"]), ("read", "loved", True, "s-educated"))
        self.assertNotIn("again", agent.marked(shelf({**PIRANESI, "again": True}), "Piranesi", rating="not-for-me"))

    def test_a_book_nobody_lists_is_kept_as_typed(self):
        got = agent.marked(shelf(), "A Quite Unknown Book", "A. Writer", state="want")
        self.assertEqual((got["title"], got["author"], got.get("id")), ("A Quite Unknown Book", "A. Writer", None))

    def test_two_books_with_one_name_are_asked_about_and_bad_words_refused(self):
        twin = {**PIRANESI, "key": "t:2", "author": "Someone Else"}
        with self.assertRaisesRegex(agent.AgentError, "--author"):
            agent.marked(shelf(PIRANESI, twin), "Piranesi", rating="loved")
        for bad in ({"title": ""}, {"title": "X", "state": "burned"}, {"title": "X", "rating": "5"}):
            with self.assertRaises(agent.AgentError):
                agent.marked(shelf(), **bad)


class SearchTest(unittest.TestCase):
    def test_every_word_counts_and_known_or_passed_books_stay_out(self):
        works = agent.every_work()
        found = agent.search(works, ["ishiguro"], limit=99)
        self.assertGreater(len(found), 1)
        less = agent.search(works, ["ishiguro"], shelf({"title": found[0]["title"]}, finder={"passed": [found[1]["id"]]}), limit=99)
        self.assertEqual(len(less), len(found) - 2)
        short = agent.search(works, ["funny"], max_pages=250, audience="ADULT", limit=99)
        self.assertTrue(short and all(w["pages"] <= 250 and w["audience"] == "ADULT" for w in short))

    def test_no_book_is_listed_twice(self):
        ids = [w["id"] for w in agent.every_work()]
        self.assertEqual(len(ids), len(set(ids)))


class HandOverTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.out = Path(self.tmp.name)

    def written(self):
        text = (self.out / "inbox.js").read_text(encoding="utf-8")
        return json.loads(text[text.index("{"):text.rindex("}") + 1])

    def test_a_note_the_page_has_not_read_is_not_lost_under_the_next(self):
        doc = shelf(applied=[])
        agent.hand_over(doc, [agent.marked(doc, "Educated", rating="loved")], out_dir=self.out)
        agent.hand_over(doc, picks=[{"id": "piranesi", "why": "w"}], out_dir=self.out)
        last = agent.hand_over(doc, [agent.marked(doc, "Beloved", rating="loved")], out_dir=self.out)
        got = self.written()
        self.assertEqual([r["title"] for r in got["records"]], ["Educated", "Beloved"])
        self.assertEqual((got["picks"][0]["id"], got["which"]), ("piranesi", "own"))
        agent.hand_over(shelf(applied=[last["id"]]), [agent.marked(doc, "Emma", rating="ok")], out_dir=self.out)
        self.assertEqual(len(self.written()["records"]), 1, "a note already read is not sent twice")

    def test_it_waits_for_the_page_and_says_what_was_left_out(self):
        path = self.out / "live.json"
        path.write_text(json.dumps(shelf()), encoding="utf-8")
        def page():
            time.sleep(0.2)
            path.write_text(json.dumps(shelf(helper={"id": "n1", "picked": 2, "reasons": ["Made Up is not one of the books offered."]})), encoding="utf-8")
        t = threading.Thread(target=page)
        t.start()
        lines = agent.outcome_lines(agent.outcome("n1", path, wait=5))
        t.join()
        self.assertIn("On the page now, with your words: 2.", lines)
        self.assertIn("Left out: Made Up is not one of the books offered.", lines)
        self.assertIn("not read it yet", agent.outcome_lines(agent.outcome("other", path, wait=0))[0])

    def test_answers_that_are_not_picks_are_refused_before_anything_is_written(self):
        for bad in ("nope", "[]", "[1]", '[{"why": "no id"}]'):
            with self.assertRaises(agent.AgentError):
                agent.answer(bad)

    def test_with_nothing_shared_it_says_how_to_start(self):
        with self.assertRaisesRegex(agent.AgentError, "--mirror"):
            agent.shared(self.out / "none.json")


class SharedTest(unittest.TestCase):
    def test_the_server_keeps_only_the_parts_the_agent_needs(self):
        body = json.dumps(shelf(finder={"ask": "q", "askSpoil": "s", "secret": 1}, applied=["a", 2], helper={"id": "a", "x": 1}, other=1))
        got = json.loads(serve.mirror_text(body.encode()))
        self.assertEqual(got, shelf(finder={"ask": "q", "askSpoil": "s"}, applied=["a"], helper={"id": "a"}))
        self.assertIn("agent.py pick", agent.question(got))
        self.assertTrue(agent.question(got, spoil=True).startswith("s"))
        with self.assertRaises(agent.AgentError):
            agent.question(shelf())


if __name__ == "__main__":
    unittest.main()
