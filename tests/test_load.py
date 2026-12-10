"""Many users at once (2026-12-09, Rishi: "handle a lot of users without crashing the server").

A real threaded HTTP server and many clients at the same time, on the endpoints every open page polls. Nothing may
fail, time out or return a server error. This is the development server, so the numbers are a floor: the live site
runs Gunicorn with several workers.

Run: python -m unittest tests.test_load
"""
import json
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app as A  # noqa: E402

CLIENTS, REQUESTS = 60, 20


class LoadTests(unittest.TestCase):
    def setUp(self):
        from werkzeug.serving import make_server
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        base = Path(self.tmp.name)
        self.app = A.create_app({"TESTING": True, "BACKGROUND_THREADS": False, "SECRET_KEY": "load-test",
                                 "CSRF_TOKENS": False, "DATABASE": str(base / "db"), "OUTPUTS_DIR": str(base / "o"),
                                 "DEPLOYMENTS_DIR": str(base / "d"), "SANDBOX_DIR": str(base / "s")})
        with self.app.app_context():
            A.init_db()
            db = A.get_db()
            for uid in range(1, CLIENTS + 1):
                db.execute("INSERT INTO users(id,username,password_hash,is_approved) VALUES(?,?,'',1)",
                           (uid, f"user{uid}@example.org"))
            db.commit()
        self.server = make_server("127.0.0.1", 0, self.app, threaded=True)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.shutdown)
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        self.cookie_name = self.app.config["SESSION_COOKIE_NAME"]
        self.signer = self.app.session_interface.get_signing_serializer(self.app)

    def hammer(self, paths, signed_in=True):
        codes, errors, slowest = [], [], [0.0]

        def client(uid):
            cookie = self.signer.dumps({"user_id": uid, "epoch": 0})
            for i in range(REQUESTS):
                req = urllib.request.Request(self.url + paths[i % len(paths)],
                                             headers={"Cookie": f"{self.cookie_name}={cookie}"} if signed_in else {})
                started = time.time()
                try:
                    with urllib.request.urlopen(req, timeout=30) as resp:
                        resp.read()
                        codes.append(resp.status)
                except urllib.error.HTTPError as exc:
                    codes.append(exc.code)
                except Exception as exc:                   # a dropped or timed-out connection
                    errors.append(repr(exc))
                slowest[0] = max(slowest[0], time.time() - started)
        threads = [threading.Thread(target=client, args=(uid,)) for uid in range(1, CLIENTS + 1)]
        started = time.time()
        [t.start() for t in threads]
        [t.join() for t in threads]
        return codes, errors, time.time() - started, slowest[0]

    def test_public_endpoints_hold_up(self):
        codes, errors, took, slowest = self.hammer(["/healthz", "/welcome", "/auth/login"], signed_in=False)
        self.assertEqual(errors, [])
        self.assertEqual(len(codes), CLIENTS * REQUESTS)
        self.assertFalse([c for c in codes if c >= 500], "no server errors")
        print(f"\n  public: {len(codes)} requests from {CLIENTS} clients in {took:.1f}s, slowest {slowest:.2f}s")

    def test_signed_in_polling_holds_up(self):
        codes, errors, took, slowest = self.hammer(["/api/runtime", "/api/me", "/"])
        self.assertEqual(errors, [])
        self.assertEqual(len(codes), CLIENTS * REQUESTS)
        self.assertFalse([c for c in codes if c >= 500], "no server errors")
        self.assertTrue(all(c == 200 for c in codes), sorted(set(codes)))
        print(f"\n  signed in: {len(codes)} requests from {CLIENTS} users in {took:.1f}s, slowest {slowest:.2f}s")


if __name__ == "__main__":
    unittest.main()
