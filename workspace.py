"""Stellar's workspace (2026-12-11): projects and sessions around the folder agent, like Claude's desktop app.

Rishi: "i want to look like the claude ... separate browser, and chat while processing ... left side those projects,
sessions". The engine (Gemini CLI in a folder, with a browser) is folder_agent.py; this module is what a workspace
shows around it:

- sessions: a conversation of runs in one folder; follow-ups resume the same Gemini session, and a message sent
  while a run works waits in the session's queue and goes next
- projects: the folders in the agent roots, each with its sessions, newest first
- details: outputs, changes, servers and checks of a session
- files, diffs, terminal history and preview paths for the dock, all confined to the session's folder
- live browser frames, read over the Chrome DevTools protocol from the Chrome the run is driving
- the side chat's context and a shareable Markdown report

Plain functions over JSON files under the agent home; app.py adds who may call them.
"""
from __future__ import annotations

import json
import os
import re
import socket
import threading
import time
import uuid
from pathlib import Path

import folder_agent as FA

SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv", "venv", ".next", "dist", "build", ".cache",
             ".playwright-mcp"}
TEXT_LIMIT = 256 * 1024
DIFF_LIMIT = 400 * 1024
LIST_TTL = 1.5                                  # seconds the projects list is reused
_LOCK = threading.RLock()
_LIST_CACHE: dict = {}
_COMPACT: dict[str, tuple[tuple, list[dict], int]] = {}
COMPACT_KEEP = 64                               # finished turns kept compacted in memory
PARAM_LIMIT = 300
OUTPUT_LIMIT = 900


class WorkspaceError(Exception):
    """A request the workspace refuses, with a reason a person can act on."""


# --- sessions ------------------------------------------------------------------------------------------------

def _sessions(home: Path) -> Path:
    d = home / "sessions"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _path(home: Path, sid: str) -> Path:
    if not isinstance(sid, str) or not re.fullmatch(r"[a-f0-9]{12}", sid):
        raise WorkspaceError("No such session.")
    return _sessions(home) / f"{sid}.json"


def load_session(home: Path, sid: str) -> dict:
    data = FA._load(_path(home, sid))
    if data is None:
        raise WorkspaceError("No such session.")
    return data


def save_session(home: Path, session: dict) -> dict:
    with _LOCK:
        session["updated"] = time.time()
        p = _path(home, session["id"])
        tmp = p.with_suffix(f".{uuid.uuid4().hex[:6]}.tmp")
        tmp.write_text(json.dumps(session, indent=1), encoding="utf-8")
        for attempt in range(20):
            try:
                os.replace(tmp, p)
                break
            except PermissionError:
                if attempt == 19:
                    tmp.unlink(missing_ok=True)
                    raise WorkspaceError("Could not save the session (its file is busy). Try again.")
                time.sleep(0.05)
        _LIST_CACHE.clear()
        return session


def new_session(home: Path, folder: Path, first_message: str, settings: dict, user_id=None) -> dict:
    title = re.sub(r"\s+", " ", first_message).strip()
    title = title[:60] + ("…" if len(title) > 60 else "")
    session = {"id": uuid.uuid4().hex[:12], "folder": str(folder), "title": title or "New session",
               "created": time.time(), "updated": time.time(), "pinned": False, "unread": False,
               "gemini_session": str(uuid.uuid4()), "runs": [], "queue": [], "messages": [],
               "settings": {k: settings.get(k) for k in ("model", "browser", "brand")}, "user_id": user_id}
    return save_session(home, session)


def update_session(home: Path, sid: str, **fields) -> dict:
    """Rename, pin, mark read or unread, or change the settings the next turns use (model, browser, identity)."""
    with _LOCK:
        session = load_session(home, sid)
        for key in ("title", "pinned", "unread"):
            if key in fields and fields[key] is not None:
                session[key] = (str(fields[key])[:80].strip() or session[key]) if key == "title" else bool(fields[key])
        settings = fields.get("settings")
        if isinstance(settings, dict):
            merged = dict(session.get("settings") or {})
            if settings.get("model") in FA.MODELS:
                merged["model"] = settings["model"]
            for key in ("browser", "brand"):
                if key in settings:
                    merged[key] = bool(settings[key])
            session["settings"] = merged
        return save_session(home, session)


def delete_session(home: Path, sid: str) -> None:
    """Forget the session (its folder and files stay exactly as they are)."""
    session = load_session(home, sid)
    if any(FA.read_meta(home, rid)["status"] == "running" for rid in session["runs"][-1:]):
        raise WorkspaceError("Stop the running turn before deleting the session.")
    _path(home, sid).unlink(missing_ok=True)
    with _LOCK:
        _STARTS.pop(sid, None)
    _LIST_CACHE.clear()


def current_run(home: Path, session: dict) -> dict | None:
    if not session["runs"]:
        return None
    try:
        meta = FA.read_meta(home, session["runs"][-1])
    except FA.AgentError:
        return None
    return meta if meta["status"] == "running" else None


_STARTS: dict[str, threading.Lock] = {}


def _start_lock(sid: str) -> threading.Lock:
    """One per session: a message and a finishing turn never both start a turn for it."""
    with _LOCK:
        return _STARTS.setdefault(sid, threading.Lock())


def send(home: Path, sid: str, text: str, start) -> dict:
    """A message to the session: starts the next turn now, or waits in the queue while a turn works.
    start(session, text, resume) starts a run and returns its meta."""
    text = (text or "").strip()
    if not text:
        raise WorkspaceError("Write a message first.")
    with _start_lock(sid):
        with _LOCK:
            session = load_session(home, sid)
            session["messages"].append({"text": text[:20000], "at": time.time()})
            session["queue"].append(text[:20000])
            if current_run(home, session) is not None:          # waits behind the turn at work
                save_session(home, session)
                return {"queued": True, "session": session}
            nxt = session["queue"].pop(0)                       # the oldest waiting message goes first
            save_session(home, session)
        try:
            meta = start(session, nxt, bool(session["runs"]))
        except Exception:
            with _LOCK:
                session = load_session(home, sid)
                if nxt != text[:20000]:                         # an older message: it keeps its place, and this one
                    session["queue"].insert(0, nxt)             # (refused with the error) does not run later
                    if text[:20000] in session["queue"]:
                        session["queue"].remove(text[:20000])
                save_session(home, session)
            raise
        with _LOCK:
            session = load_session(home, sid)
            session["runs"].append(meta["id"])
            save_session(home, session)
    return {"queued": bool(session["queue"]), "run": meta, "session": session}


def after_run(home: Path, sid: str, start) -> dict | None:
    """Called when a turn ends: mark the session unread and send the next queued message, if any."""
    with _start_lock(sid):
        with _LOCK:
            session = load_session(home, sid)
            session["unread"] = True
            busy = current_run(home, session) is not None       # a message started a turn just now
            nxt = session["queue"].pop(0) if session["queue"] and not busy else None
            save_session(home, session)
        if nxt is None:
            return None
        try:
            meta = start(session, nxt, True)
        except Exception:
            with _LOCK:                                         # not started: it waits at the front again
                session = load_session(home, sid)
                session["queue"].insert(0, nxt)
                save_session(home, session)
            raise
        with _LOCK:
            session = load_session(home, sid)
            session["runs"].append(meta["id"])
            save_session(home, session)
    return meta


def session_view(home: Path, sid: str) -> dict:
    """The session with each turn: what was asked, and the run's state."""
    session = load_session(home, sid)
    turns = []
    for rid in session["runs"]:
        try:
            meta = FA.read_meta(home, rid)
        except FA.AgentError:
            continue
        turns.append({k: meta.get(k) for k in ("id", "task", "model", "status", "started", "ended", "result",
                                                "changes", "tokens", "undone", "review", "unverified", "attempts")})
    view = {k: session[k] for k in ("id", "folder", "title", "pinned", "unread", "created", "updated", "settings")}
    view.update({"turns": turns, "queue": list(session["queue"]), "project": Path(session["folder"]).name})
    return view


# --- projects ------------------------------------------------------------------------------------------------

def list_projects(home: Path, roots: list[Path]) -> list[dict]:
    """Folders in the roots, each with its sessions newest first; folders with recent sessions come first."""
    key = tuple(str(r) for r in roots)
    hit = _LIST_CACHE.get(key)
    if hit and time.time() - hit[0] < LIST_TTL:
        return hit[1]
    by_folder: dict[str, list[dict]] = {}
    for p in _sessions(home).glob("*.json"):
        s = FA._load(p)
        if not s:
            continue
        status = "idle"
        if s.get("runs"):
            try:
                status = FA.read_meta(home, s["runs"][-1])["status"]
            except FA.AgentError:
                status = "idle"
        by_folder.setdefault(s["folder"].lower(), []).append(
            {"id": s["id"], "title": s["title"], "status": status, "updated": s["updated"], "pinned": s["pinned"],
             "unread": s["unread"], "queued": len(s.get("queue", []))})
    projects = []
    seen = set()
    for root in roots:
        if not root.is_dir():
            continue
        for d in sorted(root.iterdir(), key=lambda p: p.name.lower()):
            if d.is_dir() and not d.name.startswith("."):
                sessions = sorted(by_folder.get(str(d).lower(), []), key=lambda s: -s["updated"])
                projects.append({"name": d.name, "path": str(d), "sessions": sessions,
                                 "updated": max([s["updated"] for s in sessions], default=d.stat().st_mtime)})
                seen.add(str(d).lower())
    for folder, sessions in by_folder.items():          # sessions whose folder sits outside today's roots
        if folder not in seen:
            sessions.sort(key=lambda s: -s["updated"])
            projects.append({"name": Path(folder).name, "path": folder, "sessions": sessions,
                             "updated": max(s["updated"] for s in sessions)})
    projects.sort(key=lambda p: -p["updated"])
    _LIST_CACHE[key] = (time.time(), projects)
    return projects


# --- a turn's record, compacted: what the chat, the details and the terminal show ------------------------------

def _trim(value, limit: int):
    if isinstance(value, str):
        return value if len(value) <= limit else value[:limit - 1] + "…"
    if isinstance(value, dict):
        return {k: _trim(v, limit) for k, v in list(value.items())[:20]}
    if isinstance(value, list):
        return [_trim(v, limit) for v in value[:30]]
    return value


def _compact_one(e: dict) -> dict | None:
    kind = e.get("type")
    if kind == "tool_use":
        return {"type": kind, "tool_name": e.get("tool_name"), "tool_id": e.get("tool_id"),
                "parameters": _trim(e.get("parameters") or {}, PARAM_LIMIT), "timestamp": e.get("timestamp")}
    if kind == "tool_result":
        err = e.get("error")
        return {"type": kind, "tool_id": e.get("tool_id"), "status": e.get("status"),
                "output": _trim(str(e.get("output") or ""), OUTPUT_LIMIT),
                "error": _trim(err, OUTPUT_LIMIT) if err else None}
    if kind == "message":
        if e.get("role") != "assistant":
            return None
        return {"type": kind, "role": "assistant", "content": e.get("content") or ""}
    if kind in ("note", "warning", "error", "result", "end", "retry"):
        return _trim(e, OUTPUT_LIMIT * 2)
    return None


def compact_events(home: Path, rid: str) -> tuple[list[dict], int]:
    """The turn's events without the bulk (long outputs, user echoes, init), and the byte offset they reach.
    Consecutive assistant messages are joined. Cached until the log grows, so a finished turn is read once."""
    log = FA._runs(home) / f"{rid}.jsonl"
    FA._meta_path(home, rid)                                    # raises for a bad id
    try:
        st = log.stat()
    except OSError:
        return [], 0
    key = (st.st_size, st.st_mtime_ns)
    hit = _COMPACT.get(rid)
    if hit and hit[0] == key:
        return hit[1], hit[2]
    events, offset = FA.read_events(home, rid, 0, limit_bytes=FA.LOG_LIMIT)
    out: list[dict] = []
    for e in events:
        c = _compact_one(e)
        if c is None:
            continue
        if c["type"] == "message" and out and out[-1]["type"] == "message":
            out[-1] = {**out[-1], "content": out[-1]["content"] + c["content"]}
        else:
            out.append(c)
    if len(_COMPACT) >= COMPACT_KEEP:
        _COMPACT.pop(next(iter(_COMPACT)), None)
    _COMPACT[rid] = (key, out, offset)
    return out, offset


def turn(home: Path, sid: str, rid: str) -> dict:
    session = load_session(home, sid)
    if rid not in session["runs"]:
        raise WorkspaceError("No such turn in this session.")
    events, offset = compact_events(home, rid)
    return {"events": events, "offset": offset}


# --- details: outputs, changes, servers, checks ----------------------------------------------------------------

PORT = re.compile(r"(?:http\.server|--port[ =]|-p |PORT=|listen\(|localhost:|127\.0\.0\.1:)\s*(\d{4,5})")


def _events(home: Path, rid: str) -> list[dict]:
    try:
        return compact_events(home, rid)[0]
    except FA.AgentError:
        return []


def _listening(port: int) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.2):
            return True
    except OSError:
        return False


def details(home: Path, sid: str) -> dict:
    session = load_session(home, sid)
    folder = Path(session["folder"])
    runs = []
    for rid in session["runs"]:
        try:
            runs.append(FA.read_meta(home, rid))
        except FA.AgentError:
            continue
    first = runs[0]["before"] if runs else None
    outputs, stat = [], ""
    if first:
        try:
            outputs = [f for f in FA.changed_files(home, folder, first) if not f.startswith("brand/")][:40]
            stat = FA.changes(home, folder, first).splitlines()[-1:] or [""]
            stat = stat[0].strip()
        except FA.AgentError:
            pass
    servers, tools = {}, set()
    for meta in runs[-6:]:
        for e in _events(home, meta["id"]):
            if e.get("type") != "tool_use":
                continue
            name = str(e.get("tool_name") or "")
            tools.add("Browser" if "browser" in name else "Terminal" if name == "run_shell_command" else "Files")
            cmd = str((e.get("parameters") or {}).get("command") or "")
            m = PORT.search(cmd) if name == "run_shell_command" else None
            if m:
                servers[int(m.group(1))] = cmd[:120]
    last = runs[-1] if runs else {}
    checks = []
    if last.get("status") == "done":
        checks.append({"ok": not last.get("unverified"), "text": "Checked in the browser" if not last.get("unverified")
                       else "Claimed checks the browser never made"})
    for item in last.get("review") or []:
        checks.append({"ok": False, "text": item})
    return {"where": f"This computer · {folder.name}", "folder": str(folder),
            "tokens": sum(int(m.get("tokens") or 0) for m in runs), "turns": len(runs),
            "tools": sorted(tools), "outputs": outputs, "changes": stat,
            "servers": [{"port": p, "command": c, "live": _listening(p)} for p, c in sorted(servers.items())],
            "checks": checks, "can_undo": bool(last) and last.get("status") != "running" and not last.get("undone"),
            "last_run": last.get("id")}


# --- files, diffs, terminal, preview ------------------------------------------------------------------------

def safe_path(folder: Path, rel: str) -> Path:
    """A path inside the folder, or WorkspaceError. Links that lead out of it are refused."""
    rel = (rel or "").replace("\\", "/").strip("/")
    if rel.startswith("..") or "/../" in f"/{rel}/" or ":" in rel or "\0" in rel:
        raise WorkspaceError("That path is outside the project.")
    target = (folder / rel).resolve()
    if target != folder.resolve() and not target.is_relative_to(folder.resolve()):
        raise WorkspaceError("That path is outside the project.")
    return target


def list_files(folder: Path, rel: str = "") -> list[dict]:
    target = safe_path(folder, rel)
    if not target.is_dir():
        raise WorkspaceError("Not a folder.")
    entries = []
    for p in sorted(target.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))[:500]:
        if p.name in SKIP_DIRS or p.is_symlink():
            continue
        try:
            entries.append({"name": p.name, "path": p.relative_to(folder.resolve()).as_posix(), "dir": p.is_dir(),
                            "size": None if p.is_dir() else p.stat().st_size})
        except (OSError, ValueError):
            continue
    return entries


def read_file(folder: Path, rel: str) -> dict:
    target = safe_path(folder, rel)
    if not target.is_file():
        raise WorkspaceError("No such file.")
    size = target.stat().st_size
    with target.open("rb") as fh:
        data = fh.read(TEXT_LIMIT)
    if b"\0" in data[:4096]:
        return {"path": rel, "size": size, "binary": True, "text": ""}
    return {"path": rel, "size": size, "binary": False, "truncated": size > TEXT_LIMIT,
            "text": data.decode("utf-8", errors="replace")}


def diff(home: Path, sid: str, rid: str | None = None) -> str:
    """The changes of one turn (rid) or of the whole session, as a unified diff."""
    session = load_session(home, sid)
    runs = session["runs"]
    if not runs:
        return ""
    if rid and rid not in runs:
        raise WorkspaceError("That turn is not part of this session.")
    since = FA.read_meta(home, rid or runs[0])["before"]
    folder = Path(session["folder"])
    gitdir = FA._shadow(home, folder)
    FA._git(gitdir, folder, "add", "-A")
    patch = FA._git(gitdir, folder, "diff", "--cached", "--no-color", since, "--", ".", ":(exclude)brand")
    return patch[:DIFF_LIMIT] + ("\n[the diff was cut here]" if len(patch) > DIFF_LIMIT else "")


def terminal(home: Path, sid: str, limit: int = 60) -> list[dict]:
    """The shell commands the agent ran in this session, with their output."""
    session = load_session(home, sid)
    shells = []
    for rid in session["runs"][-5:]:
        pending = {}
        for e in _events(home, rid):
            if e.get("type") == "tool_use" and e.get("tool_name") == "run_shell_command":
                p = e.get("parameters") or {}
                item = {"command": str(p.get("command") or ""), "about": str(p.get("description") or ""),
                        "background": bool(p.get("is_background")), "output": "", "ok": None, "at": e.get("timestamp")}
                pending[e.get("tool_id")] = item
                shells.append(item)
            elif e.get("type") == "tool_result" and e.get("tool_id") in pending:
                item = pending.pop(e["tool_id"])
                item["ok"] = e.get("status") == "success"
                err = e.get("error")
                item["output"] = str(e.get("output") or (err.get("message") if isinstance(err, dict) else err) or "")[:4000]
    return shells[-limit:]


# --- side chat and sharing -------------------------------------------------------------------------------------

def aside_prompt(home: Path, sid: str, question: str) -> str:
    """What the side chat knows: the session so far. Its answers never go back into the session."""
    view = session_view(home, sid)
    lines = [f"Project folder: {view['project']}", f"Session: {view['title']}"]
    for t in view["turns"][-4:]:
        lines.append(f"\nAsked: {t['task'][:1500]}\nStatus: {t['status']}\nReport: {(t['result'] or '')[:2500]}")
    return ("You answer a side question about a coding session that another agent is running. Answer briefly and "
            "plainly from the session below; if the answer is not there, say so. Do not invent facts.\n\n"
            + "\n".join(lines) + f"\n\nSide question: {question.strip()[:2000]}")


def report_markdown(home: Path, sid: str) -> str:
    view = session_view(home, sid)
    out = [f"# {view['title']}", "", f"Project: `{view['project']}`", ""]
    for i, t in enumerate(view["turns"], 1):
        out += [f"## Turn {i}: {t['status']}", "", f"> {t['task'][:2000]}", "", (t["result"] or "").strip(), ""]
        if t.get("changes"):
            out += ["```", t["changes"].strip(), "```", ""]
    return "\n".join(out)
