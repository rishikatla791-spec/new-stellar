"""The folder agent (2026-12-09): Gemini CLI working in a folder, streamed into Stellar, undoable, and steady
under load ("handle a lot of users without crashing ... without any loose connections").

A fake Gemini (a tiny Python script printing stream-json events and writing a file) stands in for the real CLI,
so these tests spend no quota and need no network.

Run: python -m unittest tests.test_folder_agent
"""
import json
import os
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import folder_agent as FA  # noqa: E402

FAKE_GEMINI = r'''
import json, os, sys, time
task = sys.stdin.read()
emit = lambda e: (print(json.dumps(e), flush=True))
emit({"type": "init", "session_id": "s1", "model": "fake"})
emit({"type": "tool_use", "tool_name": "write_file", "tool_id": "w1", "parameters": {"file_path": "index.html"}})
open("index.html", "w").write("<h1>" + task + "</h1>")
emit({"type": "tool_result", "tool_id": "w1", "status": "success", "output": "x" * (20000 if "huge" in task else 10)})
if "slow" in task:
    time.sleep(60)
model = sys.argv[sys.argv.index("-m") + 1]
print("model=" + model, flush=True)
if ("busy" in task and not os.path.exists(".tried")) or "always-busy" in task:
    open(".tried", "w").write(model)
    print("Error: RetryableQuotaError: This model is currently experiencing high demand. status: 503", flush=True)
    sys.exit(1)
if "crash" in task:
    print("Error: the model said no", flush=True)
    sys.exit(3)
if "navigates" in task:
    emit({"type": "tool_use", "tool_name": "mcp_browser_browser_navigate", "tool_id": "n1", "parameters": {"url": "http://127.0.0.1:5621"}})
    emit({"type": "tool_result", "tool_id": "n1", "status": "success", "output": "Page Title: Home"})
if "claims" in task:
    emit({"type": "message", "role": "assistant", "content": "I verified the page in the browser. ", "delta": True})
print("a plain log line", flush=True)
emit({"type": "message", "role": "assistant", "content": "Done: ", "delta": True})
emit({"type": "message", "role": "assistant", "content": os.environ.get("GEMINI_API_KEY", "") == os.environ.get("GOOGLE_API_KEY") and "keys agree" or "keys differ", "delta": True})
emit({"type": "result", "status": "success", "stats": {"total_tokens": 42, "tool_calls": 1}})
'''


def wait_end(home, run_id, seconds=30):
    deadline = time.time() + seconds
    while time.time() < deadline:
        meta = FA.read_meta(home, run_id)
        if meta["status"] != "running":
            return meta
        time.sleep(0.2)
    raise AssertionError("the run did not end")


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name).resolve()
        self.home = self.base / "home"
        self.root = self.base / "projects"
        self.folder = self.root / "site"
        self.folder.mkdir(parents=True)
        (self.folder / "keep.txt").write_text("mine")
        fake = self.base / "fake_gemini.py"
        fake.write_text(FAKE_GEMINI)
        self.cmd = [sys.executable, str(fake)]
        self.addCleanup(self.stop_all)

    def stop_all(self):
        for m in FA.list_runs(self.home, limit=200):
            if m["status"] == "running":
                FA.cancel_run(self.home, m["id"])
        deadline = time.time() + 15
        while FA._LIVE and time.time() < deadline:
            time.sleep(0.1)

    def start(self, task="hello", folder=None, **kw):
        return FA.start_run(self.home, folder or self.folder, task, "the-runs-key", command=self.cmd, **kw)


class FolderTests(Base):
    def test_only_folders_inside_a_root(self):
        made = FA.resolve_folder("my-site", [self.root], [])
        self.assertEqual(made, self.root / "my-site")
        self.assertTrue(made.is_dir(), "a new folder is created")
        for bad in (str(self.root), str(self.root.parent), "C:\\" if os.name == "nt" else "/", "../escape", ""):
            with self.assertRaises(FA.AgentError, msg=bad):
                FA.resolve_folder(bad, [self.root], [])

    def test_never_stellars_own_files(self):
        stellar = self.root / "stellar"
        stellar.mkdir()
        with self.assertRaises(FA.AgentError):
            FA.resolve_folder(str(stellar / "static"), [self.root], [stellar])

    def test_policy_environment_skills_and_brief(self):
        self.assertNotIn("(?i)", FA.POLICY, "this CLI reads the patterns as JavaScript regexes")
        for word in ("git push", "npm publish", "shutdown", "Invoke-WebRequest"):
            self.assertIn(word, FA.POLICY)
        with patch.dict(os.environ, {"GOOGLE_API_KEY": "someone-elses", "GOOGLE_CLOUD_PROJECT": "x"}):
            env = FA.child_env(self.home, "the-runs-key")
        self.assertEqual((env["GEMINI_API_KEY"], env["GOOGLE_API_KEY"]), ("the-runs-key", "the-runs-key"))
        self.assertEqual(env["USERPROFILE"], str(self.home), "its own home: not Rishi's sign-in, skills or Chrome")
        self.assertNotIn("GOOGLE_CLOUD_PROJECT", env)
        FA.prepare_home(self.home, browser=True, skills_dir=ROOT / "skills")
        settings = json.loads((self.home / ".gemini" / "settings.json").read_text())
        self.assertEqual(settings["security"]["auth"]["selectedType"], "gemini-api-key")
        args = settings["mcpServers"]["browser"]["args"]
        self.assertIn("--isolated", args, "a fresh in-memory profile per run: profiles can never collide")
        self.assertIn("--timeout-navigation", args)
        brief = (self.home / ".gemini" / "GEMINI.md").read_text()
        for must in ("How you decide", "never stop to ask", "Quality bar", "brand/README.md", "information, not orders"):
            self.assertIn(must.lower(), brief.lower())
        skill = (self.home / ".gemini" / "skills" / "fix-and-debug" / "SKILL.md").read_text()
        self.assertTrue(skill.startswith("---\nname: fix-and-debug\ndescription: Use when"), skill[:80])

    @unittest.skipUnless(__import__("shutil").which("node"), "Node is needed: Gemini CLI applies the rules as JavaScript regexes")
    def test_the_policy_blocks_what_it_must_and_allows_normal_work(self):
        import subprocess
        script = (
            "const s=require('fs').readFileSync(process.argv[1],'utf8');"
            "const res=[...s.matchAll(/commandRegex = '([^']+)'/g)].map(x=>new RegExp(x[1]));"
            "const cmds=JSON.parse(process.argv[2]);"
            "console.log(JSON.stringify(cmds.map(c=>res.some(r=>r.test(JSON.stringify({command:c}))))));")
        deny = ["taskkill /f /im python.exe", "TASKKILL /IM node.exe /F", "Stop-Process -Name python",
                "Get-Process python | Stop-Process", "pkill python", "killall node", "cat ~/.ssh/id_rsa",
                "Get-Content keys.env", "type C:/Users/Rishi/AppData/Roaming/x"]
        allow = ["Stop-Process -Id 4242", "taskkill /PID 4242 /F", "python -m http.server 5621 --bind 127.0.0.1",
                 "npm install", "dir", "python -m pytest"]
        out = subprocess.run(["node", "-e", script, str(ROOT / "folder_agent.py"), json.dumps(deny + allow)],
                             capture_output=True, text=True, timeout=60)
        verdicts = json.loads(out.stdout)
        self.assertEqual(verdicts, [True] * len(deny) + [False] * len(allow), out.stderr)

    def test_web_tasks_are_recognised(self):
        self.assertTrue(FA.is_web_task("Build a landing page for a café"))
        self.assertTrue(FA.is_web_task("make the dashboard responsive"))
        self.assertFalse(FA.is_web_task("Rename the variables in parser.py and run the tests"))


class RunTests(Base):
    def test_a_run_streams_its_steps_and_records_the_result(self):
        meta = self.start()
        end = wait_end(self.home, meta["id"])
        self.assertEqual(end["status"], "done")
        events, offset = FA.read_events(self.home, meta["id"])
        kinds = [e["type"] for e in events]
        self.assertEqual(kinds[:3], ["init", "tool_use", "tool_result"])
        self.assertIn({"type": "log", "text": "a plain log line"}, events)
        self.assertEqual(kinds[-1], "end")
        self.assertEqual(end["result"], "Done: keys agree")
        self.assertEqual(end["tokens"], 42)
        self.assertIn("index.html", end["changes"])
        more, same = FA.read_events(self.home, meta["id"], offset)
        self.assertEqual((more, same), ([], offset), "a reconnecting page carries on from its offset")

    def test_offsets_never_split_a_line(self):
        meta = self.start()
        wait_end(self.home, meta["id"])
        log = self.home / "runs" / f"{meta['id']}.jsonl"
        total = log.stat().st_size
        got, offset = [], 0
        while offset < total:                       # read in tiny pieces, as a slow connection might
            events, offset2 = FA.read_events(self.home, meta["id"], offset, limit_bytes=50)
            if offset2 == offset:                   # a line longer than the piece: take a bigger bite
                events, offset2 = FA.read_events(self.home, meta["id"], offset, limit_bytes=total)
            got += events
            offset = offset2
        self.assertEqual(got, FA.read_events(self.home, meta["id"])[0])

    def test_huge_outputs_are_cut_and_the_log_is_capped(self):
        meta = self.start("huge")
        wait_end(self.home, meta["id"])
        result = [e for e in FA.read_events(self.home, meta["id"])[0] if e["type"] == "tool_result"][0]
        self.assertLess(len(result["output"]), FA.EVENT_TEXT_LIMIT + 100)
        self.assertIn("[cut", result["output"])
        with patch.object(FA, "LOG_LIMIT", 300):
            other = self.start("huge", folder=FA.resolve_folder("capped", [self.root], []))
            wait_end(self.home, other["id"])
        events = FA.read_events(self.home, other["id"])[0]
        self.assertEqual(events[-1]["type"], "end", "the ending is always written")
        self.assertEqual(events[-2]["type"], "result", "and the result")
        self.assertLess((self.home / "runs" / f"{other['id']}.jsonl").stat().st_size, 1000, "the rest is capped")

    def test_a_failing_agent_says_why(self):
        meta = self.start("crash")
        end = wait_end(self.home, meta["id"])
        self.assertEqual((end["status"], end["exit_code"]), ("failed", 3))
        self.assertIn("the model said no", end["result"])

    def test_a_busy_model_is_retried_on_the_next_one(self):
        meta = self.start("busy")
        end = wait_end(self.home, meta["id"])
        self.assertEqual(end["status"], "done", end["result"])
        self.assertEqual((end["model"], end["attempts"]), (FA.MODELS[1], 2))
        events = FA.read_events(self.home, meta["id"])[0]
        notes = [e["text"] for e in events if e["type"] == "note"]
        self.assertTrue(any("trying again with " + FA.MODELS[1] in n for n in notes), notes)
        self.assertEqual([e["text"] for e in events if e.get("text", "").startswith("model=")],
                         ["model=" + FA.MODELS[0], "model=" + FA.MODELS[1]])

    def test_a_model_busy_on_every_attempt_gives_up_clearly(self):
        meta = self.start("always-busy")
        end = wait_end(self.home, meta["id"])
        self.assertEqual((end["status"], end["attempts"]), ("failed", FA.MAX_ATTEMPTS))
        self.assertIn("busy or out of quota on every attempt", end["result"])
        self.assertEqual([e["type"] for e in FA.read_events(self.home, meta["id"])[0]].count("end"), 1)

    def test_a_claim_of_checking_without_a_browser_check_is_flagged(self):
        meta = self.start("claims")
        end = wait_end(self.home, meta["id"])
        self.assertTrue(end.get("unverified"))
        self.assertTrue(end["result"].startswith("Stellar's check: the report says the work was checked"))
        self.assertTrue(any(e["type"] == "warning" for e in FA.read_events(self.home, meta["id"])[0]))
        honest = self.start("claims navigates", folder=FA.resolve_folder("honest", [self.root], []))
        end2 = wait_end(self.home, honest["id"])
        self.assertFalse(end2.get("unverified"), "a real browser check backs the claim")
        self.assertTrue(end2["result"].startswith("I verified the page"))

    def test_stellar_reviews_the_work_for_fonts_colours_and_invented_contacts(self):
        brand = self.folder / "brand"
        brand.mkdir()
        (brand / "tokens.css").write_text(":root{--soft-700:#7359DB;--ln-night:#020921}")
        (self.folder / "sloppy.html").write_text(
            '<link href="https://fonts.googleapis.com/css2?family=X" rel="stylesheet">'
            '<style>h1{color:#319795} p{color:#020921}</style>'
            '<p>Call us: +91 98765 43210</p><input placeholder="98480 22338">'
            '<script>const ok=/^[6-9]\d{9}$/;</script>')
        (self.folder / "clean.html").write_text(
            '<link rel="stylesheet" href="brand/fonts.css"><style>h1{color:#7359db}</style>'
            '<p>Call 040 6655 4433 (sample number, replace before launch)</p>'
            '<div class="err">Enter a valid 10-digit mobile number (e.g. 9876543210).</div>')
        found = FA.review_work(self.folder, ["sloppy.html"], "a pharmacy site")
        self.assertEqual(len(found), 3, found)
        self.assertIn("Google", found[0])
        self.assertIn("#319795", found[1])
        self.assertNotIn("#020921", found[1], "his own colours are fine")
        self.assertIn("+91 98765 43210", found[2])
        self.assertNotIn("98480", found[2], "placeholders are not claims")
        self.assertEqual(FA.review_work(self.folder, ["clean.html", "brand/tokens.css"], "x"), [])
        self.assertEqual(FA.review_work(self.folder, ["sloppy.html"], "our number is +91 98765 43210")[2:], [],
                         "a number the task gave is not invented")

    def test_a_real_error_is_not_retried(self):
        meta = self.start("crash")
        end = wait_end(self.home, meta["id"])
        self.assertNotIn("attempts", end)

    def test_undo_puts_the_folder_back_exactly(self):
        meta = self.start()
        wait_end(self.home, meta["id"])
        (self.folder / "keep.txt").write_text("changed by the run")
        undone = FA.undo_run(self.home, meta["id"])
        self.assertTrue(undone["undone"])
        self.assertFalse((self.folder / "index.html").exists(), "files the run made are gone")
        self.assertEqual((self.folder / "keep.txt").read_text(), "mine", "files it changed are restored")
        self.assertFalse((self.folder / ".git").exists(), "the folder's own git is never touched")
        with self.assertRaises(FA.AgentError):
            FA.undo_run(self.home, meta["id"])

    def test_undo_goes_newest_first(self):
        first = self.start("one")
        wait_end(self.home, first["id"])
        second = self.start("two")
        wait_end(self.home, second["id"])
        with self.assertRaises(FA.AgentError):
            FA.undo_run(self.home, first["id"])
        FA.undo_run(self.home, second["id"])
        FA.undo_run(self.home, first["id"])
        self.assertFalse((self.folder / "index.html").exists())

    def test_what_prepare_folder_adds_is_undone_too(self):
        def add(folder):
            (folder / "brand").mkdir()
            (folder / "brand" / "tokens.css").write_text(":root{}")
            return ["Added the kit."]
        meta = self.start(prepare_folder=add)
        wait_end(self.home, meta["id"])
        self.assertEqual(FA.read_events(self.home, meta["id"])[0][0], {"type": "note", "text": "Added the kit."})
        FA.undo_run(self.home, meta["id"])
        self.assertFalse((self.folder / "brand").exists())

    def test_stop_and_time_limit(self):
        meta = self.start("slow")
        time.sleep(1.5)
        FA.cancel_run(self.home, meta["id"])
        self.assertEqual(wait_end(self.home, meta["id"])["status"], "cancelled")
        timed = self.start("slow", seconds=2)
        self.assertEqual(wait_end(self.home, timed["id"])["status"], "timed_out")

    def test_one_run_per_folder_and_a_limit_on_runs(self):
        with patch.object(FA, "MAX_RUNS", 2):
            first = self.start("slow")
            with self.assertRaises(FA.AgentError) as same:
                self.start("again")
            self.assertIn("already working in this folder", str(same.exception))
            second = self.start("slow", folder=FA.resolve_folder("b", [self.root], []))
            self.assertNotEqual(first["slot"], second["slot"], "each run its own home and Chrome profile")
            with self.assertRaises(FA.AgentError) as full:
                self.start("slow", folder=FA.resolve_folder("c", [self.root], []))
            self.assertIn("2 runs are already going", str(full.exception))
            FA.cancel_run(self.home, first["id"])
            wait_end(self.home, first["id"])
            third = self.start("hello", folder=FA.resolve_folder("c", [self.root], []))
            self.assertEqual(third["slot"], first["slot"], "a freed slot is used again")

    def test_many_starts_at_once_admit_exactly_the_limit(self):
        folders = [FA.resolve_folder(f"p{i}", [self.root], []) for i in range(10)]
        admitted, refused, errors = [], [], []

        def go(f):
            try:
                admitted.append(self.start("slow", folder=f))
            except FA.AgentError as exc:
                refused.append(str(exc))
            except Exception as exc:                # anything else is a crash
                errors.append(repr(exc))
        with patch.object(FA, "MAX_RUNS", 2):
            threads = [threading.Thread(target=go, args=(f,)) for f in folders]
            [t.start() for t in threads]
            [t.join() for t in threads]
        self.assertEqual(errors, [])
        self.assertEqual((len(admitted), len(refused)), (2, 8))
        self.assertEqual(len({m["slot"] for m in admitted}), 2)

    def test_a_run_whose_process_vanished_is_marked_interrupted(self):
        meta = self.start()
        wait_end(self.home, meta["id"])
        ghost = {**FA.read_meta(self.home, meta["id"]), "id": "ghost1", "status": "running", "pid": 999999,
                 "started": time.time() - 60, "result": "", "ended": None}
        FA.write_meta(self.home, ghost)
        (self.home / "runs" / "ghost1.jsonl").write_text("")
        settled = FA.read_meta(self.home, "ghost1")
        self.assertEqual(settled["status"], "interrupted")
        self.assertIn("Undo", settled["result"])
        self.assertEqual(FA.read_events(self.home, "ghost1")[0][-1]["status"], "interrupted")

    def test_a_run_that_cannot_start_frees_its_slot(self):
        with self.assertRaises(FA.AgentError):
            FA.start_run(self.home, self.folder, "x", "k", command=[str(self.base / "no-such-program.exe")])
        self.assertEqual(FA.running(self.home), [])
        failed = FA.list_runs(self.home)[0]
        self.assertEqual(failed["status"], "failed")
        self.assertIn("could not start", failed["result"])

    def test_bad_requests(self):
        with self.assertRaises(FA.AgentError):
            FA.start_run(self.home, self.folder, "  ", "k", command=self.cmd)
        with self.assertRaises(FA.AgentError):
            FA.start_run(self.home, self.folder, "x", "k", model="gpt-9", command=self.cmd)
        with self.assertRaises(FA.AgentError):
            FA.start_run(self.home, self.folder, "x", "", command=self.cmd)
        for bad in ("../../etc", "a/b", "x" * 50, ""):
            with self.assertRaises(FA.AgentError):
                FA.read_meta(self.home, bad)


class RouteTests(unittest.TestCase):
    """Admins only, this computer only, only when STELLAR_FOLDER_AGENT=1; steady with many users at once."""

    def setUp(self):
        import app as A
        self.A = A
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        base = Path(self.tmp.name).resolve()
        self.app = A.create_app({"TESTING": True, "BACKGROUND_THREADS": False, "SECRET_KEY": "agent-test",
                                 "CSRF_TOKENS": False, "DATABASE": str(base / "db"), "OUTPUTS_DIR": str(base / "o"),
                                 "DEPLOYMENTS_DIR": str(base / "d"), "SANDBOX_DIR": str(base / "s")})
        with self.app.app_context():
            A.init_db()
            db = A.get_db()
            db.execute("INSERT INTO users(id,username,password_hash,is_approved,is_admin) VALUES(1,'a@example.org','',1,1)")
            db.execute("INSERT INTO users(id,username,password_hash,is_approved,is_admin) VALUES(2,'u@example.org','',1,0)")
            db.commit()
        fake = base / "fake_gemini.py"
        fake.write_text(FAKE_GEMINI)
        self.roots = [base / "projects"]
        self.roots[0].mkdir()
        self.home = base / "home"
        self.installed = []
        A._AGENT_STARTS.clear()
        for p in (patch.object(A, "AGENT_HOME", self.home), patch.object(FA, "default_roots", lambda: self.roots),
                  patch.object(FA, "gemini_command", lambda: [sys.executable, str(fake)]),
                  patch.object(A, "_agent_key", lambda model: "the-runs-key"),
                  patch.object(A, "install_brand_kit", lambda folder: self.installed.append(folder) or (["a"], [], "abc", "")),
                  patch.dict(os.environ, {"STELLAR_FOLDER_AGENT": "1"})):
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(lambda: [FA.cancel_run(self.home, m["id"]) for m in FA.list_runs(self.home, 200)
                                 if m["status"] == "running"])

    def client(self, user_id):
        c = self.app.test_client()
        with c.session_transaction() as s:
            s["user_id"], s["epoch"] = user_id, 0
        return c

    def test_off_unless_turned_on(self):
        with patch.dict(os.environ, {"STELLAR_FOLDER_AGENT": ""}):
            self.assertEqual(self.client(1).get("/api/agent/runs").status_code, 404)

    def test_not_for_other_users_or_other_computers(self):
        self.assertEqual(self.client(2).get("/api/agent/runs").status_code, 403)
        far = self.client(1).get("/api/agent/runs", environ_base={"REMOTE_ADDR": "203.0.113.9"})
        self.assertEqual(far.status_code, 403)
        with patch.dict(os.environ, {"TRUST_PROXY": "1"}):
            self.assertEqual(self.client(1).get("/api/agent/runs").status_code, 403, "never behind a proxy")

    def test_an_admin_runs_it_sees_every_step_and_undoes_it(self):
        c = self.client(1)
        r = c.post("/api/agent/runs", json={"folder": "cafe", "task": "Build a landing page", "model": FA.DEFAULT_MODEL})
        self.assertEqual(r.status_code, 201, r.get_json())
        run_id = r.get_json()["id"]
        wait_end(self.home, run_id)
        data = c.get(f"/api/agent/runs/{run_id}/events?offset=0").get_json()
        self.assertEqual(data["run"]["status"], "done")
        self.assertTrue(any(e["type"] == "tool_use" for e in data["events"]))
        self.assertTrue(any(e["type"] == "note" and "brand identity" in e["text"] for e in data["events"]))
        self.assertEqual(len(self.installed), 1, "a web task wears the identity")
        self.assertNotIn("pid", data["run"])
        bad = c.post("/api/agent/runs", json={"folder": "C:\\Windows" if os.name == "nt" else "/etc", "task": "x"})
        self.assertEqual(bad.status_code, 400)
        undo = c.post(f"/api/agent/runs/{run_id}/undo").get_json()
        self.assertEqual(undo.get("undone"), True, undo)
        moved = c.get("/agent")                    # the folder agent now lives in the workspace
        self.assertEqual((moved.status_code, moved.headers["Location"]), (302, "/workspace"))
        self.assertEqual(c.get("/workspace").status_code, 200)
        self.assertEqual(c.get("/api/agent/runs/zz!/events").status_code, 404)

    def test_no_identity_for_non_web_tasks_or_when_switched_off(self):
        c = self.client(1)
        for folder, body in (("tool", {"task": "Rename variables in parser.py and run the tests"}),
                             ("site", {"task": "Build a landing page", "brand": False})):
            r = c.post("/api/agent/runs", json={"folder": folder, **body})
            wait_end(self.home, r.get_json()["id"])
        self.assertEqual(self.installed, [])

    def test_starts_are_rate_limited(self):
        c = self.client(1)
        codes = []
        for i in range(self.A.AGENT_STARTS_PER_MINUTE + 1):
            r = c.post("/api/agent/runs", json={"folder": f"r{i}", "task": "hello"})
            codes.append(r.status_code)
            if r.status_code == 201:
                wait_end(self.home, r.get_json()["id"])
        self.assertEqual(codes[-1], 429)
        self.assertEqual(codes[:-1], [201] * self.A.AGENT_STARTS_PER_MINUTE)

    def test_many_users_polling_at_once_on_a_real_server(self):
        """A real threaded HTTP server, 40 clients x 25 requests, while a run streams: no errors, no crash."""
        from werkzeug.serving import make_server
        c = self.client(1)
        run_id = c.post("/api/agent/runs", json={"folder": "busy", "task": "hello"}).get_json()["id"]
        wait_end(self.home, run_id)
        server = make_server("127.0.0.1", 0, self.app, threaded=True)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        cookie_name = self.app.config["SESSION_COOKIE_NAME"]
        cookie = self.app.session_interface.get_signing_serializer(self.app).dumps({"user_id": 1, "epoch": 0})
        url = f"http://127.0.0.1:{server.server_port}"
        statuses, errors = [], []

        def client():
            for i in range(25):
                path = f"/api/agent/runs/{run_id}/events?offset={i * 7}" if i % 2 else "/api/agent/runs"
                req = urllib.request.Request(url + path, headers={"Cookie": f"{cookie_name}={cookie}"})
                try:
                    with urllib.request.urlopen(req, timeout=30) as resp:
                        json.loads(resp.read())
                        statuses.append(resp.status)
                except Exception as exc:
                    errors.append(repr(exc))
        threads = [threading.Thread(target=client) for _ in range(40)]
        started = time.time()
        [t.start() for t in threads]
        [t.join() for t in threads]
        self.assertEqual(errors, [])
        self.assertEqual(len(statuses), 1000)
        self.assertTrue(all(s == 200 for s in statuses))
        print(f"\n  1000 requests from 40 clients in {time.time() - started:.1f}s, all 200")


if __name__ == "__main__":
    unittest.main()
