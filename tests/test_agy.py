"""The Antigravity (AGY) backend provider (Phase G).

Drives whole turns through agy_producer -> _generate_turn_agy with a fake
subprocess that replays scripted NDJSON, so no process is spawned, AGY is never
called, and nothing leaves the machine.
"""
import json
import os
import queue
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
import helios_session  # noqa: E402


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


class AgyCase(unittest.TestCase):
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


class AgyProvider(AgyCase):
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
        # Branded as Vormir's own backend, never "Antigravity".
        self.assertEqual(route["label"], A.AGY_LABEL)
        self.assertNotIn("Antigravity", route["label"])
        tokens = "".join(e["text"] for e in events if e["type"] == "token")
        self.assertEqual(tokens, "Hello world\n")
        usage = [e for e in events if e["type"] == "usage"]
        self.assertEqual(usage[-1]["tokens"], 120)
        message = next(e for e in events if e["type"] == "message")
        self.assertEqual(message["text"], "Hello world")

        # The prompt went in attached to --print, after the Vormir identity
        # preamble, and AGY ran in the per-chat workspace, never the Vormir tree.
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

    def test_helios_gets_its_skills_in_the_desktop_app_only(self):
        _, prompt = self.turn_prompt({"VORMIR_MCP_URL": "http://127.0.0.1:9/mcp"})
        self.assertIn("- paint-draw: ", prompt)
        self.assertIn(str(A.SKILLS_DIR / "paint-draw" / "SKILL.md"), prompt)
        _, prompt = self.turn_prompt({"VORMIR_MCP_URL": ""})
        self.assertNotIn("paint-draw", prompt)


class HeliosSkills(unittest.TestCase):
    """A skill that is a folder (skills/<name>/SKILL.md) is named to Helios, never pasted."""

    def note(self, **files):
        with tempfile.TemporaryDirectory() as folder:
            for name, body in files.items():
                (Path(folder) / name).mkdir()
                (Path(folder) / name / "SKILL.md").write_text(body, encoding="utf-8")
            return A.agy_skills_note(Path(folder))

    def test_names_what_it_is_for_and_where_it_is(self):
        note = self.note(knit="---\nname: knit\ndescription: Knits a scarf.\n---\nSecret steps")
        self.assertIn("- knit: Knits a scarf. File: ", note)
        self.assertIn(str(Path("knit") / "SKILL.md"), note)
        self.assertNotIn("Secret steps", note)

    def test_one_without_a_description_is_left_out(self):
        self.assertEqual(self.note(odd="just text", half="---\nname: half\n---\nbody"), "")

    def test_the_paint_skill_is_whole_and_has_no_pictures(self):
        folder = A.SKILLS_DIR / "paint-draw"
        for name in ("SKILL.md", "scripts/paint.py", "scripts/picture.py", "scripts/strokes.py", "examples/eyes/1_drawing.json.gz",
                     "examples/eyes/2_finish.json.gz"):
            self.assertTrue((folder / name).is_file(), name)
        self.assertEqual([p.name for p in folder.rglob("*") if p.suffix.lower() in (".jpg", ".png")], [])

    def test_the_code_in_the_skill_is_the_code_that_runs(self):
        folder = A.SKILLS_DIR / "paint-draw"
        text = (folder / "SKILL.md").read_text(encoding="utf-8")
        for name in ("scripts/paint.py", "scripts/picture.py", "scripts/strokes.py"):
            code = text.split(f"<!-- file: {name} -->\n~~~python\n", 1)[1].split("\n~~~", 1)[0]
            self.assertEqual(code.strip(), (folder / name).read_text(encoding="utf-8").strip(), name)

    def test_other_models_say_what_drawing_needs(self):
        skill = next(s for s in A.load_skills() if s["name"] == "Paint draw")
        self.assertIn("Helios", skill["body"])


class AgyTurnLimit(unittest.TestCase):
    def test_longer_in_the_desktop_app(self):
        with patch.dict("os.environ", {"VORMIR_DESKTOP": "1"}):
            self.assertEqual(A.agy_turn_timeout(), A.AGY_DESKTOP_TURN_TIMEOUT_S)
        with patch.dict("os.environ", {"VORMIR_DESKTOP": ""}):
            self.assertEqual(A.agy_turn_timeout(), A.AGY_TURN_TIMEOUT_S)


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


class FakeSession:
    """An `agy --input-format stream-json`: answers each message written to its
    stdin with the next script, and stays open until it is closed or killed."""

    def __init__(self, scripts):
        self.scripts, self.asked, self.code = list(scripts), [], None
        self.out, self.err = queue.Queue(), queue.Queue()
        self.stdout, self.stderr = iter(self.out.get, None), iter(self.err.get, None)
        self.stdin, self.pid = self, 4242

    def write(self, line):
        if self.code is not None:
            raise OSError("closed")
        self.asked.append(json.loads(line)["message"]["content"])
        for out in self.scripts.pop(0) if self.scripts else []:
            self.out.put(out + "\n")

    def flush(self):
        pass

    def close(self):
        self.code = 0
        self.out.put(None)
        self.err.put(None)

    def poll(self):
        return self.code

    def wait(self, timeout=None):
        return self.code


class WarmHelios(AgyCase):
    """In the desktop app the session stays open between messages."""

    def setUp(self):
        super().setUp()
        spare = helios_session.Spare(lambda proc: proc.close())
        for patcher in (patch.dict(os.environ, {"VORMIR_DESKTOP": "1"}), patch.object(A, "_HELIOS_SPARE", spare),
                        patch.object(A, "_agy_kill_tree", lambda proc: proc.close())):
            patcher.start()
            self.addCleanup(patcher.stop)
        self.spare, self.started = spare, []
        self.addCleanup(lambda: spare.take((), None))

    def ask(self, message, *scripts, cancelled=False, **args):
        """One turn; a process that has to be started for it answers with `scripts`."""
        def popen(cmd, **kw):
            proc = FakeSession(scripts)
            proc.cmd = list(cmd)
            self.started.append(proc)
            return proc
        stop = threading.Event()
        if cancelled:
            stop.set()
        patches = {"register_generation": stop, "is_stopped": False, "release_generation": None, "notify_user": None,
                   "_redis_client": MagicMock(), "agy_binary": "/fake/agy", "agy_models": ["gemini-4-hydrogen-high"]}
        with self.app.app_context(), ExitStack() as stack:
            for name, value in patches.items():
                stack.enter_context(patch.object(A, name, return_value=value))
            stack.enter_context(patch.object(subprocess, "Popen", side_effect=popen))
            return list(A.agy_producer(MagicMock(), {"chat_id": 1, "user_id": 1, "message": message, "mode": "develop",
                                                     "_query_id": "q", "_redis_url": "redis://x/0", **args}))

    @staticmethod
    def answer(text, cid="conv-1", status="SUCCESS"):
        return [init(cid), delta(cid, 1, text), result(cid, status=status, response=text, error=None if status == "SUCCESS" else "no")]

    @staticmethod
    def said(events):
        return [e["text"] for e in events if e["type"] == "message"]

    def test_the_second_message_goes_to_the_open_session(self):
        self.assertEqual(self.said(self.ask("one", self.answer("first"), self.answer("second"))), ["first"])
        self.assertEqual(self.said(self.ask("two")), ["second"])
        self.assertEqual(len(self.started), 1)
        self.assertIn("--input-format", self.started[0].cmd)
        self.assertNotIn("--print-timeout", self.started[0].cmd)     # it would end the session, not the turn
        self.assertTrue(self.started[0].asked[1].endswith("two"))
        self.assertIn("You are Vormir", self.started[0].asked[1])

    def test_another_mode_gets_its_own_session_in_the_same_conversation(self):
        self.ask("one", self.answer("first"))
        self.ask("two", self.answer("plan"), mode="plan")
        self.assertEqual(len(self.started), 2)
        self.assertEqual(self.started[1].cmd[-2:], ["--conversation", "conv-1"])

    def test_a_conversation_that_changed_is_not_continued_in_the_old_session(self):
        self.ask("one", self.answer("first"))
        with self.app.app_context():
            A.get_db().execute("UPDATE chats SET agy_conversation_id = NULL WHERE id = 1")
            A.get_db().commit()
        self.ask("two", self.answer("fresh", cid="conv-2"))
        self.assertEqual(len(self.started), 2)
        self.assertNotIn("--conversation", self.started[1].cmd)

    def test_a_session_that_died_while_waiting_is_replaced(self):
        self.ask("one", self.answer("first"))
        self.started[0].close()
        self.assertEqual(self.said(self.ask("two", self.answer("second"))), ["second"])
        self.assertEqual(len(self.started), 2)

    def test_stop_and_failure_end_the_session(self):
        self.ask("one", self.answer("first"), cancelled=True)
        self.assertEqual(self.started[0].code, 0)
        self.ask("two", self.answer("", status="ERROR"))
        self.assertEqual(self.started[1].code, 0)
        self.assertFalse(self.spare.has(self.spare_key(), "conv-1"))

    def spare_key(self):
        with self.app.app_context():
            return A._agy_session_key(1, "gemini-4-hydrogen-high", "auto", A._agy_workspace(1, 1))

    def test_an_unused_session_is_closed(self):
        closed = threading.Event()
        spare = helios_session.Spare(lambda proc: None, idle_s=0.05)
        proc = FakeSession([])
        proc.wait = lambda timeout=None: closed.set()
        spare.keep(helios_session.Session(proc, ("k",), None))
        self.assertTrue(closed.wait(5))
        self.assertFalse(spare.has(("k",), None))

    def test_helios_is_told_what_the_app_did_by_itself(self):
        self.ask("one", self.answer("first"), self.answer("second"), self.answer("third"))
        with self.app.app_context():
            db = A.get_db()
            A._insert_message(db, 1, "user", "volume 30")
            rid = A._insert_message(db, 1, "stellar", "The volume is now 30%.")
            db.execute("UPDATE messages SET route_tier = 'instant' WHERE id = ?", (rid,))
            db.commit()
        self.ask("two", done_note="opened Notepad, then typing failed")
        told = self.started[0].asked[1]
        self.assertIn("asked: volume 30", told)
        self.assertIn("The volume is now 30%.", told)
        self.assertIn("opened Notepad, then typing failed", told)
        self.ask("three")                                            # once is enough
        self.assertNotIn("volume 30", self.started[0].asked[2])


class DesktopRoutes(AgyCase):
    """/warm and /instant: only for the desktop app, and only in one's own chats."""

    def setUp(self):
        super().setUp()
        with self.app.app_context():
            db = A.get_db()
            db.execute("INSERT INTO users(id,username,password_hash,is_approved) VALUES(2,'two@example.org','',1)")
            db.execute("INSERT INTO chats(id,user_id,name) VALUES(2,2,'theirs')")
            db.commit()
        self.client = self.app.test_client()
        with self.client.session_transaction() as s:
            s["user_id"] = 1
        self.busy = False
        for patcher in (patch.dict(os.environ, {"VORMIR_DESKTOP": "1"}), patch.object(A, "chat_is_generating", lambda *a: self.busy)):
            patcher.start()
            self.addCleanup(patcher.stop)

    def save(self, chat=1, **body):
        return self.client.post(f"/api/chats/{chat}/instant", json={"text": "volume 30", "reply": "The volume is now 30%.", **body})

    def test_what_the_app_did_is_kept_in_the_chat(self):
        kept = self.save(ms=41)
        self.assertEqual((kept.status_code, kept.json["took"]), (200, "0.04 s"))
        with self.app.app_context():
            rows = A.get_db().execute("SELECT message_type, message_content, route_tier, route_reason FROM messages WHERE chat_id = 1 ORDER BY id").fetchall()
        self.assertEqual([tuple(r) for r in rows], [("user", "volume 30", None, None), ("stellar", "The volume is now 30%.", "instant", "0.04 s")])

    def test_what_is_refused(self):
        self.assertEqual(self.save(chat=2).status_code, 404)
        self.assertEqual(self.save(text="  ").status_code, 400)
        self.assertEqual(self.save(reply=["x"]).status_code, 400)
        self.busy = True
        self.assertEqual(self.save().status_code, 409)
        self.busy = False
        with patch.dict(os.environ, {"VORMIR_DESKTOP": ""}):
            self.assertEqual(self.save().status_code, 404)

    def test_warm_only_when_helios_is_chosen_and_the_chat_is_quiet(self):
        with patch.object(A, "agy_warm_up", return_value=True) as start, patch.object(A, "agy_enabled_for", return_value=True):
            warm = lambda chat=1: self.client.post(f"/api/chats/{chat}/warm", json={"mode": "nonsense"})
            self.assertFalse(warm().json["warm"])
            with self.app.app_context():
                A.get_db().execute("UPDATE users SET preferred_provider = 'agy' WHERE id = 1")
                A.get_db().commit()
            self.busy = True
            self.assertFalse(warm().json["warm"])
            self.busy = False
            self.assertEqual(warm(2).status_code, 404)
            start.assert_not_called()
            self.assertTrue(warm().json["warm"])
            self.assertEqual(start.call_args.args[-1], "develop")


if __name__ == "__main__":
    unittest.main()
