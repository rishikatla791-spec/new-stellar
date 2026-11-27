"""The doctor (self-healing, section 2, 2026-11-28): watch, record, tell once.

Run: python -m unittest tests.test_doctor
"""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app as A  # noqa: E402


def bad(key="docker", severity="warn"):
    return A._finding(key, False, f"{key} is broken", "what it breaks", severity, "how to fix it")


def good(key="docker"):
    return A._finding(key, True, f"{key} is broken")


class DoctorTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.app = A.create_app({"TESTING": True, "BACKGROUND_THREADS": False, "SECRET_KEY": "doctor-test-only",
                                 "CSRF_TOKENS": False, "DATABASE": str(root / "db"), "OUTPUTS_DIR": str(root / "out"),
                                 "DEPLOYMENTS_DIR": str(root / "deploy"), "SANDBOX_DIR": str(root / "sandbox")})
        with self.app.app_context():
            A.init_db()
            db = A.get_db()
            db.execute("INSERT INTO users(id,username,password_hash,is_approved,is_admin) VALUES(1,'admin@example.org','',1,1)")
            db.execute("INSERT INTO users(id,username,password_hash,is_approved,is_admin) VALUES(2,'user@example.org','',1,0)")
            db.commit()
        A._DOCTOR_LAST_RUN[0] = 0.0

    def rows(self):
        return [dict(r) for r in A.get_db().execute("SELECT * FROM incidents ORDER BY id").fetchall()]

    def test_a_warning_must_be_seen_twice_then_is_told_once(self):
        with self.app.app_context():
            db = A.get_db()
            self.assertEqual(A.record_findings(db, [bad()]), [], "first sighting: no alert")
            self.assertEqual(self.rows()[0]["status"], "pending")
            told = A.record_findings(db, [bad()])
            self.assertEqual([k for k, _ in told], ["opened"], "seen twice in a row: confirmed")
            self.assertEqual(A.record_findings(db, [bad()]), [], "still broken: no new alert")
            self.assertEqual(self.rows()[0]["seen_count"], 3)
            told = A.record_findings(db, [good()])
            self.assertEqual([k for k, _ in told], ["resolved"])
            self.assertEqual(self.rows()[0]["status"], "resolved")
            self.assertIsNotNone(self.rows()[0]["resolved_at"])

    def test_a_one_off_blip_leaves_no_trace(self):
        with self.app.app_context():
            db = A.get_db()
            A.record_findings(db, [bad()])
            self.assertEqual(A.record_findings(db, [good()]), [])
            self.assertEqual(self.rows(), [])

    def test_critical_is_told_at_once(self):
        with self.app.app_context():
            told = A.record_findings(A.get_db(), [bad("redis", "critical")])
            self.assertEqual([k for k, _ in told], ["opened"])
            self.assertEqual(self.rows()[0]["status"], "open")

    def test_a_new_incident_after_recovery_is_a_new_row(self):
        with self.app.app_context():
            db = A.get_db()
            A.record_findings(db, [bad("redis", "critical")])
            A.record_findings(db, [good("redis")])
            A.record_findings(db, [bad("redis", "critical")])
            self.assertEqual([r["status"] for r in self.rows()], ["resolved", "open"])

    def test_run_doctor_alerts_only_admins_and_runs_once_a_minute(self):
        with patch.object(A, "doctor_checks", return_value=[bad("redis", "critical")]), \
                patch.object(A, "notify_user") as notify, \
                patch.object(A, "_redis_client", side_effect=RuntimeError("redis down")):
            told = A.run_doctor(self.app)
            self.assertEqual([k for k, _ in told], ["opened"])
            self.assertEqual([c.args[0] for c in notify.call_args_list], [1], "admins only")
            self.assertIn("redis is broken", notify.call_args.args[1])
            self.assertEqual(notify.call_args.kwargs["urgency"], "high")
            self.assertIsNone(A.run_doctor(self.app), "within the minute: skipped")
        with self.app.app_context():
            self.assertIsNotNone(self.rows()[0]["notified_at"])

    def test_checks_cover_everything_and_spot_missing_keys_and_backups(self):
        with self.app.app_context(), patch.object(A, "shared_gemini_keys", return_value=[]), \
                patch.object(A, "PROJECT_ROOT", Path(self.temp.name)):
            found = {f["key"]: f for f in A.doctor_checks(self.app)}
        self.assertTrue({"database", "redis", "docker", "disk", "quota", "tool_errors", "backups"} <= set(found))
        self.assertTrue(found["database"]["ok"])
        self.assertFalse(found["quota"]["ok"])
        self.assertEqual(found["quota"]["severity"], "critical")
        self.assertFalse(found["backups"]["ok"])
        self.assertIn("not set up", found["backups"]["title"])

    def test_many_failing_tools_are_noticed(self):
        with self.app.app_context():
            db = A.get_db()
            db.execute("INSERT INTO chats(id,user_id,name) VALUES(1,1,'x')")
            for i in range(12):
                db.execute("INSERT INTO tool_calls(chat_id, tool_name, arguments, is_error, duration_ms)"
                           " VALUES(1, ?, '{}', ?, 5)",
                           ("web_search", 1 if i < 9 else 0))
            db.commit()
            found = {f["key"]: f for f in A.doctor_checks(self.app)}
        self.assertFalse(found["tool_errors"]["ok"])
        self.assertIn("9 of 12", found["tool_errors"]["title"])
        self.assertIn("web_search (9)", found["tool_errors"]["detail"])

    def test_admin_health_shows_the_doctor(self):
        client = self.app.test_client()
        with client.session_transaction() as session:
            session["user_id"] = 1
            session["epoch"] = 0
        with self.app.app_context():
            A.record_findings(A.get_db(), [bad("redis", "critical")])
        response = client.get("/api/admin/health")
        self.assertEqual(response.status_code, 200)
        doctor = response.get_json()["doctor"]
        self.assertEqual(doctor["open"][0]["check_key"], "redis")
        self.assertTrue(any(c["key"] == "disk" for c in doctor["checks"]))


if __name__ == "__main__":
    unittest.main()
