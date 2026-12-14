"""The workspace (2026-12-13): sessions with a message queue, safe file views, the session's own browser
(live_browser.py) and its Tavily-backed search page.

Nothing here spends quota or needs the network: Tavily is replaced by a stand-in, and turns are started by a fake
start function. The one test that starts a real Chrome is skipped when Chrome is not installed.

Run: python -m unittest tests.test_workspace
"""
import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import folder_agent as FA  # noqa: E402
import live_browser as LB  # noqa: E402
import workspace as WS  # noqa: E402


class FakeTurns:
    """Stands in for _ws_start: records each start; a turn counts as running until finish() is called."""

    def __init__(self, fail: bool = False):
        self.started: list[str] = []
        self.running = False
        self.fail = fail
        self.lock = threading.Lock()

    def start(self, session: dict, text: str, resume: bool) -> dict:
        if self.fail:
            raise FA.AgentError("No Gemini key has room on this model right now.")
        with self.lock:
            time.sleep(0.02)                          # widen the window two starts could race in
            self.started.append(text)
            self.running = True
        return {"id": f"run{len(self.started):09d}"}

    def current(self, home, session):
        return {"status": "running"} if self.running else None


class SessionTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name).resolve()
        self.home, self.folder = base / "home", base / "cafe"
        self.folder.mkdir()
        self.turns = FakeTurns()
        p = patch.object(WS, "current_run", self.turns.current)
        p.start()
        self.addCleanup(p.stop)
        self.sid = WS.new_session(self.home, self.folder, "Build a menu page", {"model": FA.DEFAULT_MODEL})["id"]

    def test_a_message_starts_a_turn_and_later_ones_wait_in_order(self):
        first = WS.send(self.home, self.sid, "Build a menu page", self.turns.start)
        self.assertFalse(first["queued"])
        self.assertTrue(WS.send(self.home, self.sid, "Make it violet", self.turns.start)["queued"])
        self.assertTrue(WS.send(self.home, self.sid, "Add opening hours", self.turns.start)["queued"])
        self.assertEqual(self.turns.started, ["Build a menu page"])

        self.turns.running = False                    # the turn ends: the oldest waiting message goes next
        WS.after_run(self.home, self.sid, self.turns.start)
        self.assertEqual(self.turns.started, ["Build a menu page", "Make it violet"])
        session = WS.load_session(self.home, self.sid)
        self.assertEqual(session["queue"], ["Add opening hours"])
        self.assertTrue(session["unread"])
        self.assertEqual(len(session["runs"]), 2)

    def test_two_messages_at_once_start_one_turn(self):
        threads = [threading.Thread(target=WS.send, args=(self.home, self.sid, f"task {i}", self.turns.start))
                   for i in range(6)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(len(self.turns.started), 1)
        self.assertEqual(len(WS.load_session(self.home, self.sid)["queue"]), 5)

    def test_a_turn_that_cannot_start_keeps_the_waiting_message(self):
        WS.send(self.home, self.sid, "first", self.turns.start)
        WS.send(self.home, self.sid, "second", self.turns.start)
        self.turns.running, self.turns.fail = False, True
        with self.assertRaises(FA.AgentError):
            WS.after_run(self.home, self.sid, self.turns.start)
        self.assertEqual(WS.load_session(self.home, self.sid)["queue"], ["second"])

    def test_a_message_that_cannot_start_does_not_run_later(self):
        WS.send(self.home, self.sid, "first", self.turns.start)
        WS.send(self.home, self.sid, "second", self.turns.start)       # waits behind "first"
        self.turns.running, self.turns.fail = False, True               # "first" ended; the next start fails
        with self.assertRaises(FA.AgentError):
            WS.send(self.home, self.sid, "third", self.turns.start)
        self.assertEqual(WS.load_session(self.home, self.sid)["queue"], ["second"])

    def test_an_empty_message_and_unknown_sessions_are_refused(self):
        with self.assertRaises(WS.WorkspaceError):
            WS.send(self.home, self.sid, "   ", self.turns.start)
        for bad in ("../../etc", "ABCDEF123456", "0" * 12, None):
            with self.assertRaises(WS.WorkspaceError):
                WS.load_session(self.home, bad)

    def test_settings_accept_only_known_models_and_switches(self):
        WS.update_session(self.home, self.sid, title="  ", settings={"model": "gpt-who", "browser": 0, "brand": "yes"})
        s = WS.load_session(self.home, self.sid)
        self.assertEqual(s["title"], "Build a menu page")           # a blank title keeps the old one
        self.assertEqual(s["settings"]["model"], FA.DEFAULT_MODEL)
        self.assertEqual((s["settings"]["browser"], s["settings"]["brand"]), (False, True))

    def test_deleting_a_session_leaves_the_folder_alone(self):
        (self.folder / "index.html").write_text("<h1>hi</h1>")
        WS.delete_session(self.home, self.sid)
        self.assertTrue((self.folder / "index.html").exists())
        with self.assertRaises(WS.WorkspaceError):
            WS.load_session(self.home, self.sid)


class FileTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name).resolve() / "cafe"
        (self.folder / "css").mkdir(parents=True)
        (self.folder / ".git").mkdir()
        (self.folder / "index.html").write_text("<h1>Chai</h1>")
        (self.folder / "css" / "site.css").write_text("body{}")
        (self.folder / "logo.png").write_bytes(b"\x89PNG\0\0\0")
        (self.folder.parent / "secret.txt").write_text("not yours")

    def test_paths_outside_the_folder_are_refused(self):
        for rel in ("../secret.txt", "css/../../secret.txt", "C:/Windows/win.ini", "..", "a/../../x"):
            with self.assertRaises(WS.WorkspaceError, msg=rel):
                WS.safe_path(self.folder, rel)
        self.assertEqual(WS.safe_path(self.folder, "css\\site.css"), self.folder / "css" / "site.css")

    def test_files_lists_folders_first_and_hides_git(self):
        names = [e["name"] for e in WS.list_files(self.folder)]
        self.assertEqual(names, ["css", "index.html", "logo.png"])

    def test_reading_text_and_binary_files(self):
        self.assertEqual(WS.read_file(self.folder, "index.html")["text"], "<h1>Chai</h1>")
        self.assertTrue(WS.read_file(self.folder, "logo.png")["binary"])
        with self.assertRaises(WS.WorkspaceError):
            WS.read_file(self.folder, "css")


class AddressTests(unittest.TestCase):
    """What the address bar of the session's browser opens."""

    def test_web_addresses_open_as_typed_or_with_https(self):
        self.assertEqual(LB.address("https://example.org/a?b=1"), "https://example.org/a?b=1")
        self.assertEqual(LB.address("example.org/menu"), "https://example.org/menu")
        self.assertEqual(LB.address("about:blank"), "about:blank")

    def test_this_computer_opens_over_http(self):
        self.assertEqual(LB.address("localhost:5621"), "http://localhost:5621")
        self.assertEqual(LB.address("127.0.0.1:8000/x"), "http://127.0.0.1:8000/x")

    def test_other_schemes_are_refused(self):
        for bad in ("javascript:alert(1)", "data:text/html,hi", "file:///C:/Windows/win.ini", "chrome://settings",
                    "view-source:https://a.b", "about:config", "ftp://a.b", "  "):
            with self.assertRaises(LB.BrowserError, msg=bad):
                LB.address(bad)

    def test_words_become_a_search_on_stellars_page(self):
        page = lambda q: "/workspace/search/T?q=" + q
        self.assertEqual(LB.address("irani chai history", page), "/workspace/search/T?q=irani chai history")
        self.assertTrue(LB.address("irani chai").startswith(LB.SEARCH_URL))


@unittest.skipUnless(FA.chrome_path(), "Chrome is not installed")
class RealChromeTests(unittest.TestCase):
    """A real headless Chrome: starts, opens and closes tabs, and leaves no profile behind."""

    def test_a_session_browser_starts_takes_input_and_closes_clean(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        home = Path(tmp.name).resolve()
        sid = "abcdef123456"
        hub = LB.get(home, sid)
        self.addCleanup(LB.close, sid)
        self.assertTrue(hub.ready.wait(LB.START_TIMEOUT), hub.error)
        self.assertEqual(hub.input({"kind": "tab", "action": "new"}), {"ok": True})
        deadline = time.time() + 5
        while len(hub.tabs_view()["tabs"]) < 2 and time.time() < deadline:
            time.sleep(0.05)
        self.assertEqual(len(hub.tabs_view()["tabs"]), 2)
        with self.assertRaises(LB.BrowserError):
            hub.input({"kind": "nav", "action": "go", "url": "file:///C:/Windows/win.ini"})
        with self.assertRaises(LB.BrowserError):
            hub.input({"kind": "launch-missiles"})
        with self.assertRaises(LB.BrowserError):
            hub.input({"kind": "tab", "action": "switch", "id": ["not", "a", "tab"]})
        self.assertIs(LB.get(home, sid, hold=True), hub)        # a turn takes it: the close button waits
        with self.assertRaises(LB.BrowserError):
            LB.close(sid, force=False)
        hub.release()
        self.assertTrue(LB.close(sid, force=False))
        self.assertTrue(hub.closed)
        LB.get(home, sid)
        self.assertTrue(LB.close(sid))
        self.assertIsNone(LB.get(home, sid, start=False))


class FakeHub:
    def __init__(self):
        self.events, self.search_page = [], None

    def input(self, event):
        self.events.append(event)
        return {"ok": True, "text": "copied words"} if event.get("kind") == "copy" else {"ok": True}


class FakeTavily:
    status_code = 200

    def __init__(self, calls):
        self.calls = calls

    def json(self):
        return {"answer": "Irani chai came to Hyderabad with Persian migrants.",
                "results": [{"url": "https://example.org/chai", "title": "Irani chai", "content": "Slow  brewed."},
                            {"url": "javascript:alert(1)", "title": "bad", "content": "x"}]}


class RouteTests(unittest.TestCase):
    """The workspace's browser and search routes: admins only, this computer only, checked input."""

    def setUp(self):
        import app as A
        self.A = A
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name).resolve()
        self.app = A.create_app({"TESTING": True, "BACKGROUND_THREADS": False, "SECRET_KEY": "ws-test",
                                 "CSRF_TOKENS": False, "DATABASE": str(base / "db"), "OUTPUTS_DIR": str(base / "o"),
                                 "DEPLOYMENTS_DIR": str(base / "d"), "SANDBOX_DIR": str(base / "s")})
        with self.app.app_context():
            A.init_db()
            db = A.get_db()
            db.execute("INSERT INTO users(id,username,password_hash,is_approved,is_admin) VALUES(1,'a@example.org','',1,1)")
            db.execute("INSERT INTO users(id,username,password_hash,is_approved,is_admin) VALUES(2,'u@example.org','',1,0)")
            db.commit()
        self.home = base / "home"
        self.folder = base / "projects" / "cafe"
        self.folder.mkdir(parents=True)
        (self.folder / "index.html").write_text("<h1>Chai</h1>")
        (self.folder / ".env").write_text("SECRET=1")
        self.sid = WS.new_session(self.home, self.folder, "Build a menu page", {})["id"]
        self.hub = FakeHub()
        self.tavily_calls = []
        A._SEARCH_CACHE.clear()
        A._SEARCH_TIMES.clear()
        for p in (patch.object(A, "AGENT_HOME", self.home),
                  patch.object(LB, "get", lambda home, sid, start=True: self.hub),
                  patch.object(A, "_tavily_post", lambda payload: (self.tavily_calls.append(payload)
                                                                   or FakeTavily(self.tavily_calls), "")),
                  patch.dict(os.environ, {"STELLAR_FOLDER_AGENT": "1"})):
            p.start()
            self.addCleanup(p.stop)

    def client(self, user_id):
        c = self.app.test_client()
        with c.session_transaction() as s:
            s["user_id"], s["epoch"] = user_id, 0
        return c

    def url(self, action):
        return f"/api/workspace/sessions/{self.sid}/browser/{action}"

    def test_browser_input_is_checked_before_it_reaches_chrome(self):
        c = self.client(1)
        self.assertEqual(c.post(self.url("input"), json={"events": "click"}).status_code, 400)
        self.assertEqual(c.post(self.url("input"), json={"events": []}).status_code, 400)
        too_many = [{"kind": "mouse"}] * (self.A.BROWSER_EVENTS_PER_POST + 1)
        self.assertEqual(c.post(self.url("input"), json={"events": too_many}).status_code, 413)
        self.assertEqual(c.post(self.url("fly"), json={"events": [{}]}).status_code, 404)
        self.assertEqual(c.post("/api/workspace/sessions/000000000000/browser/input",
                                json={"events": [{"kind": "copy"}]}).status_code, 404)
        self.assertEqual(self.hub.events, [])

    def test_browser_input_reaches_the_hub_and_copy_returns_text(self):
        r = self.client(1).post(self.url("input"), json={"events": [{"kind": "text", "text": "hi"}, {"kind": "copy"}]})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json(), {"ok": True, "text": "copied words"})
        self.assertEqual(len(self.hub.events), 2)
        self.assertIn("/workspace/search/", self.hub.search_page("irani chai"))
        self.assertTrue(self.hub.search_page("x" * 5000).endswith("x" * self.A.SEARCH_QUERY_MAX))

    def test_the_browser_is_not_closed_under_a_running_turn(self):
        with patch.object(LB, "close", side_effect=LB.BrowserError("Stellar is using this browser.")):
            r = self.client(1).post(self.url("close"))
        self.assertEqual(r.status_code, 409)

    def test_only_admins_on_this_computer_use_the_browser(self):
        self.assertEqual(self.client(2).post(self.url("input"), json={"events": [{"kind": "copy"}]}).status_code, 403)
        r = self.client(1).post(self.url("input"), json={"events": [{"kind": "copy"}]},
                                environ_base={"REMOTE_ADDR": "203.0.113.9"})
        self.assertEqual(r.status_code, 403)
        with patch.dict(os.environ, {"STELLAR_FOLDER_AGENT": "0"}):
            self.assertEqual(self.client(1).post(self.url("input"), json={"events": [{}]}).status_code, 404)

    def search_url(self, sid=None):
        from itsdangerous import URLSafeTimedSerializer
        token = URLSafeTimedSerializer("ws-test", salt="workspace-search").dumps(sid or self.sid)
        return f"/workspace/search/{token}"

    def test_the_search_page_shows_results_safely_and_caches_them(self):
        c = self.app.test_client()                    # the browser has no sign-in: the token is the key
        r = c.get(self.search_url() + "?q=irani+chai+history")
        self.assertEqual(r.status_code, 200)
        page = r.get_data(as_text=True)
        self.assertIn("Persian migrants", page)
        self.assertIn("https://example.org/chai", page)
        self.assertNotIn("javascript:alert", page)
        self.assertIn("default-src 'none'", r.headers["Content-Security-Policy"])
        self.assertEqual((r.headers["Referrer-Policy"], r.headers["Cache-Control"]), ("no-referrer", "no-store"))
        c.get(self.search_url() + "?q=Irani  Chai  History")
        self.assertEqual(len(self.tavily_calls), 1, "the same search again comes from the cache")

    def test_the_search_page_refuses_bad_tokens_and_other_computers(self):
        c = self.app.test_client()
        self.assertEqual(c.get("/workspace/search/forged?q=x").status_code, 404)
        self.assertEqual(c.get(self.search_url("000000000000") + "?q=x").status_code, 404)
        self.assertEqual(c.get(self.search_url() + "?q=x", environ_base={"REMOTE_ADDR": "203.0.113.9"}).status_code, 403)
        self.assertEqual(self.tavily_calls, [])

    def test_searches_are_limited_per_minute(self):
        self.A._SEARCH_TIMES.extend([time.time()] * self.A.SEARCH_PER_MINUTE)
        page = self.app.test_client().get(self.search_url() + "?q=fresh+words").get_data(as_text=True)
        self.assertIn("Many searches in the last minute", page)
        self.assertEqual(self.tavily_calls, [])

    def test_the_preview_serves_the_project_but_never_dotfiles(self):
        link = self.client(1).get(f"/api/workspace/sessions/{self.sid}/preview-link").get_json()["url"]
        c = self.app.test_client()
        r = c.get(link, follow_redirects=True)          # index.html is served at the folder address
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.headers["Access-Control-Allow-Origin"], "*")
        self.assertIn("sandbox", r.headers["Content-Security-Policy"])
        r.close()
        self.assertEqual(c.get(link.rsplit("/", 1)[0] + "/.env").status_code, 404)
        self.assertEqual(c.get(link.rsplit("/", 1)[0] + "/..%2F..%2Fdb").status_code, 404)
        self.assertEqual(c.get(link.rsplit("/", 1)[0] + "/index%00.html").status_code, 404)


if __name__ == "__main__":
    unittest.main()
