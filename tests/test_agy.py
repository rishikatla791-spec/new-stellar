"""The Antigravity (AGY) backend provider (Phase G).

Drives whole turns through agy_producer -> _generate_turn_agy with a fake
subprocess that replays scripted NDJSON, so no process is spawned, AGY is never
called, and nothing leaves the machine.
"""
import json
import subprocess
import sys
import tempfile
import threading
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app as A  # noqa: E402


class FakePopen:
    """A stand-in for an `agy` subprocess: its stdout/stderr are the scripted
    lines, and it always reports itself finished so the kill path is a no-op."""

    def __init__(self, stdout_lines, stderr_lines=()):
        self.stdout = iter(l if l.endswith("\n") else l + "\n" for l in stdout_lines)
        self.stderr = iter(list(stderr_lines))
        self.pid = 4242

    def poll(self):
        return 0

    def wait(self, timeout=None):
        return 0

    def terminate(self):
        pass

    def kill(self):
        pass


def _line(obj):
    return json.dumps(obj)


def init(cid):
    return _line({"event": "init", "conversation_id": cid,
                  "init": {"tools": [], "permission_mode": "always-proceed"}})


def delta(cid, i, text, done=False, usage=None):
    su = {"conversation_id": cid, "step_index": i,
          "state": "DONE" if done else "ACTIVE",
          "step_type": "agent_response", "text_delta": text}
    if usage:
        su["usage"] = usage
    return _line({"event": "step_update", "step_update": su})


def tool_active(cid, i, name, params):
    return _line({"event": "step_update", "step_update": {
        "conversation_id": cid, "step_index": i, "state": "ACTIVE",
        "step_type": "tool", "tool_name": name,
        "tool_info": {"name": name, "parameters": params}}})


def tool_done(cid, i, name, params, output, secs=1.0):
    return _line({"event": "step_update", "step_update": {
        "conversation_id": cid, "step_index": i, "state": "DONE",
        "step_type": "tool", "tool_name": name, "duration_seconds": secs,
        "tool_info": {"name": name, "parameters": params, "output": output}}})


def result(cid, status="SUCCESS", response="", usage=None, error=None):
    r = {"conversation_id": cid, "status": status, "response": response,
         "num_turns": 1, "usage": usage or {"total_tokens": 100}}
    if error:
        r["error"] = error
    return _line({"event": "result", "result": r})


class AgyProvider(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.app = A.create_app({
            "TESTING": True, "BACKGROUND_THREADS": False, "CSRF_TOKENS": False,
            "SECRET_KEY": "agy-test-only", "DATABASE": str(root / "db"),
            "OUTPUTS_DIR": str(root / "out"), "DEPLOYMENTS_DIR": str(root / "deploy"),
            "SANDBOX_DIR": str(root / "sandbox"),
            "AGY_WORKSPACES_DIR": str(root / "agy_ws"),
            "UPLOADS_DIR": str(root / "uploads"),
        })
        with self.app.app_context():
            A.init_db()
            db = A.get_db()
            db.execute("INSERT INTO users(id,username,password_hash,is_approved,is_admin)"
                       " VALUES(1,'one@example.org','',1,1)")
            db.execute("INSERT INTO chats(id,user_id,name) VALUES(1,1,'AGY')")
            db.commit()

    def run_turn(self, lines, stderr=(), args=None, models=("gemini-4-hydrogen-high",)):
        """Run one AGY turn with the scripted stdout; return (events, captured)."""
        captured = {}

        def fake_popen(cmd, **kw):
            captured["cmd"] = list(cmd)
            captured["cwd"] = kw.get("cwd")
            return FakePopen(lines, stderr)

        patches = {"register_generation": threading.Event(), "is_stopped": False,
                   "release_generation": None, "notify_user": None,
                   "_redis_client": MagicMock(), "agy_binary": "/fake/agy",
                   "agy_models": list(models)}
        with self.app.app_context(), ExitStack() as stack:
            for name, value in patches.items():
                stack.enter_context(patch.object(A, name, return_value=value))
            stack.enter_context(patch.object(subprocess, "Popen", side_effect=fake_popen))
            a = {"chat_id": 1, "user_id": 1, "message": "Hello there",
                 "mode": "develop", "_query_id": "agy-test", "_redis_url": "redis://x/0"}
            if args:
                a.update(args)
            events = list(A.agy_producer(MagicMock(), a))
        return events, captured

    def test_streams_text_and_saves_the_reply(self):
        cid = "conv-1"
        lines = [init(cid), delta(cid, 1, "Hello"), delta(cid, 1, " world"),
                 delta(cid, 1, "\n", done=True, usage={"total_tokens": 120}),
                 result(cid, response="Hello world\n", usage={"total_tokens": 120})]
        events, captured = self.run_turn(lines)

        kinds = [e["type"] for e in events]
        self.assertEqual(kinds[0], "user_message")
        route = next(e for e in events if e["type"] == "route")
        self.assertEqual(route["tier"], "agy")
        self.assertEqual(route["model"], A.AGY_DEFAULT_MODEL)
        # Branded as Stellar's own backend, never "Antigravity".
        self.assertEqual(route["label"], A.AGY_LABEL)
        self.assertNotIn("Antigravity", route["label"])
        tokens = "".join(e["text"] for e in events if e["type"] == "token")
        self.assertEqual(tokens, "Hello world\n")
        usage = [e for e in events if e["type"] == "usage"]
        self.assertEqual(usage[-1]["tokens"], 120)
        message = next(e for e in events if e["type"] == "message")
        self.assertEqual(message["text"], "Hello world")

        # The prompt went in attached to --print, after the Stellar identity
        # preamble, and AGY ran in the per-chat workspace, never the Stellar tree.
        print_arg = next(c for c in captured["cmd"] if c.startswith("--print="))
        self.assertTrue(print_arg.endswith("Hello there"))
        self.assertIn("You are Vormir", print_arg)
        self.assertIn("agy_ws", captured["cwd"])
        self.assertNotIn("--conversation", captured["cmd"])

    def test_conversation_id_is_stored_and_reused(self):
        cid = "conv-remember"
        lines = [init(cid), delta(cid, 1, "Hi", done=True), result(cid, response="Hi")]
        self.run_turn(lines)
        with self.app.app_context():
            stored = A.get_db().execute(
                "SELECT agy_conversation_id FROM chats WHERE id=1").fetchone()[0]
        self.assertEqual(stored, cid)

        # A follow-up resumes the same AGY conversation.
        lines2 = [init(cid), delta(cid, 1, "Again", done=True), result(cid, response="Again")]
        _, captured = self.run_turn(lines2)
        self.assertIn("--conversation", captured["cmd"])
        self.assertIn(cid, captured["cmd"])

    def test_tool_steps_become_tool_events_and_rows(self):
        cid = "conv-tool"
        lines = [init(cid),
                 tool_active(cid, 2, "run_command", {"CommandLine": "ls -la"}),
                 tool_done(cid, 2, "run_command", {"CommandLine": "ls -la"}, "file.txt"),
                 delta(cid, 3, "Listed the files.", done=True),
                 result(cid, response="Listed the files.")]
        events, _ = self.run_turn(lines)
        starts = [e for e in events if e["type"] == "tool_start"]
        ends = [e for e in events if e["type"] == "tool_end"]
        self.assertEqual(len(starts), 1)
        self.assertEqual(starts[0]["name"], "run_command")
        self.assertIn("ls -la", starts[0]["status"])
        self.assertEqual(len(ends), 1)
        self.assertEqual(starts[0]["title"], "Ran a command")
        self.assertEqual(ends[0]["detail"], "ls -la")
        self.assertRegex(ends[0]["at"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
        with self.app.app_context():
            row = A.get_db().execute(
                "SELECT tool_name, result FROM tool_calls WHERE chat_id=1").fetchone()
        self.assertEqual(row["tool_name"], "run_command")
        self.assertIn("file.txt", row["result"])

    def test_error_result_surfaces_an_error_event(self):
        cid = ""
        lines = [result(cid, status="ERROR", response="",
                        error="Error: empty prompt.")]
        events, _ = self.run_turn(lines)
        err = [e for e in events if e["type"] == "error"]
        self.assertEqual(len(err), 1)
        self.assertIn("empty prompt", err[0]["message"])
        self.assertFalse([e for e in events if e["type"] == "message"])

    def test_empty_response_without_error_is_reported(self):
        cid = "conv-empty"
        lines = [init(cid), result(cid, status="SUCCESS", response="")]
        events, _ = self.run_turn(lines)
        err = [e for e in events if e["type"] == "error"]
        self.assertEqual(len(err), 1)
        self.assertIn("empty", err[0]["message"].lower())

    def test_user_model_choice_is_used_when_it_is_an_agy_model(self):
        with self.app.app_context():
            db = A.get_db()
            db.execute("UPDATE users SET preferred_model='gemini-4-hydrogen-low' WHERE id=1")
            db.commit()
        cid = "conv-model"
        lines = [init(cid), delta(cid, 1, "ok", done=True), result(cid, response="ok")]
        _, captured = self.run_turn(
            lines, models=("gemini-4-hydrogen-high", "gemini-4-hydrogen-low"))
        i = captured["cmd"].index("--model")
        self.assertEqual(captured["cmd"][i + 1], "gemini-4-hydrogen-low")
        # Effort is a separate flag, taken from the model id's suffix.
        j = captured["cmd"].index("--effort")
        self.assertEqual(captured["cmd"][j + 1], "low")

    def test_effort_flag_defaults_to_high_for_the_default_model(self):
        cid = "conv-eff"
        lines = [init(cid), delta(cid, 1, "ok", done=True), result(cid, response="ok")]
        _, captured = self.run_turn(lines)
        j = captured["cmd"].index("--effort")
        self.assertEqual(captured["cmd"][j + 1], "high")

    def test_attachments_are_staged_and_named_for_the_agent(self):
        # A real file on disk in the chat's uploads dir.
        with self.app.app_context():
            updir = A._uploads_dir(1, 1)
            (updir / "pic_ab12.png").write_bytes(b"\x89PNG\r\n\x1a\n fake image bytes")
            db = A.get_db()
            db.execute(
                "INSERT INTO attachments(id,chat_id,user_id,stored_name,original_name,"
                "mime_type,size_bytes) VALUES(7,1,1,'pic_ab12.png','iron-man.png',"
                "'image/png',17)")
            db.commit()

        cid = "conv-att"
        lines = [init(cid), delta(cid, 1, "ok", done=True), result(cid, response="ok")]
        _, captured = self.run_turn(lines, args={"attachment_ids": [7]})

        print_arg = next(c for c in captured["cmd"] if c.startswith("--print="))
        # The agent is told the file exists, with its workspace-relative path,
        # original name, and kind.
        self.assertIn("attachments/pic_ab12.png", print_arg)
        self.assertIn("iron-man.png", print_arg)
        self.assertIn("image", print_arg)
        # And a copy actually lands in the workspace for its file tools to open.
        staged = Path(captured["cwd"]) / "attachments" / "pic_ab12.png"
        self.assertTrue(staged.is_file())

    def test_no_attachment_note_when_message_has_none(self):
        cid = "conv-noatt"
        lines = [init(cid), delta(cid, 1, "ok", done=True), result(cid, response="ok")]
        _, captured = self.run_turn(lines)
        print_arg = next(c for c in captured["cmd"] if c.startswith("--print="))
        self.assertNotIn("attachments/", print_arg)

    def test_agy_effort_for_parses_suffix(self):
        self.assertEqual(A._agy_effort_for("gemini-4-hydrogen-xhigh"), "xhigh")
        self.assertEqual(A._agy_effort_for("gemini-4-hydrogen-medium"), "medium")
        # An unknown or suffix-less name falls back to high, never empty.
        self.assertEqual(A._agy_effort_for("some-other-model"), "high")
        self.assertEqual(A._agy_effort_for(""), "high")


class AgyStepRows(unittest.TestCase):
    """The title and detail each Helios step shows as a row in the conversation."""

    def test_known_tool_gets_a_plain_title_and_its_main_argument(self):
        s = A._tool_summary("run_command", {"CommandLine": "npm   test\n--watch"})
        self.assertEqual(s, {"title": "Ran a command", "detail": "npm test --watch"})

    def test_connector_tools_lose_their_server_prefix(self):
        s = A._tool_summary("mcp_vormir_browser_navigate", {"url": "https://example.org"})
        self.assertEqual(s["title"], "Opened a page in Browser")
        self.assertEqual(s["detail"], "https://example.org")

    def test_unknown_tool_is_humanised(self):
        self.assertEqual(A._tool_summary("make_slides", {})["title"], "Make slides")

    def test_server_secrets_in_the_detail_are_redacted(self):
        with patch.object(A, "_secret_values", return_value=("sk-server-key-123456",)):
            s = A._tool_summary("run_command", {"CommandLine": "curl -H 'Bearer sk-server-key-123456'"})
        self.assertNotIn("sk-server-key-123456", s["detail"])
        self.assertIn("[redacted]", s["detail"])


class AgyConnectors(unittest.TestCase):
    """Helios is told about the desktop app's connectors only while the app runs."""

    def turn_prompt(self, env):
        case = AgyProvider("test_streams_text_and_saves_the_reply")
        case.setUp()
        try:
            cid = "conv-conn"
            with patch.dict("os.environ", env):
                _, captured = case.run_turn([init(cid), delta(cid, 1, "ok", done=True), result(cid, response="ok")])
        finally:
            case.tearDown()
        return captured["cmd"], next(c for c in captured["cmd"] if c.startswith("--print="))

    def test_no_connector_note_outside_the_desktop_app(self):
        cmd, prompt = self.turn_prompt({"VORMIR_MCP_URL": ""})
        self.assertNotIn("connectors", prompt)
        self.assertNotIn("--settings", cmd)

    def test_connector_note_in_the_desktop_app(self):
        cmd, prompt = self.turn_prompt({"VORMIR_MCP_URL": "http://127.0.0.1:9/mcp"})
        self.assertIn("browser_*", prompt)
        self.assertTrue(prompt.endswith("Hello there"))
        self.assertNotIn("--settings", cmd)


class AgyGating(unittest.TestCase):
    def test_admin_only_by_default(self):
        with patch.object(A, "agy_available", return_value=True):
            with patch.object(A, "agy_admin_only", return_value=True):
                self.assertTrue(A.agy_enabled_for(True))
                self.assertFalse(A.agy_enabled_for(False))
            with patch.object(A, "agy_admin_only", return_value=False):
                self.assertTrue(A.agy_enabled_for(False))

    def test_unavailable_is_never_enabled(self):
        with patch.object(A, "agy_available", return_value=False):
            self.assertFalse(A.agy_enabled_for(True))

    def test_mode_mapping(self):
        # Only Plan maps to AGY's plan mode; Chat and Develop answer/work directly.
        self.assertEqual(A._agy_mode_for("plan"), "plan")
        self.assertEqual(A._agy_mode_for("chat"), "auto")
        self.assertEqual(A._agy_mode_for("develop"), "auto")
        self.assertEqual(A._agy_mode_for(None), "auto")


if __name__ == "__main__":
    unittest.main()
