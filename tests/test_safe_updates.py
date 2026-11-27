"""Safe updates (self-healing, section 3, 2026-11-28): check after every
upgrade, roll back to the commit that was serving when the new one breaks.

Run: python -m unittest tests.test_safe_updates
"""
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
spec = importlib.util.spec_from_file_location("auto_pull", ROOT / "deploy" / "auto_pull.py")
AP = importlib.util.module_from_spec(spec)
spec.loader.exec_module(AP)

OLD, NEW = "a" * 40, "b" * 40
FINE = {"/readyz": 200, "/": 200, "/auth/login": 200}


class FakeGit:
    """Answers the git calls update() makes; records every one."""

    def __init__(self, head=OLD, remote=NEW):
        self.head, self.remote, self.calls = head, remote, []

    def __call__(self, *args):
        self.calls.append(args)
        out = ""
        if args[:2] == ("rev-parse", "HEAD"):
            out = self.head
        elif args[:1] == ("rev-parse",):
            out = self.remote
        elif args[:1] == ("pull",):
            self.head = self.remote
        elif args[:2] == ("reset", "--keep"):
            self.head = args[2]
        return subprocess.CompletedProcess(args, 0, out, "")

    def did(self, *prefix):
        return any(c[:len(prefix)] == prefix for c in self.calls)


class SafeUpdateTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.state = Path(self.temp.name) / "auto_pull.state.json"
        self.git = FakeGit()
        for name, value in {"STATE": self.state, "LOG": Path(self.temp.name) / "auto_pull.log",
                            "git": self.git, "gunicorn_master": lambda: 100, "relay_pid": lambda: None,
                            "PROBE_WAIT": 0}.items():
            p = patch.object(AP, name, value)
            p.start()
            self.addCleanup(p.stop)

    def run_update(self, compiles=True, upgrade=(200,), after=FINE):
        upgrades = list(upgrade)
        with patch.object(AP, "compiles", return_value=compiles), \
                patch.object(AP, "upgrade_gunicorn", side_effect=lambda pid: upgrades.pop(0) if upgrades else None) as up, \
                patch.object(AP, "probe", side_effect=[FINE] + [after] * 10):
            AP.update()
        return up

    def test_a_page_that_was_already_failing_is_not_blamed_on_the_update(self):
        before = {"/readyz": 503, "/": 200, "/auth/login": 200}
        self.assertEqual(AP.broken(before, {"/readyz": 503, "/": 200, "/auth/login": 200}), [])
        self.assertEqual(AP.broken(before, {"/readyz": 503, "/": 500, "/auth/login": 0}),
                         ["/ 500", "/auth/login no answer"])

    def test_a_good_update_is_kept_and_recorded(self):
        up = self.run_update()
        self.assertEqual(up.call_count, 1)
        self.assertFalse(self.git.did("reset"))
        state = json.loads(self.state.read_text())
        self.assertEqual((state["good"], state["bad"]), (NEW, ""))

    def test_code_that_does_not_compile_is_rolled_back_without_touching_gunicorn(self):
        up = self.run_update(compiles=False)
        self.assertEqual(up.call_count, 0)
        self.assertTrue(self.git.did("reset", "--keep", OLD))
        state = json.loads(self.state.read_text())
        self.assertEqual((state["bad"], state["good"], state["rolled_back"]), (NEW, OLD, True))
        self.assertIn("does not compile", state["reason"])

    def test_a_gunicorn_that_dies_while_loading_rolls_the_files_back(self):
        up = self.run_update(upgrade=())
        self.assertEqual(up.call_count, 1, "the old master keeps serving: no second move")
        self.assertTrue(self.git.did("reset", "--keep", OLD))
        self.assertIn("did not come up", json.loads(self.state.read_text())["reason"])

    def test_an_update_that_breaks_a_page_is_rolled_back_onto_the_old_code(self):
        broken = {"/readyz": 200, "/": 500, "/auth/login": 200}
        up = self.run_update(upgrade=(200, 300), after=broken)
        self.assertEqual([c.args[0] for c in up.call_args_list], [100, 200], "moved forward, then back")
        self.assertEqual(self.git.head, OLD)
        state = json.loads(self.state.read_text())
        self.assertTrue(state["rolled_back"])
        self.assertIn("/ 500", state["reason"])

    def test_a_rolled_back_commit_is_not_tried_again_until_main_moves(self):
        self.run_update(compiles=False)
        self.git.calls.clear()
        self.run_update()
        self.assertFalse(self.git.did("pull"), "same bad commit: skipped")
        self.git.remote = "c" * 40
        self.run_update()
        self.assertTrue(self.git.did("pull"), "main moved on: tried")
        self.assertEqual(json.loads(self.state.read_text())["bad"], "")

    def test_a_rollback_that_cannot_move_gunicorn_says_so(self):
        with patch.object(AP, "upgrade_gunicorn", return_value=None):
            AP.roll_back(OLD, NEW, "broke", serving=200)
        self.assertFalse(json.loads(self.state.read_text())["rolled_back"])


class RealGitTests(unittest.TestCase):
    def test_restore_keeps_local_edits(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            run = lambda *a: subprocess.run(["git", *a], cwd=repo, capture_output=True, text=True, check=True)
            run("init", "-q")
            run("config", "user.email", "t@example.org")
            run("config", "user.name", "t")
            (repo / "app.py").write_text("good\n")
            (repo / "notes.txt").write_text("v1\n")
            run("add", ".")
            run("commit", "-qm", "good")
            good = run("rev-parse", "HEAD").stdout.strip()
            (repo / "app.py").write_text("broken\n")
            run("commit", "-qam", "bad")
            (repo / "local.txt").write_text("someone's edit\n")
            with patch.object(AP, "ROOT", repo), patch.object(AP, "LOG", repo / "x.log"):
                self.assertTrue(AP.restore_files(good))
            self.assertEqual((repo / "app.py").read_text(), "good\n")
            self.assertEqual((repo / "local.txt").read_text(), "someone's edit\n")


class DoctorSeesRollbacksTests(unittest.TestCase):
    def setUp(self):
        import app as A
        self.A = A
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.app = A.create_app({"TESTING": True, "BACKGROUND_THREADS": False, "SECRET_KEY": "x",
                                 "CSRF_TOKENS": False, "DATABASE": str(root / "db"), "OUTPUTS_DIR": str(root / "o"),
                                 "DEPLOYMENTS_DIR": str(root / "d"), "SANDBOX_DIR": str(root / "s")})
        with self.app.app_context():
            A.init_db()

    def finding(self, state):
        (Path(self.temp.name) / "auto_pull.state.json").write_text(json.dumps(state))
        with self.app.app_context(), patch.object(self.A, "PROJECT_ROOT", Path(self.temp.name)):
            return {f["key"]: f for f in self.A.doctor_checks(self.app)}.get("updates")

    def test_a_rollback_is_a_critical_finding_and_a_good_update_clears_it(self):
        bad = self.finding({"good": OLD, "bad": NEW, "reason": "/ 500", "rolled_back": True})
        self.assertFalse(bad["ok"])
        self.assertEqual(bad["severity"], "critical")
        self.assertIn("bbbbbbb", bad["title"])
        self.assertIn("aaaaaaa", bad["detail"])
        self.assertTrue(self.finding({"good": NEW, "bad": "", "reason": "", "rolled_back": False})["ok"])


if __name__ == "__main__":
    unittest.main()
