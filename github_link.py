"""The github tool's work: a folder in the chat's workspace (/lab) linked to a GitHub repository (2026-12-14).

Everything goes through GitHub's REST API (github_api.py); no git runs on the server. A link remembers the commit
the folder was last in step with (its base) and every file's git blob id at that commit, so Vormir can tell what
changed on each side:
- clone downloads a repository into a new folder and links it.
- publish/create_repo puts a folder into a repository.
- push makes one commit of the folder's changes. If someone pushed meanwhile and the two sets of changes touch
  different files, their changes come down first and the push goes on; the same file changed on both sides stops
  the push and names the files. Nothing is ever force-pushed or overwritten.
- pull brings the repository's changes down the same way.
Risky steps (making a repository, the first push of a link, any push to a branch Vormir did not make, opening and
merging a pull request) wait for the user to approve them on a card in the chat; the model cannot answer that card.
"""
from __future__ import annotations

import fnmatch
import hashlib
import io
import json
import re
import tarfile
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

import github_api as GH

# --- limits ---------------------------------------------------------------------------------------------
MAX_FILE = 10 * 1024 * 1024          # one file Vormir uploads
MAX_PUSH_FILES = 1000                # files in one push
MAX_PUSH_BYTES = 60 * 1024 * 1024    # bytes in one push
MAX_WALK_FILES = 20000               # files in a linked folder
MAX_TARBALL = 100 * 1024 * 1024      # packed repository Vormir downloads
MAX_UNPACKED = 400 * 1024 * 1024     # unpacked
MAX_PULL_FILES = 400                 # changed files one pull downloads one by one
MAX_READ = 200_000                   # characters of one file shown to the model
PUSHES_PER_HOUR = 60
CREATES_PER_HOUR = 5

# Never walked, never uploaded, never deleted: tools' caches and installed packages.
SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv", "venv", ".mypy_cache", ".pytest_cache", ".ruff_cache",
             ".next", ".cache", ".tox", ".parcel-cache", ".turbo", ".svelte-kit"}
# Never uploaded (a file already on GitHub with such a name may still be deleted or left alone).
SECRET_NAMES = re.compile(r"(^|/)(\.env(\..*)?|keys\.env|encryption\.key|id_(rsa|dsa|ecdsa|ed25519)|"
                          r".*\.(pem|key|p12|pfx|keystore|jks)|credentials\.json|service[-_]account.*\.json|"
                          r"\.npmrc|\.pypirc|\.netrc)$", re.IGNORECASE)
SECRET_ALLOWED = re.compile(r"(^|/)\.env\.(example|sample|template|dist)$", re.IGNORECASE)
SECRET_CONTENT = [
    ("a private key", re.compile(rb"-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----")),
    ("a GitHub token", re.compile(rb"\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})")),
    ("an AWS key", re.compile(rb"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("a Google API key", re.compile(rb"\bAIza[0-9A-Za-z_\-]{35}\b")),
    ("an OpenAI or Anthropic key", re.compile(rb"\bsk-(?:ant-|proj-)?[A-Za-z0-9_\-]{32,}")),
    ("a Slack token", re.compile(rb"\bxox[abprs]-[A-Za-z0-9-]{10,}")),
    ("a Stripe live key", re.compile(rb"\b[rs]k_live_[A-Za-z0-9]{20,}")),
]
WORKFLOWS = ".github/workflows/"
REPO_NAME = re.compile(r"^[A-Za-z0-9._-]{1,100}$")
BRANCH_PREFIX = "vormir/"
OUR_BRANCHES = (BRANCH_PREFIX, "stellar/")           # stellar/: branches made before the rename

_LINK_LOCKS: dict[int, threading.Lock] = {}
_LINK_LOCKS_GUARD = threading.Lock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS github_accounts (
    user_id            INTEGER PRIMARY KEY,
    github_id          INTEGER NOT NULL,
    login              TEXT NOT NULL,
    access_enc         TEXT NOT NULL,
    refresh_enc        TEXT,
    expires_at         REAL,
    refresh_expires_at REAL,
    needs_reconnect    INTEGER NOT NULL DEFAULT 0,
    connected_at       TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS github_links (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id            INTEGER NOT NULL,
    chat_id            INTEGER NOT NULL,
    folder             TEXT NOT NULL,
    owner              TEXT NOT NULL,
    repo               TEXT NOT NULL,
    default_branch     TEXT NOT NULL,
    branch             TEXT NOT NULL,
    base_sha           TEXT NOT NULL,
    base_files         TEXT NOT NULL DEFAULT '{}',
    skipped            TEXT NOT NULL DEFAULT '[]',
    created_by_stellar INTEGER NOT NULL DEFAULT 0,
    push_approved      INTEGER NOT NULL DEFAULT 0,
    pr_number          INTEGER,
    updated_at         TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (chat_id, folder),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_github_links_user ON github_links (user_id);
"""


def ensure_tables(conn) -> None:
    conn.executescript(SCHEMA)


class Stop(Exception):
    """Ends an action with a sentence for the model (and so the user)."""


@dataclass
class Folder:
    """A folder under the chat's workspace, opened only through the link-refusing sandbox helpers app.py passes in."""
    lab: Path
    rel: str                                       # "." for /lab itself
    read: Callable                                 # (base, rel, max_bytes) -> bytes
    write: Callable                                # (base, rel, data, exclusive) -> None
    unlink: Callable                               # (base, rel) -> bool
    parts: Callable                                # (rel) -> list[str], raising on anything unsafe
    is_link: Callable                              # (os.stat_result) -> bool
    ensure_dir: Callable                           # (base, rel) -> None, refusing links on the way
    as_host: Callable = lambda fn: fn()            # retries once after reclaiming files a container owns

    @property
    def path(self) -> Path:
        return self.lab if self.rel == "." else self.lab.joinpath(*self.parts(self.rel))

    def state(self) -> str:
        """'missing', 'empty' or 'files'; Stop when the folder or a folder above it is a link or a file."""
        import os
        import stat as st
        cur = self.lab
        for part in ([] if self.rel == "." else self.parts(self.rel)):
            cur = cur / part
            try:
                info = os.lstat(cur)
            except FileNotFoundError:
                return "missing"
            if self.is_link(info) or not st.S_ISDIR(info.st_mode):
                raise Stop(f"/lab/{self.rel} is a link or a file, not a plain folder; Vormir works only in plain "
                           "folders.")
        try:
            with os.scandir(cur) as entries:
                return "files" if any(entries) else "empty"
        except FileNotFoundError:
            return "missing"

    def make(self) -> None:
        if self.rel != ".":
            self.as_host(lambda: self.ensure_dir(self.lab, self.rel))

    def _full(self, rel: str) -> str:
        return rel if self.rel == "." else f"{self.rel}/{rel}"

    def get(self, rel: str, limit: int = MAX_FILE) -> bytes:
        return self.as_host(lambda: self.read(self.lab, self._full(rel), limit))

    def kind(self, rel: str) -> str:
        """What is at rel now: 'absent', 'file' (a plain file) or 'other' (a link, a folder, a pipe...)."""
        import os
        import stat as st
        cur = self.path
        names = rel.split("/")
        for i, part in enumerate(names):
            cur = cur / part
            try:
                info = os.lstat(cur)
            except FileNotFoundError:
                return "absent"
            except OSError:
                return "other"
            if self.is_link(info):
                return "other"
            last = i == len(names) - 1
            if not last and not st.S_ISDIR(info.st_mode):
                return "other"
            if last:
                return "file" if st.S_ISREG(info.st_mode) else "other"
        return "other"

    def put(self, rel: str, data: bytes) -> None:
        if self.kind(rel) == "other":                 # never truncate through a link, or block on a pipe
            raise Stop(f"/lab/{self._full(rel)} is a link, folder or special file, so Vormir did not replace it. "
                       "Move it away and try again.")
        self.as_host(lambda: self.write(self.lab, self._full(rel), data, False))

    def remove(self, rel: str) -> None:
        self.as_host(lambda: self.unlink(self.lab, self._full(rel)))


@dataclass
class Ctx:
    db: object
    fernet: object
    cfg: GH.AppConfig
    user_id: int
    chat_id: int
    folder: Callable                               # (rel) -> Folder
    approve: Callable                              # (title, lines) -> "yes" | "no" | "unavailable" | "timeout" | "cancelled"
    limited: Callable                              # (bucket, limit, window) -> bool

    def client(self) -> GH.Client:
        token = GH.user_token(self.db, self.fernet, self.cfg, self.user_id)
        return GH.Client(token, refresher=lambda failed: GH.refresh_now(self.db, self.fernet, self.cfg, self.user_id,
                                                                       failed))


# --- small helpers --------------------------------------------------------------------------------------

def blob_sha(data: bytes) -> str:
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def parse_repo(text: str, default_owner: str = "") -> tuple[str, str]:
    """'owner/name', 'name' (the user's own) or a github.com URL → (owner, name)."""
    s = str(text or "").strip()
    m = re.match(r"^(?:https?://)?(?:www\.)?github\.com/([^/\s]+)/([^/\s#?]+)", s, re.IGNORECASE)
    if m:
        owner, name = m.group(1), m.group(2)
    elif s.count("/") == 1:
        owner, name = s.split("/")
    elif s and "/" not in s:
        owner, name = default_owner, s
    else:
        raise Stop("Give the repository as owner/name, for example octocat/hello-world.")
    name = name.removesuffix(".git")
    if not owner or not REPO_NAME.match(owner) or not REPO_NAME.match(name) or {owner, name} & {".", ".."}:
        raise Stop(f"{s!r} is not a GitHub repository name. Use owner/name, for example octocat/hello-world.")
    return owner, name


def branch_name(text: str) -> str:
    """A new branch Vormir makes: always under vormir/, in characters git accepts everywhere."""
    s = str(text or "").strip().removeprefix("refs/heads/").removeprefix(BRANCH_PREFIX)
    s = re.sub(r"[^A-Za-z0-9._/-]+", "-", s.lower()).strip("-./")
    s = re.sub(r"/{2,}", "/", re.sub(r"\.{2,}", ".", s)).removesuffix(".lock")
    s = "/".join(p.strip(".-") for p in s.split("/") if p.strip(".-"))[:60].strip("-./")
    return BRANCH_PREFIX + (s or "changes")


def valid_branch(text: str) -> bool:
    s = str(text or "")
    return bool(s) and len(s) <= 200 and not re.search(r"[\s~^:?*\[\\]|\.\.|//|@\{", s) \
        and not s.startswith(("/", "-", ".")) and not s.endswith(("/", ".", ".lock"))


def _norm_folder(text: str) -> str:
    s = str(text or "").strip().replace("\\", "/").strip("/")
    if s.startswith("lab/"):
        s = s[4:]
    if s in ("", ".", "lab"):
        return "."
    return "/".join(p for p in s.split("/") if p not in ("", "."))


class GitIgnore:
    """The top-level .gitignore, enough of it for new files: names, globs, folder/ rules, anchored paths."""

    def __init__(self, text: str):
        self.rules: list[tuple[str, bool, bool]] = []      # (pattern, folder only, anchored)
        for line in text.splitlines():
            line = line.strip()
            if not line or line.startswith(("#", "!")):
                continue
            only_dir = line.endswith("/")
            anchored = "/" in line.rstrip("/")          # a slash at the start or in the middle ties it to the top
            line = line.strip("/")
            if line:
                self.rules.append((line, only_dir, anchored))

    def ignored(self, path: str) -> bool:
        parts = path.split("/")
        for pattern, only_dir, anchored in self.rules:
            if anchored:
                for i in range(1, len(parts) + 1):
                    if (i < len(parts) or not only_dir) and fnmatch.fnmatchcase("/".join(parts[:i]), pattern):
                        return True
                continue
            names = parts[:-1] if only_dir else parts
            if any(fnmatch.fnmatchcase(n, pattern) for n in names):
                return True
        return False


def scan_secret(path: str, data: bytes) -> str | None:
    for what, rx in SECRET_CONTENT:
        m = rx.search(data)
        if m:
            line = data.count(b"\n", 0, m.start()) + 1
            return f"{path} line {line} holds what looks like {what}"
    return None


# --- the folder's files ---------------------------------------------------------------------------------

def local_files(folder: Folder) -> tuple[dict[str, int], set[str]]:
    """Every plain file under the folder (path → size), never following a link, skipping SKIP_DIRS; and the paths
    of links, pipes and other odd entries, which Vormir neither uploads nor counts as deleted.

    A folder Vormir cannot read stops everything: counting its files as gone would delete them on GitHub.
    """
    import os
    import stat as st
    if folder.state() == "missing":
        raise Stop(f"There is no folder /lab/{folder.rel} in this chat's workspace.")
    root = folder.path
    out: dict[str, int] = {}
    odd: set[str] = set()

    def unreadable(exc: OSError) -> None:
        where = Path(exc.filename).relative_to(root).as_posix() if exc.filename else folder.rel
        raise Stop(f"Vormir cannot read /lab/{folder.rel}/{where} ({type(exc).__name__}), so it cannot tell what "
                   "changed there. Make it readable (or remove it) and try again.")

    for current, dirs, files in os.walk(root, followlinks=False, onerror=unreadable):
        here = Path(current)
        keep = []
        for d in sorted(dirs):
            rel = (here / d).relative_to(root).as_posix()
            try:
                info = os.lstat(here / d)
            except OSError as exc:
                unreadable(exc)
            if folder.is_link(info) or not st.S_ISDIR(info.st_mode):
                odd.add(rel)
                continue
            if d not in SKIP_DIRS:
                keep.append(d)
        dirs[:] = keep
        for f in files:
            rel = (here / f).relative_to(root).as_posix()
            try:
                info = os.lstat(here / f)
            except OSError as exc:
                unreadable(exc)
            if folder.is_link(info) or not st.S_ISREG(info.st_mode):
                odd.add(rel)
                continue
            out[rel] = info.st_size
            if len(out) > MAX_WALK_FILES:
                raise Stop(f"/lab/{folder.rel} has more than {MAX_WALK_FILES} files; Vormir works on smaller "
                           "folders. Remove build output or packages from it first.")
    return out, odd


def _covered(path: str, odd: set) -> bool:
    """Is path one of the odd entries, or inside one (a folder replaced by a link)?"""
    return path in odd or any(path.startswith(o + "/") for o in odd)


def _under_skip(path: str) -> bool:
    return any(p in SKIP_DIRS for p in path.split("/")[:-1])


@dataclass
class Changes:
    put: dict          # path -> bytes (added or modified)
    added: list
    modified: list
    deleted: list
    held: list         # (path, reason) not uploaded
    blocked: list      # reasons the push cannot go ahead at all

    @property
    def empty(self) -> bool:
        return not self.put and not self.deleted


def local_changes(folder: Folder, base: dict, skipped: set) -> Changes:
    """What changed in the folder since the base: new, changed and removed files, and what will not be uploaded."""
    files, odd = local_files(folder)
    ignore = GitIgnore("")
    if ".gitignore" in files:
        try:
            ignore = GitIgnore(folder.get(".gitignore", 1_000_000).decode("utf-8", "replace"))
        except Exception:
            pass
    put, added, modified, held, blocked = {}, [], [], [], []
    total = 0
    for path, size in sorted(files.items()):
        if path in skipped:
            continue
        tracked = path in base
        if not tracked and ignore.ignored(path):
            continue
        if SECRET_NAMES.search(path) and not SECRET_ALLOWED.search(path):
            held.append((path, "its name says it holds secrets"))
            continue
        if size > MAX_FILE:
            held.append((path, f"it is {size // 1_000_000} MB, over Vormir's {MAX_FILE // 1_000_000} MB a file"))
            continue
        if path.startswith(WORKFLOWS) and not tracked:
            held.append((path, "Vormir's GitHub App may not change GitHub Actions workflows"))
            continue
        try:
            data = folder.get(path)
        except Exception as exc:              # a link swapped in, or unreadable
            held.append((path, f"it could not be read safely ({type(exc).__name__})"))
            continue
        if tracked and blob_sha(data) == base[path][0]:
            continue
        if path.startswith(WORKFLOWS):
            held.append((path, "Vormir's GitHub App may not change GitHub Actions workflows"))
            continue
        secret = scan_secret(path, data)
        if secret:
            blocked.append(secret)
            continue
        put[path] = data
        total += len(data)
        (modified if tracked else added).append(path)
    for path in sorted(p for p in base if p not in files and _covered(p, odd)):
        held.append((path, "it is now a link or special file here, so Vormir leaves GitHub's copy alone"))
    deleted = sorted(p for p in base if p not in files and p not in skipped and not _under_skip(p)
                     and not p.startswith(WORKFLOWS) and not _covered(p, odd))
    if len(put) + len(deleted) > MAX_PUSH_FILES:
        blocked.append(f"{len(put) + len(deleted)} files changed; one push takes at most {MAX_PUSH_FILES}")
    if total > MAX_PUSH_BYTES:
        blocked.append(f"{total // 1_000_000} MB changed; one push takes at most {MAX_PUSH_BYTES // 1_000_000} MB")
    return Changes(put, added, modified, deleted, held, blocked)


# --- links ----------------------------------------------------------------------------------------------

def _link(ctx: Ctx, folder: str):
    return ctx.db.execute("SELECT * FROM github_links WHERE chat_id = ? AND user_id = ? AND folder = ?",
                          (ctx.chat_id, ctx.user_id, folder)).fetchone()


def _links(ctx: Ctx) -> list:
    return ctx.db.execute("SELECT * FROM github_links WHERE chat_id = ? AND user_id = ? ORDER BY folder",
                          (ctx.chat_id, ctx.user_id)).fetchall()


def _need_link(ctx: Ctx, folder: str):
    row = _link(ctx, folder)
    if row is None:
        others = ", ".join(f"/lab/{r['folder']} ↔ {r['owner']}/{r['repo']}" for r in _links(ctx))
        raise Stop(f"/lab/{folder} is not linked to a GitHub repository. "
                   + (f"Linked folders in this chat: {others}. " if others else "")
                   + "Use clone to bring a repository in, or create_repo / publish to put this folder on GitHub.")
    return row


def _check_nesting(ctx: Ctx, folder: str) -> None:
    for row in _links(ctx):
        other = row["folder"]
        if other == folder:
            continue
        if folder == "." or other == "." or other.startswith(folder + "/") or folder.startswith(other + "/"):
            raise Stop(f"/lab/{folder} and /lab/{other} would overlap, and /lab/{other} is already linked to "
                       f"{row['owner']}/{row['repo']}. Use a separate folder for each repository.")


def _link_lock(link_id: int) -> threading.Lock:
    with _LINK_LOCKS_GUARD:
        return _LINK_LOCKS.setdefault(int(link_id), threading.Lock())


def _save_base(ctx: Ctx, link_id: int, sha: str, files: dict, skipped: set | None = None, **extra) -> None:
    sets = ["base_sha = ?", "base_files = ?", "updated_at = datetime('now')"]
    args: list = [sha, json.dumps(files, separators=(",", ":"))]
    if skipped is not None:
        sets.append("skipped = ?")
        args.append(json.dumps(sorted(skipped)))
    for key, value in extra.items():
        sets.append(f"{key} = ?")
        args.append(value)
    ctx.db.execute(f"UPDATE github_links SET {', '.join(sets)} WHERE id = ?", (*args, int(link_id)))
    ctx.db.commit()


def _regular(tree: dict) -> dict:
    return {p: [sha, mode] for p, (sha, mode) in tree.items() if mode in ("100644", "100755")}


def _ask(ctx: Ctx, title: str, lines: list[str]) -> None:
    """Wait for the user's yes on a card in the chat; anything else ends the action."""
    answer = ctx.approve(title, lines)
    if answer == "yes":
        return
    raise Stop({
        "no": "The user said no on the approval card, so nothing was done. Ask what they want instead.",
        "timeout": "Nobody answered the approval card in time, so nothing was done.",
        "cancelled": "The user stopped the conversation, so nothing was done.",
        "unavailable": "This needs the user's approval on a card in the chat, and cards cannot be shown here (a "
                       "scheduled task, for example). Nothing was done; ask the user to do this in a chat.",
    }.get(answer, "The approval card was not answered with a yes, so nothing was done."))


def _web(owner: str, repo: str, tail: str = "") -> str:
    return f"{GH.WEB}/{owner}/{repo}{tail}"


# --- actions --------------------------------------------------------------------------------------------

def status(ctx: Ctx) -> str:
    if not ctx.cfg.configured:
        return ("GitHub is not set up on this Vormir yet. An administrator registers a GitHub App and adds "
                "GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET and GITHUB_APP_SLUG to keys.env.")
    row = GH.load_account(ctx.db, ctx.user_id)
    if row is None:
        return ("GitHub is not connected. Ask the user to open Settings → GitHub → Connect GitHub (they sign in on "
                "github.com itself and choose which repositories Vormir may use). Then try again.")
    if row["needs_reconnect"]:
        return "GitHub needs to be connected again: Settings → GitHub → Connect GitHub."
    lines = [f"Connected to GitHub as @{row['login']}."]
    links = _links(ctx)
    if links:
        lines.append("Linked folders in this chat:")
        for r in links:
            pr = f", pull request #{r['pr_number']}" if r["pr_number"] else ""
            lines.append(f"- /lab/{r['folder']} ↔ {r['owner']}/{r['repo']} on {r['branch']} "
                         f"(in step with {r['base_sha'][:7]}{pr})")
    else:
        lines.append("No folder in this chat is linked to a repository yet.")
    return "\n".join(lines)


def list_repos(ctx: Ctx) -> str:
    gh = ctx.client()
    repos = gh.repos()
    if not repos:
        return ("Vormir may not use any of your repositories yet. The user can choose them in Settings → GitHub → "
                f"Choose repositories ({GH.install_url(ctx.cfg)}). create_repo makes a new one.")
    repos.sort(key=lambda r: str(r.get("pushed_at") or ""), reverse=True)
    lines = [f"{len(repos)} repositories Vormir may use (most recently pushed first):"]
    for r in repos[:100]:
        flags = ", ".join(f for f in ("private" if r.get("private") else "public",
                                      "archived" if r.get("archived") else "") if f)
        desc = f" - {str(r['description'])[:80]}" if r.get("description") else ""
        lines.append(f"- {r['full_name']} ({flags}; default branch {r.get('default_branch')}){desc}")
    if len(repos) > 100:
        lines.append(f"…and {len(repos) - 100} more.")
    return "\n".join(lines)


def read(ctx: Ctx, repo: str, path: str = "", branch: str = "") -> str:
    gh = ctx.client()
    owner, name = parse_repo(repo, _login(ctx))
    if branch and not valid_branch(branch):
        raise Stop(f"{branch!r} is not a branch name.")
    info = gh.repo(owner, name)
    ref = branch or info["default_branch"]
    head = gh.head(owner, name, ref)
    if head is None:
        raise Stop(f"{owner}/{name} has no branch called {ref}.")
    tree = gh.tree(owner, name, head)
    path = str(path or "").strip().strip("/")
    if path in tree:
        sha, mode = tree[path]
        if mode not in ("100644", "100755"):
            return f"{path} is a {'link' if mode == '120000' else 'submodule'}, not a file."
        data = gh.blob(owner, name, sha)
        if b"\0" in data[:8000]:
            return f"{path} is a binary file ({len(data)} bytes)."
        text = data.decode("utf-8", "replace")
        cut = f"\n…(cut: {len(text)} characters in all)" if len(text) > MAX_READ else ""
        return f"{owner}/{name}:{path} at {ref} ({head[:7]}):\n\n{text[:MAX_READ]}{cut}"
    prefix = f"{path}/" if path else ""
    entries = sorted({p[len(prefix):].split("/")[0] + ("/" if "/" in p[len(prefix):] else "")
                      for p in tree if p.startswith(prefix)})
    if not entries:
        raise Stop(f"{owner}/{name} has no file or folder {path!r} on {ref}.")
    shown = "\n".join(f"- {e}" for e in entries[:500])
    more = f"\n…and {len(entries) - 500} more." if len(entries) > 500 else ""
    return (f"{owner}/{name}/{path or ''} at {ref} ({head[:7]}), {len(tree)} files in the repository; "
            f"licence: {gh.license(owner, name)}.\n{shown}{more}")


def _login(ctx: Ctx) -> str:
    row = GH.load_account(ctx.db, ctx.user_id)
    return str(row["login"]) if row else ""


def clone(ctx: Ctx, repo: str, folder: str = "", branch: str = "") -> str:
    owner, name = parse_repo(repo, _login(ctx))
    if branch and not valid_branch(str(branch).strip().removeprefix("refs/heads/")):
        raise Stop(f"{branch!r} is not a branch name.")
    rel = _norm_folder(folder or name)
    if rel == ".":
        raise Stop(f"Clone into a folder of its own, for example folder='{name}'.")
    target = ctx.folder(rel)                     # refuses '..', drive letters and the like before anything else
    if _link(ctx, rel) is not None:
        raise Stop(f"/lab/{rel} is already linked; use pull to bring it up to date.")
    _check_nesting(ctx, rel)
    if target.state() == "files":
        raise Stop(f"/lab/{rel} already exists and is not empty. Clone into a new folder.")
    gh = ctx.client()
    info = gh.repo(owner, name)
    owner, name = info["owner"]["login"], info["name"]          # GitHub's own spelling, after renames
    ref = str(branch or info["default_branch"]).strip().removeprefix("refs/heads/")
    head = gh.head(owner, name, ref)
    if head is None:
        raise Stop(f"{owner}/{name} has no branch called {ref}." + ("" if branch else " Is the repository empty?"))
    tree = gh.tree(owner, name, head)
    packed = gh.tarball(owner, name, head, MAX_TARBALL)
    target.make()
    written, skipped = _unpack(target, packed)
    base = _regular(tree)
    skipped |= {p for p in base if p not in written}
    skipped |= {p for p, sha in written.items() if p in base and base[p][0] != sha}   # export-subst, LFS pointers
    skipped &= set(base)                     # a skipped path GitHub does not track as a file needs no care
    _insert_link(ctx, rel, owner, name, info["default_branch"], ref, head, base, skipped)
    special = {p for p, (_, mode) in tree.items() if mode not in ("100644", "100755")}
    left = sorted(skipped | special)
    lic = gh.license(owner, name)
    lines = [f"Cloned {owner}/{name} ({ref} at {head[:7]}) into /lab/{rel}: {len(written)} files.",
             f"Licence: {lic}." + (" Check it before reusing this code in another project."
                                   if lic in ("none found", "unknown", "NOASSERTION") else "")]
    if left:
        lines.append(f"{len(left)} entries were not copied and stay as they are on GitHub (links, submodules, large "
                     "or unusual files): " + ", ".join(left[:15]) + ("…" if len(left) > 15 else ""))
    if ref == info["default_branch"]:
        lines.append(f"Work in /lab/{rel}, then push: it goes to a new branch ({BRANCH_PREFIX}…) for a pull request, "
                     f"unless the user asks to push straight to {ref}.")
    return "\n".join(lines)


def _insert_link(ctx: Ctx, rel: str, owner: str, name: str, default: str, branch: str, head: str, base: dict,
                 skipped: set, created: bool = False) -> None:
    ctx.db.execute(
        "INSERT INTO github_links (user_id, chat_id, folder, owner, repo, default_branch, branch, base_sha, base_files,"
        " skipped, created_by_stellar, push_approved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (ctx.user_id, ctx.chat_id, rel, owner, name, default, branch, head, json.dumps(base, separators=(",", ":")),
         json.dumps(sorted(skipped)), int(created), int(created)))
    ctx.db.commit()


def _unpack(target: Folder, packed: bytes) -> tuple[dict, set]:
    """Write a GitHub tarball's regular files into a new folder. Returns (path → blob sha, paths not written)."""
    written: dict[str, str] = {}
    skipped: set[str] = set()
    total = 0
    try:
        archive = tarfile.open(fileobj=io.BytesIO(packed), mode="r:gz")
    except (tarfile.TarError, OSError) as exc:
        raise Stop("GitHub sent a download Vormir could not open. Try again.") from exc
    with archive:
        for member in archive:
            name = member.name
            if "\\" in name:                              # a file named a\b on GitHub is not a/b here
                skipped.add(name.split("/", 1)[-1])
                continue
            if "/" not in name:
                continue                                   # the top folder GitHub adds, or its pax header
            rel = name.split("/", 1)[1].strip("/")
            if not rel or member.isdir():
                continue
            if not member.isfile() or member.size > MAX_FILE * 5 or _under_skip(rel):
                skipped.add(rel)                           # links, submodules, huge files, package folders
                continue
            try:
                target.parts(f"x/{rel}")
            except Exception:
                skipped.add(rel)
                continue
            total += member.size
            if total > MAX_UNPACKED:
                raise Stop(f"This repository unpacks to more than {MAX_UNPACKED // 1_000_000} MB; Vormir works on "
                           "smaller ones.")
            fh = archive.extractfile(member)
            data = fh.read() if fh else b""
            try:
                target.put(rel, data)
            except Exception:                              # a name this system cannot hold, for example
                skipped.add(rel)
                continue
            written[rel] = blob_sha(data)
            if len(written) > MAX_WALK_FILES:
                raise Stop(f"This repository has more than {MAX_WALK_FILES} files; Vormir works on smaller ones.")
    return written, skipped


def create_repo(ctx: Ctx, name: str, private: bool = True, description: str = "", folder: str = "") -> str:
    name = str(name or "").strip()
    if not REPO_NAME.match(name) or name in (".", "..") or name.lower().endswith(".git"):
        raise Stop("A repository name uses letters, digits, '.', '-' or '_' only (up to 100), for example my-app.")
    description = re.sub(r"[\x00-\x1f]+", " ", str(description or "")).strip()[:300]
    gh = ctx.client()
    rel = _norm_folder(folder) if folder else None
    if rel is not None:
        existing = _link(ctx, rel)
        if existing is not None:
            raise Stop(f"/lab/{rel} is already linked to {existing['owner']}/{existing['repo']}.")
        _check_nesting(ctx, rel)
        local_files(ctx.folder(rel))               # it exists, is readable and is not too large
    login = _login(ctx)
    if ctx.limited(f"gh-create:{ctx.user_id}", CREATES_PER_HOUR, 3600):
        raise Stop(f"Vormir makes at most {CREATES_PER_HOUR} repositories an hour for one person. Try later.")
    _ask(ctx, "Create a GitHub repository?", [
        f"Name: {login}/{name}", f"Visibility: {'private' if private else 'PUBLIC - anyone can see it'}",
        *([f"Description: {description[:200]}"] if description else []),
        *([f"Then upload /lab/{rel} into it as the first commit"] if rel is not None else [])])
    info = gh.create_repo(name, private, description)
    owner, name = info["owner"]["login"], info["name"]
    lines = [f"Created {'private' if info.get('private') else 'public'} repository {owner}/{name}: {info['html_url']}"]
    if not (gh.app_can_use(owner, int(info["id"])) or gh.add_to_installation(owner, int(info["id"]))):
        lines.append("Vormir's GitHub App was not given this new repository, so Vormir cannot write to it yet. Ask "
                     f"the user to add it at {GH.install_url(ctx.cfg)} (Only select repositories → add it), then "
                     "call publish.")
        return "\n".join(lines)
    if rel is not None:
        lines.append(_publish_into(ctx, gh, rel, owner, name, info.get("default_branch") or "main", created=True,
                                   message="Initial commit from Vormir"))
    return "\n".join(lines)


def publish(ctx: Ctx, folder: str, repo: str, message: str = "") -> str:
    """Link a folder to an existing repository Vormir may use, and upload it on a new branch."""
    rel = _norm_folder(folder)
    if _link(ctx, rel) is not None:
        raise Stop(f"/lab/{rel} is already linked; use push.")
    _check_nesting(ctx, rel)
    local_files(ctx.folder(rel))
    gh = ctx.client()
    owner, name = parse_repo(repo, _login(ctx))
    info = gh.repo(owner, name)
    return _publish_into(ctx, gh, rel, info["owner"]["login"], info["name"], info["default_branch"], created=False,
                         message=message or "Add project files from Vormir")


def _publish_into(ctx: Ctx, gh: GH.Client, rel: str, owner: str, name: str, default: str, created: bool,
                  message: str) -> str:
    """Link the folder to the repository, bring the repository's other files into it, and push the folder.

    A repository Vormir just made takes the folder on its default branch; an existing one gets it on a new branch,
    for a pull request. Files the repository has and the folder lacks come down into the folder first, so the first
    push adds and changes files but never deletes any.
    """
    head = None
    for attempt in range(4):                       # a brand-new repository's first commit can take a moment
        head = gh.head(owner, name, default)
        if head is not None or not created:
            break
        GH.sleep(1 + attempt)
    if head is None:
        raise Stop(f"{owner}/{name} is empty (no {default} branch). Add a README on GitHub first, or let Vormir "
                   "create a new repository with create_repo, which starts with one.")
    folder = ctx.folder(rel)
    base = _regular(gh.tree(owner, name, head))
    files, _ = local_files(folder)
    missing = sorted(p for p in base if p not in files and not _under_skip(p))
    in_the_way = [p for p in missing if folder.kind(p) != "absent"]
    if in_the_way:
        raise Stop(f"{owner}/{name} has files where /lab/{rel} has links or folders: {', '.join(in_the_way[:10])}. "
                   "Move those away first; nothing was changed.")
    if len(missing) > MAX_PULL_FILES:
        raise Stop(f"{owner}/{name} has {len(missing)} files that /lab/{rel} lacks. Clone the repository into a new "
                   "folder, copy your files into it, and push from there.")
    for path in missing:
        folder.put(path, gh.blob(owner, name, base[path][0]))
    branch = default if created else _free_branch(gh, owner, name, f"upload-{rel.replace('/', '-')}"
                                                  if rel != "." else "upload")
    _insert_link(ctx, rel, owner, name, default, branch, head, base, set(), created)
    note = (f"Linked /lab/{rel} to {owner}/{name}" + (f"; brought down {len(missing)} files the repository had "
                                                      f"and the folder lacked ({', '.join(missing[:10])}"
                                                      f"{'…' if len(missing) > 10 else ''})." if missing else "."))
    try:
        return note + "\n" + push(ctx, rel, message, branch=branch, _first=True)
    except (Stop, GH.GitHubError) as exc:
        return f"{note}\nThe upload did not happen: {exc}"


def _free_branch(gh: GH.Client, owner: str, name: str, wanted: str) -> str:
    """A vormir/ branch name not yet on GitHub."""
    base = branch_name(wanted)
    for n in range(1, 30):
        candidate = base if n == 1 else f"{base[:56]}-{n}"
        if gh.head(owner, name, candidate) is None:
            return candidate
    raise Stop("Could not find a free branch name; give push a branch name.")


def changes(ctx: Ctx, folder: str) -> str:
    row = _need_link(ctx, _norm_folder(folder))
    ch = local_changes(ctx.folder(row["folder"]), json.loads(row["base_files"]), set(json.loads(row["skipped"])))
    if ch.empty and not ch.held and not ch.blocked:
        return f"/lab/{row['folder']} has no changes since {row['base_sha'][:7]} on {row['owner']}/{row['repo']}."
    return _describe(row, ch)


def _describe(row, ch: Changes) -> str:
    lines = [f"/lab/{row['folder']} compared with {row['owner']}/{row['repo']} at {row['base_sha'][:7]} "
             f"(branch {row['branch']}):"]
    for label, items in (("new", ch.added), ("changed", ch.modified), ("removed", ch.deleted)):
        if items:
            lines.append(f"{label} ({len(items)}): " + ", ".join(items[:40]) + ("…" if len(items) > 40 else ""))
    for path, why in ch.held[:30]:
        lines.append(f"not uploaded: {path} - {why}")
    for why in ch.blocked:
        lines.append(f"BLOCKED: {why}")
    return "\n".join(lines)


def _remote_changes(gh: GH.Client, row, base: dict, head: str) -> tuple[dict, dict]:
    tree = _regular(gh.tree(row["owner"], row["repo"], head))
    changed = {p: v for p, v in tree.items() if base.get(p, [None])[0] != v[0]}
    gone = {p: None for p in base if p not in tree}
    return tree, {**changed, **gone}


def _bring_down(gh: GH.Client, row, folder: Folder, base: dict, skipped: set, head: str,
                prefer: str = "") -> tuple[dict, list, list]:
    """Write the remote's changes since the base into the folder. Returns (new base, written, conflicts kept)."""
    tree, remote = _remote_changes(gh, row, base, head)
    if not remote:
        return tree, [], []
    local = local_changes(folder, base, skipped)
    held = {p for p, _ in local.held}
    conflicts: list[str] = []
    in_the_way: list[str] = []
    for path in sorted(remote):
        theirs = remote[path]
        if path in local.put:
            if theirs is None or blob_sha(local.put[path]) != theirs[0]:
                conflicts.append(path)
        elif path in local.deleted:
            if theirs is not None:
                conflicts.append(path)
        elif path in held and path in base:
            # Changed here but not uploadable (a link now, say), and changed there.
            (in_the_way if folder.kind(path) == "other" else conflicts).append(path)
        elif theirs is not None and path not in base:
            # New on GitHub. Whatever already sits at that path here (an ignored or secret file, say) is the
            # user's: the same content is fine, anything else is a conflict, never a silent overwrite.
            here = folder.kind(path)
            if here == "other":
                in_the_way.append(path)
            elif here == "file":
                try:
                    same = blob_sha(folder.get(path, MAX_FILE * 5)) == theirs[0]
                except Exception:
                    same = False
                if not same:
                    conflicts.append(path)
    if in_the_way:
        raise Stop("GitHub has files where this folder has links, folders or special files: "
                   + ", ".join(in_the_way[:20]) + ". Move those away and try again; nothing was changed.")
    if conflicts and prefer not in ("remote", "local"):
        raise Stop("The same files changed here and on GitHub: " + ", ".join(conflicts[:30])
                   + (". " if len(conflicts) <= 30 else "… ")
                   + "Nothing was changed. Look at both versions, then call pull with prefer='remote' (take GitHub's "
                   "version of those files) or prefer='local' (keep this folder's version; the next push replaces "
                   "GitHub's).")
    todo = {p: v for p, v in remote.items() if p not in skipped and not (p in conflicts and prefer == "local")}
    downloads = [p for p, v in todo.items() if v is not None]
    if len(downloads) > MAX_PULL_FILES:
        raise Stop(f"{len(downloads)} files changed on GitHub; Vormir brings down at most {MAX_PULL_FILES} at "
                   "once. Clone the repository again into a new folder instead.")
    # Everything is downloaded before anything is written, so a broken connection leaves the folder as it was.
    blobs = {p: gh.blob(row["owner"], row["repo"], todo[p][0]) for p in downloads}
    written = []
    for path, v in sorted(todo.items()):
        if v is None:
            try:
                folder.remove(path)
            except FileNotFoundError:
                pass
        else:
            folder.put(path, blobs[path])
        written.append(path)
    kept = [p for p in conflicts if prefer == "local"]
    return tree, written, kept


def _after_finished_pr(ctx: Ctx, gh: GH.Client, row, prefer: str = ""):
    """A link whose pull request was merged or closed follows the default branch again: GitHub's default branch
    comes down into the folder, so the next push starts a fresh branch from it. Returns (row, note)."""
    if not row["pr_number"] or not row["branch"].startswith(OUR_BRANCHES):
        return row, ""
    pr = gh.pr(row["owner"], row["repo"], int(row["pr_number"]))
    if pr.get("state") == "open":
        return row, ""
    head = gh.head(row["owner"], row["repo"], row["default_branch"])
    if head is None:
        return row, ""
    base, skipped = json.loads(row["base_files"]), set(json.loads(row["skipped"]))
    tree, written, _ = _bring_down(gh, row, ctx.folder(row["folder"]), base, skipped, head, prefer)
    _save_base(ctx, row["id"], head, tree, branch=row["default_branch"], pr_number=None)
    what = "merged" if pr.get("merged") else "closed"
    note = (f"Pull request #{row['pr_number']} was {what}, so /lab/{row['folder']} now follows "
            f"{row['default_branch']} ({head[:7]})" + (f"; {len(written)} files came down." if written else "."))
    return _link(ctx, row["folder"]), note


def pull(ctx: Ctx, folder: str, prefer: str = "") -> str:
    row = _need_link(ctx, _norm_folder(folder))
    if prefer not in ("", "remote", "local"):
        raise Stop("prefer is 'remote', 'local' or empty.")
    with _link_lock(row["id"]):
        row = _link(ctx, row["folder"])
        gh = ctx.client()
        row, note = _after_finished_pr(ctx, gh, row, prefer)
        head = gh.head(row["owner"], row["repo"], row["branch"])
        if head is None:
            if row["branch"].startswith(OUR_BRANCHES):
                return _join(note, f"{row['branch']} is not on GitHub yet (the next push makes it), so there is "
                                   "nothing to pull.")
            raise Stop(f"The branch {row['branch']} is gone from {row['owner']}/{row['repo']}.")
        if head == row["base_sha"]:
            return _join(note, f"/lab/{row['folder']} is up to date with {row['branch']} ({head[:7]}).")
        base, skipped = json.loads(row["base_files"]), set(json.loads(row["skipped"]))
        tree, written, kept = _bring_down(gh, row, ctx.folder(row["folder"]), base, skipped, head, prefer)
        _save_base(ctx, row["id"], head, tree)
    text = f"Pulled {row['branch']} to {head[:7]}: {len(written)} files updated in /lab/{row['folder']}."
    if written:
        text += " " + ", ".join(written[:30]) + ("…" if len(written) > 30 else "")
    if kept:
        text += f"\nKept this folder's version of {', '.join(kept)}; the next push puts it on GitHub."
    return _join(note, text)


def _join(*parts: str) -> str:
    return "\n".join(p for p in parts if p)


def push(ctx: Ctx, folder: str, message: str, branch: str = "", _first: bool = False) -> str:
    rel = _norm_folder(folder)
    row = _need_link(ctx, rel)
    message = re.sub(r"\x00", "", str(message or "")).strip()
    if not message:
        raise Stop("Give a commit message that says what changed, for example 'Add login page'.")
    if ctx.limited(f"gh-push:{ctx.user_id}", PUSHES_PER_HOUR, 3600):
        raise Stop(f"Vormir pushes at most {PUSHES_PER_HOUR} times an hour for one person. Try later.")
    with _link_lock(row["id"]):
        row = _link(ctx, rel)
        gh = ctx.client()
        row, note = _after_finished_pr(ctx, gh, row)
        target, new_branch, ask_every_time = _push_target(gh, row, branch, message)
        folder_ = ctx.folder(rel)
        base, skipped = json.loads(row["base_files"]), set(json.loads(row["skipped"]))
        ch = local_changes(folder_, base, skipped)
        if ch.blocked:
            raise Stop("Nothing was pushed. " + "; ".join(ch.blocked) + ". Take secrets out of the files (keep them "
                       "in a .env file, which Vormir never uploads) and push again.")
        if ch.empty:
            held = ("\n" + "\n".join(f"not uploaded: {p} - {w}" for p, w in ch.held[:20])) if ch.held else ""
            return _join(note, f"Nothing to push: /lab/{rel} matches {row['owner']}/{row['repo']} at "
                               f"{row['base_sha'][:7]}.{held}")
        # One click covers a folder's ordinary pushes. Removing files, a very large change, or a branch others
        # use (pushes straight to it) asks again every time.
        removes_much = len(ch.deleted) > 5 or (len(ch.deleted) > 1 and 2 * len(ch.deleted) >= len(base))
        ask_again = ask_every_time or removes_much or len(ch.put) > 200
        if ask_again or not row["push_approved"]:
            listed = ch.added + ch.modified
            info = gh.repo(row["owner"], row["repo"])
            _ask(ctx, "Push to GitHub?", [
                f"Repository: {row['owner']}/{row['repo']} ({'private' if info.get('private') else 'PUBLIC'})",
                f"Branch: {target}" + (" (new)" if new_branch else
                                       " - the branch others use" if target == row["default_branch"] else ""),
                f"Commit: {message[:200]}",
                f"{len(ch.added)} new, {len(ch.modified)} changed, {len(ch.deleted)} removed files",
                *(["Adds or changes: " + ", ".join(listed[:12]) + ("…" if len(listed) > 12 else "")] if listed else []),
                *(["REMOVES: " + ", ".join(ch.deleted[:20]) + ("…" if len(ch.deleted) > 20 else "")]
                  if ch.deleted else [])])
            if not ask_every_time and not row["push_approved"]:
                ctx.db.execute("UPDATE github_links SET push_approved = 1 WHERE id = ?", (row["id"],))
                ctx.db.commit()
        expected = row["base_sha"]
        if new_branch:
            if gh.head(row["owner"], row["repo"], target) is None:
                try:
                    gh.create_branch(row["owner"], row["repo"], target, row["base_sha"])
                except GH.GitHubError as exc:
                    if exc.status != 422:              # 422: made meanwhile; checked just below
                        raise
            if gh.head(row["owner"], row["repo"], target) != row["base_sha"]:
                raise Stop(f"A branch called {target} already exists on GitHub with other work. Give push another "
                           "branch name.")
        pulled: list = []
        new_sha = None
        for _ in range(3):
            modes = {p: v[1] for p, v in base.items()}
            try:
                new_sha = gh.commit_changes(row["owner"], row["repo"], target,
                                            {**ch.put, **{p: None for p in ch.deleted}}, message[:5000], expected,
                                            modes)
                break
            except GH.Moved as moved:
                # Someone pushed meanwhile. Their changes come down first (stopping if a file changed on both
                # sides), then the commit is made again on top of theirs.
                if not moved.head:
                    raise Stop(f"The branch {target} is gone from GitHub; push again to make it anew.") from moved
                tree, written, _ = _bring_down(gh, row, folder_, base, skipped, moved.head)
                pulled += written
                base, expected = tree, moved.head
                _save_base(ctx, row["id"], moved.head, tree, branch=target)
                ch = local_changes(folder_, base, skipped)
                if ch.blocked:
                    raise Stop("Nothing was pushed. " + "; ".join(ch.blocked) + ".") from moved
                if ch.empty:
                    break
        else:
            raise Stop("The branch kept changing on GitHub while Vormir pushed. Try again in a minute.")
        if new_sha is None:
            return _join(note, f"Nothing new to push to {target}" + (
                f" after bringing down GitHub's changes ({', '.join(pulled[:20])})." if pulled else "."))
        new_base = dict(base)
        for path, data in ch.put.items():
            new_base[path] = [blob_sha(data), new_base.get(path, [None, "100644"])[1]]
        for path in ch.deleted:
            new_base.pop(path, None)
        _save_base(ctx, row["id"], new_sha, new_base, branch=target)
    lines = [note, f"Pushed to {row['owner']}/{row['repo']} on {target}: commit {new_sha[:7]} \"{message[:80]}\" "
                   f"({len(ch.added)} new, {len(ch.modified)} changed, {len(ch.deleted)} removed).",
             _web(row["owner"], row["repo"], f"/commit/{new_sha}")]
    if pulled:
        lines.append(f"GitHub had newer changes, brought down first: {', '.join(pulled[:20])}.")
    if ch.held:
        lines.append("Not uploaded: " + "; ".join(f"{p} ({w})" for p, w in ch.held[:15]))
    if target != row["default_branch"] and not (row["pr_number"] and row["branch"] == target):
        lines.append(f"It is on its own branch, {target}: open_pr proposes merging it into {row['default_branch']}.")
    return _join(*lines)


def _push_target(gh: GH.Client, row, branch: str, message: str) -> tuple[str, bool, bool]:
    """(branch to push to, does it need making, must the user approve this push itself)."""
    owner, name, current = row["owner"], row["repo"], row["branch"]
    if branch:
        branch = str(branch).strip().removeprefix("refs/heads/")
        if not valid_branch(branch):
            raise Stop(f"{branch!r} is not a branch name.")
    if branch and branch != current:
        if not branch.startswith(OUR_BRANCHES) and gh.head(owner, name, branch) is not None:
            raise Stop(f"/lab/{row['folder']} follows {current}, not {branch}. To work on {branch}, clone it into a new "
                       "folder with clone(branch=...).")
        wanted = branch_name(branch)
        if wanted != current:
            if gh.head(owner, name, wanted) is not None:
                raise Stop(f"{wanted} already exists on GitHub. Clone it into a new folder with clone(branch=...), "
                           "or give push a new branch name.")
            return wanted, True, False
    if current.startswith(OUR_BRANCHES):
        return current, gh.head(owner, name, current) is None, False
    if branch == current:
        # The user asked for this branch by name (often main): each push waits for their yes, unless Vormir made
        # the repository for them.
        return current, False, not row["created_by_stellar"]
    if row["created_by_stellar"]:
        return current, False, False
    return _free_branch(gh, owner, name, message), True, False


def open_pr(ctx: Ctx, folder: str, title: str, body: str = "") -> str:
    row = _need_link(ctx, _norm_folder(folder))
    title = str(title or "").strip()
    if not title:
        raise Stop("Give the pull request a title.")
    if row["branch"] == row["default_branch"]:
        raise Stop(f"/lab/{row['folder']} pushes straight to {row['default_branch']}, so there is nothing to merge. "
                   "Push to a new branch first (push with branch='vormir/…').")
    gh = ctx.client()
    if gh.head(row["owner"], row["repo"], row["branch"]) is None:
        raise Stop(f"{row['branch']} is not on GitHub yet: push first.")
    _ask(ctx, "Open a pull request?", [f"Repository: {row['owner']}/{row['repo']}",
                                        f"Merge {row['branch']} into {row['default_branch']}", f"Title: {title[:200]}"])
    pr = gh.open_pr(row["owner"], row["repo"], row["branch"], row["default_branch"], title[:250],
                    (body or "")[:60000] + "\n\n_Opened by Vormir for @" + _login(ctx) + "._")
    ctx.db.execute("UPDATE github_links SET pr_number = ? WHERE id = ?", (int(pr["number"]), row["id"]))
    ctx.db.commit()
    already = "already open" if pr.get("existing") else "opened"
    return f"Pull request #{pr['number']} {already}: {pr['html_url']}\nUse pr_status to see its checks and reviews."


def _pr_for(ctx: Ctx, gh: GH.Client, folder: str, repo: str, number: int) -> tuple[str, str, int]:
    if repo:
        owner, name = parse_repo(repo, _login(ctx))
        if not number:
            raise Stop("Give the pull request's number.")
        return owner, name, int(number)
    row = _need_link(ctx, _norm_folder(folder))
    if number:
        return row["owner"], row["repo"], int(number)
    if row["pr_number"]:
        return row["owner"], row["repo"], int(row["pr_number"])
    found = gh.find_pr(row["owner"], row["repo"], row["branch"])
    if not found:
        raise Stop(f"There is no pull request for {row['branch']} yet; use open_pr.")
    return row["owner"], row["repo"], int(found["number"])


def pr_status(ctx: Ctx, folder: str = "", repo: str = "", number: int = 0) -> str:
    gh = ctx.client()
    owner, name, number = _pr_for(ctx, gh, folder, repo, number)
    pr = gh.pr(owner, name, number)
    state = "merged" if pr.get("merged") else pr.get("state")
    lines = [f"#{number} {pr.get('title')} - {state}; {pr['head']['ref']} → {pr['base']['ref']}; {pr.get('html_url')}"]
    if state == "open":
        mergeable = pr.get("mergeable")
        lines.append("Mergeable: " + {True: "yes", False: "no (conflicts with the base branch)",
                                       None: "GitHub is still working it out"}[mergeable]
                     + f" ({pr.get('mergeable_state') or 'unknown'}).")
    checks = gh.pr_checks(owner, name, pr["head"]["sha"])
    if checks:
        bad = [c for c in checks if c["state"] in ("failure", "error", "timed_out", "cancelled", "action_required")]
        waiting = [c for c in checks if c["state"] in ("queued", "in_progress", "pending", "waiting", "requested")]
        lines.append(f"Checks: {len(checks)} ({len(bad)} failing, {len(waiting)} still running).")
        lines += [f"- {c['name']}: {c['state']}" for c in checks[:30]]
    else:
        lines.append("Checks: none reported.")
    reviews = gh.pr_reviews(owner, name, number)
    if reviews:
        latest = {}
        for r in reviews:
            latest[(r.get("user") or {}).get("login")] = r.get("state")
        lines.append("Reviews: " + ", ".join(f"@{u}: {s.lower().replace('_', ' ')}" for u, s in latest.items()))
    return "\n".join(lines)


def merge(ctx: Ctx, folder: str = "", repo: str = "", number: int = 0, method: str = "squash") -> str:
    if method not in ("squash", "merge", "rebase"):
        raise Stop("method is squash, merge or rebase.")
    gh = ctx.client()
    owner, name, number = _pr_for(ctx, gh, folder, repo, number)
    pr = gh.pr(owner, name, number)
    if pr.get("merged"):
        return f"#{number} is already merged."
    if pr.get("state") != "open":
        raise Stop(f"#{number} is closed, so it cannot be merged.")
    if pr.get("mergeable") is False:
        raise Stop(f"#{number} conflicts with {pr['base']['ref']}; GitHub will not merge it until that is fixed.")
    head_sha = str((pr.get("head") or {}).get("sha") or "")
    _ask(ctx, "Merge this pull request?", [f"{owner}/{name} #{number}: {str(pr.get('title'))[:200]}",
                                            f"{pr['head']['ref']} → {pr['base']['ref']} ({method}), at commit "
                                            f"{head_sha[:7]}", "This changes the base branch on GitHub."])
    gh.merge_pr(owner, name, number, method, head_sha)
    return f"Merged #{number} into {pr['base']['ref']} ({method}). {pr.get('html_url')}"


def unlink(ctx: Ctx, folder: str) -> str:
    row = _need_link(ctx, _norm_folder(folder))
    ctx.db.execute("DELETE FROM github_links WHERE id = ?", (row["id"],))
    ctx.db.commit()
    return (f"/lab/{row['folder']} is no longer linked to {row['owner']}/{row['repo']}. Its files stay in the folder "
            "and on GitHub.")


ACTIONS = ("status", "list_repos", "read", "clone", "create_repo", "publish", "changes", "pull", "push", "open_pr",
           "pr_status", "merge", "unlink")


def run(ctx: Ctx, action: str, **a) -> str:
    """One github tool call. Returns text for the model; raises Stop or GitHubError with a sentence it can act on."""
    action = str(action or "").strip().lower()
    folder = a.get("folder") or ""
    if action == "status":
        return status(ctx)
    if action == "list_repos":
        return list_repos(ctx)
    if action == "read":
        return read(ctx, a.get("repo") or "", a.get("path") or "", a.get("branch") or "")
    if action == "clone":
        return clone(ctx, a.get("repo") or "", folder, a.get("branch") or "")
    if action == "create_repo":
        return create_repo(ctx, a.get("name") or "", bool(a.get("private", True)), a.get("description") or "", folder)
    if action == "publish":
        if not folder or not a.get("repo"):
            raise Stop("publish needs folder (in /lab) and repo (owner/name).")
        return publish(ctx, folder, a["repo"], a.get("message") or "")
    if action in ("changes", "pull", "push", "open_pr", "unlink") and not folder:
        links = _links(ctx)
        if len(links) != 1:
            raise Stop(f"Say which folder (in /lab) for {action}." + (" Linked: " + ", ".join(
                r["folder"] for r in links) if links else " No folder is linked yet."))
        folder = links[0]["folder"]
    if action == "changes":
        return changes(ctx, folder)
    if action == "pull":
        return pull(ctx, folder, a.get("prefer") or "")
    if action == "push":
        return push(ctx, folder, a.get("message") or "", a.get("branch") or "")
    if action == "open_pr":
        return open_pr(ctx, folder, a.get("title") or "", a.get("body") or "")
    if action == "pr_status":
        return pr_status(ctx, folder, a.get("repo") or "", int(a.get("number") or 0))
    if action == "merge":
        return merge(ctx, folder, a.get("repo") or "", int(a.get("number") or 0), a.get("method") or "squash")
    if action == "unlink":
        return unlink(ctx, folder)
    raise Stop(f"Unknown action {action!r}. Use one of: {', '.join(ACTIONS)}.")
