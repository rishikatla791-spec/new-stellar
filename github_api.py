"""GitHub for Stellar (2026-12-14): sign-in through Stellar's GitHub App, each user's tokens, and the REST calls.

How it works, the way Claude does it (plan: docs/GITHUB_INTEGRATION_PLAN.md):
- A user never types a GitHub password into Stellar. "Connect GitHub" sends them to GitHub's own page; GitHub sends
  back a one-time code, which becomes a user access token (8 hours) and a refresh token (6 months).
- Tokens are kept encrypted (Fernet, the same key as users' own Gemini keys), refreshed here when they are about to
  expire, and never shown to the browser or the model. A GitHub App token reaches only the repositories the user
  chose for the app, and only with the app's permissions.
- Every change goes through GitHub's REST API from this server: no git process ever runs inside a folder the model
  can write to (a crafted .git/config there would run commands on the server), and the token never enters a sandbox.

This module knows nothing about Flask: app.py passes the database, the Fernet object and the app's settings in.
"""
from __future__ import annotations

import base64
import threading
import time
import urllib.parse
from dataclasses import dataclass

import requests

API = "https://api.github.com"
WEB = "https://github.com"
TIMEOUT = 25                       # seconds for one request
RETRIES = 2                        # extra tries after a 502/503/504 or a dropped connection
REFRESH_MARGIN = 300               # refresh a token this many seconds before it expires
PAGE_LIMIT = 10                    # pages read from a list (100 items a page)
USER_AGENT = "Stellar-GitHub/1.0"
API_VERSION = "2022-11-28"

http = requests.request            # the transport; tests replace it with a fake GitHub
sleep = time.sleep


class GitHubError(Exception):
    """A GitHub request that did not work, with a reason a person can act on."""

    def __init__(self, message: str, status: int = 0):
        super().__init__(message)
        self.status = status


class NotConnected(GitHubError):
    """The user has not connected GitHub (or GitHub is not set up on this Stellar)."""


class Reconnect(GitHubError):
    """GitHub no longer accepts the saved sign-in: the user connects again."""


class Moved(GitHubError):
    """A branch moved on GitHub while Stellar was writing to it."""

    def __init__(self, head: str):
        super().__init__("The branch changed on GitHub while Stellar was writing to it.", 409)
        self.head = head


@dataclass(frozen=True)
class AppConfig:
    client_id: str
    client_secret: str
    slug: str                      # the app's name in its URL: github.com/apps/<slug>
    redirect_uri: str

    @property
    def configured(self) -> bool:
        return bool(self.client_id and self.client_secret and self.slug)


# --- sign-in -----------------------------------------------------------------------------------------------

def authorize_url(cfg: AppConfig, state: str) -> str:
    return f"{WEB}/login/oauth/authorize?" + urllib.parse.urlencode(
        {"client_id": cfg.client_id, "redirect_uri": cfg.redirect_uri, "state": state, "allow_signup": "true"})


def install_url(cfg: AppConfig, state: str = "") -> str:
    """Where a user picks the repositories Stellar may use (or adds more later)."""
    query = f"?{urllib.parse.urlencode({'state': state})}" if state else ""
    return f"{WEB}/apps/{urllib.parse.quote(cfg.slug)}/installations/new{query}"


def _token_set(data: dict, now: float) -> dict:
    """The tokens from GitHub's answer, with absolute expiry times (None: does not expire)."""
    access = str(data.get("access_token") or "")
    if not access:
        raise GitHubError("GitHub did not send a token back. Try connecting again.")
    exp, rexp = data.get("expires_in"), data.get("refresh_token_expires_in")
    return {"access": access, "refresh": str(data.get("refresh_token") or "") or None,
            "expires_at": now + int(exp) if exp else None,
            "refresh_expires_at": now + int(rexp) if rexp else None}


def _oauth(cfg: AppConfig, fields: dict) -> dict:
    try:
        resp = http("POST", f"{WEB}/login/oauth/access_token", timeout=TIMEOUT,
                    headers={"Accept": "application/json", "User-Agent": USER_AGENT},
                    data={"client_id": cfg.client_id, "client_secret": cfg.client_secret, **fields})
    except requests.RequestException as exc:
        raise GitHubError(f"Could not reach GitHub ({type(exc).__name__}). Try again in a moment.") from exc
    try:
        data = resp.json()
    except ValueError:
        data = {}
    if resp.status_code >= 400 or not isinstance(data, dict):
        raise GitHubError(f"GitHub refused the sign-in (HTTP {resp.status_code}).", resp.status_code)
    if data.get("error"):
        if data["error"] in ("bad_refresh_token", "bad_verification_code", "expired_token"):
            raise Reconnect("GitHub needs you to connect again.")
        raise GitHubError(f"GitHub refused the sign-in: {data.get('error_description') or data['error']}.")
    return data


def exchange_code(cfg: AppConfig, code: str) -> dict:
    return _token_set(_oauth(cfg, {"code": code, "redirect_uri": cfg.redirect_uri}), time.time())


def refresh_tokens(cfg: AppConfig, refresh: str) -> dict:
    return _token_set(_oauth(cfg, {"grant_type": "refresh_token", "refresh_token": refresh}), time.time())


def revoke(cfg: AppConfig, access: str) -> None:
    """Withdraw Stellar's access on GitHub's side too. Best effort: disconnecting must work while GitHub is down."""
    try:
        http("DELETE", f"{API}/applications/{cfg.client_id}/grant", timeout=TIMEOUT,
             auth=(cfg.client_id, cfg.client_secret), json={"access_token": access},
             headers={"Accept": "application/vnd.github+json", "User-Agent": USER_AGENT})
    except requests.RequestException:
        pass


# --- each user's account -----------------------------------------------------------------------------------

_LOCKS: dict[int, threading.Lock] = {}
_LOCKS_GUARD = threading.Lock()


def _user_lock(user_id: int) -> threading.Lock:
    with _LOCKS_GUARD:
        return _LOCKS.setdefault(int(user_id), threading.Lock())


def save_account(db, fernet, user_id: int, tokens: dict, gh_user: dict) -> None:
    enc = lambda s: fernet.encrypt(s.encode()).decode() if s else None  # noqa: E731
    db.execute(
        "INSERT INTO github_accounts (user_id, github_id, login, access_enc, refresh_enc, expires_at,"
        " refresh_expires_at, needs_reconnect, connected_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, datetime('now'))"
        " ON CONFLICT(user_id) DO UPDATE SET github_id = excluded.github_id, login = excluded.login,"
        " access_enc = excluded.access_enc, refresh_enc = excluded.refresh_enc, expires_at = excluded.expires_at,"
        " refresh_expires_at = excluded.refresh_expires_at, needs_reconnect = 0, connected_at = datetime('now')",
        (int(user_id), int(gh_user["id"]), str(gh_user["login"]), enc(tokens["access"]), enc(tokens.get("refresh")),
         tokens.get("expires_at"), tokens.get("refresh_expires_at")))
    db.commit()


def load_account(db, user_id: int):
    return db.execute("SELECT * FROM github_accounts WHERE user_id = ?", (int(user_id),)).fetchone()


def delete_account(db, user_id: int) -> None:
    db.execute("DELETE FROM github_accounts WHERE user_id = ?", (int(user_id),))
    db.commit()


def _decrypt(fernet, value):
    if not value:
        return None
    try:
        return fernet.decrypt(value.encode()).decode()
    except Exception:              # the encryption key changed: the saved sign-in cannot be read
        return None


def user_token(db, fernet, cfg: AppConfig, user_id: int) -> str:
    """The user's access token, refreshed when it is about to expire. Raises NotConnected or Reconnect."""
    if not cfg.configured:
        raise NotConnected("GitHub is not set up on this Stellar yet: an administrator adds the GitHub App's "
                           "settings (GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, GITHUB_APP_SLUG).")
    row = load_account(db, user_id)
    if row is None:
        raise NotConnected("GitHub is not connected. Connect it in Settings → GitHub.")
    if row["needs_reconnect"]:
        raise Reconnect("GitHub needs you to connect again: Settings → GitHub → Connect.")
    access = _decrypt(fernet, row["access_enc"])
    if access is None:
        _mark_reconnect(db, user_id)
        raise Reconnect("Stellar can no longer read your saved GitHub sign-in. Connect GitHub again in Settings.")
    if not row["expires_at"] or row["expires_at"] - time.time() > REFRESH_MARGIN:
        return access
    return refresh_now(db, fernet, cfg, user_id)


def refresh_now(db, fernet, cfg: AppConfig, user_id: int, failed: str | None = None) -> str:
    """A new access token from the refresh token, one refresh at a time per user.

    `failed` is a token GitHub just refused: if another thread has replaced it meanwhile, that newer one is used.
    Without it, a token that is still fresh is returned as it is. Raises Reconnect when GitHub will not refresh.
    """
    with _user_lock(user_id):
        row = load_account(db, user_id)            # another thread may have refreshed it meanwhile
        if row is None:
            raise NotConnected("GitHub is not connected. Connect it in Settings → GitHub.")
        current = _decrypt(fernet, row["access_enc"])
        if current and (current != failed if failed is not None else
                        (row["expires_at"] and row["expires_at"] - time.time() > REFRESH_MARGIN)):
            return current
        refresh = _decrypt(fernet, row["refresh_enc"])
        if not refresh or (row["refresh_expires_at"] and row["refresh_expires_at"] < time.time()):
            _mark_reconnect(db, user_id)
            raise Reconnect("Your GitHub sign-in expired. Connect GitHub again in Settings → GitHub.", 401)
        try:
            tokens = refresh_tokens(cfg, refresh)
        except Reconnect:
            # Another Stellar process may have used this refresh token a moment ago and saved new tokens.
            fresh = load_account(db, user_id)
            if fresh is not None and fresh["access_enc"] != row["access_enc"]:
                newer = _decrypt(fernet, fresh["access_enc"])
                if newer:
                    return newer
            _mark_reconnect(db, user_id)
            raise
        enc = lambda s: fernet.encrypt(s.encode()).decode() if s else None  # noqa: E731
        db.execute("UPDATE github_accounts SET access_enc = ?, refresh_enc = COALESCE(?, refresh_enc),"
                   " expires_at = ?, refresh_expires_at = COALESCE(?, refresh_expires_at) WHERE user_id = ?",
                   (enc(tokens["access"]), enc(tokens.get("refresh")), tokens.get("expires_at"),
                    tokens.get("refresh_expires_at"), int(user_id)))
        db.commit()
        return tokens["access"]


def _mark_reconnect(db, user_id: int) -> None:
    db.execute("UPDATE github_accounts SET needs_reconnect = 1 WHERE user_id = ?", (int(user_id),))
    db.commit()


# --- the REST client ---------------------------------------------------------------------------------------

def _q(part: str) -> str:
    return urllib.parse.quote(str(part), safe="")


def _ref_path(ref: str) -> str:
    return "/".join(_q(p) for p in str(ref).split("/"))


class Client:
    """GitHub's REST API as one user. Errors come back as GitHubError with a sentence a person can act on."""

    def __init__(self, token: str, refresher=None):
        """refresher(failed_token) -> a new token, raising Reconnect when there is none: tried once on a 401."""
        self.token = token
        self.refresher = refresher

    def call(self, method: str, path: str, *, json=None, params=None, accept: str = "application/vnd.github+json",
             raw: bool = False, allow_404: bool = False, stream: bool = False):
        url = path if path.startswith("https://") else API + path
        safe = method in ("GET", "HEAD")           # only these are tried again: a repeated POST could act twice
        refreshed = False
        attempt = 0
        while True:
            headers = {"Authorization": f"Bearer {self.token}", "Accept": accept, "User-Agent": USER_AGENT,
                       "X-GitHub-Api-Version": API_VERSION}
            try:
                resp = http(method, url, headers=headers, json=json, params=params, timeout=TIMEOUT,
                            **({"stream": True} if stream else {}))
            except (requests.ConnectionError, requests.Timeout) as exc:
                if safe and attempt < RETRIES:
                    attempt += 1
                    sleep(attempt)
                    continue
                if safe:
                    raise GitHubError(f"Could not reach GitHub ({type(exc).__name__}). Try again in a moment.") from exc
                raise GitHubError(f"The connection to GitHub broke ({type(exc).__name__}) and Stellar cannot tell "
                                  "whether this step happened. Check with status, changes or pr_status before trying "
                                  "again.") from exc
            if resp.status_code in (502, 503, 504) and safe and attempt < RETRIES:
                attempt += 1
                sleep(attempt)
                continue
            if resp.status_code == 401 and self.refresher and not refreshed:
                refreshed = True
                self.token = self.refresher(self.token)    # raises Reconnect when the sign-in cannot be renewed
                continue
            break
        status = resp.status_code
        if status < 400:
            if raw:
                return resp
            if status == 204 or not resp.content:
                return {}
            try:
                return resp.json()
            except ValueError as exc:
                raise GitHubError("GitHub sent an answer Stellar could not read.", status) from exc
        if status == 404 and allow_404:
            return None
        raise self._error(resp)

    def _error(self, resp) -> GitHubError:
        status = resp.status_code
        try:
            body = resp.json()
        except ValueError:
            body = {}
        body = body if isinstance(body, dict) else {}
        message = str(body.get("message") or "").strip()
        details = "; ".join(str(e.get("message") or e.get("code") or "") for e in body.get("errors") or []
                            if isinstance(e, dict)).strip("; ")
        if status == 401:
            return Reconnect("GitHub no longer accepts Stellar's sign-in for your account. "
                             "Connect GitHub again in Settings.", 401)
        remaining = resp.headers.get("X-RateLimit-Remaining")
        if status == 429 or (status == 403 and (remaining == "0" or "rate limit" in message.lower())):
            reset = resp.headers.get("X-RateLimit-Reset") or ""
            when = (time.strftime("%H:%M UTC", time.gmtime(int(reset))) if reset.isdigit()
                    else f"in {resp.headers.get('Retry-After', '60')} seconds")
            return GitHubError(f"GitHub's rate limit for your account is used up; it resets at {when}.", status)
        if status == 403 and "not accessible by integration" in message.lower():
            return GitHubError("Stellar's GitHub App is not allowed to do that on this repository. Check that the "
                               "repository is one you gave Stellar (Settings → GitHub → Choose repositories).", 403)
        if status == 404:
            return GitHubError("GitHub says that does not exist, or Stellar cannot see it. If it is a private "
                               "repository, add it to Stellar's access in Settings → GitHub → Choose repositories.",
                               404)
        text = message or f"HTTP {status}"
        return GitHubError(f"GitHub refused: {text}{f' ({details})' if details else ''}.", status)

    def pages(self, path: str, key: str | None = None, params=None) -> list:
        """Every item of a list endpoint, up to PAGE_LIMIT pages of 100."""
        items: list = []
        for page in range(1, PAGE_LIMIT + 1):
            data = self.call("GET", path, params={**(params or {}), "per_page": 100, "page": page})
            chunk = data.get(key, []) if key else data
            if not isinstance(chunk, list):
                break
            items.extend(chunk)
            if len(chunk) < 100:
                break
        return items

    # --- account and repositories ----------------------------------------------------------------------
    def me(self) -> dict:
        return self.call("GET", "/user")

    def installations(self) -> list[dict]:
        return self.pages("/user/installations", "installations")

    def repos(self) -> list[dict]:
        """The repositories Stellar's app may use for this user (every installation the user can see)."""
        seen, out = set(), []
        for inst in self.installations():
            for repo in self.pages(f"/user/installations/{int(inst['id'])}/repositories", "repositories"):
                if repo["id"] not in seen:
                    seen.add(repo["id"])
                    out.append(repo)
        return out

    def repo(self, owner: str, name: str) -> dict:
        return self.call("GET", f"/repos/{_q(owner)}/{_q(name)}")

    def create_repo(self, name: str, private: bool, description: str = "") -> dict:
        try:
            return self.call("POST", "/user/repos", json={
                "name": name, "private": bool(private), "description": description[:300], "auto_init": True})
        except GitHubError as exc:
            if exc.status == 422 and "already exists" in str(exc).lower():
                raise GitHubError(f"You already have a repository called {name}. Pick another name, or work in "
                                  "that one.", 422) from exc
            raise

    def app_can_use(self, owner: str, repo_id: int) -> bool:
        """Is this repository one Stellar's app was given (all of the owner's, or picked by hand)?"""
        for inst in self.installations():
            if str((inst.get("account") or {}).get("login", "")).lower() != owner.lower():
                continue
            if inst.get("repository_selection") == "all":
                return True
            repos = self.pages(f"/user/installations/{int(inst['id'])}/repositories", "repositories")
            if any(int(r["id"]) == int(repo_id) for r in repos):
                return True
        return False

    def add_to_installation(self, owner: str, repo_id: int) -> bool:
        """Give the app a repository the user just made, when they chose 'only select repositories'. Best effort:
        GitHub allows it only for some tokens, and the caller then asks the user to add it by hand."""
        for inst in self.installations():
            if str((inst.get("account") or {}).get("login", "")).lower() != owner.lower():
                continue
            try:
                self.call("PUT", f"/user/installations/{int(inst['id'])}/repositories/{int(repo_id)}")
            except GitHubError:
                continue
        return self.app_can_use(owner, repo_id)

    def license(self, owner: str, name: str) -> str:
        data = self.call("GET", f"/repos/{_q(owner)}/{_q(name)}/license", allow_404=True)
        if not data:
            return "none found"
        lic = data.get("license") or {}
        return str(lic.get("spdx_id") or lic.get("name") or "unknown")

    # --- git data --------------------------------------------------------------------------------------
    def head(self, owner: str, name: str, branch: str) -> str | None:
        data = self.call("GET", f"/repos/{_q(owner)}/{_q(name)}/git/ref/heads/{_ref_path(branch)}", allow_404=True)
        if not data:
            return None
        obj = data.get("object") if isinstance(data, dict) else None
        return str(obj["sha"]) if obj else None

    def commit(self, owner: str, name: str, sha: str) -> dict:
        return self.call("GET", f"/repos/{_q(owner)}/{_q(name)}/git/commits/{_q(sha)}")

    def tree(self, owner: str, name: str, commit_sha: str) -> dict[str, tuple[str, str]]:
        """Every file of a commit: path → (blob sha, mode). Links and submodules are listed with their modes."""
        tree_sha = self.commit(owner, name, commit_sha)["tree"]["sha"]
        data = self.call("GET", f"/repos/{_q(owner)}/{_q(name)}/git/trees/{_q(tree_sha)}",
                         params={"recursive": "1"})
        if data.get("truncated"):
            raise GitHubError("This repository is too large for Stellar to work on file by file.", 413)
        return {e["path"]: (e["sha"], e["mode"]) for e in data.get("tree", []) if e.get("type") in ("blob", "commit")}

    def blob(self, owner: str, name: str, sha: str) -> bytes:
        data = self.call("GET", f"/repos/{_q(owner)}/{_q(name)}/git/blobs/{_q(sha)}")
        if data.get("encoding") != "base64":
            return str(data.get("content") or "").encode()
        return base64.b64decode(data.get("content") or "")

    def create_branch(self, owner: str, name: str, branch: str, sha: str) -> None:
        self.call("POST", f"/repos/{_q(owner)}/{_q(name)}/git/refs", json={"ref": f"refs/heads/{branch}", "sha": sha})

    def commit_changes(self, owner: str, name: str, branch: str, changes: dict, message: str,
                       expected_head: str, modes: dict | None = None) -> str | None:
        """One commit on `branch` with these changes (path → bytes, or None to delete), on top of expected_head.

        Raises Moved when the branch is no longer at expected_head (someone pushed meanwhile): nothing is
        overwritten, ever. Returns the new commit's sha, or None when the changes change nothing.
        """
        base = f"/repos/{_q(owner)}/{_q(name)}/git"
        head = self.head(owner, name, branch)
        if head is None:
            raise GitHubError(f"The branch {branch} is not on GitHub any more.", 404)
        if head != expected_head:
            raise Moved(head)
        base_tree = self.commit(owner, name, head)["tree"]["sha"]
        entries = []
        for path, data in sorted(changes.items()):
            mode = (modes or {}).get(path, "100644")
            if data is None:
                entries.append({"path": path, "mode": mode, "type": "blob", "sha": None})
                continue
            blob = self.call("POST", f"{base}/blobs",
                             json={"content": base64.b64encode(data).decode(), "encoding": "base64"})
            entries.append({"path": path, "mode": mode, "type": "blob", "sha": blob["sha"]})
        tree = self.call("POST", f"{base}/trees", json={"base_tree": base_tree, "tree": entries})
        if tree["sha"] == base_tree:
            return None
        new = self.call("POST", f"{base}/commits", json={"message": message, "tree": tree["sha"], "parents": [head]})
        try:
            self.call("PATCH", f"{base}/refs/heads/{_ref_path(branch)}", json={"sha": new["sha"], "force": False})
        except GitHubError as exc:
            if exc.status == 422:               # not a fast-forward: the branch moved after we read it
                raise Moved(self.head(owner, name, branch) or "") from exc
            raise
        return str(new["sha"])

    def tarball(self, owner: str, name: str, ref: str, limit: int) -> bytes:
        """The repository at `ref` as a .tar.gz, refusing more than `limit` bytes."""
        resp = self.call("GET", f"/repos/{_q(owner)}/{_q(name)}/tarball/{_ref_path(ref)}", raw=True, stream=True)
        chunks, size = [], 0
        try:
            for chunk in resp.iter_content(1024 * 1024):
                size += len(chunk)
                if size > limit:
                    raise GitHubError(f"This repository is larger than Stellar copies ({limit // 1_000_000} MB "
                                      "packed).", 413)
                chunks.append(chunk)
        except requests.RequestException as exc:
            raise GitHubError(f"The download from GitHub broke off ({type(exc).__name__}). Try again.") from exc
        finally:
            resp.close()
        return b"".join(chunks)

    # --- pull requests ---------------------------------------------------------------------------------
    def open_pr(self, owner: str, name: str, head: str, base: str, title: str, body: str) -> dict:
        try:
            return self.call("POST", f"/repos/{_q(owner)}/{_q(name)}/pulls",
                             json={"title": title, "head": head, "base": base, "body": body})
        except GitHubError as exc:
            if exc.status == 422 and "already exists" in str(exc).lower():
                found = self.call("GET", f"/repos/{_q(owner)}/{_q(name)}/pulls",
                                  params={"head": f"{owner}:{head}", "state": "open"})
                if found:
                    return {**found[0], "existing": True}
            if exc.status == 422 and "no commits between" in str(exc).lower():
                raise GitHubError(f"{head} has no changes compared with {base}, so there is nothing to review.",
                                  422) from exc
            raise

    def find_pr(self, owner: str, name: str, branch: str) -> dict | None:
        found = self.call("GET", f"/repos/{_q(owner)}/{_q(name)}/pulls",
                          params={"head": f"{owner}:{branch}", "state": "all"})
        return found[0] if found else None

    def pr(self, owner: str, name: str, number: int) -> dict:
        return self.call("GET", f"/repos/{_q(owner)}/{_q(name)}/pulls/{int(number)}")

    def pr_checks(self, owner: str, name: str, sha: str) -> list[dict]:
        runs = self.call("GET", f"/repos/{_q(owner)}/{_q(name)}/commits/{_q(sha)}/check-runs",
                         params={"per_page": 100}).get("check_runs", [])
        statuses = self.call("GET", f"/repos/{_q(owner)}/{_q(name)}/commits/{_q(sha)}/status").get("statuses", [])
        out = [{"name": r.get("name"), "state": r.get("conclusion") or r.get("status")} for r in runs]
        out += [{"name": s.get("context"), "state": s.get("state")} for s in statuses]
        return out

    def pr_reviews(self, owner: str, name: str, number: int) -> list[dict]:
        return self.call("GET", f"/repos/{_q(owner)}/{_q(name)}/pulls/{int(number)}/reviews", params={"per_page": 100})

    def merge_pr(self, owner: str, name: str, number: int, method: str, sha: str) -> dict:
        """Merge only if the pull request still ends at `sha`, the commit the user approved."""
        try:
            return self.call("PUT", f"/repos/{_q(owner)}/{_q(name)}/pulls/{int(number)}/merge",
                             json={"merge_method": method, "sha": sha})
        except GitHubError as exc:
            if exc.status in (405, 409):
                raise GitHubError(f"GitHub will not merge it yet: {str(exc).removeprefix('GitHub refused: ')}",
                                  exc.status) from exc
            raise
