"""Helpful tool failures and the no-locked-door rule (self-healing, section 5, 2026-11-28).

A failed tool comes back to the model with the kind of failure and what to do; the exact call
that already failed twice in a reply is not run a third time.

Run: python -m unittest tests.test_tool_failures
"""
import sys
import tempfile
import threading
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app as A  # noqa: E402
from tests.test_turn_progress_budget import call, text  # noqa: E402


class ClassifyTests(unittest.TestCase):
    def test_each_kind_is_recognised(self):
        cases = {
            "429 RESOURCE_EXHAUSTED: quota exceeded": "quota",
            "The command timed out after 600 s": "timeout",
            "Docker is not reachable: start Docker": "sandbox_down",
            "Permission denied: /etc/shadow": "permission",
            "No such file or directory: notes.txt": "not_found",
            "Connection refused": "network",
            "Invalid value for app_id": "bad_input",
            "Something odd happened": "unknown",
            "Stopped by the user before web_search finished.": "stopped",
        }
        for message, kind in cases.items():
            self.assertEqual(A.classify_tool_failure(message)[0], kind, message)

    def test_the_model_sees_the_kind_and_what_to_do_only_on_failure(self):
        failed = A._model_view("No such file or directory: notes.txt", 7, "manage_files")
        self.assertIn("[manage_files failed. Kind: not_found.", failed)
        self.assertIn("list or search for it", failed)
        self.assertEqual(A._model_view("all good", 7), "all good")

    def test_a_long_failure_puts_the_note_first_so_truncation_cannot_hide_it(self):
        long = "Traceback ... timed out\n" + "x" * (A.TOOL_OUTPUT_LIMIT + 100)
        view = A._model_view(long, 9, "lab_execute")
        self.assertTrue(view.startswith("[lab_execute failed. Kind: timeout."))
        self.assertIn("read_tool_output(output_id=9)", view)


class NoLockedDoorTests(unittest.TestCase):
    def setUp(self):
        self.app = A.create_app({"TESTING": True, "BACKGROUND_THREADS": False, "SECRET_KEY": "x",
                                 "CSRF_TOKENS": False, "DATABASE": str(Path(tempfile.mkdtemp()) / "db")})

    def test_the_third_identical_failing_call_is_not_run(self):
        runs = []
        with self.app.app_context(), patch.object(A, "_run_tool_thread",
                                                  side_effect=lambda n, a, c: runs.append(a) or ("404 not found", True)):
            for _ in range(3):
                result, failed = A._run_tool_interruptibly("fetch_url", {"url": "https://x.test", "status": "try"},
                                                           lambda: False)
            self.assertTrue(failed)
            self.assertIn("already failed twice in this reply", result)
            self.assertEqual(len(runs), 2, "the third try never ran")
            self.assertEqual(A.classify_tool_failure(result)[0], "repeated")
            A._run_tool_interruptibly("fetch_url", {"url": "https://y.test"}, lambda: False)
            self.assertEqual(len(runs), 3, "different arguments are a different approach: allowed")

    def test_a_success_clears_the_count(self):
        answers = iter([("timed out", True), ("ok", False), ("timed out", True), ("timed out", True)])
        with self.app.app_context(), patch.object(A, "_run_tool_thread", side_effect=lambda n, a, c: next(answers)):
            results = [A._run_tool_interruptibly("web_search", {"query": "q"}, lambda: False) for _ in range(4)]
        self.assertNotIn("already failed", results[-1][0], "two failures since the success, not three")


class WholeTurnTests(unittest.TestCase):
    """Through the real loop with a scripted Gemini (no request leaves the machine)."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.app = A.create_app({"TESTING": True, "BACKGROUND_THREADS": False, "SECRET_KEY": "tool-failure-test",
                                 "CSRF_TOKENS": False, "DATABASE": str(root / "db"), "OUTPUTS_DIR": str(root / "out"),
                                 "DEPLOYMENTS_DIR": str(root / "deploy"), "SANDBOX_DIR": str(root / "sandbox")})
        with self.app.app_context():
            A.init_db()
            db = A.get_db()
            db.execute("INSERT INTO users(id,username,password_hash,is_approved) VALUES(1,'one@example.org','',1)")
            db.execute("INSERT INTO chats(id,user_id,name) VALUES(1,1,'Turn')")
            db.commit()

    def test_a_model_that_bangs_on_a_locked_door_is_stopped_and_told_why(self):
        chunks = [call("fetch_url", status="Reading", url="https://down.test"),
                  call("fetch_url", status="Again", url="https://down.test"),
                  call("fetch_url", status="Once more", url="https://down.test"),
                  text("The site would not load, so here is what I know without it.")]
        chat = MagicMock()
        chat.send_message_stream.side_effect = lambda msg: iter([chunks.pop(0)])
        chat.get_history.return_value = []
        client = MagicMock()
        client.chats.create.return_value = chat
        runs = []
        patches = {"register_generation": threading.Event(), "is_stopped": False, "release_generation": None,
                   "_drain_injections": [], "_end_turn_if_quiet": True, "_finalize_once": None,
                   "gemini_keys": ["fixture-key"], "user_gemini_key": None, "get_limits": (100000, 1000000),
                   "gemini_client": client, "openrouter_keys": [], "plan_context": "", "memory_prompt": "",
                   "time_prompt": "", "live_view_digest": "", "project_digest": "", "_tool_digest": "",
                   "_route_turn": A.Route("core", "test", [A.DEFAULT_MODEL]), "_model_chain": [A.DEFAULT_MODEL]}
        with self.app.app_context(), ExitStack() as stack:
            for name, value in patches.items():
                stack.enter_context(patch.object(A, name, return_value=value))
            stack.enter_context(patch.object(A.KEY_MANAGER, "first_available", return_value=0))
            stack.enter_context(patch.object(A, "_run_tool_thread",
                                             side_effect=lambda n, a, c: runs.append(n) or ("Connection refused", True)))
            stack.enter_context(patch.object(A, "notify_user"))
            events = list(A.gemini_producer(MagicMock(), {"chat_id": 1, "user_id": 1, "message": "Read down.test",
                                                          "mode": "develop", "_query_id": "lock-test"}))
        self.assertEqual(len(runs), 2, "the third identical call was refused, not run")
        sent = [c.args[0] for c in chat.send_message_stream.call_args_list[1:4]]
        results = [p.function_response.response["result"] for msg in sent for p in msg
                   if getattr(p, "function_response", None)]
        self.assertIn("Kind: network.", results[0])
        self.assertIn("Kind: repeated.", results[2])
        self.assertIn("would not load", events[-1].get("text", ""))


if __name__ == "__main__":
    unittest.main()
