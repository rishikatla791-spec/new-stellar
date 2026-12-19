"""What Helios can do in a connected service, through the service's own API.

The desktop app's connector server passes a tool call here (desktop/serve.py, /desktop/service), so the
sign-in tokens in service_connectors.Store never leave this process: only the answer, as text, does.

  spotify   the Web API with the user's own connection: play, pause, search, queue, volume...
            (Spotify itself allows playback control only on Premium accounts)
  npm       the public registry, no account

Nothing here costs money or needs a key of ours.
"""
from __future__ import annotations

import re
import time
import urllib.parse
from collections.abc import Callable

import requests

from service_connectors import ConnectorError

HTTP_TIMEOUT = 10
RESULTS = 5
MAX_QUERY = 200
DEVICE_SETTLE_S = 0.5
SPOTIFY = "https://api.spotify.com/v1"
SPOTIFY_URI = re.compile(r"^spotify:(track|album|artist|playlist|episode|show):[A-Za-z0-9]{10,40}$")
SPOTIFY_KINDS = ("track", "album", "artist", "playlist")
NPM_NAME = re.compile(r"^(@[a-z0-9~][a-z0-9._~-]*/)?[a-z0-9~][a-z0-9._~-]*$", re.I)
CONTROLS = {"pause": ("PUT", "/me/player/pause", "Paused."),
            "next": ("POST", "/me/player/next", "Skipped to the next one."),
            "previous": ("POST", "/me/player/previous", "Went back one.")}


def _request(name: str, method: str, url: str, **kwargs) -> requests.Response:
    try:
        return requests.request(method, url, timeout=HTTP_TIMEOUT, allow_redirects=False, **kwargs)
    except requests.RequestException as exc:
        raise ConnectorError(f"Couldn't reach {name}: {exc.__class__.__name__}") from exc


def _json(r: requests.Response) -> dict:
    try:
        body = r.json() if r.content else {}
    except ValueError:
        return {}
    return body if isinstance(body, dict) else {}


def _query(args: dict) -> str:
    query = str(args.get("query") or "").strip()[:MAX_QUERY]
    if not query:
        raise ConnectorError("Give query: what to look for.")
    return query


class Spotify:
    """One user's Spotify, for one tool call."""

    def __init__(self, token: str, sleep: Callable[[float], None] = time.sleep):
        self._headers = {"Authorization": f"Bearer {token}"}
        self._sleep = sleep

    def _api(self, method: str, path: str, params: dict | None = None, body: dict | None = None) -> dict:
        r = _request("Spotify", method, SPOTIFY + path, headers=self._headers, params=params, json=body)
        if r.status_code < 300:
            return _json(r)
        error = _json(r).get("error")
        error = error if isinstance(error, dict) else {}
        if r.status_code == 401:
            raise ConnectorError("Spotify's sign-in expired. Ask the user to connect Spotify again from the plug icon.")
        if error.get("reason") == "PREMIUM_REQUIRED":
            raise ConnectorError("Spotify only lets apps control playback on Premium accounts. "
                                 "Use desktop_media instead: it controls the Spotify app directly.")
        if error.get("reason") == "NO_ACTIVE_DEVICE" or (r.status_code == 404 and path.startswith("/me/player")):
            raise NoDevice("Spotify isn't open on any device. Open it with desktop_open_app (Spotify), then try again.")
        if r.status_code == 429:
            raise ConnectorError(f"Spotify asked to slow down. Try again in {r.headers.get('Retry-After', 'a few')} seconds.")
        raise ConnectorError(f"Spotify refused: {str(error.get('message') or f'HTTP {r.status_code}')[:200]}")

    def _control(self, method: str, path: str, params: dict | None = None, body: dict | None = None) -> None:
        """A playback command; with Spotify open but idle, wakes that device and tries once more."""
        try:
            self._api(method, path, params, body)
            return
        except NoDevice:
            devices = [d for d in self._api("GET", "/me/player/devices").get("devices") or []
                       if d.get("id") and not d.get("is_restricted")]
            if not devices:
                raise
        # This PC first, rather than a phone or a speaker in another room.
        device = min(devices, key=lambda d: (not d.get("is_active"), d.get("type") != "Computer"))
        self._api("PUT", "/me/player", body={"device_ids": [device["id"]], "play": False})
        self._sleep(DEVICE_SETTLE_S)
        self._api(method, path, {**(params or {}), "device_id": device["id"]}, body)

    def find(self, query: str, kind: str) -> list[dict]:
        found = self._api("GET", "/search", {"q": query, "type": kind, "limit": RESULTS})
        return [i for i in (found.get(f"{kind}s") or {}).get("items") or [] if i and i.get("uri")]

    def _wanted(self, args: dict) -> tuple[str, str]:
        """The (uri, name) the call means: the one given, or the best match for its query."""
        uri = str(args.get("uri") or "").strip()
        if uri:
            if not SPOTIFY_URI.match(uri):
                raise ConnectorError("uri must be a spotify: address, like the ones search returns.")
            return uri, uri
        query, kind = _query(args), _kind(args)
        items = self.find(query, kind)
        if not items:
            raise ConnectorError(f'Spotify has no {kind} for "{query}".')
        return items[0]["uri"], describe(items[0])

    def run(self, action: str, args: dict) -> str:
        handler = {"now": self.now, "search": self.search, "play": self.play, "queue": self.queue,
                   "volume": self.volume, "devices": self.devices, "playlists": self.playlists}.get(action)
        if handler:
            return handler(args)
        if action not in CONTROLS:
            raise ConnectorError("action is now, search, play, queue, pause, next, previous, volume, devices or playlists.")
        method, path, done = CONTROLS[action]
        self._control(method, path)
        return done

    def now(self, _args: dict) -> str:
        state = self._api("GET", "/me/player")
        item = state.get("item")
        if not item:
            return "Nothing is playing on Spotify."
        device = state.get("device") or {}
        return (f"{'Playing' if state.get('is_playing') else 'Paused'}: {describe(item)} "
                f"on {device.get('name', 'a device')} at {device.get('volume_percent', '?')}% volume.")

    def search(self, args: dict) -> str:
        items = self.find(_query(args), _kind(args))
        return "\n".join(f"{describe(i)} [{i['uri']}]" for i in items) or "Nothing found."

    def play(self, args: dict) -> str:
        if not args.get("uri") and not args.get("query"):
            self._control("PUT", "/me/player/play")
            return "Playing."
        uri, name = self._wanted(args)
        single = uri.split(":")[1] in ("track", "episode")
        self._control("PUT", "/me/player/play", body={"uris": [uri]} if single else {"context_uri": uri})
        return f"Playing {name}."

    def queue(self, args: dict) -> str:
        uri, name = self._wanted({**args, "kind": "track"})
        if uri.split(":")[1] not in ("track", "episode"):
            raise ConnectorError("Only songs and episodes can be queued.")
        self._control("POST", "/me/player/queue", {"uri": uri})
        return f"Queued {name}."

    def volume(self, args: dict) -> str:
        try:
            level = max(0, min(100, int(float(args.get("value")))))
        except (TypeError, ValueError, OverflowError) as exc:
            raise ConnectorError("Give value: a volume from 0 to 100.") from exc
        self._control("PUT", "/me/player/volume", {"volume_percent": level})
        return f"Spotify's volume is {level}%."

    def devices(self, _args: dict) -> str:
        found = self._api("GET", "/me/player/devices").get("devices") or []
        return "\n".join(f"{d.get('name')} ({d.get('type')}{', in use' if d.get('is_active') else ''})"
                         for d in found) or "Spotify isn't open on any device."

    def playlists(self, _args: dict) -> str:
        items = self._api("GET", "/me/playlists", {"limit": 30}).get("items") or []
        return "\n".join(f"{p.get('name')} [{p.get('uri')}]" for p in items if p) or "No playlists."


class NoDevice(ConnectorError):
    """Spotify has nowhere to play."""


def _kind(args: dict) -> str:
    kind = str(args.get("kind") or "track")
    if kind not in SPOTIFY_KINDS:
        raise ConnectorError("kind is track, album, artist or playlist.")
    return kind


def describe(item: dict) -> str:
    by = ", ".join(a["name"] for a in item.get("artists") or [] if a.get("name"))
    return f'"{item.get("name", "?")}"' + (f" by {by}" if by else "")


def npm(action: str, args: dict) -> str:
    """The public npm registry."""
    if action == "search":
        r = _request("npm", "GET", "https://registry.npmjs.org/-/v1/search", params={"text": _query(args), "size": 8})
        if r.status_code != 200:
            raise ConnectorError(f"npm answered HTTP {r.status_code}.")
        packages = [o.get("package") or {} for o in _json(r).get("objects") or []]
        return "\n".join(f"{p.get('name')} {p.get('version')}: {str(p.get('description') or '')[:160]}"
                         for p in packages) or "Nothing found."
    if action != "info":
        raise ConnectorError("action is search or info.")
    name = str(args.get("package") or args.get("query") or "").strip()
    if len(name) > 214 or not NPM_NAME.match(name):
        raise ConnectorError("Give package: its exact name, like react or @types/node.")
    quoted = urllib.parse.quote(name, safe="@")
    r = _request("npm", "GET", f"https://registry.npmjs.org/{quoted}/latest")
    if r.status_code == 404:
        raise ConnectorError(f"There is no npm package called {name}.")
    if r.status_code != 200:
        raise ConnectorError(f"npm answered HTTP {r.status_code}.")
    p = _json(r)
    try:
        downloads = _json(_request("npm", "GET", "https://api.npmjs.org/downloads/point/last-week/"
                                   + urllib.parse.quote(name, safe="@/"))).get("downloads")
    except ConnectorError:
        downloads = None                                  # a nice extra: the package itself was found
    facts = {"package": f"{p.get('name')} {p.get('version')}", "description": p.get("description"),
             "license": p.get("license"), "homepage": p.get("homepage"),
             "weekly downloads": f"{downloads:,}" if isinstance(downloads, int) else None,
             "needs": ", ".join(list(p.get("dependencies") or {})[:20]), "install": f"npm install {name}",
             "deprecated": p.get("deprecated")}
    return "\n".join(f"{k}: {str(v)[:300]}" for k, v in facts.items() if v)


def run(service: str, args: dict, token: Callable[[str], str]) -> str:
    """Do one tool call. token(service) gives a live access token, or raises ConnectorError."""
    action = str(args.get("action") or "")
    if service == "spotify":
        return Spotify(token("spotify")).run(action, args)
    if service == "npm":
        return npm(action, args)
    raise ConnectorError(f"No service called {service[:40]}.")
