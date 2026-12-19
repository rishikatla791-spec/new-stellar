"""Keeps Helios (the agy program) running between messages in the desktop app.

Started afresh, agy needs about 16 seconds before it reads the first message: it loads its servers and
tools every time. Kept open (--input-format stream-json: one JSON message a line, one turn each) it answers
the next one in about 3. So the session that answered last stays open, ready for the same chat, and a page
that opens a chat asks for its session ahead of the first message (warm).

One spare session at most, as each takes about 500 MB, and none after IDLE_S without use. A session is reused
only for exactly the chat, conversation, model, mode and folder it was started for. Anything else, like a turn
that was stopped or failed, ends it: the next one picks the conversation up from agy's own record.
"""
from __future__ import annotations

import json
import queue
import subprocess
import threading
from collections.abc import Callable

IDLE_S = 15 * 60
CLOSE_WAIT_S = 5
END = object()                          # a stream of the process has closed


class Session:
    """One running agy. `lines` holds (stream, line) as they come: "out" or "err", then END for each."""

    def __init__(self, proc: subprocess.Popen, key: tuple, conversation_id: str | None):
        self.proc = proc
        self.key = key
        self.conversation_id = conversation_id
        self.lines: queue.Queue = queue.Queue()
        for stream, tag in ((proc.stdout, "out"), (proc.stderr, "err")):
            threading.Thread(target=self._read, args=(stream, tag), daemon=True).start()

    def _read(self, stream, tag: str) -> None:
        try:
            for line in stream:
                self.lines.put((tag, line))
        except (OSError, ValueError):
            pass                        # the process was ended while its output was read
        finally:
            self.lines.put((tag, END))

    def fits(self, key: tuple, conversation_id: str | None) -> bool:
        return self.proc.poll() is None and self.key == key and self.conversation_id == conversation_id

    def ask(self, prompt: str) -> None:
        """Start a turn. Raises OSError when the process has gone."""
        while True:                     # what it said after its last answer belongs to no turn
            try:
                tag, item = self.lines.get_nowait()
            except queue.Empty:
                break
            if item is END:
                self.lines.put((tag, END))
                raise OSError("Helios's session has closed")
        try:
            self.proc.stdin.write(json.dumps({"event": "user", "message": {"role": "user", "content": prompt}}) + "\n")
            self.proc.stdin.flush()
        except ValueError as exc:       # a closed pipe
            raise OSError(str(exc)) from exc


class Spare:
    """The one session kept ready."""

    def __init__(self, kill: Callable[[subprocess.Popen], None], idle_s: float = IDLE_S):
        self._kill = kill
        self._idle_s = idle_s
        self._lock = threading.Lock()
        self._session: Session | None = None
        self._timer: threading.Timer | None = None

    def _swap(self, session: Session | None) -> Session | None:
        with self._lock:
            old, self._session = self._session, session
            if self._timer:
                self._timer.cancel()
                self._timer = None
            if session:
                self._timer = threading.Timer(self._idle_s, self._expire, args=(session,))
                self._timer.daemon = True
                self._timer.start()
            return old

    def _expire(self, session: Session) -> None:
        with self._lock:
            if self._session is not session:
                return
            self._session = None
        self.end(session)

    def take(self, key: tuple, conversation_id: str | None) -> Session | None:
        """The spare session if it is the right one; one that isn't is ended."""
        session = self._swap(None)
        if session and session.fits(key, conversation_id):
            return session
        if session:
            self.end(session)
        return None

    def keep(self, session: Session) -> None:
        old = self._swap(session)
        if old and old is not session:
            self.end(old)

    def has(self, key: tuple, conversation_id: str | None) -> bool:
        with self._lock:
            return self._session is not None and self._session.fits(key, conversation_id)

    def end(self, session: Session) -> None:
        """Let it finish by closing its input; end it if it doesn't. Doesn't wait."""
        def run() -> None:
            try:
                session.proc.stdin.close()
                session.proc.wait(timeout=CLOSE_WAIT_S)
            except (OSError, ValueError, subprocess.TimeoutExpired):
                self._kill(session.proc)
        threading.Thread(target=run, daemon=True).start()
