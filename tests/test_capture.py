"""Run from web/ with python3 -B -m unittest discover -s tests."""
import json
import os
from pathlib import Path
import plistlib
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import capture
import install_capture


class CaptureTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.state = self.root / "state.json"
        self.state.write_text('{"received":[]}')
        self.emacs = self.root / "links_from_capture.txt"
        self.shortcuts = self.root / "links.txt"
        self.sources = {"emacs": self.emacs, "shortcuts": self.shortcuts}
        self.save(self.shortcuts, "")
        self.sent = []

    def save(self, path, text):
        path.write_text(text)
        os.utime(path, (1, 1))

    def scan(self, send=None):
        def collect(record, item):
            self.sent.append((record, item))
        return capture.scan(self.sources, self.state, send or collect, lambda url: "Page title")

    def test_title_precedence_entities_reddit_redirect_and_fallback(self):
        page = "https://example.com/a?q=1"
        html = ('<html><title>Page title</title><meta name="twitter:title" content="Twitter">'
                '<meta content="A &amp; B | Slate Star Codex" property="og:title">')
        self.assertEqual(capture.title_for(page, lambda url: (url, html)), "A & B")
        self.assertEqual(capture.title_for(page, lambda url: (url, html.split("<meta content")[0])), "Twitter")
        self.assertEqual(capture.title_for(page, lambda url: (url, "<title>A &amp; B</title>")), "A & B")
        def offline(_):
            raise OSError()
        self.assertEqual(capture.title_for(page, offline), "example.com/a")
        link = "https://www.reddit.com/r/test/s/ab"
        final = "https://www.reddit.com/r/test/comments/ab/an_example/?ref=tracking"
        def reddit(url):
            if url == link:
                return final, "<title>Welcome to Reddit</title>"
            self.assertEqual(url, final.split("/?")[0] + ".json")
            return url, '[{"data":{"children":[{"data":{"title":"Post title"}}]}}]'
        self.assertEqual(capture.title_for(link, reddit), "Post title")
        self.assertEqual(capture.title_for(link, lambda url: (final,"")), "An Example")

    def test_no_local_page_fetch_or_non_web_urls(self):
        with patch("capture.socket.create_connection") as connect:
            self.assertEqual(capture.title_for("http://127.0.0.1/private"), "127.0.0.1/private")
            connect.assert_not_called()
        for bad in ["file:///tmp/x", "javascript:alert(1)", "https://user:pw@example.org", ""]:
            with self.assertRaises(ValueError):
                capture.parse_url(bad)

    def test_quiet_period_retries_and_duplicates(self):
        link = "2026-12-01|https://example.com/abc|Note | with pipe"
        self.emacs.write_text(link)
        self.assertEqual(self.scan(), [])
        self.assertEqual(self.sent, [])
        self.save(self.emacs, link + "\n" + link + "\n")
        self.save(self.shortcuts, "\n" + link)
        attempted = []
        def disconnected(record, _):
            attempted.append(record)
            raise ConnectionError()
        self.assertIn("Will retry",self.scan(disconnected)[0])
        self.assertEqual(json.loads(self.state.read_text())["received"], [])
        self.assertEqual(self.scan(), [])
        self.assertEqual(attempted[0], self.sent[0][0])
        self.assertEqual(len(set(key for key,_ in self.sent)), 3)
        self.assertEqual(self.sent[0][1]["notes"], "Note | with pipe")
        self.assertNotIn("example.com", self.state.read_text())
        self.save(self.emacs, "\n"+link+" changed\n"+link)
        self.assertEqual(self.scan(), [])
        self.assertEqual(len(self.sent), 3)

    def test_invalid_line_stays_recoverable_without_blocking_next(self):
        row = "2026-12-01|https://example.org|later"
        self.save(self.emacs, "2026-12-01||\n"+row)
        self.assertIn("emacs line 1", self.scan()[0])
        self.assertEqual(len(self.sent), 1)
        self.save(self.emacs, "2026-12-01|https://example.com|fixed\n"+row)
        self.assertEqual(self.scan(), [])
        self.assertEqual([x[1]["notes"] for x in self.sent], ["later","fixed"])

    def test_prepare_preserves_legacy_positions_and_new_rows_on_reinstall(self):
        self.state.unlink()
        legacy = self.root / "old"
        (legacy / "data").mkdir(parents=True)
        (legacy / "data/link_data.json").write_text(json.dumps({
            "emacs_index":["time",1], "shortcuts_index":["time",2],
        }))
        link = "2026-12-01|https://example.org|old\n"
        old = legacy / self.emacs.name
        self.save(old, link)
        self.save(self.shortcuts, "\n"+link+"2026-12-02|https://example.org|new")
        with patch.multiple(install_capture, STATE=self.state, SOURCES=self.sources, DATA=self.root, LEGACY=legacy):
            install_capture.prepare()
            self.assertEqual(self.emacs.read_text(),link)
            self.save(old, link+"2026-12-03|https://example.org|Emacs\n")
            install_capture.prepare()
            os.utime(self.emacs,(1,1))
            self.assertEqual(self.scan(),[])
            install_capture.prepare()
            self.assertEqual(self.scan(),[])
        self.assertEqual([x[1]["notes"] for x in self.sent],["Emacs","new"])

    def test_installer_preserves_emacs_symlink_and_other_settings(self):
        config = self.root / "emacs_init.el"
        link = self.root / "init.el"
        link.symlink_to(config)
        config.write_text("before\n"+(install_capture.OLD_PATH+"\n")*2+"after")
        for _ in range(2):
            install_capture.update_emacs(link)
        self.assertTrue(link.is_symlink())
        self.assertEqual(config.read_text(),"before\n"+(install_capture.NEW_PATH+"\n")*2+"after")
        agent = plistlib.loads(install_capture.agent("/test/deno"))
        self.assertTrue(agent["RunAtLoad"])
        self.assertEqual(agent["StartInterval"],60)
        self.assertEqual(agent["ProgramArguments"][-1], "/test/deno")
