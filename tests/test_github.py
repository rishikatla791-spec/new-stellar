"""GitHub (2026-12-14): connecting an account, tokens, and the github tool's clone / push / pull / pull requests.

Nothing here reaches github.com: FakeGitHub stands in for GitHub's REST API with a small in-memory git (blobs,
trees, commits, branches, pull requests), so every path - including someone pushing meanwhile, the same file
changed on both sides, and refused approvals - runs for real against it.

Run: python -m unittest tests.test_github
"""
import base64
import hashlib
import io
import json
import os
import re
import sqlite3
import sys
import tarfile
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import github_api as GH  # noqa: E402
import github_link as GL  # noqa: E402

API = "https://api.github.com"


def sha1(data: bytes) -> str:
    return hashlib.sha1(data).hexdigest()


class Resp:
    def __init__(self, status: int, body=None, raw: bytes = b"", headers=None):
        self.status_code = status
        self._body = body
        self.headers = headers or {}
        self.content = raw or (json.dumps(body).encode() if body is not None else b"")

    def json(self):
        if self._body is None:
            raise ValueError("no JSON")
        return self._body

    def iter_content(self, size):
        for i in range(0, len(self.content), size):
            yield self.content[i:i + size]

    def close(self):
        pass


class FakeGitHub:
    """GitHub's REST API, as much of it as Stellar uses, over an in-memory git."""

    def __init__(self, login="octo"):
        self.login, self.user_id = login, 4242
        self.blobs, self.trees, self.commits = {}, {}, {}
        self.repos = {}                     # (owner, name) -> repo dict
        self.selected = set()               # repository ids the app was given
        self.selection = "selected"
        self.allow_add = True               # PUT /user/installations/../repositories/.. works
        self.installed = True
        self.prs = []
        self.access, self.refresh = {}, {}  # token -> expiry; refresh token -> valid
        self.calls = []
        self.inject = []                    # (method, path regex, Resp) answered once instead of the real thing
        self.revoked = []
        self.oauth_calls = 0
        self.lock = threading.Lock()
        self.n = 0
        self.issue("tok-start")

    # --- git -------------------------------------------------------------------------------------------
    def put_blob(self, data: bytes) -> str:
        sha = GL.blob_sha(data)
        self.blobs[sha] = data
        return sha

    def put_tree(self, flat: dict) -> str:
        sha = sha1(json.dumps(sorted(flat.items())).encode())
        self.trees[sha] = dict(flat)
        return sha

    def put_commit(self, tree: str, parents: list, message: str) -> str:
        self.n += 1
        sha = sha1(json.dumps([tree, parents, message, self.n]).encode())
        self.commits[sha] = {"tree": tree, "parents": parents, "message": message}
        return sha

    def add_repo(self, name, files, owner=None, private=True, default="main", selected=True, modes=None):
        owner = owner or self.login
        self.n += 1
        flat = {p: (self.put_blob(d), (modes or {}).get(p, "100644")) for p, d in files.items()}
        commit = self.put_commit(self.put_tree(flat), [], "init")
        repo = {"id": 1000 + self.n, "name": name, "owner": owner, "private": private, "default_branch": default,
                "refs": {default: commit}, "license": None}
        self.repos[(owner, name)] = repo
        if selected:
            self.selected.add(repo["id"])
        return repo

    def files(self, name, branch="main", owner=None) -> dict:
        repo = self.repos[(owner or self.login, name)]
        flat = self.trees[self.commits[repo["refs"][branch]]["tree"]]
        return {p: self.blobs[s] for p, (s, m) in flat.items() if m != "120000"}

    def someone_pushes(self, name, branch, changes, owner=None):
        repo = self.repos[(owner or self.login, name)]
        head = repo["refs"][branch]
        flat = dict(self.trees[self.commits[head]["tree"]])
        for path, data in changes.items():
            if data is None:
                flat.pop(path, None)
            else:
                flat[path] = (self.put_blob(data), flat.get(path, (None, "100644"))[1])
        repo["refs"][branch] = self.put_commit(self.put_tree(flat), [head], "someone else")

    def issue(self, token, seconds=8 * 3600):
        self.access[token] = time.time() + seconds

    # --- transport -------------------------------------------------------------------------------------
    def request(self, method, url, headers=None, json=None, params=None, data=None, timeout=None, auth=None,
                stream=False):
        with self.lock:
            return self._request(method, url, headers or {}, json, params or {}, data or {}, auth)

    def _request(self, method, url, headers, body, params, form, auth):
        parts = urlsplit(url)
        path = parts.path
        params = {**{k: v[0] for k, v in parse_qs(parts.query).items()}, **params}
        self.calls.append((method, path))
        for i, (m, rx, resp) in enumerate(self.inject):
            if m == method and re.search(rx, path):
                del self.inject[i]
                return resp
        if url.startswith("https://github.com/login/oauth/access_token"):
            return self._oauth(form)
        if path.startswith("/applications/") and method == "DELETE":
            self.revoked.append(body["access_token"])
            return Resp(204)
        token = (headers.get("Authorization") or "").removeprefix("Bearer ")
        if self.access.get(token, 0) < time.time():
            return Resp(401, {"message": "Bad credentials"})
        return self._api(method, path, body or {}, params)

    def _oauth(self, form):
        self.oauth_calls += 1
        if form.get("grant_type") == "refresh_token":
            if not self.refresh.pop(form.get("refresh_token"), False):
                return Resp(200, {"error": "bad_refresh_token"})
        elif form.get("code") != "good-code":
            return Resp(200, {"error": "bad_verification_code"})
        self.n += 1
        access, refresh = f"tok-{self.n}", f"ref-{self.n}"
        self.issue(access)
        self.refresh[refresh] = True
        return Resp(200, {"access_token": access, "refresh_token": refresh, "expires_in": 28800,
                          "refresh_token_expires_in": 15811200, "token_type": "bearer"})

    def _repo_json(self, repo):
        full = f"{repo['owner']}/{repo['name']}"
        return {"id": repo["id"], "name": repo["name"], "full_name": full, "owner": {"login": repo["owner"]},
                "private": repo["private"], "default_branch": repo["default_branch"], "archived": False,
                "html_url": f"https://github.com/{full}", "description": "", "pushed_at": "2026-12-01T00:00:00Z"}

    def _visible(self, repo):
        return repo["id"] in self.selected or self.selection == "all"

    def _api(self, method, path, body, params):
        if path == "/user":
            return Resp(200, {"login": self.login, "id": self.user_id})
        if path == "/user/installations":
            insts = [{"id": 7, "account": {"login": self.login}, "repository_selection": self.selection}]
            return Resp(200, {"total_count": len(insts) if self.installed else 0,
                              "installations": insts if self.installed else []})
        m = re.fullmatch(r"/user/installations/7/repositories", path)
        if m:
            repos = [self._repo_json(r) for r in self.repos.values() if self._visible(r)]
            page = int(params.get("page", 1))
            return Resp(200, {"repositories": repos[(page - 1) * 100:page * 100]})
        m = re.fullmatch(r"/user/installations/7/repositories/(\d+)", path)
        if m and method == "PUT":
            if not self.allow_add:
                return Resp(403, {"message": "Resource not accessible by integration"})
            self.selected.add(int(m.group(1)))
            return Resp(204)
        if path == "/user/repos" and method == "POST":
            if (self.login, body["name"]) in self.repos:
                return Resp(422, {"message": "Repository creation failed.",
                                  "errors": [{"message": "name already exists on this account"}]})
            repo = self.add_repo(body["name"], {"README.md": f"# {body['name']}\n".encode()},
                                 private=body["private"], selected=False)
            return Resp(201, self._repo_json(repo))
        m = re.fullmatch(r"/repos/([^/]+)/([^/]+)(/.*)?", path)
        if not m:
            return Resp(404, {"message": "Not Found"})
        repo = self.repos.get((m.group(1), m.group(2)))
        if repo is None or not (self._visible(repo) or not repo["private"]):
            return Resp(404, {"message": "Not Found"})
        return self._repo_api(method, repo, m.group(3) or "", body, params)

    def _repo_api(self, method, repo, rest, body, params):
        if rest == "":
            return Resp(200, self._repo_json(repo))
        if rest != "" and method != "GET" and not self._visible(repo):
            return Resp(403, {"message": "Resource not accessible by integration"})
        if rest == "/license":
            return Resp(200, {"license": {"spdx_id": repo["license"]}}) if repo["license"] else \
                Resp(404, {"message": "Not Found"})
        m = re.fullmatch(r"/git/ref/heads/(.+)", rest)
        if m:
            sha = repo["refs"].get(m.group(1))
            return Resp(200, {"object": {"sha": sha}}) if sha else Resp(404, {"message": "Not Found"})
        m = re.fullmatch(r"/git/commits/(\w+)", rest)
        if m and method == "GET":
            c = self.commits[m.group(1)]
            return Resp(200, {"sha": m.group(1), "tree": {"sha": c["tree"]}})
        m = re.fullmatch(r"/git/trees/(\w+)", rest)
        if m and method == "GET":
            flat = self.trees[m.group(1)]
            dirs = {"/".join(p.split("/")[:i]) for p in flat for i in range(1, p.count("/") + 1)}
            entries = [{"path": d, "type": "tree", "mode": "040000", "sha": "0" * 40} for d in sorted(dirs)]
            entries += [{"path": p, "type": "commit" if mode == "160000" else "blob", "mode": mode, "sha": s}
                        for p, (s, mode) in sorted(flat.items())]
            return Resp(200, {"sha": m.group(1), "tree": entries, "truncated": False})
        m = re.fullmatch(r"/git/blobs/(\w+)", rest)
        if m and method == "GET":
            return Resp(200, {"content": base64.b64encode(self.blobs[m.group(1)]).decode(), "encoding": "base64"})
        if rest == "/git/blobs" and method == "POST":
            return Resp(201, {"sha": self.put_blob(base64.b64decode(body["content"]))})
        if rest == "/git/trees" and method == "POST":
            flat = dict(self.trees[body["base_tree"]])
            for e in body["tree"]:
                if e["sha"] is None:
                    flat.pop(e["path"], None)
                else:
                    flat[e["path"]] = (e["sha"], e["mode"])
            return Resp(201, {"sha": self.put_tree(flat)})
        if rest == "/git/commits" and method == "POST":
            return Resp(201, {"sha": self.put_commit(body["tree"], body["parents"], body["message"])})
        if rest == "/git/refs" and method == "POST":
            name = body["ref"].removeprefix("refs/heads/")
            if name in repo["refs"]:
                return Resp(422, {"message": "Reference already exists"})
            repo["refs"][name] = body["sha"]
            return Resp(201, {"ref": body["ref"]})
        m = re.fullmatch(r"/git/refs/heads/(.+)", rest)
        if m and method == "PATCH":
            current = repo["refs"].get(m.group(1))
            if current is None:
                return Resp(422, {"message": "Reference does not exist"})
            if not body.get("force") and self.commits[body["sha"]]["parents"][:1] != [current]:
                return Resp(422, {"message": "Update is not a fast forward"})
            changed = self._diff(current, body["sha"])
            if any(p.startswith(".github/workflows/") for p in changed):
                return Resp(422, {"message": "refusing to allow a GitHub App to create or update workflow"})
            repo["refs"][m.group(1)] = body["sha"]
            return Resp(200, {"object": {"sha": body["sha"]}})
        m = re.fullmatch(r"/tarball/(\w+)", rest)
        if m:
            return Resp(200, raw=self.tarball(repo, m.group(1)))
        return self._pulls(method, repo, rest, body, params)

    def _diff(self, a, b):
        ta, tb = self.trees[self.commits[a]["tree"]], self.trees[self.commits[b]["tree"]]
        return {p for p in set(ta) | set(tb) if ta.get(p) != tb.get(p)}

    def tarball(self, repo, sha, extra=None):
        flat = self.trees[self.commits[sha]["tree"]]
        top = f"{repo['owner']}-{repo['name']}-{sha[:7]}"
        out = io.BytesIO()
        with tarfile.open(fileobj=out, mode="w:gz", format=tarfile.PAX_FORMAT) as tar:
            tar.addfile(tarfile.TarInfo(top + "/"))
            for p, (s, mode) in sorted(flat.items()):
                info = tarfile.TarInfo(f"{top}/{p}")
                if mode == "120000":
                    info.type, info.linkname = tarfile.SYMTYPE, self.blobs[s].decode()
                    tar.addfile(info)
                    continue
                if mode == "160000":
                    continue
                data = self.blobs[s]
                info.size, info.mode = len(data), 0o755 if mode == "100755" else 0o644
                tar.addfile(info, io.BytesIO(data))
            for info, data in extra or []:
                tar.addfile(info, io.BytesIO(data) if data is not None else None)
        return out.getvalue()

    def _pr_json(self, pr):
        repo = pr["repo"]
        return {"number": pr["number"], "title": pr["title"], "state": pr["state"], "merged": pr["merged"],
                "mergeable": True, "mergeable_state": "clean",
                "html_url": f"https://github.com/{repo['owner']}/{repo['name']}/pull/{pr['number']}",
                "head": {"ref": pr["head"], "sha": repo["refs"].get(pr["head"], "")}, "base": {"ref": pr["base"]}}

    def _pulls(self, method, repo, rest, body, params):
        mine = [p for p in self.prs if p["repo"] is repo]
        if rest == "/pulls" and method == "POST":
            if any(p["head"] == body["head"] and p["state"] == "open" for p in mine):
                return Resp(422, {"message": "Validation Failed", "errors": [
                    {"message": f"A pull request already exists for {repo['owner']}:{body['head']}."}]})
            if repo["refs"].get(body["head"]) == repo["refs"].get(body["base"]):
                return Resp(422, {"message": "Validation Failed", "errors": [
                    {"message": f"No commits between {body['base']} and {body['head']}"}]})
            pr = {"repo": repo, "number": len(self.prs) + 1, "title": body["title"], "head": body["head"],
                  "base": body["base"], "body": body["body"], "state": "open", "merged": False}
            self.prs.append(pr)
            return Resp(201, self._pr_json(pr))
        if rest == "/pulls" and method == "GET":
            head = params.get("head", "").split(":", 1)[-1]
            state = params.get("state", "open")
            found = [self._pr_json(p) for p in mine if p["head"] == head and (state == "all" or p["state"] == state)]
            return Resp(200, found)
        m = re.fullmatch(r"/pulls/(\d+)(/merge|/reviews)?", rest)
        if m:
            pr = next((p for p in mine if p["number"] == int(m.group(1))), None)
            if pr is None:
                return Resp(404, {"message": "Not Found"})
            if m.group(2) == "/reviews":
                return Resp(200, [{"user": {"login": "reviewer"}, "state": "APPROVED"}])
            if m.group(2) == "/merge" and method == "PUT":
                head = repo["refs"][pr["head"]]
                if body.get("sha") and body["sha"] != head:
                    return Resp(409, {"message": "Head branch was modified. Review and try the merge again."})
                base = repo["refs"][pr["base"]]
                repo["refs"][pr["base"]] = self.put_commit(self.commits[head]["tree"], [base], "squash")
                pr["state"], pr["merged"] = "closed", True
                return Resp(200, {"merged": True})
            return Resp(200, self._pr_json(pr))
        if re.fullmatch(r"/commits/\w+/check-runs", rest):
            return Resp(200, {"check_runs": [{"name": "tests", "status": "completed", "conclusion": "success"}]})
        if re.fullmatch(r"/commits/\w+/status", rest):
            return Resp(200, {"statuses": []})
        return Resp(404, {"message": "Not Found"})


class Base(unittest.TestCase):
    """A fake GitHub, an encrypted account for user 1, and a chat workspace (/lab) on disk."""

    def setUp(self):
        import app as A
        from cryptography.fernet import Fernet
        self.A = A
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.lab = self.base / "lab"
        self.lab.mkdir()
        self.gh = FakeGitHub()
        for p in (patch.object(GH, "http", self.gh.request), patch.object(GH, "sleep", lambda s: None)):
            p.start()
            self.addCleanup(p.stop)
        self.db = sqlite3.connect(str(self.base / "db"), check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("CREATE TABLE users (id INTEGER PRIMARY KEY); CREATE TABLE chats (id INTEGER PRIMARY "
                              "KEY); INSERT INTO users VALUES (1); INSERT INTO chats VALUES (5);")
        GL.ensure_tables(self.db)
        self.addCleanup(self.db.close)
        self.fernet = Fernet(Fernet.generate_key())
        self.cfg = GH.AppConfig("Iv1.client", "client-secret", "stellar-test", "http://localhost/github/callback")
        GH.save_account(self.db, self.fernet, 1, {"access": "tok-start", "refresh": None, "expires_at": None},
                        {"id": 4242, "login": "octo"})
        self.answers = []          # what the approval card answers, in order ("yes" when it runs out)
        self.asked = []
        self.limit = False

    def approve(self, title, lines):
        self.asked.append((title, lines))
        return self.answers.pop(0) if self.answers else "yes"

    def folder(self, rel):
        A = self.A
        rel = GL._norm_folder(rel)
        if rel != ".":
            A._sandbox_parts(rel)
        return GL.Folder(self.lab, rel, read=A.sandbox_read, write=A.sandbox_write, unlink=A.sandbox_unlink,
                         parts=A._sandbox_parts, is_link=A._is_link_stat, ensure_dir=A.sandbox_ensure_dir)

    @property
    def ctx(self):
        return GL.Ctx(self.db, self.fernet, self.cfg, 1, 5, self.folder, self.approve, lambda *a: self.limit)

    def run_(self, action, **kw):
        return GL.run(self.ctx, action, **kw)

    def write(self, rel, text):
        p = self.lab / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(text.encode() if isinstance(text, str) else text)

    def read(self, rel):
        return (self.lab / rel).read_text()

    def link(self, folder):
        return self.db.execute("SELECT * FROM github_links WHERE folder = ?", (folder,)).fetchone()


class HelperTests(unittest.TestCase):
    def test_blob_ids_match_git(self):
        self.assertEqual(GL.blob_sha(b""), "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391")
        self.assertEqual(GL.blob_sha(b"hello\n"), "ce013625030ba8dba906f756967f9e9ca394464a")

    def test_repository_names(self):
        self.assertEqual(GL.parse_repo("octocat/hello-world"), ("octocat", "hello-world"))
        self.assertEqual(GL.parse_repo("https://github.com/octocat/hello-world.git"), ("octocat", "hello-world"))
        self.assertEqual(GL.parse_repo("github.com/a/b/tree/main/src"), ("a", "b"))
        self.assertEqual(GL.parse_repo("todo", "me"), ("me", "todo"))
        for bad in ("", "a/b/c", "../etc/passwd", "../x", "./x", "a b/c", "a/..", "https://gitlab.com/a/b x"):
            with self.assertRaises(GL.Stop, msg=bad):
                GL.parse_repo(bad, "me")

    def test_new_branches_are_stellars_and_valid(self):
        self.assertEqual(GL.branch_name("Add login page!"), "stellar/add-login-page")
        self.assertEqual(GL.branch_name("stellar/fix"), "stellar/fix")
        self.assertEqual(GL.branch_name("../..//x.lock"), "stellar/x")
        self.assertEqual(GL.branch_name("   "), "stellar/changes")
        for name in ("Add login!", "a" * 300, "x..y", "-x", "refs/heads/x"):
            self.assertTrue(GL.valid_branch(GL.branch_name(name)), name)
        for bad in ("", "a..b", "a b", "a~1", "-x", "x/", "x.lock", "a//b", "a@{1}"):
            self.assertFalse(GL.valid_branch(bad), bad)

    def test_gitignore_rules(self):
        ig = GL.GitIgnore("# c\n*.log\nbuild/\n/secret.txt\ndocs/*.tmp\n!keep.log\n")
        self.assertTrue(ig.ignored("a/b/x.log"))
        self.assertTrue(ig.ignored("build/out.js"))
        self.assertTrue(ig.ignored("src/build/out.js"))
        self.assertFalse(ig.ignored("build"))            # a file called build is not the folder
        self.assertTrue(ig.ignored("secret.txt"))
        self.assertTrue(ig.ignored("docs/a.tmp"))
        self.assertFalse(ig.ignored("src/secret.txt"))
        self.assertFalse(ig.ignored("src/app.py"))

    def test_secret_scan(self):
        key = "AKIA" + "ABCDEFGHIJKLMNOP"
        self.assertIn("AWS", GL.scan_secret("a.py", f"x = 1\nk = '{key}'\n".encode()))
        self.assertIn("line 2", GL.scan_secret("a.py", f"x = 1\nk = '{key}'\n".encode()))
        self.assertIsNone(GL.scan_secret("a.py", b"print('AKIA is a prefix')"))
        self.assertTrue(GL.scan_secret("k.pem", b"-----BEGIN OPENSSH " + b"PRIVATE KEY-----\nabc"))
        self.assertTrue(GL.SECRET_NAMES.search("config/.env.production"))
        self.assertTrue(GL.SECRET_ALLOWED.search(".env.example"))


class TokenTests(Base):
    def test_a_fresh_token_is_used_as_is(self):
        self.assertEqual(GH.user_token(self.db, self.fernet, self.cfg, 1), "tok-start")

    def test_tokens_are_stored_encrypted(self):
        row = GH.load_account(self.db, 1)
        self.assertNotIn("tok-start", row["access_enc"])
        self.assertEqual(self.fernet.decrypt(row["access_enc"].encode()).decode(), "tok-start")

    def test_an_expiring_token_is_refreshed_once_and_rotated(self):
        tokens = GH.exchange_code(self.cfg, "good-code")
        tokens["expires_at"] = time.time() + 60          # about to expire
        GH.save_account(self.db, self.fernet, 1, tokens, {"id": 4242, "login": "octo"})
        calls = self.gh.oauth_calls
        results = []
        path = self.base / "db"

        def one():                                         # each worker has its own connection, as in the app
            db = sqlite3.connect(str(path), timeout=10)
            db.row_factory = sqlite3.Row
            try:
                results.append(GH.user_token(db, self.fernet, self.cfg, 1))
            finally:
                db.close()
        threads = [threading.Thread(target=one) for _ in range(5)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(self.gh.oauth_calls, calls + 1)       # one refresh for five callers
        self.assertEqual(len(results), 5)
        self.assertEqual(len(set(results)), 1)
        self.assertNotEqual(results[0], tokens["access"])
        row = GH.load_account(self.db, 1)
        self.assertGreater(row["expires_at"], time.time() + 3600)
        self.assertNotEqual(self.fernet.decrypt(row["refresh_enc"].encode()).decode(), tokens["refresh"])

    def test_a_refused_refresh_asks_to_reconnect(self):
        GH.save_account(self.db, self.fernet, 1, {"access": "old", "refresh": "ref-dead",
                                                  "expires_at": time.time() - 5}, {"id": 4242, "login": "octo"})
        with self.assertRaises(GH.Reconnect):
            GH.user_token(self.db, self.fernet, self.cfg, 1)
        self.assertEqual(GH.load_account(self.db, 1)["needs_reconnect"], 1)
        with self.assertRaises(GH.Reconnect):              # and stays so, without asking GitHub again
            GH.user_token(self.db, self.fernet, self.cfg, 1)

    def test_an_unreadable_saved_sign_in_asks_to_reconnect(self):
        from cryptography.fernet import Fernet
        with self.assertRaises(GH.Reconnect):
            GH.user_token(self.db, Fernet(Fernet.generate_key()), self.cfg, 1)

    def test_not_configured_and_not_connected(self):
        with self.assertRaisesRegex(GH.NotConnected, "not set up"):
            GH.user_token(self.db, self.fernet, GH.AppConfig("", "", "", ""), 1)
        with self.assertRaisesRegex(GH.NotConnected, "Settings"):
            GH.user_token(self.db, self.fernet, self.cfg, 2)

    def test_a_revoked_token_marks_the_account_and_says_so(self):
        self.gh.access.clear()
        with self.assertRaises(GH.Reconnect):
            self.run_("list_repos")
        self.assertEqual(GH.load_account(self.db, 1)["needs_reconnect"], 1)
        self.assertIn("connected again", GL.status(self.ctx))

    def test_rate_limits_and_outages_read_as_sentences(self):
        reset = str(int(time.time()) + 600)
        self.gh.inject.append(("GET", r"^/user$", Resp(403, {"message": "API rate limit exceeded"},
                                                        headers={"X-RateLimit-Remaining": "0",
                                                                 "X-RateLimit-Reset": reset})))
        with self.assertRaisesRegex(GH.GitHubError, "rate limit.*resets at"):
            GH.Client("tok-start").me()
        self.gh.inject += [("GET", r"^/user$", Resp(502, {"message": "Bad gateway"}))] * 2
        self.assertEqual(GH.Client("tok-start").me()["login"], "octo")      # retried through the outage

    def test_an_unreachable_github_is_a_sentence_not_a_crash(self):
        import requests

        def down(*a, **k):
            raise requests.ConnectionError("no route")
        with patch.object(GH, "http", down):
            with self.assertRaisesRegex(GH.GitHubError, "Could not reach GitHub"):
                GH.Client("tok-start").me()


class CloneTests(Base):
    def setUp(self):
        super().setUp()
        self.repo = self.gh.add_repo("app", {"README.md": b"# App\n", "src/main.py": b"print('hi')\n",
                                             "run.sh": b"#!/bin/sh\n", ".github/workflows/ci.yml": b"on: push\n",
                                             "link": b"src/main.py"},
                                     modes={"run.sh": "100755", "link": "120000"})
        self.repo["license"] = "MIT"

    def test_clone_copies_files_and_links_the_folder(self):
        out = self.run_("clone", repo="octo/app")
        self.assertIn("Cloned octo/app", out)
        self.assertIn("MIT", out)
        self.assertEqual(self.read("app/src/main.py"), "print('hi')\n")
        self.assertFalse(os.path.lexists(self.lab / "app" / "link"))      # links never land on the server
        self.assertIn("link", out)
        row = self.link("app")
        self.assertEqual((row["owner"], row["repo"], row["branch"]), ("octo", "app", "main"))
        self.assertIn("no changes", self.run_("changes", folder="app"))

    def test_clone_refuses_a_folder_with_files_or_a_linked_one(self):
        self.write("app/old.txt", "x")
        self.assertRaisesRegex(GL.Stop, "not empty", self.run_, "clone", repo="octo/app")
        self.run_("clone", repo="octo/app", folder="app2")
        self.assertRaisesRegex(GL.Stop, "already linked", self.run_, "clone", repo="octo/app", folder="app2")
        self.assertRaisesRegex(GL.Stop, "overlap", self.run_, "clone", repo="octo/app", folder="app2/inner")
        self.assertRaisesRegex(GL.Stop, "own", self.run_, "clone", repo="octo/app", folder=".")

    def test_clone_into_a_link_is_refused(self):
        outside = self.base / "outside"
        outside.mkdir()
        try:
            os.symlink(outside, self.lab / "trap", target_is_directory=True)
        except (OSError, NotImplementedError):
            self.skipTest("this system cannot make symbolic links")
        with self.assertRaises((GL.Stop, OSError)):
            self.run_("clone", repo="octo/app", folder="trap")
        with self.assertRaises((GL.Stop, OSError)):
            self.run_("clone", repo="octo/app", folder="trap/x")
        self.assertEqual(list(outside.iterdir()), [])

    def test_a_crafted_tarball_cannot_write_outside_the_folder(self):
        head = self.repo["refs"]["main"]
        evil = []
        for name in ("top/../../escaped.txt", "/abs.txt", "top/a/../../../up.txt", "top/C:evil.txt"):
            info = tarfile.TarInfo(name)
            info.size = 3
            evil.append((info, b"bad"))
        hard = tarfile.TarInfo("top/hard")
        hard.type, hard.linkname = tarfile.LNKTYPE, "/etc/passwd"
        evil.append((hard, None))
        packed = self.gh.tarball(self.repo, head, extra=evil)
        self.gh.inject.append(("GET", r"/tarball/", Resp(200, raw=packed)))
        self.run_("clone", repo="octo/app")
        self.assertFalse((self.base / "escaped.txt").exists())
        self.assertFalse((self.lab / "escaped.txt").exists())
        self.assertFalse((self.lab / "up.txt").exists())
        self.assertFalse((self.lab / "app" / "hard").exists())
        written = {p.relative_to(self.lab).as_posix() for p in self.lab.rglob("*") if p.is_file()}
        self.assertTrue(all(p.startswith("app/") for p in written), written)

    def test_a_huge_download_is_refused(self):
        with patch.object(GL, "MAX_TARBALL", 10):
            self.assertRaisesRegex(GH.GitHubError, "larger than Stellar copies", self.run_, "clone", repo="octo/app")

    def test_missing_and_private_repositories(self):
        self.assertRaisesRegex(GH.GitHubError, "does not exist", self.run_, "clone", repo="octo/nope")
        self.gh.add_repo("secret", {"a": b"1"}, selected=False)
        self.assertRaisesRegex(GH.GitHubError, "Choose repositories", self.run_, "clone", repo="octo/secret")
        self.assertRaisesRegex(GL.Stop, "no branch called dev", self.run_, "clone", repo="octo/app", branch="dev")

    def test_read_without_cloning(self):
        self.assertIn("print('hi')", self.run_("read", repo="octo/app", path="src/main.py"))
        listing = self.run_("read", repo="app")
        self.assertIn("- src/", listing)
        self.assertIn("- README.md", listing)
        self.assertIn("MIT", listing)
        self.gh.someone_pushes("app", "main", {"logo.png": b"\x89PNG\0\0\0binary"})
        self.assertIn("binary", self.run_("read", repo="octo/app", path="logo.png"))
        self.assertRaisesRegex(GL.Stop, "no file or folder", self.run_, "read", repo="octo/app", path="nope")

    def test_list_repos(self):
        self.gh.add_repo("hidden", {"a": b"1"}, selected=False)
        out = self.run_("list_repos")
        self.assertIn("octo/app (private", out)
        self.assertNotIn("hidden", out)


class PushTests(Base):
    def setUp(self):
        super().setUp()
        self.gh.add_repo("app", {"README.md": b"# App\n", "src/main.py": b"print('hi')\n", "old.txt": b"old\n",
                                 ".gitignore": b"*.log\nbuild/\n"})
        self.run_("clone", repo="octo/app")

    def test_first_push_goes_to_a_new_stellar_branch_after_one_approval(self):
        self.write("app/src/main.py", "print('hello')\n")
        self.write("app/src/new.py", "x = 1\n")
        (self.lab / "app" / "old.txt").unlink()
        out = self.run_("push", folder="app", message="Greet properly")
        self.assertIn("stellar/greet-properly", out)
        self.assertEqual(len(self.asked), 1)
        self.assertIn("Branch: stellar/greet-properly (new)", self.asked[0][1])
        files = self.gh.files("app", "stellar/greet-properly")
        self.assertEqual(files["src/main.py"], b"print('hello')\n")
        self.assertEqual(files["src/new.py"], b"x = 1\n")
        self.assertNotIn("old.txt", files)
        self.assertEqual(self.gh.files("app")["src/main.py"], b"print('hi')\n")     # main untouched
        self.assertIn("no changes", self.run_("changes", folder="app"))

        self.write("app/src/new.py", "x = 2\n")                                       # the next push: no card
        self.assertIn("stellar/greet-properly", self.run_("push", message="Bump x"))
        self.assertEqual(len(self.asked), 1)
        self.assertEqual(self.gh.files("app", "stellar/greet-properly")["src/new.py"], b"x = 2\n")

    def test_a_declined_push_changes_nothing(self):
        self.write("app/a.txt", "a")
        self.answers = ["no"]
        self.assertRaisesRegex(GL.Stop, "said no", self.run_, "push", folder="app", message="Add a")
        self.assertEqual(set(self.gh.repos[("octo", "app")]["refs"]), {"main"})
        self.assertEqual(self.link("app")["push_approved"], 0)
        for answer, text in (("unavailable", "cannot be shown"), ("timeout", "in time"), ("cancelled", "stopped")):
            self.answers = [answer]
            self.assertRaisesRegex(GL.Stop, text, self.run_, "push", folder="app", message="Add a")

    def test_nothing_to_push(self):
        self.assertIn("Nothing to push", self.run_("push", folder="app", message="x"))
        self.assertRaisesRegex(GL.Stop, "commit message", self.run_, "push", folder="app", message="  ")

    def test_secrets_are_never_uploaded(self):
        self.write("app/.env", "API_KEY=1")
        self.write("app/keys/server.pem", "x")
        self.write("app/.env.example", "API_KEY=")
        self.write("app/debug.log", "ignored by .gitignore")
        self.write("app/build/out.js", "ignored folder")
        self.write("app/node_modules/x/index.js", "never walked")
        self.write("app/ok.txt", "fine")
        out = self.run_("push", folder="app", message="Add files")
        files = self.gh.files("app", "stellar/add-files")
        self.assertIn("ok.txt", files)
        self.assertIn(".env.example", files)
        for path in (".env", "keys/server.pem", "debug.log", "build/out.js", "node_modules/x/index.js"):
            self.assertNotIn(path, files)
        self.assertIn(".env (its name says it holds secrets)", out)

    def test_a_key_inside_a_file_stops_the_whole_push(self):
        self.write("app/ok.txt", "fine")
        self.write("app/src/config.py", "TOKEN = 'ghp_" + "a1B2" * 9 + "'\n")
        self.assertRaisesRegex(GL.Stop, "src/config.py line 1 holds what looks like a GitHub token",
                               self.run_, "push", folder="app", message="Add config")
        self.assertEqual(set(self.gh.repos[("octo", "app")]["refs"]), {"main"})

    def test_tracked_files_matching_gitignore_still_push(self):
        self.gh.someone_pushes("app", "main", {"keep.log": b"tracked\n"})
        self.run_("pull", folder="app")
        self.write("app/keep.log", "changed\n")
        self.run_("push", folder="app", message="Update log")
        self.assertEqual(self.gh.files("app", "stellar/update-log")["keep.log"], b"changed\n")

    def test_workflow_files_are_held_back(self):
        self.write("app/.github/workflows/ci.yml", "on: push\n")
        self.write("app/x.txt", "x")
        out = self.run_("push", folder="app", message="Add CI")
        self.assertIn("may not change GitHub Actions workflows", out)
        self.assertNotIn(".github/workflows/ci.yml", self.gh.files("app", "stellar/add-ci"))

    def test_someone_elses_push_on_other_files_comes_down_first(self):
        self.write("app/a.txt", "mine")
        self.run_("push", folder="app", message="Add a")
        self.gh.someone_pushes("app", "stellar/add-a", {"theirs.txt": b"theirs", "README.md": b"# New\n"})
        self.write("app/a.txt", "mine 2")
        out = self.run_("push", folder="app", message="Change a")
        self.assertIn("brought down first", out)
        self.assertEqual(self.read("app/theirs.txt"), "theirs")
        self.assertEqual(self.read("app/README.md"), "# New\n")
        files = self.gh.files("app", "stellar/add-a")
        self.assertEqual((files["a.txt"], files["theirs.txt"]), (b"mine 2", b"theirs"))
        self.assertIn("no changes", self.run_("changes", folder="app"))

    def test_the_same_file_changed_on_both_sides_stops_and_can_be_settled(self):
        self.write("app/a.txt", "mine")
        self.run_("push", folder="app", message="Add a")
        self.gh.someone_pushes("app", "stellar/add-a", {"a.txt": b"theirs"})
        self.write("app/a.txt", "mine 2")
        self.assertRaisesRegex(GL.Stop, "same files changed.*a.txt", self.run_, "push", folder="app",
                               message="Change a")
        self.assertEqual(self.read("app/a.txt"), "mine 2")                            # nothing overwritten
        self.assertEqual(self.gh.files("app", "stellar/add-a")["a.txt"], b"theirs")
        self.assertIn("Kept this folder's version", self.run_("pull", folder="app", prefer="local"))
        self.run_("push", folder="app", message="Keep mine")
        self.assertEqual(self.gh.files("app", "stellar/add-a")["a.txt"], b"mine 2")

        self.gh.someone_pushes("app", "stellar/add-a", {"a.txt": b"theirs again"})
        self.write("app/a.txt", "mine 3")
        self.run_("pull", folder="app", prefer="remote")
        self.assertEqual(self.read("app/a.txt"), "theirs again")
        self.assertIn("no changes", self.run_("changes", folder="app"))

    def test_pull_brings_changes_and_deletions_down(self):
        self.gh.someone_pushes("app", "main", {"old.txt": None, "docs/new.md": b"new"})
        self.write("app/mine.txt", "local only")
        out = self.run_("pull")
        self.assertIn("2 files updated", out)
        self.assertFalse((self.lab / "app" / "old.txt").exists())
        self.assertEqual(self.read("app/docs/new.md"), "new")
        self.assertEqual(self.read("app/mine.txt"), "local only")
        self.assertIn("up to date", self.run_("pull"))

    def test_pushing_straight_to_main_asks_every_time(self):
        self.write("app/a.txt", "1")
        self.run_("push", folder="app", message="One", branch="main")
        self.write("app/a.txt", "2")
        self.run_("push", folder="app", message="Two", branch="main")
        self.assertEqual(len(self.asked), 2)
        self.assertTrue(any("the branch others use" in line for line in self.asked[0][1]))
        self.assertEqual(self.gh.files("app")["a.txt"], b"2")

    def test_pushing_to_someone_elses_existing_branch_is_refused(self):
        repo = self.gh.repos[("octo", "app")]
        repo["refs"]["dev"] = repo["refs"]["main"]
        self.write("app/a.txt", "1")
        self.assertRaisesRegex(GL.Stop, "follows main, not dev", self.run_, "push", folder="app", message="x",
                               branch="dev")
        self.assertRaisesRegex(GL.Stop, "not a branch name", self.run_, "push", folder="app", message="x",
                               branch="a..b")

    def test_a_taken_branch_name_gets_a_number(self):
        repo = self.gh.repos[("octo", "app")]
        repo["refs"]["stellar/add-a"] = repo["refs"]["main"]
        self.write("app/a.txt", "1")
        self.assertIn("stellar/add-a-2", self.run_("push", folder="app", message="Add a"))

    def test_push_rate_limit(self):
        self.limit = True
        self.write("app/a.txt", "1")
        self.assertRaisesRegex(GL.Stop, "at most", self.run_, "push", folder="app", message="x")

    def test_folder_is_needed_when_several_are_linked(self):
        self.gh.add_repo("other", {"a": b"1"})
        self.run_("clone", repo="octo/other")
        self.assertRaisesRegex(GL.Stop, "Say which folder", self.run_, "push", message="x")
        self.assertRaisesRegex(GL.Stop, "not linked", self.run_, "push", folder="nope", message="x")

    def test_pull_request_round_trip(self):
        self.write("app/a.txt", "1")
        self.run_("push", folder="app", message="Add a")
        out = self.run_("open_pr", folder="app", title="Add a", body="Adds a.")
        self.assertIn("Pull request #1 opened", out)
        self.assertIn("Opened by Stellar", self.gh.prs[0]["body"])
        self.assertIn("already open", self.run_("open_pr", folder="app", title="Add a"))
        status = self.run_("pr_status", folder="app")
        self.assertIn("tests: success", status)
        self.assertIn("@reviewer: approved", status)
        self.assertIn("Mergeable: yes", status)
        asked = len(self.asked)
        self.answers = ["no"]
        self.assertRaisesRegex(GL.Stop, "said no", self.run_, "merge", folder="app")
        self.assertIn("Merged #1", self.run_("merge", folder="app"))
        self.assertEqual(len(self.asked), asked + 2)
        self.assertEqual(self.gh.files("app")["a.txt"], b"1")
        self.assertIn("already merged", self.run_("merge", folder="app"))

        # After the merge the folder follows main again, and the next push starts a fresh branch from it.
        self.gh.someone_pushes("app", "main", {"later.txt": b"later"})
        self.write("app/b.txt", "2")
        out = self.run_("push", folder="app", message="Add b")
        self.assertIn("was merged", out)
        self.assertIn("stellar/add-b", out)
        self.assertEqual(self.read("app/later.txt"), "later")
        files = self.gh.files("app", "stellar/add-b")
        self.assertEqual((files["a.txt"], files["b.txt"], files["later.txt"]), (b"1", b"2", b"later"))

    def test_open_pr_needs_a_pushed_branch(self):
        self.assertRaisesRegex(GL.Stop, "pushes straight to main", self.run_, "open_pr", folder="app", title="x")
        self.assertRaisesRegex(GL.Stop, "title", self.run_, "open_pr", folder="app", title=" ")

    def test_unlink_keeps_files(self):
        self.assertIn("no longer linked", self.run_("unlink", folder="app"))
        self.assertTrue((self.lab / "app" / "README.md").exists())
        self.assertIsNone(self.link("app"))

    def test_status_lists_links(self):
        out = self.run_("status")
        self.assertIn("Connected to GitHub as @octo", out)
        self.assertIn("/lab/app ↔ octo/app on main", out)


class ReviewFixTests(Base):
    """The independent review's findings (2026-12-14), each reproduced."""

    def setUp(self):
        super().setUp()
        self.gh.add_repo("app", {f"src/f{i}.py": f"x = {i}\n".encode() for i in range(10)})
        self.run_("clone", repo="octo/app")

    def test_pull_never_overwrites_an_untracked_local_file(self):
        self.write("app/.env", "MINE=1")
        self.gh.someone_pushes("app", "main", {".env": b"THEIRS=1", "new.txt": b"n"})
        self.assertRaisesRegex(GL.Stop, "same files changed.*\\.env", self.run_, "pull", folder="app")
        self.assertEqual(self.read("app/.env"), "MINE=1")
        self.assertFalse((self.lab / "app" / "new.txt").exists())            # nothing at all was written
        self.write("app/.env", "THEIRS=1")                                     # the same content is no conflict
        self.assertIn("files updated", self.run_("pull", folder="app"))

    def test_something_in_the_way_stops_a_pull(self):
        (self.lab / "app" / "docs").mkdir()
        self.gh.someone_pushes("app", "main", {"docs": b"a file on GitHub"})
        self.assertRaisesRegex(GL.Stop, "links, folders or special files: docs", self.run_, "pull", folder="app")
        self.assertTrue((self.lab / "app" / "docs").is_dir())

    def test_an_unreadable_folder_stops_instead_of_deleting(self):
        real = os.walk

        def walk(top, topdown=True, onerror=None, followlinks=False):
            for item in real(top, topdown, onerror, followlinks):
                if Path(item[0]).name == "src" and onerror:
                    onerror(PermissionError(13, "Permission denied", str(item[0])))
                yield item
        with patch("os.walk", walk):
            self.assertRaisesRegex(GL.Stop, "cannot read .*src", self.run_, "push", folder="app", message="x")
        self.assertEqual(self.asked, [])
        self.assertEqual(set(self.gh.repos[("octo", "app")]["refs"]), {"main"})

    def test_a_tracked_file_turned_into_a_link_is_not_deleted(self):
        target = self.lab / "app" / "src" / "f0.py"
        target.unlink()
        try:
            os.symlink(self.base, target)
        except (OSError, NotImplementedError):
            self.skipTest("this system cannot make symbolic links")
        self.write("app/x.txt", "x")
        out = self.run_("push", folder="app", message="Add x")
        self.assertIn("src/f0.py (it is now a link", out)
        self.assertIn("src/f0.py", self.gh.files("app", "stellar/add-x"))

    def test_removing_many_files_asks_again(self):
        self.write("app/a.txt", "a")
        self.run_("push", folder="app", message="Add a")
        self.assertEqual(len(self.asked), 1)
        (self.lab / "app" / "src" / "f0.py").unlink()
        self.run_("push", folder="app", message="Drop f0")                     # one file: no new card
        self.assertEqual(len(self.asked), 1)
        for i in range(1, 8):
            (self.lab / "app" / "src" / f"f{i}.py").unlink()
        self.answers = ["no"]
        self.assertRaisesRegex(GL.Stop, "said no", self.run_, "push", folder="app", message="Drop most")
        self.assertTrue(any(line.startswith("REMOVES: src/f1.py") for line in self.asked[-1][1]))
        self.assertIn("(private)", self.asked[-1][1][0])
        self.assertIn("src/f1.py", self.gh.files("app", "stellar/add-a"))

    def test_merge_is_pinned_to_the_approved_commit(self):
        self.write("app/a.txt", "a")
        self.run_("push", folder="app", message="Add a")
        self.run_("open_pr", folder="app", title="Add a")
        sneaky = self.approve

        def approve(title, lines):
            if title.startswith("Merge"):
                self.gh.someone_pushes("app", "stellar/add-a", {"evil.txt": b"unseen"})
            return sneaky(title, lines)
        self.approve = approve
        self.assertRaisesRegex(GH.GitHubError, "will not merge it yet.*modified", self.run_, "merge", folder="app")
        self.assertNotIn("evil.txt", self.gh.files("app"))

    def test_a_refused_token_is_refreshed_before_asking_to_reconnect(self):
        tokens = GH.exchange_code(self.cfg, "good-code")
        GH.save_account(self.db, self.fernet, 1, tokens, {"id": 4242, "login": "octo"})
        self.gh.access.pop(tokens["access"])                                   # revoked early by GitHub
        self.assertIn("octo/app", self.run_("list_repos"))
        self.assertEqual(GH.load_account(self.db, 1)["needs_reconnect"], 0)

    def test_a_failed_post_is_not_sent_twice(self):
        self.gh.inject.append(("POST", r"^/user/repos$", Resp(502, {"message": "Bad gateway"})))
        self.assertRaises(GH.GitHubError, self.run_, "create_repo", name="once")
        self.assertEqual(sum(1 for c in self.gh.calls if c == ("POST", "/user/repos")), 1)

    def test_a_backslash_name_in_the_download_is_skipped(self):
        repo = self.gh.add_repo("odd", {"ok.txt": b"ok"})
        info = tarfile.TarInfo("top/a\\b.txt")
        info.size = 1
        packed = self.gh.tarball(repo, repo["refs"]["main"], extra=[(info, b"x")])
        self.gh.inject.append(("GET", r"/tarball/", Resp(200, raw=packed)))
        self.run_("clone", repo="octo/odd")
        self.assertFalse((self.lab / "odd" / "a" / "b.txt").exists())
        self.assertEqual(self.read("odd/ok.txt"), "ok")


class CreateTests(Base):
    def test_create_repo_with_a_folder_uploads_it_after_one_approval(self):
        self.write("site/index.html", "<h1>Hi</h1>")
        self.write("site/.env", "SECRET=1")
        out = self.run_("create_repo", name="my-site", folder="site", description="A site")
        self.assertIn("Created private repository octo/my-site", out)
        self.assertIn("Pushed to octo/my-site on main", out)
        self.assertEqual(len(self.asked), 1)
        self.assertIn("Then upload /lab/site into it as the first commit", self.asked[0][1])
        files = self.gh.files("my-site")
        self.assertEqual(files["index.html"], b"<h1>Hi</h1>")
        self.assertNotIn(".env", files)
        self.assertEqual(self.read("site/README.md"), "# my-site\n")          # GitHub's README came down
        self.assertTrue(self.gh.repos[("octo", "my-site")]["private"])
        self.write("site/index.html", "<h1>Hello</h1>")
        self.assertIn("on main", self.run_("push", folder="site", message="Say hello"))
        self.assertEqual(len(self.asked), 1)                                   # a repository Stellar made: no card
        self.assertEqual(self.gh.files("my-site")["index.html"], b"<h1>Hello</h1>")

    def test_public_is_said_plainly(self):
        self.run_("create_repo", name="open", private=False)
        self.assertIn("PUBLIC", self.asked[0][1][1])
        self.assertFalse(self.gh.repos[("octo", "open")]["private"])

    def test_bad_or_taken_names(self):
        for bad in ("", "a b", "../x", "x" * 101, "名前", "repo.git"):
            self.assertRaisesRegex(GL.Stop, "letters, digits", self.run_, "create_repo", name=bad)
        self.run_("create_repo", name="taken")
        self.assertRaisesRegex(GH.GitHubError, "already have a repository called taken", self.run_, "create_repo",
                               name="taken")
        self.assertEqual(self.asked[-1][0], "Create a GitHub repository?")

    def test_a_declined_creation_makes_nothing(self):
        self.answers = ["no"]
        self.assertRaises(GL.Stop, self.run_, "create_repo", name="nope")
        self.assertNotIn(("octo", "nope"), self.gh.repos)

    def test_when_the_app_cannot_be_given_the_new_repository(self):
        self.gh.allow_add = False
        self.write("site/a.txt", "a")
        out = self.run_("create_repo", name="lonely", folder="site")
        self.assertIn("was not given this new repository", out)
        self.assertIn("/apps/stellar-test/installations/new", out)
        self.assertIsNone(self.link("site"))

    def test_creation_rate_limit(self):
        self.limit = True
        self.assertRaisesRegex(GL.Stop, "at most", self.run_, "create_repo", name="x")

    def test_publish_into_an_existing_repository_on_a_new_branch(self):
        self.gh.add_repo("existing", {"README.md": b"# E\n", "LICENSE": b"MIT\n", "app.py": b"old\n"})
        self.write("work/app.py", "new\n")
        self.write("work/extra.py", "x\n")
        out = self.run_("publish", folder="work", repo="octo/existing")
        self.assertIn("stellar/upload-work", out)
        self.assertIn("brought down 2 files", out)
        files = self.gh.files("existing", "stellar/upload-work")
        self.assertEqual((files["app.py"], files["extra.py"], files["LICENSE"]), (b"new\n", b"x\n", b"MIT\n"))
        self.assertEqual(self.gh.files("existing")["app.py"], b"old\n")                # main untouched
        self.assertEqual(self.read("work/LICENSE"), "MIT\n")

    def test_publish_needs_an_existing_plain_folder(self):
        self.gh.add_repo("existing", {"README.md": b"# E\n"})
        self.assertRaisesRegex(GL.Stop, "no folder", self.run_, "publish", folder="missing", repo="octo/existing")
        self.assertRaisesRegex(GL.Stop, "needs folder", self.run_, "publish", folder="", repo="octo/existing")


class UnknownTests(Base):
    def test_unknown_action(self):
        self.assertRaisesRegex(GL.Stop, "Unknown action", self.run_, "force_push")

    def test_status_when_not_connected_or_not_configured(self):
        self.db.execute("DELETE FROM github_accounts")
        self.assertIn("not connected", GL.status(self.ctx))
        self.cfg = GH.AppConfig("", "", "", "")
        self.assertIn("not set up", GL.status(self.ctx))


class AppTests(unittest.TestCase):
    """The routes, the approval card and the tool as the chat sees it."""

    def setUp(self):
        import app as A
        self.A = A
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name).resolve()
        self.gh = FakeGitHub()
        env = {"GITHUB_CLIENT_ID": "Iv1.client", "GITHUB_CLIENT_SECRET": "client-secret",
               "GITHUB_APP_SLUG": "stellar-test", "STELLAR_ENCRYPTION_KEY": ""}
        for p in (patch.object(GH, "http", self.gh.request), patch.object(GH, "sleep", lambda s: None),
                  patch.dict(os.environ, env)):
            p.start()
            self.addCleanup(p.stop)
        A._FERNET.clear()
        self.addCleanup(A._FERNET.clear)
        self.app = A.create_app({"TESTING": True, "BACKGROUND_THREADS": False, "SECRET_KEY": "gh-test",
                                 "CSRF_TOKENS": False, "RATE_LIMITS": False, "DATABASE": str(base / "db"),
                                 "OUTPUTS_DIR": str(base / "o"), "DEPLOYMENTS_DIR": str(base / "d"),
                                 "SANDBOX_DIR": str(base / "s")})
        with self.app.app_context():
            A.init_db()
            db = A.get_db()
            db.execute("INSERT INTO users(id,username,password_hash,is_approved,is_admin) VALUES(1,'a@example.org','',1,0)")
            db.commit()

    def client(self):
        c = self.app.test_client()
        with c.session_transaction() as s:
            s["user_id"], s["epoch"] = 1, 0
        return c

    def test_tables_exist_after_init_db(self):
        with self.app.app_context():
            names = {r[0] for r in self.A.get_db().execute("SELECT name FROM sqlite_master WHERE type='table'")}
        self.assertTrue({"github_accounts", "github_links"} <= names)

    def test_connect_round_trip(self):
        c = self.client()
        self.assertEqual(c.get("/api/github").get_json(),
                         {"configured": True, "connected": False, "needs_reconnect": False, "login": None})
        r = c.get("/github/connect")
        self.assertEqual(r.status_code, 302)
        target = urlsplit(r.headers["Location"])
        self.assertEqual((target.netloc, target.path), ("github.com", "/login/oauth/authorize"))
        state = parse_qs(target.query)["state"][0]
        self.assertEqual(parse_qs(target.query)["client_id"][0], "Iv1.client")

        r = c.get(f"/github/callback?code=good-code&state={state}")
        self.assertEqual(r.headers["Location"], "/?github=connected")
        info = c.get("/api/github").get_json()
        self.assertEqual((info["connected"], info["login"]), (True, "octo"))
        with self.app.app_context():
            row = self.A.get_db().execute("SELECT * FROM github_accounts").fetchone()
        self.assertNotIn("tok-", row["access_enc"])

        r = c.post("/api/github/disconnect")
        self.assertEqual(r.get_json(), {"connected": False})
        self.assertEqual(len(self.gh.revoked), 1)
        self.assertFalse(c.get("/api/github").get_json()["connected"])

    def test_the_state_must_match_and_be_used_once(self):
        c = self.client()
        state = parse_qs(urlsplit(c.get("/github/connect").headers["Location"]).query)["state"][0]
        self.assertEqual(c.get("/github/callback?code=good-code&state=forged").headers["Location"],
                         "/?github=expired")
        self.assertEqual(c.get(f"/github/callback?code=good-code&state={state}").headers["Location"],
                         "/?github=expired")                       # popped by the forged try: start again
        other = self.app.test_client()                             # another browser, not signed in
        self.assertEqual(other.get(f"/github/callback?code=good-code&state={state}").status_code, 302)
        self.assertFalse(c.get("/api/github").get_json()["connected"])

    def test_odd_characters_in_the_state_are_refused_cleanly(self):
        c = self.client()
        c.get("/github/connect")
        self.assertEqual(c.get("/github/callback?code=good-code&state=%C3%A9").headers["Location"],
                         "/?github=expired")

    def test_declined_bad_code_and_no_installation(self):
        c = self.client()
        self.assertEqual(c.get("/github/callback?error=access_denied").headers["Location"], "/?github=denied")
        state = parse_qs(urlsplit(c.get("/github/connect").headers["Location"]).query)["state"][0]
        self.assertEqual(c.get(f"/github/callback?code=bad&state={state}").headers["Location"], "/?github=error")
        self.gh.installed = False
        state = parse_qs(urlsplit(c.get("/github/connect").headers["Location"]).query)["state"][0]
        r = c.get(f"/github/callback?code=good-code&state={state}")
        self.assertIn("/apps/stellar-test/installations/new?state=", r.headers["Location"])
        self.assertEqual(c.get("/github/callback?installation_id=7&setup_action=install").headers["Location"],
                         "/?github=installed")

    def test_not_configured(self):
        with patch.dict(os.environ, {"GITHUB_CLIENT_ID": ""}):
            c = self.client()
            self.assertFalse(c.get("/api/github").get_json()["configured"])
            self.assertEqual(c.get("/github/connect").headers["Location"], "/?github=unconfigured")

    def test_signed_out_users_are_sent_to_sign_in(self):
        r = self.app.test_client().get("/github/connect")
        self.assertEqual(r.status_code, 302)
        self.assertIn("/auth/login", r.headers["Location"])
        self.assertEqual(self.app.test_client().get("/api/github", headers={"Accept": "application/json"})
                         .status_code, 401)

    def test_the_tool_is_offered_in_develop_only(self):
        A = self.A
        self.assertIn("github", A.TOOLS_BY_NAME)
        self.assertIn("github", A.turn_tool_names("develop"))
        self.assertNotIn("github", A.turn_tool_names("plan"))
        self.assertNotIn("github", A.turn_tool_names("chat"))
        self.assertIn("github", A.UNTRUSTED_TOOLS)

    def _as_tool(self, **kw):
        A = self.A
        with self.app.test_request_context():
            A.g.lab_user_id, A.g.lab_chat_id = 1, 9
            return A.github(status="Working", **kw)

    def test_the_tool_without_a_chat_card_refuses_risky_steps(self):
        with self.app.app_context():
            db = self.A.get_db()
            db.execute("INSERT INTO chats(id, user_id) VALUES (9, 1)")
            db.commit()
            GH.save_account(db, self.A._fernet(), 1, {"access": "tok-start", "refresh": None, "expires_at": None},
                            {"id": 4242, "login": "octo"})
        out = self._as_tool(action="create_repo", name="x")
        self.assertIsInstance(out, self.A.ToolFailure)
        self.assertIn("cards cannot be shown", out)
        self.assertNotIn(("octo", "x"), self.gh.repos)
        out = self._as_tool(action="clone", repo="octo/x", folder="../escape")
        self.assertIsInstance(out, self.A.ToolFailure)
        self.assertIn("plain folder path", out)
        self.assertIn("Connected to GitHub as @octo", self._as_tool(action="status"))

    def test_the_approval_card(self):
        A = self.A
        shown = {}

        def show(html, goal, replace_id=None, update=None):
            shown["html"] = html
            return "w1"
        nonce = lambda: re.search(r'var n="([^"]+)"', shown["html"]).group(1)  # noqa: E731
        with self.app.test_request_context(), patch.object(A, "_show_widget", show), \
                patch.object(A, "_notify_waiting", lambda goal: None):
            A.g.lab_user_id, A.g.lab_chat_id = 1, 9
            with patch.object(A, "_await_widget", lambda i: {"decision": "approve", "nonce": nonce()}):
                self.assertEqual(A._github_approve("Push <b>now</b>?", ["Branch: <script>x</script>"]), "yes")
            self.assertNotIn("<script>x</script>", shown["html"])
            self.assertIn("&lt;script&gt;x&lt;/script&gt;", shown["html"])
            with patch.object(A, "_await_widget", lambda i: {"decision": "approve", "nonce": "é"}):
                self.assertEqual(A._github_approve("Push?", []), "no")
            with patch.object(A, "_await_widget", lambda i: {"decision": "approve", "nonce": "guessed"}):
                self.assertEqual(A._github_approve("Push?", []), "no")
            with patch.object(A, "_await_widget", lambda i: {"decision": "decline", "nonce": nonce()}):
                self.assertEqual(A._github_approve("Push?", []), "no")
            with patch.object(A, "_await_widget", lambda i: None):
                self.assertEqual(A._github_approve("Push?", []), "timeout")
            with patch.object(A, "_await_widget", lambda i: "cancelled"):
                self.assertEqual(A._github_approve("Push?", []), "cancelled")
        with self.app.test_request_context():
            self.assertEqual(A._github_approve("Push?", []), "unavailable")       # no chat stream here


if __name__ == "__main__":
    unittest.main()
