"""Chat folders: a chat in the desktop app may work in a folder on the user's PC."""
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app as A


class DesktopFolder(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name).resolve()

    def tearDown(self):
        self.tmp.cleanup()

    def test_refused_outside_the_desktop_app(self):
        with patch.dict(os.environ, {"VORMIR_DESKTOP": ""}):
            self.assertIsNone(A.desktop_folder(str(self.dir)))

    def test_an_existing_folder_is_accepted_in_the_desktop_app(self):
        with patch.dict(os.environ, {"VORMIR_DESKTOP": "1"}):
            self.assertEqual(A.desktop_folder(str(self.dir)), str(self.dir))

    def test_relative_missing_file_and_bad_values_are_refused(self):
        f = self.dir / "a.txt"
        f.write_text("x")
        with patch.dict(os.environ, {"VORMIR_DESKTOP": "1"}):
            for bad in ["relative/dir", str(self.dir / "missing"), str(f), "", "  ", None, 42, "C:\\a\x00b"]:
                self.assertIsNone(A.desktop_folder(bad), bad)

    def test_vormirs_own_tree_and_drives_are_refused(self):
        root = A.PROJECT_ROOT.resolve()
        with patch.dict(os.environ, {"VORMIR_DESKTOP": "1"}):
            self.assertIsNone(A.desktop_folder(str(root)))
            self.assertIsNone(A.desktop_folder(str(root / "static")))
            self.assertIsNone(A.desktop_folder(str(root.parent)))
            self.assertIsNone(A.desktop_folder(root.anchor))

    def test_the_workspace_is_the_chosen_folder_only_when_valid(self):
        with patch.dict(os.environ, {"VORMIR_DESKTOP": "1", "STELLAR_AGY_WORKSPACES_DIR": str(self.dir / "ws")}):
            self.assertEqual(A._agy_workspace(1, 2, str(self.dir)), self.dir)
            default = A._agy_workspace(1, 2, str(self.dir / "missing"))
            self.assertEqual(default.name, "u1_c2")
        with patch.dict(os.environ, {"VORMIR_DESKTOP": "", "STELLAR_AGY_WORKSPACES_DIR": str(self.dir / "ws")}):
            self.assertEqual(A._agy_workspace(1, 2, str(self.dir)).name, "u1_c2")



class ChatFolderApi(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.folder = (root / "project").resolve()
        self.folder.mkdir()
        self.app = A.create_app({
            "TESTING": True, "BACKGROUND_THREADS": False, "CSRF_TOKENS": False,
            "SECRET_KEY": "folders-test-only", "DATABASE": str(root / "db"),
            "OUTPUTS_DIR": str(root / "out"), "DEPLOYMENTS_DIR": str(root / "deploy"),
            "SANDBOX_DIR": str(root / "sandbox"),
        })
        with self.app.app_context():
            A.init_db()
            A.get_db().execute("INSERT INTO users(id,username,password_hash,is_approved) VALUES(1,'one@example.org','',1)")
            A.get_db().commit()
        self.client = self.app.test_client()
        with self.client.session_transaction() as session:
            session["user_id"] = 1
            session["epoch"] = 0

    def test_desktop_app_creates_and_lists_a_chat_in_a_folder(self):
        with patch.dict(os.environ, {"VORMIR_DESKTOP": "1"}):
            res = self.client.post("/api/chats", json={"folder": str(self.folder)})
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.get_json()["folder"], str(self.folder))
        chats = self.client.get("/api/chats").get_json()
        self.assertEqual(chats[0]["folder"], str(self.folder))

    def test_a_server_refuses_a_folder(self):
        with patch.dict(os.environ, {"VORMIR_DESKTOP": ""}):
            res = self.client.post("/api/chats", json={"folder": str(self.folder)})
        self.assertEqual(res.status_code, 400)
        self.assertEqual(self.client.get("/api/chats").get_json(), [])

    def test_a_plain_new_chat_still_works(self):
        res = self.client.post("/api/chats")
        self.assertEqual(res.status_code, 201)
        self.assertIsNone(res.get_json()["folder"])


if __name__ == "__main__":
    unittest.main()
