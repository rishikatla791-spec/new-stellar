"""Stellar became Vormir (2026-12-19). Servers, data and links from before must keep working."""
import importlib.util
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ.setdefault("FLASK_SECRET_KEY", "rename-test-only-0123456789abcdef0123456789")
import app as A  # noqa: E402
import folder_agent as FA  # noqa: E402
import github_link as GL  # noqa: E402


def load(path: str):
    spec = importlib.util.spec_from_file_location(Path(path).stem + "_rename", ROOT / path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class RenameTests(unittest.TestCase):
    def test_old_settings_count_under_their_new_names(self):
        env = {"STELLAR_DOMAIN": "old.example", "STELLAR_BIND": "1.1.1.1", "VORMIR_BIND": "2.2.2.2", "VORMIR_SSH_PORT": " ",
               "STELLAR_SSH_PORT": "2200"}
        A.adopt_old_settings(env)
        self.assertEqual((env["VORMIR_DOMAIN"], env["VORMIR_BIND"], env["VORMIR_SSH_PORT"]), ("old.example", "2.2.2.2", "2200"))

    def test_relay_reads_old_settings_and_keeps_the_old_database(self):
        relay = load("deploy/relay.py")
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(relay, "ROOT", Path(folder)), \
                mock.patch.dict(os.environ, {"DATABASE_NAME": "", "VORMIR_OUTPUTS_DIR": ""}):
            (Path(folder) / "keys.env").write_text("STELLAR_CONTAINER_PREFIX=mine\nSTELLAR_UPLOADS_DIR=up\n")
            self.assertEqual(relay.setting("VORMIR_CONTAINER_PREFIX", "stellar"), "mine")
            self.assertEqual(relay.data_paths(Path(folder))["uploads"], Path(folder) / "up")
            self.assertEqual(relay.data_paths(Path(folder))["db"].name, "vormir_local.db")
            (Path(folder) / "stellar_local.db").touch()
            self.assertEqual(relay.data_paths(Path(folder))["db"].name, "stellar_local.db")

    def test_backups_under_both_names_are_counted_and_cleaned_up(self):
        backup = load("deploy/backup_db.py")
        with tempfile.TemporaryDirectory() as folder:
            for i, name in enumerate(("stellar-1.db", "vormir-2.db", "other.db")):
                (Path(folder) / name).touch()
                os.utime(Path(folder) / name, (i + 1, i + 1))
            self.assertEqual([p.name for p in A._backup_copies(Path(folder))], ["stellar-1.db", "vormir-2.db"])
            self.assertEqual(backup.prune(Path(folder)), 2)
            self.assertTrue((Path(folder) / "other.db").exists())

    def test_old_branches_are_still_ours_and_new_ones_wear_the_new_name(self):
        self.assertEqual(GL.branch_name("fix it").split("/")[0], "vormir")
        self.assertTrue("stellar/fix".startswith(GL.OUR_BRANCHES))

    def test_projects_in_the_old_folder_stay_reachable(self):
        with tempfile.TemporaryDirectory() as home, mock.patch.object(Path, "home", return_value=Path(home)), \
                mock.patch.dict(os.environ, {"VORMIR_AGENT_ROOTS": ""}):
            self.assertEqual([r.name for r in FA.default_roots()], ["VormirProjects"])
            (Path(home) / "StellarProjects").mkdir()
            self.assertEqual([r.name for r in FA.default_roots()], ["VormirProjects", "StellarProjects"])

    def test_signed_in_people_and_saved_widgets_are_not_broken(self):
        source = (ROOT / "app.py").read_text(encoding="utf-8")
        self.assertIn('"__Host-stellar_session"', source, "renaming the cookie signs everyone out")
        self.assertIn("window.stellar = {", (ROOT / "static/main.js").read_text(encoding="utf-8"), "widgets in old chats call it")

    def test_nobody_sees_the_old_name(self):
        for path in [*(ROOT / "templates").rglob("*.html"), ROOT / "desktop/package.json"]:
            text = path.read_text(encoding="utf-8").replace("Stellar-extension", "").replace("Interstellar", "")
            self.assertNotIn("Stellar", text, path.name)
        self.assertTrue(A.SYSTEM_INSTRUCTION.startswith("You are Vormir"))


if __name__ == "__main__":
    unittest.main()
