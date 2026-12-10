"""Self-repair (self-healing, section 6, 2026-11-28): recurring crashes become proven fixes that wait for
an administrator. A whole repair is driven against a throwaway git repository with a real bug in it.

Run: python -m unittest tests.test_heal
"""
import logging
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import app as A  # noqa: E402
import heal as H  # noqa: E402

BUGGY = textwrap.dedent('''\
    def average(values):
        """The mean of some numbers."""
        return sum(values) / len(values)


    def check_password(user, password):
        return user["password"] == password[0]
    ''')
TEST = textwrap.dedent('''\
    import sys
    import unittest
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    import app as A


    class Heal(unittest.TestCase):
        def test_empty_list_has_no_average(self):
            self.assertEqual(A.average([]), 0)
    ''')
FIX = {"is_code_bug": True, "diagnosis": "An empty list divides by zero.", "test_code": TEST,
       "edits": [{"path": "app.py", "old": "    return sum(values) / len(values)",
                  "new": "    return sum(values) / len(values) if values else 0"}]}


def crash(function="average", kind="ZeroDivisionError"):
    return H.Crash("sig-" + function, kind, "app.py", function, 3, "division by zero", "Traceback ...")


def host_runner(work, argv):
    """Stands in for the container in tests only: runs the test this file wrote, in the copy."""
    r = subprocess.run([sys.executable, *argv[1:]], cwd=work, capture_output=True, text=True, timeout=120)
    return r.returncode, r.stdout + r.stderr


class PieceTests(unittest.TestCase):
    def test_a_bug_in_our_code_is_a_crash_and_the_same_bug_has_one_signature(self):
        sigs = set()
        for value in (123, 456):
            try:
                A.classify_tool_failure(value)
            except AttributeError as exc:
                c = H.crash_from_exception(exc, ROOT)
                sigs.add(c.signature)
        self.assertEqual(c.function, "classify_tool_failure")
        self.assertEqual((c.path, c.kind), ("app.py", "AttributeError"))
        self.assertEqual(len(sigs), 1, "different data, same crash")

    def test_the_outside_world_failing_is_not_a_bug(self):
        try:
            raise ConnectionError("network down")
        except ConnectionError as exc:
            self.assertIsNone(H.crash_from_exception(exc, ROOT))
        try:
            {}["x"]                         # a KeyError raised in this test file, not in app.py
        except KeyError as exc:
            self.assertIsNone(H.crash_from_exception(exc, ROOT))

    def test_proposals_are_held_to_the_rules(self):
        ok, patched = H.check_proposal(FIX, crash(), BUGGY)
        self.assertIsNone(ok)
        self.assertIn("if values else 0", patched)
        outside = {**FIX, "edits": [{"path": "app.py", "old": 'user["password"] == password[0]',
                                     "new": 'user["password"] == password'}]}
        self.assertIn("exactly one place", H.check_proposal(outside, crash(), BUGGY)[0])
        other_file = {**FIX, "edits": [{**FIX["edits"][0], "path": "deploy/auto_pull.py"}]}
        self.assertIn("outside app.py", H.check_proposal(other_file, crash(), BUGGY)[0])
        broken = {**FIX, "edits": [{**FIX["edits"][0], "new": "    return (sum(values"}]}
        self.assertIn("does not compile", H.check_proposal(broken, crash(), BUGGY)[0])
        sneaky = {**FIX, "edits": [{**FIX["edits"][0], "new": "    import os; os.environ['API_KEY']; return 0"}]}
        self.assertIn("security", H.check_proposal(sneaky, crash(), BUGGY)[0])
        huge = {**FIX, "edits": [{**FIX["edits"][0], "new": "    x = 1\n" * 60 + "    return 0"}]}
        self.assertIn("too big", H.check_proposal(huge, crash(), BUGGY)[0])
        self.assertIn("not a bug", H.check_proposal({**FIX, "is_code_bug": False}, crash(), BUGGY)[0])
        self.assertIn("unittest", H.check_proposal({**FIX, "test_code": "print(1)"}, crash(), BUGGY)[0])

    def test_security_code_is_never_the_healers(self):
        self.assertTrue(H.touches_security("check_password", "return 1"))
        self.assertTrue(H.touches_security("render", "session['x']"))
        self.assertFalse(H.touches_security("average", "return sum(values)"))


class RepairTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        base = Path(self.temp.name)
        self.repo = base / "repo"
        self.repo.mkdir()
        run = lambda *a: subprocess.run(["git", *a], cwd=self.repo, capture_output=True, text=True, check=True)
        run("init", "-q")
        run("config", "user.email", "t@example.org")
        run("config", "user.name", "t")
        (self.repo / "app.py").write_text(BUGGY)
        run("add", ".")
        run("commit", "-qm", "buggy")
        self.git = run
        self.app = A.create_app({"TESTING": True, "BACKGROUND_THREADS": False, "SECRET_KEY": "heal-test-only",
                                 "CSRF_TOKENS": False, "DATABASE": str(base / "db"), "OUTPUTS_DIR": str(base / "o"),
                                 "DEPLOYMENTS_DIR": str(base / "d"), "SANDBOX_DIR": str(base / "s")})
        with self.app.app_context():
            A.init_db()
            db = A.get_db()
            db.execute("INSERT INTO users(id,username,password_hash,is_approved,is_admin) VALUES(1,'admin@example.org','',1,1)")
            db.commit()
        for name, value in {"PROJECT_ROOT": self.repo}.items():
            p = patch.object(A, name, value)
            p.start()
            self.addCleanup(p.stop)
        p = patch.object(H, "SUITE", ())
        p.start()
        self.addCleanup(p.stop)

    def seen(self, c, times=3):
        with self.app.app_context():
            db = A.get_db()
            db.execute("INSERT INTO crashes (signature, kind, path, function, line, message, trace, count)"
                       " VALUES (?, ?, ?, ?, ?, ?, ?, ?)", (c.signature, c.kind, c.path, c.function, c.line,
                                                            c.message, c.trace, times))
            db.commit()
            return A.open_repair_jobs(db)

    def job(self, job_id):
        with self.app.app_context():
            return dict(A.get_db().execute("SELECT * FROM repair_jobs WHERE id = ?", (job_id,)).fetchone())

    def test_a_crash_seen_twice_waits_and_three_times_is_queued(self):
        self.assertEqual(self.seen(crash(), times=2), [])
        with self.app.app_context():
            A.get_db().execute("UPDATE crashes SET count = 3")
            A.get_db().commit()
            self.assertEqual(len(A.open_repair_jobs(A.get_db())), 1)
            self.assertEqual(A.open_repair_jobs(A.get_db()), [], "one job per crash")

    def test_a_proven_fix_is_committed_on_its_own_branch_and_waits_for_approval(self):
        [job_id] = self.seen(crash())
        with patch.object(A, "notify_user") as notify:
            status = A.run_repair_job(self.app, job_id, ask=lambda prompt: FIX, sandbox=host_runner)
        self.assertEqual(status, "ready")
        job = self.job(job_id)
        self.assertEqual(job["branch"], f"heal/average-{job_id}")
        self.assertIn("if values else 0", job["diff"])
        self.assertIn("test_heal_", job["diff"])
        self.assertIn("approval", notify.call_args.args[2])
        self.assertIn("sum(values) / len(values)\n", (self.repo / "app.py").read_text(), "the running code is untouched")
        self.assertIn("if values else 0", self.git("show", f"{job['branch']}:app.py").stdout)
        self.assertFalse((self.repo / ".heal" / str(job_id)).exists(), "the workspace is cleaned up")

    def test_a_test_that_does_not_reproduce_the_crash_proves_nothing(self):
        [job_id] = self.seen(crash())
        passing = {**FIX, "test_code": TEST.replace("A.average([])", "A.average([2])").replace("0)", "2)")}
        status = A.run_repair_job(self.app, job_id, ask=lambda prompt: passing, sandbox=host_runner)
        self.assertEqual(status, "not_fixed")
        self.assertIn("does not reproduce", self.job(job_id)["why"])
        self.assertNotIn(f"heal/average-{job_id}", self.git("branch").stdout)
        with self.app.app_context():
            self.assertIsNotNone(A.get_db().execute("SELECT muted_until FROM crashes").fetchone()[0])

    def test_security_code_goes_to_a_person_without_asking_a_model(self):
        [job_id] = self.seen(crash("check_password", "TypeError"))
        asked = []
        with patch.object(A, "notify_user"):
            status = A.run_repair_job(self.app, job_id, ask=lambda p: asked.append(p) or FIX, sandbox=host_runner)
        self.assertEqual(status, "needs_person")
        self.assertEqual(asked, [])

    def test_no_sandbox_means_it_waits_and_spends_no_model_call(self):
        [job_id] = self.seen(crash())
        asked = []
        with patch.object(A, "_docker", side_effect=RuntimeError("Docker is not reachable")):
            status = A.run_repair_job(self.app, job_id, ask=lambda p: asked.append(p) or FIX)
        self.assertEqual(status, "waiting_sandbox")
        self.assertEqual(asked, [])

    def test_crashes_are_noticed_from_the_log_and_written_down(self):
        A._CRASH_QUEUE.clear()                  # other tests in the same run may have queued their own crashes
        recorder = A.CrashRecorder()
        log = logging.getLogger("heal-test")
        log.addHandler(recorder)
        self.addCleanup(log.removeHandler, recorder)
        with patch.object(A, "PROJECT_ROOT", ROOT):
            for value in (1, 2, 3):
                try:
                    A.classify_tool_failure(value)
                except AttributeError:
                    log.exception("tool failed")
        self.assertEqual(A.flush_crashes(self.app), 3)
        with self.app.app_context():
            row = A.get_db().execute("SELECT function, count FROM crashes").fetchone()
        self.assertEqual((row["function"], row["count"]), ("classify_tool_failure", 3))

    def test_approve_pushes_the_branch_and_reject_mutes_the_crash(self):
        [job_id] = self.seen(crash())
        A.run_repair_job(self.app, job_id, ask=lambda prompt: FIX, sandbox=host_runner)
        client = self.app.test_client()
        with client.session_transaction() as session:
            session["user_id"] = 1
            session["epoch"] = 0
        real_run = subprocess.run
        pushes = []

        def fake_run(cmd, *a, **k):
            if "push" in cmd:
                pushes.append(cmd)
                return subprocess.CompletedProcess(cmd, 0, "", "")
            return real_run(cmd, *a, **k)
        with patch.object(H.subprocess, "run", side_effect=fake_run):
            response = client.post(f"/api/admin/repairs/{job_id}/approve")
        self.assertEqual(response.status_code, 200)
        self.assertIn(f"refs/heads/heal/average-{job_id}:refs/heads/heal/average-{job_id}", " ".join(pushes[0]))
        self.assertNotIn("main", " ".join(pushes[0]))
        self.assertEqual(self.job(job_id)["status"], "approved")
        self.assertEqual(client.post(f"/api/admin/repairs/{job_id}/approve").status_code, 409, "only once")
        self.assertEqual(client.get("/api/admin/repairs").get_json()["jobs"][0]["id"], job_id)

        [other] = self.seen(crash("median"))
        with self.app.app_context():
            A.get_db().execute("UPDATE repair_jobs SET status = 'ready', branch = 'heal/median-x' WHERE id = ?", (other,))
            A.get_db().commit()
        self.git("branch", "heal/median-x")
        self.assertEqual(client.post(f"/api/admin/repairs/{other}/reject").status_code, 200)
        self.assertEqual(self.job(other)["status"], "rejected")
        self.assertNotIn("heal/median-x", self.git("branch").stdout, "the rejected branch is deleted")
        with self.app.app_context():
            muted = A.get_db().execute("SELECT muted_until FROM crashes WHERE function = 'median'").fetchone()[0]
        self.assertIsNotNone(muted, "and that crash is left alone for a week")


if __name__ == "__main__":
    unittest.main()
