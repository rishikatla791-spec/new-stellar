"""Service connectors (2026-12-19): the plug panel's nine services, their encrypted token files, OAuth with PKCE,
pasted tokens and the local checks (Docker, Start apps). Nothing here reaches the network: requests is patched.

Run: .venv/Scripts/python -m unittest tests.test_service_connectors
"""
import base64
import hashlib
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from cryptography.fernet import Fernet

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import service_connectors as SC  # noqa: E402


class Resp:
    def __init__(self, status, body=None):
        self.status_code = status
        self._body = body if body is not None else {}
        self.content = b"x"

    def json(self):
        return self._body


class FakeProbe:
    def __init__(self, docker="missing", apps=()):
        self._docker, self._apps = docker, list(apps)

    def docker(self):
        return self._docker

    def has_app(self, name):
        return name in self._apps


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = SC.Store(Path(self.tmp.name), Fernet(Fernet.generate_key()))

    def tearDown(self):
        self.tmp.cleanup()


class CatalogTests(unittest.TestCase):
    def test_order_is_the_agreed_one(self):
        self.assertEqual([c.id for c in SC.CATALOG],
                         ["github", "google", "vercel", "docker", "whatsapp", "spotify", "notion", "npm", "system"])

    def test_every_connector_has_a_real_logo_file(self):
        for c in SC.CATALOG:
            path = ROOT / "static" / "connectors" / f"{c.id}.svg"
            self.assertTrue(path.is_file(), path)
            text = path.read_text(encoding="utf-8")
            self.assertTrue(text.startswith("<svg"), c.id)
            self.assertNotIn("<script", text.lower(), c.id)


class StoreTests(Base):
    def test_saved_tokens_are_encrypted_and_read_back(self):
        self.store.save(7, "spotify", {"access": "secret-access-value"})
        raw = (Path(self.tmp.name) / "7" / "spotify.json").read_bytes()
        self.assertNotIn(b"secret-access-value", raw)
        self.assertEqual(self.store.load(7, "spotify"), {"access": "secret-access-value"})

    def test_users_are_kept_apart(self):
        self.store.save(1, "notion", {"access": "a"})
        self.assertIsNone(self.store.load(2, "notion"))

    def test_a_file_from_another_key_reads_as_not_connected(self):
        self.store.save(1, "notion", {"access": "a"})
        other = SC.Store(Path(self.tmp.name), Fernet(Fernet.generate_key()))
        self.assertIsNone(other.load(1, "notion"))

    def test_names_cannot_escape_the_folder(self):
        for bad in ("../x", "a/b", "Spotify", "x.json"):
            with self.assertRaises(ValueError):
                self.store.save(1, bad, {})

    def test_delete(self):
        self.store.save(1, "vercel", {"access": "a"})
        self.assertTrue(self.store.delete(1, "vercel"))
        self.assertFalse(self.store.delete(1, "vercel"))
        self.assertIsNone(self.store.load(1, "vercel"))


class OAuthTests(Base):
    def test_pkce_challenge_is_s256_of_the_verifier(self):
        verifier, challenge = SC.pkce_pair()
        want = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        self.assertEqual(challenge, want)
        self.assertTrue(43 <= len(verifier) <= 128)

    def test_authorize_url_carries_pkce_and_state(self):
        url = SC.authorize_url("spotify", "cid", "http://127.0.0.1:5000/api/connectors/spotify/callback", "st", "ch")
        q = parse_qs(urlsplit(url).query)
        self.assertEqual(urlsplit(url).netloc, "accounts.spotify.com")
        self.assertEqual(q["code_challenge_method"], ["S256"])
        self.assertEqual(q["code_challenge"], ["ch"])
        self.assertEqual(q["state"], ["st"])
        self.assertEqual(q["client_id"], ["cid"])

    def test_google_asks_for_a_refresh_token(self):
        q = parse_qs(urlsplit(SC.authorize_url("google", "c", "http://x/cb", "s", "c")).query)
        self.assertEqual(q["access_type"], ["offline"])

    def test_states_are_single_use_and_expire(self):
        states = SC.PendingStates(max_age=60)
        s = states.add(user_id=3, service="spotify")
        self.assertEqual(states.take(s)["user_id"], 3)
        self.assertIsNone(states.take(s))
        self.assertIsNone(states.take("made-up"))
        old = SC.PendingStates(max_age=0)
        s2 = old.add(user_id=1)
        time.sleep(0.01)
        self.assertIsNone(old.take(s2))

    def test_code_exchange_sends_the_verifier(self):
        with patch.object(SC.requests, "post", return_value=Resp(200, {
                "access_token": "A", "refresh_token": "R", "expires_in": 3600})) as post:
            tok = SC.exchange_code("spotify", "code1", "ver1", "http://cb", {"client_id": "cid"})
        sent = post.call_args.kwargs["data"]
        self.assertEqual(sent["code_verifier"], "ver1")
        self.assertNotIn("client_secret", sent)
        self.assertEqual((tok["access"], tok["refresh"]), ("A", "R"))

    def test_refused_exchange_explains(self):
        with patch.object(SC.requests, "post", return_value=Resp(400, {"error": "invalid_grant"})):
            with self.assertRaisesRegex(SC.ConnectorError, "invalid_grant"):
                SC.exchange_code("spotify", "c", "v", "r", {"client_id": "x"})

    def test_expired_token_refreshes_and_keeps_the_refresh_token(self):
        self.store.save(1, "spotify", {"access": "old", "refresh": "R", "expires_at": time.time() - 5})
        self.store.save(1, "spotify.app", {"client_id": "cid"})
        with patch.object(SC.requests, "post", return_value=Resp(200, {"access_token": "new", "expires_in": 3600})):
            self.assertEqual(SC.access_token(self.store, 1, "spotify"), "new")
        self.assertEqual(self.store.load(1, "spotify")["refresh"], "R")

    def test_live_token_needs_no_network(self):
        self.store.save(1, "spotify", {"access": "live", "expires_at": time.time() + 600})
        with patch.object(SC.requests, "post", side_effect=AssertionError("no call")):
            self.assertEqual(SC.access_token(self.store, 1, "spotify"), "live")

    def test_not_connected_says_where_to_connect(self):
        with self.assertRaisesRegex(SC.ConnectorError, "plug icon"):
            SC.access_token(self.store, 1, "notion")


class TokenTests(unittest.TestCase):
    def test_vercel_token_names_the_account(self):
        with patch.object(SC.requests, "get", return_value=Resp(200, {"user": {"username": "rishi"}})):
            self.assertEqual(SC.check_token("vercel", "tok"), "rishi")

    def test_rejected_token(self):
        with patch.object(SC.requests, "get", return_value=Resp(401)):
            with self.assertRaisesRegex(SC.ConnectorError, "didn't accept"):
                SC.check_token("notion", "tok")

    def test_clean_secret_refuses_spaces_and_blanks(self):
        for bad in ("", "a b", "x" * 500):
            with self.assertRaises(SC.ConnectorError):
                SC.clean_secret(bad, 400)
        self.assertEqual(SC.clean_secret("  abc  ", 400), "abc")


class LocalProbeTests(unittest.TestCase):
    def test_docker_states(self):
        ok = SC.LocalProbe(run=lambda *a, **k: SimpleNamespace(returncode=0, stdout="27.0\n"), which=lambda n: "docker")
        self.assertEqual(ok.docker(), "running")
        down = SC.LocalProbe(run=lambda *a, **k: SimpleNamespace(returncode=1, stdout=""), which=lambda n: "docker")
        self.assertEqual(down.docker(), "stopped")
        self.assertEqual(SC.LocalProbe(which=lambda n: None).docker(), "missing")

    def test_results_are_cached(self):
        calls = []

        def run(*a, **k):
            calls.append(1)
            return SimpleNamespace(returncode=0, stdout="1")
        p = SC.LocalProbe(run=run, which=lambda n: "docker")
        p.docker()
        p.docker()
        self.assertEqual(len(calls), 1)

    def test_has_app_matches_whole_names(self):
        p = SC.LocalProbe(run=lambda *a, **k: SimpleNamespace(returncode=0, stdout="WhatsApp\nSpotify Premium\n"))
        p._cached = lambda key, ttl, fn: ["WhatsApp", "Spotify Premium"]
        self.assertTrue(p.has_app("WhatsApp"))
        self.assertTrue(p.has_app("Spotify"))
        self.assertFalse(p.has_app("What"))


class StatusTests(Base):
    def gh(self, **kw):
        return {"configured": False, "connected": False, **kw}

    def test_desktop_status(self):
        self.store.save(1, "notion", {"access": "ntn_SECRET_VALUE", "account": "My workspace"})
        rows = SC.status(self.store, FakeProbe("running", ["WhatsApp"]), 1, desktop=True, github=self.gh())
        by = {r["id"]: r for r in rows}
        self.assertEqual([r["id"] for r in rows][0], "github")
        self.assertTrue(by["notion"]["connected"])
        self.assertEqual(by["notion"]["detail"], "My workspace")
        self.assertTrue(by["docker"]["connected"])
        self.assertTrue(by["whatsapp"]["connected"])
        self.assertTrue(by["npm"]["connected"] and by["system"]["connected"])
        self.assertFalse(by["spotify"]["connected"])
        self.assertEqual(by["github"]["detail"], "Waiting on the GitHub App keys")
        self.assertNotIn("ntn_SECRET_VALUE", str(rows))

    def test_website_marks_desktop_only_services(self):
        rows = SC.status(self.store, FakeProbe(), 1, desktop=False, github=self.gh(configured=True, connected=True,
                                                                                    login="rishi"))
        by = {r["id"]: r for r in rows}
        self.assertFalse(by["system"]["available"])
        self.assertFalse(by["docker"]["connected"])
        self.assertEqual(by["github"]["detail"], "@rishi")


if __name__ == "__main__":
    unittest.main()
