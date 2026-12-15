"""The live checklist, the running token count and the reply time budget (2026-11-28).

Drives whole turns through the real loop (gemini_producer -> _generate_turn) with a scripted
Gemini, like test_build_workflow.py does, so no request leaves the machine and no quota is used.
"""
import sys
import tempfile
import threading
import unittest
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app as A  # noqa: E402


def call(name, **args):
    """A model response asking for one tool."""
    part = NS(thought=False, text=None, function_call=NS(name=name, args=args))
    return NS(candidates=[NS(content=NS(parts=[part]))], usage_metadata=NS(prompt_token_count=100, total_token_count=150))


def text(words):
    """A model response that is the final reply."""
    part = NS(thought=False, text=words, function_call=None)
    return NS(candidates=[NS(content=NS(parts=[part]))], usage_metadata=NS(prompt_token_count=100, total_token_count=150))


def empty():
    """A model response with no text and no tool call (a MALFORMED_RESPONSE, say)."""
    return NS(candidates=[NS(content=NS(parts=[]))], usage_metadata=NS(prompt_token_count=100, total_token_count=150))


class TurnProgressAndBudget(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.app = A.create_app({"TESTING": True, "BACKGROUND_THREADS": False, "SECRET_KEY": "turn-budget-test-only",
                                 "CSRF_TOKENS": False, "DATABASE": str(root / "db"), "OUTPUTS_DIR": str(root / "out"),
                                 "DEPLOYMENTS_DIR": str(root / "deploy"), "SANDBOX_DIR": str(root / "sandbox")})
        with self.app.app_context():
            A.init_db()
            db = A.get_db()
            db.execute("INSERT INTO users(id,username,password_hash,is_approved) VALUES(1,'one@example.org','',1)")
            db.execute("INSERT INTO chats(id,user_id,name) VALUES(1,1,'Turn')")
            db.commit()

    def run_turn(self, chunks, extra=None, tool_result="Search results: three useful pages."):
        """Run one turn with the scripted responses; return (events, the fake client)."""
        chat = MagicMock()
        chat.send_message_stream.side_effect = lambda msg: iter([chunks.pop(0)])
        chat.get_history.return_value = []
        client = MagicMock()
        client.chats.create.return_value = chat

        def tool(name, args, cancelled):
            if name == "work_steps":
                A.g.lab_chat_id = 1
                return A.work_steps(**args), False
            return tool_result, False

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
            stack.enter_context(patch.object(A, "_run_tool_interruptibly", side_effect=tool))
            stack.enter_context(patch.object(A, "notify_user"))
            for name, value in (extra or {}).items():
                stack.enter_context(patch.object(A, name, value))
            args = {"chat_id": 1, "user_id": 1, "message": "Research three coffee shop sites and compare them",
                    "mode": "develop", "_query_id": "turn-test"}
            events = list(A.gemini_producer(MagicMock(), args))
        return events, client, chat

    def test_checklist_and_tokens_reach_the_browser(self):
        chunks = [call("work_steps", status="Laying out the steps", steps="Search\nRead\nCompare"),
                  call("web_search", status="Searching", query="coffee shop sites"),
                  call("work_steps", status="Step 1 done", finished=1, note="3 pages"),
                  text("Here is the comparison.")]
        events, _, _ = self.run_turn(chunks)
        lists = [e["steps"] for e in events if e.get("type") == "tool_end" and e.get("steps")]
        self.assertEqual(len(lists), 2, "each work_steps call carries the whole checklist")
        self.assertEqual([s["state"] for s in lists[0]], ["in_progress", "pending", "pending"])
        self.assertEqual([s["state"] for s in lists[1]], ["done", "in_progress", "pending"])
        self.assertEqual(lists[1][0]["note"], "3 pages")
        searches = [e for e in events if e.get("type") == "tool_end" and e.get("name") == "web_search"]
        self.assertNotIn("steps", searches[0], "other tools carry no checklist")
        tokens = [e["tokens"] for e in events if e.get("type") == "usage"]
        self.assertEqual(tokens, [150, 300, 450, 600], "the running total grows with every model call")
        self.assertEqual(events[-1].get("text") or events[-1].get("type"), "Here is the comparison.")

    def test_time_budget_ends_with_a_tool_free_wrap_up(self):
        chunks = [call("web_search", status="Searching", query="coffee shop sites"),
                  text("Done so far: I searched. Left: the comparison. Send 'continue' to finish.")]
        events, client, chat = self.run_turn(chunks, extra={"TURN_SECONDS": 0})
        self.assertEqual(chat.send_message_stream.call_count, 2, "one tool round, then the wrap-up only")
        self.assertTrue(any(e.get("type") == "status" and "Wrapping up" in e.get("text", "") for e in events))
        last_message = chat.send_message_stream.call_args_list[-1].args[0]
        self.assertTrue(any(A.TIME_UP_NOTE in (getattr(p, "text", None) or "") for p in last_message),
                        "the wrap-up instruction goes in with the tool results")
        last_config = client.chats.create.call_args_list[-1].kwargs["config"]
        self.assertIsNone(last_config.tools, "the wrap-up call offers no tools")
        self.assertIn("Send 'continue'", events[-1].get("text", ""))

    def test_step_budget_ends_with_a_tool_free_wrap_up(self):
        # 2026-12-15: three turns in a row ended "I stopped after using tools without producing an answer."
        chunks = [call("web_search", status="Searching", query="coffee shop sites"),
                  call("web_search", status="Searching more", query="coffee shop menus"),
                  text("Done so far: two searches. Left: the comparison. Send 'continue' to finish.")]
        events, client, chat = self.run_turn(chunks, extra={"DEVELOP_TOOL_ITERATIONS": 3})
        self.assertEqual(chat.send_message_stream.call_count, 3, "two tool rounds, then the wrap-up only")
        self.assertTrue(any(e.get("type") == "status" and "Wrapping up" in e.get("text", "") for e in events))
        last_message = chat.send_message_stream.call_args_list[-1].args[0]
        self.assertTrue(any(A.STEPS_UP_NOTE in (getattr(p, "text", None) or "") for p in last_message),
                        "the wrap-up instruction goes in with the last tool results")
        self.assertIsNone(client.chats.create.call_args_list[-1].kwargs["config"].tools,
                          "the wrap-up call offers no tools, so it can only write")
        self.assertIn("Send 'continue'", events[-1].get("text", ""))
        self.assertFalse(any("without producing an answer" in (e.get("text") or "") for e in events))

    def test_develop_turns_have_room_for_real_work(self):
        self.assertGreater(A.DEVELOP_TOOL_ITERATIONS, A.MAX_TOOL_ITERATIONS)
        rounds = A.MAX_TOOL_ITERATIONS + 4          # more than a chat turn may take
        chunks = [call("web_search", status=f"Search {i}", query=f"q{i}") for i in range(rounds)]
        chunks.append(text("All twelve searches compared."))
        events, client, chat = self.run_turn(chunks)
        self.assertEqual(chat.send_message_stream.call_count, rounds + 1)
        self.assertFalse(any("Wrapping up" in e.get("text", "") for e in events if e.get("type") == "status"))
        self.assertEqual(events[-1].get("text"), "All twelve searches compared.")

    def test_an_empty_answer_is_asked_for_again_without_tools(self):
        # 2026-12-15: a fallback model returned MALFORMED_RESPONSE with no text and the
        # turn showed "(Empty response from model)" after the work was pushed.
        chunks = [call("web_search", status="Searching", query="coffee"), empty(),
                  text("Done: searched and compared. Nothing left.")]
        events, client, chat = self.run_turn(chunks)
        self.assertEqual(chat.send_message_stream.call_count, 3)
        self.assertIsNone(client.chats.create.call_args_list[-1].kwargs["config"].tools,
                          "the second ask offers no tools, so it can only write")
        last_message = chat.send_message_stream.call_args_list[-1].args[0]
        self.assertIn(A.EMPTY_REPLY_NOTE, getattr(last_message, "text", None) or "")
        self.assertEqual(events[-1].get("text"), "Done: searched and compared. Nothing left.")

    def test_a_reply_that_stays_empty_still_reports_the_work(self):
        chunks = [call("github", status="Pushing", action="push"), empty(), empty(), empty()]
        events, _, chat = self.run_turn(chunks, tool_result="Pushed: https://github.com/o/r/commit/abc123")
        self.assertEqual(chat.send_message_stream.call_count, 1 + 1 + A.EMPTY_REPLY_RETRIES)
        final = events[-1].get("text", "")
        self.assertNotIn("Empty response", final)
        self.assertIn("https://github.com/o/r/commit/abc123", final, "links from the work are kept")
        self.assertIn("continue", final)

    def test_within_budget_nothing_changes(self):
        chunks = [call("web_search", status="Searching", query="coffee"), text("All done.")]
        events, client, _ = self.run_turn(chunks)
        self.assertFalse(any("Wrapping up" in e.get("text", "") for e in events if e.get("type") == "status"))
        self.assertIsNotNone(client.chats.create.call_args_list[-1].kwargs["config"].tools)


if __name__ == "__main__":
    unittest.main()
