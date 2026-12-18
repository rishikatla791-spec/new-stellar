"""Vormir's service connectors: the apps Helios can reach through their own API.

This is the "API bridge" tier of desktop automation. When a service is connected, Helios calls its API
directly (instant, exact) instead of clicking through the app (UI Automation) or reading the screen (vision).

Nine connectors, in this order: GitHub, Google, Vercel, Docker, WhatsApp, Spotify, Notion, npm, System.

How each one connects:
  github    the existing GitHub App sign-in (app.py, github_api.py)
  google    OAuth with PKCE, using the user's own Google Cloud OAuth client (free)
  spotify   OAuth with PKCE, using the user's own Spotify app's Client ID (free, no secret needed)
  notion    an internal integration token the user pastes once (free)
  vercel    an access token the user pastes once (free)
  docker    the local Docker Engine: connected while Docker is running (no sign-in)
  whatsapp  WhatsApp Desktop on this PC (deep links + UI Automation); WhatsApp Web's QR opens in the browser pane
  npm       the public registry: always connected
  system    this PC through PowerShell/WMI: always connected in the desktop app

Tokens never leave this machine's data folder: each is encrypted with the app's Fernet key and stored as
<data>/connectors/<user id>/<service>.json. The user's own OAuth client details sit beside them as <service>.app.json.
Nothing here calls a paid API.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess
import threading
import time
import urllib.parse
from dataclasses import dataclass, field
from pathlib import Path

import requests

HTTP_TIMEOUT = 10
STATE_MAX_AGE = 15 * 60
LOCAL_CACHE_S = 30
START_APPS_CACHE_S = 300
MAX_TOKEN_LEN = 400
MAX_CLIENT_LEN = 300


@dataclass(frozen=True)
class Connector:
    id: str
    name: str
    auth: str            # app | oauth | token | local | none
    unlocks: str
    desktop_only: bool = False
    help_url: str = ""
    token_hint: str = ""


CATALOG: tuple[Connector, ...] = (
    Connector("github", "GitHub", "app", "Repos, pull requests, issues, code search, Actions"),
    Connector("google", "Google", "oauth", "Gmail, Calendar and Drive with one sign-in",
              help_url="https://console.cloud.google.com/apis/credentials"),
    Connector("vercel", "Vercel", "token", "Deploys, preview URLs, logs, domains",
              help_url="https://vercel.com/account/tokens", token_hint="Vercel access token"),
    Connector("docker", "Docker", "local", "Containers, logs, start and stop, images", desktop_only=True),
    Connector("whatsapp", "WhatsApp", "local", "Open chats and send messages through WhatsApp on this PC",
              desktop_only=True),
    Connector("spotify", "Spotify", "oauth", "Play, pause, search, queue, playlists",
              help_url="https://developer.spotify.com/dashboard"),
    Connector("notion", "Notion", "token", "Notes, databases, wikis, tasks",
              help_url="https://www.notion.so/my-integrations", token_hint="Notion internal integration secret"),
    Connector("npm", "npm", "none", "Package search, versions, dependency checks"),
    Connector("system", "System", "none", "Wi-Fi, Bluetooth, volume, battery, display, processes",
                desktop_only=True),
)
BY_ID = {c.id: c for c in CATALOG}


class ConnectorError(Exception):
    """A message the user can read."""


# --------------------------------------------------------------------------- OAuth providers
@dataclass(frozen=True)
class OAuthProvider:
    authorize: str
    token: str
    scopes: str
    extra: dict = field(default_factory=dict)
    needs_secret: bool = False


OAUTH = {
    "spotify": OAuthProvider(
        "https://accounts.spotify.com/authorize", "https://accounts.spotify.com/api/token",
        "user-read-playback-state user-modify-playback-state user-read-currently-playing "
        "playlist-read-private user-library-read"),
    "google": OAuthProvider(
        "https://accounts.google.com/o/oauth2/v2/auth", "https://oauth2.googleapis.com/token",
        "openid email https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar "
        "https://www.googleapis.com/auth/drive.readonly",
        extra={"access_type": "offline", "prompt": "consent"}, needs_secret=True),
}

TOKEN_CHECK = {
    "notion": ("https://api.notion.com/v1/users/me", {"Notion-Version": "2022-06-28"}),
    "vercel": ("https://api.vercel.com/v2/user", {}),
}


def pkce_pair() -> tuple[str, str]:
    """A PKCE verifier and its S256 challenge (RFC 7636)."""
    verifier = secrets.token_urlsafe(64)[:96]
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
    return verifier, challenge


# --------------------------------------------------------------------------- storage
class Store:
    """Encrypted per-user files: <root>/<user id>/<name>.json."""

    def __init__(self, root: Path, fernet):
        self.root = Path(root)
        self.fernet = fernet

    def _path(self, user_id: int, name: str) -> Path:
        if not re.fullmatch(r"[a-z]+(\.app)?", name):
            raise ValueError("bad connector file name")
        return self.root / str(int(user_id)) / f"{name}.json"

    def save(self, user_id: int, name: str, data: dict) -> None:
        path = self._path(user_id, name)
        path.parent.mkdir(parents=True, exist_ok=True)
        blob = self.fernet.encrypt(json.dumps(data).encode("utf-8"))
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(blob)
        os.replace(tmp, path)

    def load(self, user_id: int, name: str) -> dict | None:
        path = self._path(user_id, name)
        try:
            blob = path.read_bytes()
        except OSError:
            return None
        try:
            return json.loads(self.fernet.decrypt(blob).decode("utf-8"))
        except Exception:  # a file from another key, or damaged: treat as not connected
            return None

    def delete(self, user_id: int, name: str) -> bool:
        path = self._path(user_id, name)
        try:
            path.unlink()
            return True
        except FileNotFoundError:
            return False


# --------------------------------------------------------------------------- OAuth sign-in
class PendingStates:
    """OAuth `state` values waiting for their callback. The callback opens in the browser pane, which has no
    Vormir sign-in cookie, so the state itself says whose sign-in it is."""

    def __init__(self, max_age: int = STATE_MAX_AGE):
        self.max_age = max_age
        self._items: dict[str, dict] = {}
        self._lock = threading.Lock()

    def add(self, **info) -> str:
        state = secrets.token_urlsafe(24)
        now = time.time()
        with self._lock:
            self._items = {k: v for k, v in self._items.items() if now - v["at"] < self.max_age}
            self._items[state] = {**info, "at": now}
        return state

    def take(self, state: str) -> dict | None:
        with self._lock:
            info = self._items.pop(state or "", None)
        if not info or time.time() - info["at"] > self.max_age:
            return None
        return info


def authorize_url(service: str, client_id: str, redirect: str, state: str, challenge: str) -> str:
    p = OAUTH[service]
    query = {"client_id": client_id, "response_type": "code", "redirect_uri": redirect, "scope": p.scopes,
             "state": state, "code_challenge_method": "S256", "code_challenge": challenge, **p.extra}
    return f"{p.authorize}?{urllib.parse.urlencode(query)}"


def _token_request(service: str, fields: dict, app_cfg: dict) -> dict:
    p = OAUTH[service]
    data = {**fields, "client_id": app_cfg["client_id"]}
    if app_cfg.get("client_secret"):
        data["client_secret"] = app_cfg["client_secret"]
    try:
        r = requests.post(p.token, data=data, timeout=HTTP_TIMEOUT,
                          headers={"Content-Type": "application/x-www-form-urlencoded"})
    except requests.RequestException as exc:
        raise ConnectorError(f"Couldn't reach {BY_ID[service].name}: {exc.__class__.__name__}") from exc
    try:
        body = r.json()
    except ValueError:
        body = {}
    if r.status_code != 200 or "access_token" not in body:
        reason = body.get("error_description") or body.get("error") or f"HTTP {r.status_code}"
        raise ConnectorError(f"{BY_ID[service].name} refused the sign-in: {str(reason)[:160]}")
    return {"access": body["access_token"], "refresh": body.get("refresh_token"),
            "expires_at": time.time() + int(body.get("expires_in") or 3600) - 60, "scope": body.get("scope", "")}


def exchange_code(service: str, code: str, verifier: str, redirect: str, app_cfg: dict) -> dict:
    return _token_request(service, {"grant_type": "authorization_code", "code": code, "redirect_uri": redirect,
                                    "code_verifier": verifier}, app_cfg)


def access_token(store: Store, user_id: int, service: str) -> str:
    """A live access token for a connected service, refreshed when it has expired."""
    tok = store.load(user_id, service)
    if not tok:
        raise ConnectorError(f"{BY_ID[service].name} isn't connected. Connect it from the plug icon in the title bar.")
    if service not in OAUTH or time.time() < float(tok.get("expires_at") or 0):
        return tok["access"]
    app_cfg = store.load(user_id, f"{service}.app")
    if not tok.get("refresh") or not app_cfg:
        raise ConnectorError(f"{BY_ID[service].name}'s sign-in expired. Connect it again.")
    fresh = _token_request(service, {"grant_type": "refresh_token", "refresh_token": tok["refresh"]}, app_cfg)
    fresh["refresh"] = fresh.get("refresh") or tok["refresh"]
    store.save(user_id, service, {**tok, **fresh})
    return fresh["access"]


def check_token(service: str, token: str) -> str:
    """Verify a pasted token against the service and return the account name it belongs to."""
    url, extra = TOKEN_CHECK[service]
    try:
        r = requests.get(url, timeout=HTTP_TIMEOUT, headers={"Authorization": f"Bearer {token}", **extra})
    except requests.RequestException as exc:
        raise ConnectorError(f"Couldn't reach {BY_ID[service].name}: {exc.__class__.__name__}") from exc
    if r.status_code in (401, 403):
        raise ConnectorError(f"{BY_ID[service].name} didn't accept that token.")
    if r.status_code != 200:
        raise ConnectorError(f"{BY_ID[service].name} answered HTTP {r.status_code}.")
    body = r.json() if r.content else {}
    if service == "vercel":
        user = body.get("user") or {}
        return str(user.get("username") or user.get("email") or "Vercel account")
    return str(body.get("name") or (body.get("bot") or {}).get("workspace_name") or "Notion workspace")


def clean_secret(value, limit: int) -> str:
    text = str(value or "").strip()
    if not text or len(text) > limit or re.search(r"\s", text):
        raise ConnectorError("That doesn't look right: paste it exactly, with no spaces.")
    return text


# --------------------------------------------------------------------------- this PC
class LocalProbe:
    """What this PC has: Docker running, WhatsApp/Spotify installed. Cached, since each check spawns a process."""

    def __init__(self, run=subprocess.run, which=shutil.which):
        self._run = run
        self._which = which
        self._cache: dict[str, tuple[float, object]] = {}
        self._lock = threading.Lock()

    def _cached(self, key: str, ttl: float, fn):
        with self._lock:
            hit = self._cache.get(key)
            if hit and time.time() - hit[0] < ttl:
                return hit[1]
        value = fn()
        with self._lock:
            self._cache[key] = (time.time(), value)
        return value

    def forget(self) -> None:
        with self._lock:
            self._cache.clear()

    def docker(self) -> str:
        """'running', 'stopped' (CLI present, engine down) or 'missing'."""
        def probe():
            exe = self._which("docker")
            if not exe:
                return "missing"
            try:
                r = self._run([exe, "info", "--format", "{{.ServerVersion}}"], capture_output=True, text=True,
                              timeout=6, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            except (OSError, subprocess.SubprocessError):
                return "stopped"
            return "running" if r.returncode == 0 and r.stdout.strip() else "stopped"
        return self._cached("docker", LOCAL_CACHE_S, probe)

    def start_apps(self) -> list[str]:
        """Names of the apps in the Start menu (Windows only)."""
        def probe():
            if os.name != "nt":
                return []
            try:
                r = self._run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                               "Get-StartApps | ForEach-Object { $_.Name }"], capture_output=True, text=True,
                              timeout=12, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            except (OSError, subprocess.SubprocessError):
                return []
            return [line.strip() for line in (r.stdout or "").splitlines() if line.strip()]
        return self._cached("start_apps", START_APPS_CACHE_S, probe)

    def has_app(self, name: str) -> bool:
        want = name.lower()
        return any(a.lower() == want or a.lower().startswith(want + " ") for a in self.start_apps())


# --------------------------------------------------------------------------- status
def status(store: Store, probe: LocalProbe, user_id: int, *, desktop: bool, github: dict) -> list[dict]:
    """Every connector, in catalog order, with what the panel shows for it."""
    out = []
    for c in CATALOG:
        item = {"id": c.id, "name": c.name, "icon": f"connectors/{c.id}.svg", "auth": c.auth,
                "unlocks": c.unlocks, "help_url": c.help_url, "token_hint": c.token_hint,
                "connected": False, "detail": "", "available": desktop or not c.desktop_only}
        if not item["available"]:
            item["detail"] = "In the Vormir desktop app"
        elif c.id == "github":
            item["connected"] = bool(github.get("connected"))
            item["detail"] = (f"@{github['login']}" if item["connected"] and github.get("login")
                              else "Waiting on the GitHub App keys" if not github.get("configured")
                              else "Sign in again" if github.get("needs_reconnect") else "")
        elif c.auth in ("oauth", "token"):
            tok = store.load(user_id, c.id)
            item["connected"] = bool(tok)
            item["detail"] = (tok or {}).get("account", "") if tok else ""
            if c.auth == "oauth":
                item["has_app"] = bool(store.load(user_id, f"{c.id}.app"))
        elif c.id == "docker":
            state = probe.docker()
            item["connected"] = state == "running"
            item["detail"] = {"running": "Docker Engine running", "stopped": "Start Docker Desktop",
                              "missing": "Docker isn't installed"}[state]
        elif c.id == "whatsapp":
            item["connected"] = probe.has_app("WhatsApp")
            item["detail"] = "WhatsApp Desktop" if item["connected"] else "Link WhatsApp Web with its QR code"
        elif c.auth == "none":
            item["connected"] = True
            item["detail"] = "Public registry" if c.id == "npm" else "This PC"
        if c.id == "spotify" and not item["connected"] and desktop and probe.has_app("Spotify"):
            item["detail"] = "Spotify app found; connect for instant control"
        out.append(item)
    return out
