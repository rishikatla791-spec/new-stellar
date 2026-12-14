"""A real Chrome for each workspace session, shown live in Stellar and shared by you and the agent (2026-12-11).

Rishi: "it is not a real browser like claude has its own". Claude's desktop app embeds Chromium; a web page cannot
hold a browser (sites refuse to be framed, and a page cannot drive a frame from another site). So Stellar runs one:
headless Chrome on this computer, one per session, streamed into the Browser panel with the DevTools screencast,
while your clicks, scrolling and typing go back to it through the same protocol. The agent's turns in the session
drive the same Chrome through its debugging port, so you watch exactly what it does and can take over at any time.

One websocket per browser, read by one thread. Only the latest picture is kept, so any number of viewers cost one
capture; each viewer gets at most ~14 frames a second. Idle browsers close themselves. On Windows every Chrome is
put in a job object that closes with Stellar, so a killed server never leaves browsers behind.
"""
from __future__ import annotations

import atexit
import json
import os
import shutil
import subprocess
import threading
import time
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

import folder_agent as FA

VIEWPORT = (1280, 800)
MIN_SIZE, MAX_SIZE = (800, 400), (2560, 1600)   # the window follows the panel, within these
IDLE_SECONDS = 600                     # a browser nobody watches and no turn uses closes after this
MAX_BROWSERS = 6                       # each Chrome takes ~200 MB
MAX_VIEWERS = 8                        # streams open on one browser (each holds a server thread)
FRAME_GAP = 0.07                       # seconds between frames while someone watches (~14 a second)
IDLE_FRAME_GAP = 1.0                   # and while nobody does: an animated page costs ~1 encode a second
STREAM_SECONDS = 600                   # one stream response at most; the page reconnects by itself
CALL_TIMEOUT = 10
START_TIMEOUT = 25
# Every public search engine answers headless Chrome with a robot check or a ban (tested 2026-12-12: Google,
# DuckDuckGo, Brave, Startpage, Mojeek, Bing). Searches go to Stellar's own results page (search_page);
# without one, to DuckDuckGo.
SEARCH_URL = "https://duckduckgo.com/?q="
MAX_TEXT = 10_000
MAX_URL = 4_000

KEY_COMMANDS = {"a": "selectAll", "c": "copy", "x": "cut", "z": "undo", "y": "redo"}
SELECTION_JS = ("(() => { const e = document.activeElement; if (e && typeof e.selectionStart === 'number' && "
                "typeof e.value === 'string') return e.value.slice(e.selectionStart, e.selectionEnd); "
                "return String(getSelection() || ''); })()")


class BrowserError(Exception):
    """A browser request refused or failed, with a reason a person can act on."""


def address(text: str, search_page=None) -> str:
    """What the address bar means: a web address, or a search (search_page(query) gives its address).
    Only http(s) and about:blank are opened."""
    text = (text or "").strip()[:MAX_URL]
    if not text:
        raise BrowserError("Type an address or something to search for.")
    if text == "about:blank":
        return text
    low = text.lower()
    if low.startswith(("http://", "https://")):
        return text
    if "://" in text or low.startswith(("javascript:", "data:", "file:", "chrome:", "view-source:", "about:")):
        raise BrowserError("Only web addresses (http and https) open here.")
    host = text.split("/")[0]
    bare = host.split(":")[0]
    if " " not in text and ("." in host or bare == "localhost" or host.startswith("[") or bare.replace(".", "").isdigit()):
        local = bare == "localhost" or bare.startswith("127.") or host.startswith("[::1]")
        return ("http://" if local else "https://") + text
    return search_page(text) if search_page else SEARCH_URL + urllib.parse.quote_plus(text)


# --- Windows: Chrome closes with Stellar --------------------------------------------------------------------

_JOB = {"handle": None}


def _bind_to_stellar(pid: int) -> None:
    """Put the process in a job that is closed (and its processes killed) when this server exits for any reason."""
    if os.name != "nt":
        return
    import ctypes
    from ctypes import wintypes
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    if _JOB["handle"] is None:
        job = k32.CreateJobObjectW(None, None)
        if not job:
            return

        class BASIC(ctypes.Structure):
            _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                        ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                        ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                        ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD),
                        ("SchedulingClass", wintypes.DWORD)]

        class IO(ctypes.Structure):
            _fields_ = [(n, ctypes.c_uint64) for n in ("r", "w", "o", "rb", "wb", "ob")]

        class EXTENDED(ctypes.Structure):
            _fields_ = [("Basic", BASIC), ("Io", IO), ("ProcessMemoryLimit", ctypes.c_size_t),
                        ("JobMemoryLimit", ctypes.c_size_t), ("PeakProcessMemoryUsed", ctypes.c_size_t),
                        ("PeakJobMemoryUsed", ctypes.c_size_t)]

        info = EXTENDED()
        info.Basic.LimitFlags = 0x2000          # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not k32.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info)):
            k32.CloseHandle(job)
            return
        _JOB["handle"] = job
    proc = k32.OpenProcess(0x0100 | 0x0001, False, pid)   # PROCESS_SET_QUOTA | PROCESS_TERMINATE
    if proc:
        k32.AssignProcessToJobObject(_JOB["handle"], proc)
        k32.CloseHandle(proc)


class LiveBrowser:
    def __init__(self, home: Path, sid: str):
        self.sid = sid
        self.profile = home / "browsers" / f"{sid}-{uuid.uuid4().hex[:6]}"
        self.proc: subprocess.Popen | None = None
        self.port: int | None = None
        self.ws = None
        self.send_lock = threading.Lock()
        self.switch_lock = threading.Lock()
        self.cond = threading.Condition()
        self.ready = threading.Event()
        self.ack_wake = threading.Event()
        self.pending_ack: int | None = None
        self.last_ack = 0.0
        self.next_id = 0
        self.waiting: dict[int, list] = {}
        self.session: str | None = None
        self.target: str | None = None
        self.tabs: dict[str, dict] = {}
        self.loading = False
        self.frame: str | None = None          # the latest picture, base64 JPEG as Chrome sent it
        self.size = VIEWPORT
        self.window = VIEWPORT                 # the size the panel asked for, applied to every tab shown
        self.frame_inset: tuple[int, int] | None = None
        self.search_page = None                # query -> the address of Stellar's results page (set by the app)
        self.seq = 0
        self.tabs_seq = 0
        self.viewers = 0
        self.holds = 0
        self.used = time.time()
        self.closed = False
        self.error = ""

    # --- life -----------------------------------------------------------------------------------------------
    def start(self) -> None:
        try:
            self._launch()
        except Exception as exc:
            self.error = str(exc)
            self.close()
            raise BrowserError(f"The browser could not start: {exc}") from exc
        finally:
            self.ready.set()

    def _launch(self) -> None:
        exe = FA.chrome_path()
        if not exe:
            raise BrowserError("Chrome is not installed on this computer.")
        self.profile.mkdir(parents=True, exist_ok=True)
        extra = ({"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == "nt" else {"start_new_session": True})
        self.proc = subprocess.Popen(
            [exe, "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1", f"--user-data-dir={self.profile}",
             "--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-sync",
             "--disable-features=Translate,MediaRouter",
             f"--window-size={VIEWPORT[0]},{VIEWPORT[1]}", "about:blank"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL, **extra)
        _bind_to_stellar(self.proc.pid)
        port_file = self.profile / "DevToolsActivePort"
        deadline = time.time() + 20
        while time.time() < deadline and not self.port:
            try:
                self.port = int(port_file.read_text(encoding="utf-8").splitlines()[0])
            except (OSError, ValueError, IndexError):
                if self.proc.poll() is not None:
                    raise BrowserError("Chrome exited as it started.")
                time.sleep(0.1)
        if not self.port:
            raise BrowserError("Chrome did not open its debugging port.")
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/json/version", timeout=5) as r:
            ws_url = json.loads(r.read())["webSocketDebuggerUrl"]
        from websockets.sync.client import connect
        self.ws = connect(ws_url, open_timeout=5, close_timeout=1, max_size=64 * 1024 * 1024)
        threading.Thread(target=self._read, name=f"browser-read-{self.sid}", daemon=True).start()
        threading.Thread(target=self._acker, name=f"browser-ack-{self.sid}", daemon=True).start()
        self.call("Target.setDiscoverTargets", {"discover": True})
        pages = [t for t in self.call("Target.getTargets")["targetInfos"] if t.get("type") == "page"]
        for t in pages:
            self.tabs[t["targetId"]] = {"id": t["targetId"], "title": t.get("title", ""), "url": t.get("url", "")}
        first = pages[0]["targetId"] if pages else self.call("Target.createTarget", {"url": "about:blank"})["targetId"]
        self.switch(first)

    def close(self) -> None:
        self.closed = True
        with self.cond:
            self.cond.notify_all()
        for slot in list(self.waiting.values()):
            slot[0].set()
        try:
            if self.ws is not None:
                self.ws.close()
        except Exception:
            pass
        if self.proc is not None:
            FA.kill_tree(self.proc.pid)
            try:
                self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                pass
        for _ in range(20):
            shutil.rmtree(self.profile, ignore_errors=True)
            if not self.profile.exists():
                break
            time.sleep(0.25)
        self.ack_wake.set()

    def hold(self) -> None:
        """A turn uses the browser: it stays open while held."""
        with self.cond:
            self.holds += 1
            self.used = time.time()
            self.tabs_seq += 1
            self.cond.notify_all()

    def release(self) -> None:
        with self.cond:
            self.holds = max(0, self.holds - 1)
            self.used = time.time()
            self.tabs_seq += 1
            self.cond.notify_all()

    # --- the protocol -------------------------------------------------------------------------------------------
    def send(self, method: str, params: dict | None = None, session: str | None = None, slot: list | None = None) -> int:
        """Send one command. With slot, its answer is delivered there (registered before it can arrive)."""
        if self.closed or self.ws is None:
            raise BrowserError("The browser is closed.")
        with self.send_lock:
            self.next_id += 1
            mid = self.next_id
            msg = {"id": mid, "method": method, "params": params or {}}
            if session:
                msg["sessionId"] = session
            if slot is not None:
                self.waiting[mid] = slot
            try:
                self.ws.send(json.dumps(msg))
            except Exception as exc:
                self.waiting.pop(mid, None)
                self.closed = True
                raise BrowserError(f"The browser stopped answering: {exc}") from exc
        return mid

    def call(self, method: str, params: dict | None = None, session: str | None = None,
             timeout: float = CALL_TIMEOUT) -> dict:
        """Send a command and wait for its answer. Never from the reader thread (it delivers the answers)."""
        slot = [threading.Event(), None]
        mid = self.send(method, params, session, slot)
        try:
            if not slot[0].wait(timeout):
                raise BrowserError(f"The browser did not answer ({method}).")
        finally:
            self.waiting.pop(mid, None)
        answer = slot[1]
        if answer is None:
            raise BrowserError("The browser is closed.")
        if "error" in answer:
            raise BrowserError(answer["error"].get("message", "The browser refused."))
        return answer.get("result", {})

    def _read(self) -> None:
        try:
            for raw in self.ws:
                msg = json.loads(raw)
                if "id" in msg:
                    slot = self.waiting.get(msg["id"])
                    if slot:
                        slot[1] = msg
                        slot[0].set()
                    continue
                self._event(msg.get("method", ""), msg.get("params", {}), msg.get("sessionId"))
        except Exception as exc:
            self.error = str(exc)
        finally:
            self.closed = True
            for slot in list(self.waiting.values()):
                slot[0].set()
            with self.cond:
                self.cond.notify_all()
            self.ack_wake.set()

    def _event(self, method: str, p: dict, session: str | None) -> None:
        if method == "Page.screencastFrame":
            if session != self.session:
                return
            meta = p.get("metadata") or {}
            with self.cond:
                self.frame = p.get("data")
                self.size = (int(meta.get("deviceWidth") or VIEWPORT[0]), int(meta.get("deviceHeight") or VIEWPORT[1]))
                self.seq += 1
                self.cond.notify_all()
            self.pending_ack = p.get("sessionId")
            self.ack_wake.set()
        elif method in ("Page.frameStartedLoading", "Page.frameStoppedLoading"):
            if session == self.session and p.get("frameId") == self.target:   # a page's main frame has its id
                self._tabs_changed(loading=method == "Page.frameStartedLoading")
        elif method in ("Target.targetCreated", "Target.targetInfoChanged"):
            info = p.get("targetInfo") or {}
            if info.get("type") != "page":
                return
            tid = info["targetId"]
            fresh = tid not in self.tabs
            self.tabs[tid] = {"id": tid, "title": info.get("title", ""), "url": info.get("url", "")}
            self._tabs_changed()
            if fresh and method == "Target.targetCreated" and self.ready.is_set():
                threading.Thread(target=self._quietly, args=(self.switch, tid), daemon=True).start()   # show it
        elif method == "Target.targetDestroyed":
            tid = p.get("targetId")
            if self.tabs.pop(tid, None) is not None:
                self._tabs_changed()
                if tid == self.target:
                    threading.Thread(target=self._quietly, args=(self._after_close,), daemon=True).start()

    def _tabs_changed(self, loading: bool | None = None) -> None:
        with self.cond:
            if loading is not None:
                self.loading = loading
            self.tabs_seq += 1
            self.cond.notify_all()

    @staticmethod
    def _quietly(fn, *args) -> None:
        try:
            fn(*args)
        except BrowserError:
            pass

    def _after_close(self) -> None:
        if self.tabs:
            self.switch(next(iter(self.tabs)))
        else:
            self.switch(self.call("Target.createTarget", {"url": "about:blank"})["targetId"])

    def _acker(self) -> None:
        """Acknowledge frames at a steady pace: Chrome sends the next frame only after the ack, so a busy
        animation costs ~14 encodes a second while watched and ~1 while not, instead of 60."""
        while not self.closed:
            self.ack_wake.wait(5)
            self.ack_wake.clear()
            ack, session = self.pending_ack, self.session
            if ack is None or session is None or self.closed:
                continue
            gap = (FRAME_GAP if self.viewers else IDLE_FRAME_GAP) - (time.time() - self.last_ack)
            if gap > 0:
                time.sleep(gap)
            self.pending_ack = None
            self.last_ack = time.time()
            try:
                self.send("Page.screencastFrameAck", {"sessionId": ack}, session)
            except BrowserError:
                return

    def switch(self, tid: str) -> None:
        """Show (and stream) one tab."""
        with self.switch_lock:
            if tid == self.target and self.session:
                return
            old = self.session
            session = self.call("Target.attachToTarget", {"targetId": tid, "flatten": True})["sessionId"]
            if old:                                       # only once the new tab is attached (it may have closed)
                try:
                    self.send("Page.stopScreencast", {}, old)
                    self.send("Target.detachFromTarget", {"sessionId": old})
                except BrowserError:
                    pass
            self.session, self.target, self.loading = session, tid, False
            self.call("Page.enable", {}, session)
            for method, params in (("Emulation.setFocusEmulationEnabled", {"enabled": True}),
                                   ("Target.activateTarget", {"targetId": tid})):
                try:
                    self.call(method, params, None if method.startswith("Target.") else session)
                except BrowserError:
                    pass
            self._fit(tid)
            self.call("Page.startScreencast", {"format": "jpeg", "quality": 62, "maxWidth": 1600, "maxHeight": 1200,
                                               "everyNthFrame": 1}, session)
            self._tabs_changed()

    def _fit(self, tid: str) -> None:
        """Give the tab's window the panel's size, so the page fills it at 1:1 like a real browser."""
        try:
            if self.frame_inset is None:          # headless Chrome still counts a window frame: measure it once
                got = self.call("Runtime.evaluate", {"expression": "[outerWidth - innerWidth, outerHeight - innerHeight]",
                                                     "returnByValue": True}, self.session)
                dx, dy = (got.get("result") or {}).get("value") or (0, 0)
                self.frame_inset = (max(0, min(200, int(dx))), max(0, min(300, int(dy))))
            wid = self.call("Browser.getWindowForTarget", {"targetId": tid})["windowId"]
            self.call("Browser.setWindowBounds", {"windowId": wid, "bounds": {
                "width": self.window[0] + self.frame_inset[0], "height": self.window[1] + self.frame_inset[1]}})
        except (BrowserError, KeyError, TypeError, ValueError):
            pass

    # --- what the panel sends -----------------------------------------------------------------------------------
    def input(self, event: dict) -> dict:
        """One action from the panel: a mouse, wheel or key event, typed text, copy, navigation or a tab change.
        Everything is checked here; nothing from the page goes to the browser unchecked."""
        if not isinstance(event, dict):
            raise BrowserError("Unknown action.")
        if not self.ready.wait(START_TIMEOUT) or self.closed:
            raise BrowserError(self.error or "The browser is closed.")
        self.used = time.time()
        kind = event.get("kind")

        def num(key: str, lo: float, hi: float) -> float:
            try:
                value = float(event.get(key) or 0)
            except (TypeError, ValueError):
                value = 0.0
            return max(lo, min(hi, value)) if value == value else lo          # NaN → lo

        mods = int(num("modifiers", 0, 15))
        session = self.session
        if kind == "mouse":
            kinds = {"down": "mousePressed", "up": "mouseReleased", "move": "mouseMoved"}
            button = event.get("button") if event.get("button") in ("left", "right", "middle", "none") else "none"
            self.send("Input.dispatchMouseEvent", {
                "type": kinds.get(str(event.get("type")), "mouseMoved"), "x": num("x", 0, 10000), "y": num("y", 0, 10000),
                "button": button, "clickCount": int(num("clicks", 0, 3)), "modifiers": mods,
                "buttons": int(num("buttons", 0, 7))}, session)
        elif kind == "wheel":
            self.send("Input.dispatchMouseEvent", {"type": "mouseWheel", "x": num("x", 0, 10000), "y": num("y", 0, 10000),
                                                   "deltaX": num("dx", -5000, 5000), "deltaY": num("dy", -5000, 5000),
                                                   "modifiers": mods}, session)
        elif kind == "key":
            self.send("Input.dispatchKeyEvent", self._key(event, mods, int(num("keyCode", 0, 255))), session)
        elif kind == "text":
            text = str(event.get("text", ""))[:MAX_TEXT]
            if text:
                self.send("Input.insertText", {"text": text}, session)
        elif kind == "copy":
            got = self.call("Runtime.evaluate", {"expression": SELECTION_JS, "returnByValue": True}, session)
            return {"ok": True, "text": str((got.get("result") or {}).get("value") or "")[:MAX_TEXT * 10]}
        elif kind == "size":
            self.window = (int(num("width", MIN_SIZE[0], MAX_SIZE[0])), int(num("height", MIN_SIZE[1], MAX_SIZE[1])))
            if self.target:
                self._fit(self.target)
        elif kind == "nav":
            self._nav(event.get("action"), event.get("url"), session)
        elif kind == "tab":
            self._tab(event.get("action"), event.get("id"), event.get("url"), session)
        else:
            raise BrowserError("Unknown action.")
        return {"ok": True}

    @staticmethod
    def _key(event: dict, mods: int, vk: int) -> dict:
        key, code = str(event.get("key", ""))[:32], str(event.get("code", ""))[:32]
        down = event.get("type") != "up"
        params = {"key": key, "code": code, "windowsVirtualKeyCode": vk, "nativeVirtualKeyCode": vk, "modifiers": mods}
        command = bool(mods & 2 or mods & 4)                                   # Ctrl or Meta held
        if down and len(key) == 1 and not command:
            params.update({"type": "keyDown", "text": key, "unmodifiedText": key})
        elif down and key == "Enter":
            params.update({"type": "keyDown", "text": "\r", "unmodifiedText": "\r"})
        else:
            params["type"] = "rawKeyDown" if down else "keyUp"
            if down and command and key.lower() in KEY_COMMANDS:
                params["commands"] = [KEY_COMMANDS[key.lower()]]
        return params

    def _nav(self, action, url, session: str | None) -> None:
        if action == "go":
            self.call("Page.navigate", {"url": address(str(url or ""), self.search_page)}, session)
        elif action == "reload":
            self.send("Page.reload", {}, session)
        elif action == "stop":
            self.send("Page.stopLoading", {}, session)
        elif action in ("back", "forward"):
            hist = self.call("Page.getNavigationHistory", {}, session)
            index = hist.get("currentIndex", 0) + (-1 if action == "back" else 1)
            entries = hist.get("entries", [])
            if 0 <= index < len(entries):
                self.send("Page.navigateToHistoryEntry", {"entryId": entries[index]["id"]}, session)
        else:
            raise BrowserError("Unknown navigation.")

    def _tab(self, action, tid, url, session: str | None) -> None:
        tid = tid if isinstance(tid, str) else ""
        if action == "new":
            self.switch(self.call("Target.createTarget", {"url": address(str(url or "about:blank"), self.search_page)})["targetId"])
        elif action == "switch" and tid in self.tabs:
            self.switch(tid)
        elif action == "close" and tid in self.tabs:
            if len(self.tabs) == 1:                             # never close the last tab: blank it instead
                self.call("Page.navigate", {"url": "about:blank"}, session)
            else:
                self.call("Target.closeTarget", {"targetId": tid})
        else:
            raise BrowserError("Unknown tab action.")

    def tabs_view(self) -> dict:
        return {"tabs": list(self.tabs.values()), "current": self.target, "loading": self.loading,
                "agent": self.holds > 0}

    def stream(self):
        """Server-sent events for one viewer: the tabs when they change and the latest frame, never a backlog."""
        with self.cond:
            if self.viewers >= MAX_VIEWERS:
                yield f"event: closed\ndata: {json.dumps({'error': 'This browser is open in too many places.'})}\n\n"
                return
            self.viewers += 1
        try:
            yield "retry: 1500\n\n"
            if not self.ready.wait(START_TIMEOUT) or self.closed:
                yield f"event: closed\ndata: {json.dumps({'error': self.error or 'The browser is closed.'})}\n\n"
                return
            self.ack_wake.set()                                   # resume full speed now that someone watches
            sent_frame, sent_tabs, began = -1, -1, time.time()
            while not self.closed and time.time() - began < STREAM_SECONDS:
                with self.cond:
                    if self.seq == sent_frame and self.tabs_seq == sent_tabs and not self.closed:
                        self.cond.wait(timeout=15)
                self.used = time.time()
                quiet = True
                if self.tabs_seq != sent_tabs:
                    sent_tabs = self.tabs_seq
                    yield f"event: tabs\ndata: {json.dumps(self.tabs_view())}\n\n"
                    quiet = False
                if self.seq != sent_frame and self.frame:
                    sent_frame = self.seq
                    yield f'event: frame\ndata: {{"w": {self.size[0]}, "h": {self.size[1]}, "data": "{self.frame}"}}\n\n'
                    quiet = False
                    time.sleep(FRAME_GAP)
                if quiet:
                    yield ": still here\n\n"
            if self.closed:
                yield f"event: closed\ndata: {json.dumps({'error': self.error or 'The browser closed.'})}\n\n"
        finally:
            with self.cond:
                self.viewers -= 1
                self.used = time.time()


# --- one browser per session ------------------------------------------------------------------------------------

_HUBS: dict[str, LiveBrowser] = {}
_REG_LOCK = threading.Lock()
_REAPER: dict = {"thread": None}


def _close_later(hub: LiveBrowser) -> None:
    threading.Thread(target=hub.close, daemon=True).start()


def _reap(make_room: bool = False) -> None:
    """Close browsers nobody watches and no turn holds. With make_room, also the least recently used idle one when
    the limit is reached. Call with _REG_LOCK held."""
    now = time.time()
    for sid, hub in list(_HUBS.items()):
        idle = hub.viewers == 0 and hub.holds == 0
        if hub.closed or (idle and now - hub.used > IDLE_SECONDS):
            _HUBS.pop(sid, None)
            _close_later(hub)
    if make_room and len(_HUBS) >= MAX_BROWSERS:
        idle = sorted((h for h in _HUBS.values() if h.viewers == 0 and h.holds == 0), key=lambda h: h.used)
        if idle:
            _HUBS.pop(idle[0].sid, None)
            _close_later(idle[0])


def _reaper_loop() -> None:
    while True:
        time.sleep(30)
        with _REG_LOCK:
            _reap()


def get(home: Path, sid: str, start: bool = True, hold: bool = False) -> LiveBrowser | None:
    """The session's browser, started if needed (start=True). Waits for a browser another request is starting.
    hold=True: a turn uses it; the hold is taken before the reaper could close it (release() when done)."""
    with _REG_LOCK:
        if _REAPER["thread"] is None:                     # first use since Stellar started
            _remove_leftovers(home, {h.profile for h in _HUBS.values()})
            _REAPER["thread"] = threading.Thread(target=_reaper_loop, name="browser-reaper", daemon=True)
            _REAPER["thread"].start()
        hub = _HUBS.get(sid)
        if hub is not None and hub.closed:
            _HUBS.pop(sid, None)
            _close_later(hub)
            hub = None
        if hub is None:
            if not start:
                return None
            _reap(make_room=True)
            if len(_HUBS) >= MAX_BROWSERS:
                raise BrowserError(f"{MAX_BROWSERS} browsers are open and in use. Close a session's browser first.")
            hub = LiveBrowser(home, sid)
            _HUBS[sid] = hub
            starting = True
        else:
            starting = False
        if hold:
            hub.hold()
    try:
        if starting:
            try:
                hub.start()
            except BrowserError:
                with _REG_LOCK:
                    if _HUBS.get(sid) is hub:
                        _HUBS.pop(sid, None)
                raise
        elif not hub.ready.wait(START_TIMEOUT) or hub.closed:
            raise BrowserError(hub.error or "The browser could not start.")
    except BrowserError:
        if hold:
            hub.release()
        raise
    return hub


def close(sid: str, force: bool = True) -> bool:
    """Close the session's browser. force=False refuses while a turn uses it (BrowserError)."""
    with _REG_LOCK:
        hub = _HUBS.get(sid)
        if hub is not None and not force and hub.holds > 0:
            raise BrowserError("Stellar is using this browser for the turn at work. Stop the turn first, or wait.")
        hub = _HUBS.pop(sid, None)
    if hub is None:
        return False
    hub.close()
    return True


def close_all() -> None:
    with _REG_LOCK:
        hubs = list(_HUBS.values())
        _HUBS.clear()
    for hub in hubs:
        hub.close()


def _remove_leftovers(home: Path, live: set[Path]) -> None:
    """Profiles left by a Stellar that stopped without closing its browsers (their Chrome died with it)."""
    root = home / "browsers"
    if root.is_dir():
        for d in root.iterdir():
            if d.is_dir() and d not in live:
                shutil.rmtree(d, ignore_errors=True)


atexit.register(close_all)
