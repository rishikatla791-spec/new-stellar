"""Vormir's local server for the desktop app (desktop/main.js starts it).

The desktop app runs Vormir and Helios on this PC, for the one person who uses
it: an in-process Redis stand-in (fakeredis) instead of a Redis server, its own
database and folders under VORMIR_DATA_DIR, and one local owner account.

The window signs in through /desktop/enter with a token made fresh for each
launch and passed only to the app (DESKTOP_TOKEN). The server listens on
127.0.0.1 only.

Environment:
  VORMIR_DATA_DIR  where the database, uploads and workspaces live (required)
  PORT             the port to listen on (required)
  DESKTOP_TOKEN    the per-launch sign-in token (required)
  VORMIR_DB        database file name inside the data folder (default vormir.db)
  VORMIR_OWNER     the local owner's username (default you@vormir.local)
  VORMIR_MCP_URL   the desktop app's connector server, for Helios (optional)
  VORMIR_MCP_TOKEN its bearer token (optional)
"""
from __future__ import annotations

import hmac
import os
import secrets
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.chdir(ROOT)
# This server and its one user are the same person on their own PC: chats may
# work in folders of theirs (app.desktop_folder). Never set on a shared server.
os.environ["VORMIR_DESKTOP"] = "1"

import fakeredis  # noqa: E402
import redis  # noqa: E402

# One shared fake server, so every client in this process (the turn worker,
# the stream reader, the claims) sees the same data.
_REDIS = fakeredis.FakeServer()


def _fake_from_url(url, **kw):
    return fakeredis.FakeStrictRedis(server=_REDIS, decode_responses=kw.get("decode_responses", False))


redis.from_url = _fake_from_url
redis.Redis.from_url = staticmethod(_fake_from_url)

import threading  # noqa: E402

import app as A  # noqa: E402
import service_connectors as SC  # noqa: E402
import service_tools  # noqa: E402
from flask import abort, jsonify, redirect, request  # noqa: E402


# fakeredis runs Lua only with the lupa package, which this app does not need:
# app.py's few scripts are small, and in this one process a lock makes their
# Python versions just as atomic. Without them a finished turn kept its claim
# on the chat, and the page replayed the turn's stream again and again.
_SCRIPT_LOCK = threading.Lock()


def _claim_beat(r, keys, args):
    value = r.get(keys[0])
    if value is None or _s(value) == str(args[0]):
        r.set(keys[0], args[0], ex=int(args[1]))
        return 1
    return 0


def _claim_release(r, keys, args):
    return r.delete(keys[0]) if _s(r.get(keys[0])) == str(args[0]) else 0


def _release_if_quiet(r, keys, args):
    if _s(r.get(keys[0])) != str(args[0]):
        return -1
    if r.llen(keys[1]) > 0:
        return 0
    r.delete(keys[0])
    return 1


def _push_if_claimed(r, keys, args):
    if not r.get(keys[0]):
        return 0
    r.rpush(keys[1], args[0])
    r.expire(keys[1], int(args[1]))
    return 1


def _slot_take(r, keys, args):
    r.zremrangebyscore(keys[0], "-inf", args[0])
    if r.zscore(keys[0], args[3]) is None and r.zcard(keys[0]) >= int(args[1]):
        return 0
    r.zadd(keys[0], {args[3]: float(args[2])})
    r.expire(keys[0], int(args[4]))
    return 1


def _s(value):
    return value.decode() if isinstance(value, bytes) else value


_PY_SCRIPTS = {
    A._LUA_CLAIM_BEAT: _claim_beat,
    A._LUA_CLAIM_RELEASE: _claim_release,
    A._LUA_RELEASE_IF_QUIET: _release_if_quiet,
    A._LUA_PUSH_IF_CLAIMED: _push_if_claimed,
    A._LUA_SLOT_TAKE: _slot_take,
}


def _script(redis_url, source):
    fn = _PY_SCRIPTS.get(source)
    if fn is None:
        raise RuntimeError("serve.py has no Python version of this Redis script")
    client = A._redis_client(redis_url)

    def run(keys=(), args=(), client_override=None):
        with _SCRIPT_LOCK:
            return fn(client_override or client, list(keys), list(args))
    return run


A._script = _script


def _required(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        sys.exit(f"serve.py: {name} is not set")
    return value


def _secret_key(data: Path) -> str:
    """A key kept with the data, so sign-ins survive a restart."""
    path = data / "secret.key"
    if not path.exists():
        path.write_text(secrets.token_hex(32), encoding="utf-8")
    return path.read_text(encoding="utf-8").strip()


def _ensure_owner(username: str) -> None:
    """The one local account: approved, an admin, answered by Helios."""
    from werkzeug.security import generate_password_hash

    db = A.get_db()
    row = db.execute("SELECT id FROM users WHERE username = ?", (username,)).fetchone()
    if row:
        db.execute("UPDATE users SET is_approved = 1, is_admin = 1 WHERE id = ?", (row["id"],))
    else:
        # Nobody signs in with this password: the window enters with the launch token.
        db.execute(
            "INSERT INTO users(username, password_hash, is_approved, is_admin, email_verified,"
            " preferred_provider) VALUES(?, ?, 1, 1, 1, 'agy')",
            (username, generate_password_hash(secrets.token_urlsafe(32))))
    db.commit()


def build_app():
    data = Path(_required("VORMIR_DATA_DIR"))
    data.mkdir(parents=True, exist_ok=True)
    token = _required("DESKTOP_TOKEN")
    # Helios's process gets this one's environment: the window's way in is not for it.
    os.environ.pop("DESKTOP_TOKEN", None)
    owner = os.environ.get("VORMIR_OWNER", "you@vormir.local").strip() or "you@vormir.local"

    flask_app = A.create_app({
        "SECRET_KEY": _secret_key(data),
        "DATABASE": str(data / os.environ.get("VORMIR_DB", "vormir.db")),
        "REDIS_URL": "redis://localhost:6379/0",   # not dialled: from_url is the fake above
        "OUTPUTS_DIR": str(data / "out"),
        "DEPLOYMENTS_DIR": str(data / "deploy"),
        "SANDBOX_DIR": str(data / "sandbox"),
        "UPLOADS_DIR": str(data / "uploads"),
        "AGY_WORKSPACES_DIR": str(data / "helios"),
        "BACKGROUND_THREADS": True,
    })
    with flask_app.app_context():
        _ensure_owner(owner)

    @flask_app.get("/desktop/enter")
    def desktop_enter():
        """The window's way in: the launch token, compared in constant time."""
        given = request.args.get("token", "")
        if not given or not hmac.compare_digest(given, token):
            abort(403)
        user = A.get_db().execute("SELECT * FROM users WHERE username = ?", (owner,)).fetchone()
        A._start_session(user)
        return redirect("/")

    @flask_app.post("/desktop/service")
    def desktop_service():
        """A service tool call from the app's connector server (desktop/main.js), with the launch token."""
        given = request.headers.get("Authorization", "").encode()
        if not hmac.compare_digest(given, f"Bearer {token}".encode()):
            abort(403)
        body = request.get_json(silent=True)
        body = body if isinstance(body, dict) else {}
        args = body.get("args")
        user = A.get_db().execute("SELECT id FROM users WHERE username = ?", (owner,)).fetchone()
        try:
            text = service_tools.run(str(body.get("service") or ""), args if isinstance(args, dict) else {},
                                     lambda name: SC.access_token(A._sc_store(), user["id"], name))
        except SC.ConnectorError as exc:
            return jsonify(error=str(exc)), 400
        return jsonify(text=text)

    # The app runs from the project folder: a changed template shows on the next page load.
    flask_app.config["TEMPLATES_AUTO_RELOAD"] = True
    flask_app.jinja_env.auto_reload = True
    return flask_app


if __name__ == "__main__":
    port = int(_required("PORT"))
    build_app().run(host="127.0.0.1", port=port, threaded=True, use_reloader=False)
