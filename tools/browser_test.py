# /// script
# requires-python = ">=3.10"
# dependencies = ["playwright==1.60.0", "axe-playwright-python==0.1.4"]
# ///
"""Use the built app in real browsers and say what broke.  Run: python3 tools/build.py --site && uv run tools/browser_test.py

A dev tool, like tools/screens.py. First time on a machine:
`uv run --with playwright==1.60.0 playwright install chromium firefox webkit`.

Chromium, Firefox and WebKit (the engine in Safari, though not Safari itself) each run, on a phone and a desktop size:
  walk      a first visit, every matchmaker, a pasted AI answer, My books, and a reload
  keys      the first visit and a pick, with the keyboard alone
  axe       every screen, light and dark, against the WCAG 2 A and AA rules that a program can check
  offline   the hosted copy opened again with no connection (dist/site, through a local server)
Open Library is played by this script, so nothing leaves the machine and every run is the same.
Options: --browsers chromium,firefox,webkit   --only walk,keys,axe,offline
"""
import argparse
import functools
import http.server
import json
import re
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from axe_playwright_python.sync_playwright import Axe
from playwright.sync_api import sync_playwright

SITE = Path(__file__).resolve().parents[1] / "dist" / "site"
SIZES = {"phone": (390, 844), "desk": (1280, 900)}
SCREENS = ["home", "start", "pick", "blind", "pair", "path", "short", "never", "argue", "deep", "ask", "book/piranesi", "shelf", "events", "pile", "selftest"]
PIXEL = bytes.fromhex("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360606060000000050001a5f645400000000049454e44ae426082")
FOUND = {"docs": [{"key": "/works/OL1W", "title": "A Book Nobody Listed", "author_name": ["A. Writer"], "first_publish_year": 1999, "cover_i": 12, "subject": ["Friendship", "Fiction"]}]}


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def serve():
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(SITE)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_port}/"


class Visit:
    """One person at one browser. Problems are gathered, not raised, so one run says everything that is wrong."""

    def __init__(self, browser, url, size, scheme="light", workers="block"):
        w, h = SIZES[size]
        self.width, self.bad, self.asked = w, [], []
        self.context = browser.new_context(viewport={"width": w, "height": h}, color_scheme=scheme, service_workers=workers)
        self.page = self.context.new_page()
        self.page.set_default_timeout(8000)
        self.page.on("pageerror", lambda e: self.bad.append("page error: " + str(e)[:200]))
        self.page.on("console", lambda m: self.bad.append("console: " + m.text[:200]) if m.type == "error" else None)
        if workers == "block":
            self.context.route(re.compile(r"^https://"), self.outside)
        self.page.goto(url)
        self.ready()

    def outside(self, route):
        self.asked.append(route.request.url)
        if "openlibrary.org/search.json" in route.request.url:
            route.fulfill(json=FOUND, headers={"access-control-allow-origin": "*"})
        elif "covers.openlibrary.org" in route.request.url:
            route.fulfill(body=PIXEL, content_type="image/png")
        else:
            self.bad.append("asked for " + route.request.url[:90])
            route.abort()

    def ready(self):
        self.page.wait_for_function("window.Nextbook && Nextbook.shell && Nextbook.shell.ready")

    def at(self, name):
        return self.page.locator(f'[data-test="{name}"]')

    def tap(self, *names):
        for name in names:
            self.at(name).click()
            wide = self.page.evaluate("document.documentElement.scrollWidth")
            if wide > self.width:
                self.bad.append(f"after {name}: the page is {wide} wide")

    def expect(self, what, true):
        if not true:
            self.bad.append("expected " + what)

    def first_visit(self):
        for words, said in (("station eleven", "loved"), ("left hand of dark", "loved"), ("braiding sweet", "liked")):
            self.at("start-search").fill(words)
            self.tap("start-add-1-" + said)
        self.tap("start-go")


def walk(browser, url, size):
    v = Visit(browser, url, size)
    v.expect("nothing asked before typing", not v.asked)
    v.at("start-search").fill("nobody listed this")
    v.tap("start-wider")
    v.page.locator("strong", has_text="A Book Nobody Listed").wait_for()
    v.tap("start-add-1-loved")
    v.first_visit()
    v.tap("home-pick", "pick-read-1-again", "message-undo", "pick-save-2", "pick-pass-3", "pick-more", "pick-open-1", "f-back", "f-back")
    v.tap("home-blind", "blind-open", "blind-next", "f-back")
    v.tap("home-pair", "pair-a", "pair-b-read-liked", "pair-b", "pair-a", "pair-a", "pair-neither", "f-back")
    v.tap("home-path", "path-goal-1", "path-save", "f-back")
    v.tap("home-short", "short-evening", "short-week", "f-back")
    v.tap("home-never", "never-1", "never-back", "f-back")
    v.tap("home-argue", "argue-next", "argue-other", "f-back")
    v.tap("home-deep", "deep-1", "deep-save")
    v.page.evaluate("location.hash = 'ask'")
    v.at("ask-spoil-yes").check()
    v.tap("ask-copy")
    ids = v.page.evaluate("JSON.parse(localStorage['nextbook-finder-v1:own']).asked.ids")
    v.at("ask-answer").fill(json.dumps([{"id": ids[0], "from": "Station Eleven", "why": "Both wander.", "like": "Calm.", "heavy": ["grief"], "spoil": "They go home."}]))
    v.tap("ask-read", "pick-open-ai-1")
    v.expect("the AI's note on the book page", "Both wander" in v.at("book-note").inner_text())
    v.tap("nav-shelf", "mine-1")
    v.at("shelf-state-1-reading").click()
    v.expect("a question about how it is going", v.page.get_by_text("How is it so far?").count() == 1)
    v.tap("f-back", "mine-view-list", "mine-view-covers")
    before = v.page.locator('[data-test^="mine-group-"] li').count()
    v.page.reload()
    v.ready()
    v.expect("the same books after a reload", before > 5 and v.page.locator('[data-test^="mine-group-"] li').count() == before)
    return v.bad


def keys(browser, url, size):
    """Tab and Enter only. Every stop must be on the screen, not under the bar, and must show where it is."""
    v = Visit(browser, url, size)
    # Safari on a Mac skips buttons on Tab unless a setting is on; Alt+Tab reaches them either way.
    tab = "Alt+Tab" if browser.browser_type.name == "webkit" and sys.platform == "darwin" else "Tab"

    def go_to(name, limit=160, back=False):
        for _ in range(limit):
            v.page.keyboard.press("Shift+" + tab if back else tab)
            here = v.page.evaluate("""() => { const e = document.activeElement, r = e.getBoundingClientRect(), s = getComputedStyle(e);
              const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
              return { name: e.getAttribute('data-test'), tag: e.tagName, seen: !top || e === top || e.contains(top) || top.contains(e) || !!e.closest('label')?.contains(top),
                ring: s.outlineStyle !== 'none' || s.boxShadow !== 'none' }; }""")
            if here["tag"] == "BODY":
                continue
            if not here["seen"]:
                v.bad.append(f"keyboard stop {here['name']} is hidden under something")
            if not here["ring"]:
                v.bad.append(f"keyboard stop {here['name']} does not show")
            if here["name"] == name:
                return
        raise AssertionError("the keyboard never reached " + name)

    for words, said in (("station eleven", "loved"), ("left hand of dark", "loved"), ("braiding sweet", "liked")):
        v.at("start-search").focus()
        v.page.keyboard.type(words)
        go_to("start-add-1-" + said)
        v.page.keyboard.press("Enter")
    go_to("start-go")
    v.page.keyboard.press("Enter")
    go_to("home-pick")
    v.page.keyboard.press("Enter")
    go_to("pick-read-1-loved")
    v.page.keyboard.press("Enter")
    go_to("message-undo", limit=12, back=True)            # the note is above the page in reading order: a few stops back
    v.page.keyboard.press("Enter")
    v.expect("three books again after Undo", v.page.evaluate("JSON.parse(localStorage['nextbook-own-v1']).entries.length") == 3)
    return list(dict.fromkeys(v.bad))


def axe(browser, url, size):
    found = {}
    for scheme in ("light", "dark"):
        v = Visit(browser, url, size, scheme)
        v.tap("start-practice")
        for screen in SCREENS:
            v.page.evaluate("(s) => { location.hash = s; }", screen)
            v.page.wait_for_timeout(120)
            got = Axe().run(v.page, options={"runOnly": ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"]}).response
            for rule in got["violations"]:
                for node in rule["nodes"]:
                    found.setdefault((rule["id"], rule["help"]), []).append(f"{screen} {scheme}: {node['html'][:130]}")
        v.context.close()
    return [f"{rule} ({help_}) x{len(at)}: {at[0]}" for (rule, help_), at in found.items()]


def offline(browser, url, size):
    server, own = serve()                         # its own server, to be switched off
    v = Visit(browser, own, size, workers="allow")
    v.page.evaluate("navigator.serviceWorker.ready.then(() => true)")
    v.page.wait_for_function("caches.keys().then((k) => k.length === 1)")
    v.page.evaluate("Nextbook.net.books.set(false); Nextbook.shell.render()")
    v.first_visit()
    server.shutdown()
    server.server_close()
    v.bad.clear()
    v.page.goto(own + "#shelf")
    v.page.reload()
    v.ready()
    v.expect("their three books, with no connection", v.page.locator('[data-test^="mine-group-"] li').count() == 3)
    return [b for b in v.bad if "ERR_" not in b and "NetworkError" not in b]


CHECKS = {"walk": walk, "keys": keys, "axe": axe, "offline": offline}


def run(job):
    engine, check, size, url = job
    with sync_playwright() as p:
        browser = None
        try:
            browser = getattr(p, engine).launch()
            bad = CHECKS[check](browser, url, size)
        except Exception as err:                  # noqa: BLE001  whatever stopped it is the finding
            bad = ["stopped: " + str(err)[:500]]
        if browser:
            browser.close()
    return f"{engine} {check} {size}", bad


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--browsers", default="chromium,firefox,webkit")
    ap.add_argument("--only", default="walk,keys,axe,offline")
    args = ap.parse_args()
    if not (SITE / "index.html").is_file():
        sys.exit("Nothing to test yet. Run: python3 tools/build.py --site")
    _, url = serve()
    jobs = []
    for engine in args.browsers.split(","):
        for check in args.only.split(","):
            # The rules axe reads are the same in every engine, and so is the keeping of files: one size will do.
            if check == "axe" and engine != "chromium":
                continue
            jobs += [(engine, check, size, url) for size in (["phone"] if check == "offline" else SIZES)]
    failed = 0
    with ThreadPoolExecutor(4) as pool:
        for name, bad in pool.map(run, jobs):
            print(("ok    " if not bad else "FAIL  ") + name)
            for line in bad[:12]:
                print("        " + line.replace("\n", " "))
            failed += bool(bad)
    print(f"{len(jobs)} runs, {failed} with problems")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
