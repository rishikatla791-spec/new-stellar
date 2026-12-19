"""Spotify and npm for Helios: what is sent, what comes back, and what is refused."""
import unittest
from unittest import mock

import service_tools as T
from service_connectors import ConnectorError

TRACK = {"name": "Kesariya", "uri": "spotify:track:" + "a" * 22, "artists": [{"name": "Arijit Singh"}]}


class Reply:
    def __init__(self, status=200, body=None, headers=None):
        self.status_code, self._body, self.headers = status, body, headers or {}
        self.content = b"" if body is None else b"x"

    def json(self):
        return self._body


class Wire(unittest.TestCase):
    def setUp(self):
        self.sent, self.replies = [], []
        patcher = mock.patch.object(T.requests, "request", side_effect=self._send)
        patcher.start()
        self.addCleanup(patcher.stop)

    def _send(self, method, url, **kw):
        self.sent.append((method, url.replace(T.SPOTIFY, ""), kw))
        return self.replies.pop(0)

    def spotify(self, action, **args):
        return T.Spotify("tok", sleep=lambda s: None).run(action, args)


class SpotifyTests(Wire):
    def test_play_by_query_finds_then_plays(self):
        self.replies = [Reply(body={"tracks": {"items": [None, TRACK]}}), Reply(204)]
        self.assertEqual(self.spotify("play", query="kesariya"), 'Playing "Kesariya" by Arijit Singh.')
        self.assertEqual(self.sent[1][:2], ("PUT", "/me/player/play"))
        self.assertEqual(self.sent[1][2]["json"], {"uris": [TRACK["uri"]]})
        self.assertEqual(self.sent[1][2]["headers"]["Authorization"], "Bearer tok")

    def test_albums_play_as_a_context_and_resume_sends_nothing(self):
        self.replies = [Reply(204), Reply(204)]
        uri = "spotify:album:" + "b" * 22
        self.spotify("play", uri=uri)
        self.assertEqual(self.sent[0][2]["json"], {"context_uri": uri})
        self.assertEqual(self.spotify("play"), "Playing.")
        self.assertIsNone(self.sent[1][2]["json"])

    def test_an_idle_computer_is_woken_before_a_phone(self):
        idle = Reply(404, {"error": {"reason": "NO_ACTIVE_DEVICE"}})
        devices = {"devices": [{"id": "ph", "type": "Smartphone"}, {"id": "pc", "type": "Computer"}]}
        self.replies = [idle, Reply(body=devices), Reply(204), Reply(204)]
        self.assertEqual(self.spotify("next"), "Skipped to the next one.")
        self.assertEqual(self.sent[2][2]["json"], {"device_ids": ["pc"], "play": False})
        self.assertEqual(self.sent[3][2]["params"], {"device_id": "pc"})

    def test_no_device_premium_and_expired_say_what_to_do(self):
        self.replies = [Reply(404, {"error": {"reason": "NO_ACTIVE_DEVICE"}}), Reply(body={"devices": []})]
        with self.assertRaisesRegex(ConnectorError, "isn't open"):
            self.spotify("pause")
        self.replies = [Reply(403, {"error": {"reason": "PREMIUM_REQUIRED"}})]
        with self.assertRaisesRegex(ConnectorError, "desktop_media"):
            self.spotify("pause")
        self.replies = [Reply(401, {"error": {"message": "expired"}})]
        with self.assertRaisesRegex(ConnectorError, "connect Spotify again"):
            self.spotify("now")

    def test_bad_input_is_refused_before_anything_is_sent(self):
        for action, args in [("play", {"uri": "https://evil"}), ("volume", {"value": "loud"}), ("volume", {}),
                             ("search", {}), ("search", {"query": "x", "kind": "../me"}), ("dance", {}),
                             ("queue", {"uri": "spotify:album:" + "b" * 22})]:
            with self.assertRaises(ConnectorError, msg=action):
                self.spotify(action, **args)
        self.assertEqual(self.sent, [])

    def test_volume_is_clamped_and_now_reads_plainly(self):
        self.replies = [Reply(204), Reply(204), Reply(204)]
        self.assertEqual(self.spotify("volume", value=140), "Spotify's volume is 100%.")
        self.assertEqual(self.spotify("now"), "Nothing is playing on Spotify.")
        self.assertEqual(self.spotify("devices"), "Spotify isn't open on any device.")


class NpmTests(Wire):
    def test_info_quotes_scoped_names_and_survives_no_download_count(self):
        self.replies = [Reply(body={"name": "@types/node", "version": "1.0.0", "license": "MIT"}), Reply(500, {})]
        out = T.npm("info", {"package": "@types/node"})
        self.assertIn("/@types%2Fnode/latest", self.sent[0][1])
        self.assertIn("package: @types/node 1.0.0", out)

    def test_names_that_are_not_names_are_refused(self):
        for bad in ["", "../secrets", "a b", "x/y/z", "react?x=1"]:
            with self.assertRaises(ConnectorError, msg=bad):
                T.npm("info", {"package": bad})
        self.assertEqual(self.sent, [])


class RunTests(unittest.TestCase):
    def test_a_service_that_is_not_connected_says_so_and_others_do_not_exist(self):
        def no_token(_service):
            raise ConnectorError("Spotify isn't connected.")
        with self.assertRaisesRegex(ConnectorError, "isn't connected"):
            T.run("spotify", {"action": "now"}, no_token)
        with self.assertRaisesRegex(ConnectorError, "No service"):
            T.run("bank", {}, no_token)


if __name__ == "__main__":
    unittest.main()
