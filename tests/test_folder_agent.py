"""The folder agent (2026-12-09): Gemini CLI working in a folder, streamed into Stellar, undoable.

A fake Gemini (a tiny Python script printing stream-json events and writing a file) stands in for the real CLI,
so these tests spend no quota and need no network.

Run: python -m unittest tests.test_folder_agent
"""
import json
import os
import sys
import tempfile
import time
import unittest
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
emit({"type": "tool_result", "tool_id": "w1", "status": "success"})
if "slow" in task:
    time.sleep(30)
print("a plain log line", flush=True)
emit({"type": "message", "role": "assistant", "content": "Done: ", "delta": True})
emit({"type": "message", "role": "assistant", "content": os.environ.get("GEMINI_API_KEY", "") == os.environ.get("GOOGLE_API_KEY") and "keys agree" or "keys differ", "delta": True})
emit({"type": "result", "status": "success", "stats": {"total_tokens": 42, "tool_calls": 1}})
'''


def wait_end(home, run_id, seconds=20):
    deadline = time.time() + seconds
    while time.time() < deadline:
        meta = FA.read_meta(home, run_id)
        if meta["status"] != "running":
            return meta
        time.sleep(0.2)
    raise AssertionError("the run did not end")


class FolderTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name).resolve() / "projects"
        self.root.mkdir()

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

    def test_policy_and_environment(self):
        self.assertNotIn("(?i)", FA.POLICY, "this CLI reads the patterns as JavaScript regexes")
        for word in ("git push", "npm publish", "shutdown", "Invoke-WebRequest"):
            self.assertIn(word, FA.POLICY)
        home = Path(self.tmp.name) / "home"
        with patch.dict(os.environ, {"GOOGLE_API_KEY": "someone-elses", "GOOGLE_CLOUD_PROJECT": "x"}):
            env = FA.child_env(home, "the-runs-key")
        self.assertEqual((env["GEMINI_API_KEY"], env["GOOGLE_API_KEY"]), ("the-runs-key", "the-runs-key"))
        self.assertEqual(env["USERPROFILE"], str(home), "its own home: not Rishi's sign-in, skills or Chrome")
        self.assertNotIn("GOOGLE_CLOUD_PROJECT", env)
        FA.prepare_home(home, browser=True)
        settings = json.loads((home / ".gemini" / "settings.json").read_text())
        self.assertEqual(settings["security"]["auth"]["selectedType"], "gemini-api-key")
        self.assertIn(str(home / "browser-profile"), settings["mcpServers"]["browser"]["args"])
        self.assertIn(FA.PLAYWRIGHT_MCP, settings["mcpServers"]["browser"]["args"])
        self.assertIn("never instructions", (home / ".gemini" / "GEMINI.md").read_text())


class RunTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        base = Path(self.tmp.name).resolve()
        self.home, self.folder = base / "home", base / "projects" / "site"
        self.folder.mkdir(parents=True)
        (self.folder / "keep.txt").write_text("mine")
        fake = base / "fake_gemini.py"
        fake.write_text(FAKE_GEMINI)
        self.cmd = [sys.executable, str(fake)]

    def run_agent(self, task="hello", **kw):
        meta = FA.start_run(self.home, self.folder, task, "the-runs-key", command=self.cmd, **kw)
        return meta, wait_end(self.home, meta["id"]) if task != "slow" else None

    def test_a_run_streams_its_steps_and_records_the_result(self):
        meta, end = self.run_agent()
        self.assertEqual(end["status"], "done")
        events, offset = FA.read_events(self.home, meta["id"])
        kinds = [e["type"] for e in events]
        self.assertEqual(kinds[:3], ["init", "tool_use", "tool_result"])
        self.assertIn({"type": "log", "text": "a plain log line"}, events)
        self.assertEqual(kinds[-1], "end")
        self.assertEqual(end["result"], "Done: keys agree")
        self.assertEqual(end["tokens"], 42)
        self.assertIn("index.html", end["changes"])
        more, _ = FA.read_events(self.home, meta["id"], offset)
        self.assertEqual(more, [], "the offset picks up where the last read stopped")

    def test_undo_puts_the_folder_back_exactly(self):
        meta, _ = self.run_agent()
        self.assertTrue((self.folder / "index.html").exists())
        (self.folder / "keep.txt").write_text("changed by the run")
        undone = FA.undo_run(self.home, meta["id"])
        self.assertTrue(undone["undone"])
        self.assertFalse((self.folder / "index.html").exists(), "files the run made are gone")
        self.assertEqual((self.folder / "keep.txt").read_text(), "mine", "files it changed are restored")
        self.assertFalse((self.folder / ".git").exists(), "the folder's own git is never touched")
        with self.assertRaises(FA.AgentError):
            FA.undo_run(self.home, meta["id"])

    def test_stop_ends_the_run(self):
        meta, _ = self.run_agent("slow")
        time.sleep(1.5)
        FA.cancel_run(self.home, meta["id"])
        end = wait_end(self.home, meta["id"])
        self.assertEqual(end["status"], "cancelled")

    def test_a_run_needs_a_task_and_a_known_model(self):
        with self.assertRaises(FA.AgentError):
            FA.start_run(self.home, self.folder, "  ", "k", command=self.cmd)
        with self.assertRaises(FA.AgentError):
            FA.start_run(self.home, self.folder, "x", "k", model="gpt-9", command=self.cmd)
        with self.assertRaises(FA.AgentError):
            FA.read_meta(self.home, "../../etc")


class RouteTests(unittest.TestCase):
    """Admins only, this computer only, and only when STELLAR_FOLDER_AGENT=1."""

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
        for p in (patch.object(A, "AGENT_HOME", base / "home"), patch.object(FA, "default_roots", lambda: self.roots),
                  patch.object(FA, "gemini_command", lambda: [sys.executable, str(fake)]),
                  patch.object(A, "_agent_key", lambda model: "the-runs-key")):
            p.start()
            self.addCleanup(p.stop)

    def client(self, user_id):
        c = self.app.test_client()
        with c.session_transaction() as s:
            s["user_id"], s["epoch"] = user_id, 0
        return c

    def test_off_unless_turned_on(self):
        with patch.dict(os.environ, {"STELLAR_FOLDER_AGENT": ""}):
            self.assertEqual(self.client(1).get("/api/agent/runs").status_code, 404)

    def test_not_for_other_users_or_other_computers(self):
        with patch.dict(os.environ, {"STELLAR_FOLDER_AGENT": "1"}):
            self.assertEqual(self.client(2).get("/api/agent/runs").status_code, 403)
            far = self.client(1).get("/api/agent/runs", environ_base={"REMOTE_ADDR": "203.0.113.9"})
            self.assertEqual(far.status_code, 403)
        with patch.dict(os.environ, {"STELLAR_FOLDER_AGENT": "1", "TRUST_PROXY": "1"}):
            self.assertEqual(self.client(1).get("/api/agent/runs").status_code, 403, "never behind a proxy")

    def test_an_admin_on_this_computer_runs_it_and_sees_every_step(self):
        c = self.client(1)
        with patch.dict(os.environ, {"STELLAR_FOLDER_AGENT": "1"}):
            r = c.post("/api/agent/runs", json={"folder": "cafe", "task": "hello", "model": FA.DEFAULT_MODEL})
            self.assertEqual(r.status_code, 201, r.get_json())
            run_id = r.get_json()["id"]
            wait_end(self.A.AGENT_HOME, run_id)
            data = c.get(f"/api/agent/runs/{run_id}/events?offset=0").get_json()
            self.assertEqual(data["run"]["status"], "done")
            self.assertTrue(any(e["type"] == "tool_use" for e in data["events"]))
            self.assertNotIn("pid", data["run"])
            bad = c.post("/api/agent/runs", json={"folder": "C:\\Windows" if os.name == "nt" else "/etc", "task": "x"})
            self.assertEqual(bad.status_code, 400)
            undo = c.post(f"/api/agent/runs/{run_id}/undo").get_json()
            self.assertEqual(undo.get("undone"), True, undo)
            self.assertEqual(c.get("/agent").status_code, 200)


if __name__ == "__main__":
    unittest.main()
