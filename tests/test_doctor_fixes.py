"""The doctor's safe fixes (self-healing, section 4, 2026-11-28): try the
known safe fix first, within a limit, write it down, and only then alert.

Run: python -m unittest tests.test_doctor_fixes
"""
import json
import os
import sqlite3
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app as A  # noqa: E402


class FakeRedis:
    """Just the commands the doctor and the turn record use (strings, like decode_responses=True)."""

    def __init__(self):
        self.kv, self.hashes, self.published = {}, {}, []

    def ping(self):
        return True

    def get(self, k):
        return self.kv.get(k)

    def set(self, k, v, nx=False, ex=None):
        if nx and k in self.kv:
            return None
        self.kv[k] = str(v)
        return True

    def setex(self, k, ttl, v):
        self.kv[k] = str(v)

    def exists(self, k):
        return int(k in self.kv)

    def hset(self, name, key, value):
        self.hashes.setdefault(name, {})[key] = value

    def hgetall(self, name):
        return dict(self.hashes.get(name, {}))

    def hdel(self, name, key):
        self.hashes.get(name, {}).pop(key, None)

    def publish(self, channel, message):
        self.published.append((channel, message))


def bad(key, severity="warn"):
    return A._finding(key, False, f"{key} is broken", "what it breaks", severity, "how to fix it")


class DoctorFixTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.app = A.create_app({"TESTING": True, "BACKGROUND_THREADS": False, "SECRET_KEY": "fix-test-only",
                                 "CSRF_TOKENS": False, "DATABASE": str(self.root / "db.sqlite"),
                                 "OUTPUTS_DIR": str(self.root / "out"), "DEPLOYMENTS_DIR": str(self.root / "deploy"),
                                 "SANDBOX_DIR": str(self.root / "sandbox")})
        with self.app.app_context():
            A.init_db()
            db = A.get_db()
            db.execute("INSERT INTO users(id,username,password_hash,is_approved,is_admin) VALUES(1,'admin@example.org','',1,1)")
            db.commit()
        self.redis = FakeRedis()
        for name, value in {"_redis_client": lambda *a, **k: self.redis, "PROJECT_ROOT": self.root}.items():
            p = patch.object(A, name, value)
            p.start()
            self.addCleanup(p.stop)
        A._DOCTOR_LAST_RUN[0] = 0.0

    def actions(self):
        with self.app.app_context():
            return [dict(r) for r in A.get_db().execute("SELECT * FROM doctor_actions ORDER BY id").fetchall()]

    def incidents(self):
        with self.app.app_context():
            return [dict(r) for r in A.get_db().execute("SELECT * FROM incidents ORDER BY id").fetchall()]

    def test_no_backup_means_one_is_made_and_checked_and_no_incident_is_raised(self):
        with patch.object(A, "notify_user") as notify:
            A.run_doctor(self.app, force=True)
        copies = list((self.root / "backups").glob("stellar-*.db"))
        self.assertEqual(len(copies), 1)
        conn = sqlite3.connect(copies[0])
        self.assertEqual(conn.execute("SELECT COUNT(*) FROM users").fetchone()[0], 1, "a real copy of the database")
        conn.close()
        act = [a for a in self.actions() if a["check_key"] == "backups"]
        self.assertEqual((act[0]["ok"], act[0]["helped"]), (1, 1))
        self.assertNotIn("backups", [i["check_key"] for i in self.incidents()])
        self.assertFalse(any("backup" in c.args[1].lower() for c in notify.call_args_list))

    def test_a_fix_runs_at_most_three_times_an_hour_then_a_person_is_told_what_was_tried(self):
        calls = []
        fixes = {**A.SAFE_FIXES, "disk": lambda app, f: calls.append(1) or "Cleaned up: 0.0 GB freed"}
        with patch.dict(A.SAFE_FIXES, fixes), patch.object(A, "doctor_checks", return_value=[bad("disk", "critical")]), \
                patch.object(A, "notify_user") as notify:
            for _ in range(5):
                A.run_doctor(self.app, force=True)
        self.assertEqual(len(calls), 3, "the limit")
        self.assertEqual([a["helped"] for a in self.actions()], [0, 0, 0])
        self.assertEqual(notify.call_count, 1, "one alert for the incident, not one a minute")
        self.assertIn("Already tried: Cleaned up", notify.call_args.args[2])

    def test_a_reply_past_its_limit_is_stopped_and_a_finished_one_is_forgotten(self):
        old = time.time() - 31 * 60
        self.redis.hset(A.TURNS_STARTED, "q-stuck", json.dumps({"chat_id": 7, "t": old, "limit": 25 * 60 + 300}))
        self.redis.set(A._k_generating(7), "q-stuck")
        self.redis.hset(A.TURNS_STARTED, "q-done", json.dumps({"chat_id": 8, "t": old, "limit": 60}))
        self.redis.hset(A.TURNS_STARTED, "q-young", json.dumps({"chat_id": 9, "t": time.time(), "limit": 900}))
        self.redis.set(A._k_generating(9), "q-young")
        with self.app.app_context():
            found = {f["key"]: f for f in A.doctor_checks(self.app)}
        self.assertFalse(found["stuck_turns"]["ok"])
        self.assertNotIn("q-done", self.redis.hashes[A.TURNS_STARTED], "ended turns are forgotten")
        with patch.object(A, "notify_user"):
            A.run_doctor(self.app, force=True)
        self.assertEqual(self.redis.get("stop:q-stuck"), "1", "the stuck turn was told to stop")
        self.assertIsNone(self.redis.get("stop:q-young"), "a young turn is left alone")
        act = [a for a in self.actions() if a["check_key"] == "stuck_turns"]
        self.assertRegex(act[0]["action"], r"chat 7 after 3[1-4] min", "minutes round up on a busy machine")
        self.assertEqual(act[0]["helped"], 1)

    def test_every_model_out_of_quota_pauses_scheduled_tasks(self):
        with self.app.app_context():
            told = A.apply_safe_fixes(self.app, A.get_db(), [bad("quota", "critical")])
        self.assertIn("quota", told)
        self.assertTrue(A.scheduled_paused("redis://x"))
        self.redis.kv.clear()
        with self.app.app_context():
            self.assertEqual(A.apply_safe_fixes(self.app, A.get_db(), [bad("quota", "warn")]), {},
                             "some models spent: routing already copes, nothing to do")

    def test_paused_scheduler_starts_nothing(self):
        with self.app.app_context():
            db = A.get_db()
            db.execute("INSERT INTO chats(id,user_id,name) VALUES(1,1,'x')")
            db.execute("INSERT INTO scheduled_tasks(user_id, chat_id, task_prompt, run_at, status)"
                       " VALUES(1, 1, 'hi', datetime('now', '-1 minute'), 'pending')")
            db.commit()
        self.redis.set(A.PAUSE_SCHEDULED_KEY, "1")
        with patch.object(A, "_launch_task") as launch:
            self.assertEqual(A.run_due_tasks(self.app), 0)
        launch.assert_not_called()

    def test_disk_clean_up_never_touches_users_files_and_keeps_recent_backups(self):
        out = self.root / "out"
        out.mkdir()
        (out / "report.pdf").write_text("a user's file")
        backups = self.root / "backups"
        backups.mkdir()
        month = time.time() - 30 * 86400
        for i in range(5):
            copy = backups / f"stellar-2026100{i}.db"
            copy.write_text("x")
            os.utime(copy, (month + i, month + i))
        with patch.object(A, "reap_sandboxes", return_value={"stopped": 1, "removed": 2}), \
                patch.object(A, "_docker", side_effect=RuntimeError("no docker")):
            text = A._fix_disk(self.app)
        self.assertIn("sandboxes stopped 1, removed 2", text)
        self.assertTrue((out / "report.pdf").exists())
        self.assertEqual(len(list(backups.glob("stellar-*.db"))), 3, "old copies go, the newest three stay")

    def test_the_admin_view_lists_what_was_fixed(self):
        with self.app.app_context():
            A.apply_safe_fixes(self.app, A.get_db(), [bad("quota", "critical")])
            report = A.doctor_report(A.get_db())
        self.assertEqual(report["actions"][0]["check_key"], "quota")


if __name__ == "__main__":
    unittest.main()
