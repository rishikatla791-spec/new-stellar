"""Self-repair (self-healing, section 6, 2026-11-28): Stellar fixes its own recurring bugs, with approval.

When the same crash (same kind of error, same function) has happened REPEATS_BEFORE_REPAIR times:

1. a copy of the code is made on a branch of its own (a git worktree, heal/<what-broke>-<id>);
2. a model is shown the crash and the function it happened in, and asked for a diagnosis, a test that
   reproduces the crash, and the smallest edit that fixes it;
3. the proposal is checked here: edits only inside that one function, in an allowed file, small, and
   never in anything to do with sign-in, keys, secrets, sessions, permissions or the sandbox walls;
4. inside a locked-down container (no network, capped memory, no privileges) the new test must FAIL on
   the old code (the crash is reproduced) and PASS on the fixed code, and the core suite must still pass;
5. only then is the fix committed on its branch and an administrator asked to approve it.

Approving pushes the branch for review. Nothing here merges, deploys or edits the running code: a
person merges. Rejecting deletes the branch and mutes that crash for a week.

This module is plain functions; app.py wires it to the database, the scheduler, Gemini and the Admin page.
"""
from __future__ import annotations

import ast
import hashlib
import json
import re
import shutil
import subprocess
import tempfile
import traceback
from dataclasses import dataclass
from pathlib import Path

# Crashes that are almost always a bug in our code, not the world outside (a dropped connection is not).
BUG_TYPES = {"TypeError", "AttributeError", "KeyError", "IndexError", "NameError", "UnboundLocalError",
             "ZeroDivisionError", "ValueError", "AssertionError", "RecursionError"}
SCHEMA_BUGS = ("no such column", "no such table", "has no column")      # sqlite3.OperationalError
ALLOWED_FILES = ("app.py", "project_review.py")
# A function whose name or code mentions any of these is a person's job, never the healer's.
FORBIDDEN = ("auth", "login", "logout", "password", "passwd", "secret", "token", "csrf", "session", "api_key",
             "apikey", "encrypt", "decrypt", "fernet", "cipher", "hash_pw", "oauth", "firebase", "vapid",
             "admin", "permission", "approve", "redact", "egress", "firewall", "sandbox_policy", "cap_drop",
             "security", "credential", "keys.env", "signature", "heal")
MAX_CHANGED_LINES = 40
REPEATS_BEFORE_REPAIR = 3
MAX_REPAIRS_PER_DAY = 3
MUTE_DAYS = 7
SANDBOX_IMAGE = "stellar-heal:1"
TEST_TIMEOUT = 15 * 60
SUITE = ("tests.test_doctor", "tests.test_doctor_fixes", "tests.test_safe_updates", "tests.test_tool_failures",
         "tests.test_turn_progress_budget", "tests.test_build_workflow", "tests.test_build_quality")
SYSTEM = (
    "You are fixing one recurring crash in Stellar, a Flask app. You are given the crash and the one "
    "function it happened in. Reply with JSON only:\n"
    '{"is_code_bug": true|false, "diagnosis": "two or three plain sentences: what goes wrong and why",\n'
    ' "test_code": "a complete Python unittest module that reproduces the crash by calling that function",\n'
    ' "edits": [{"path": "<file>", "old": "<exact text from the function>", "new": "<replacement>"}]}\n'
    "Rules: change only that function; the smallest change that fixes the cause (not one that hides the "
    "error with a bare except); keep its behaviour otherwise; the test imports the module the way the "
    "existing tests do (sys.path.insert(0, str(Path(__file__).resolve().parents[2])) then `import app as A`), "
    "needs no network, no Redis and no Docker (patch what it needs), and must fail before your edit and pass "
    "after it. If the crash comes from the outside world rather than this code, set is_code_bug to false "
    "and leave edits empty."
)


@dataclass(frozen=True)
class Crash:
    signature: str
    kind: str
    path: str           # repo-relative, one of ALLOWED_FILES
    function: str
    line: int
    message: str
    trace: str


def _normalise(message: str) -> str:
    """The same crash with different data is still the same crash."""
    text = re.sub(r"'[^']*'|\"[^\"]*\"", "'…'", message or "")
    return re.sub(r"\d+", "N", text)[:120]


def is_bug(exc: BaseException) -> bool:
    kind = type(exc).__name__
    return kind in BUG_TYPES or (kind == "OperationalError" and any(s in str(exc) for s in SCHEMA_BUGS))


def crash_from_exception(exc: BaseException, root: Path) -> Crash | None:
    """A Crash when exc is a likely code bug raised inside one of our allowed files, else None."""
    if not is_bug(exc):
        return None
    frames = traceback.extract_tb(exc.__traceback__)
    ours = [f for f in frames if Path(f.filename).name in ALLOWED_FILES
            and Path(f.filename).resolve().parent == root.resolve()]
    if not ours:
        return None
    frame = ours[-1]                                        # the innermost frame in our code
    path = Path(frame.filename).name
    kind = type(exc).__name__
    signature = hashlib.sha256(f"{kind}|{path}|{frame.name}|{_normalise(str(exc))}".encode()).hexdigest()[:16]
    trace = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))[-4000:]
    return Crash(signature, kind, path, frame.name, frame.lineno or 0, str(exc)[:500], trace)


def touches_security(name: str, source: str) -> bool:
    low = f"{name}\n{source}".lower()
    return any(word in low for word in FORBIDDEN)


def function_span(source: str, name: str) -> tuple[int, int] | None:
    """(first line, last line), 1-based, of the first function called `name`."""
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == name:
            start = min([node.lineno] + [d.lineno for d in node.decorator_list])
            return start, node.end_lineno or node.lineno
    return None


def function_source(source: str, name: str) -> str | None:
    span = function_span(source, name)
    if not span:
        return None
    return "\n".join(source.splitlines()[span[0] - 1:span[1]])


def build_prompt(crash: Crash, func_source: str) -> str:
    return (f"File: {crash.path}\nFunction: {crash.function}\nCrash ({crash.kind}): {crash.message}\n\n"
            f"Traceback (last part):\n{crash.trace[-2500:]}\n\nThe function as it is now:\n```python\n"
            f"{func_source[:12000]}\n```")


def check_proposal(proposal: dict, crash: Crash, source: str) -> tuple[str | None, str]:
    """(None, new source) when the proposal may be tried, else (why not, "")."""
    if not isinstance(proposal, dict):
        return "the answer was not a JSON object", ""
    if not proposal.get("is_code_bug"):
        return "the model judged it is not a bug in this code", ""
    edits, test = proposal.get("edits") or [], proposal.get("test_code") or ""
    if not edits or not isinstance(edits, list):
        return "no edits were proposed", ""
    if "unittest" not in test or "def test" not in test:
        return "no unittest that reproduces the crash was proposed", ""
    span = function_span(source, crash.function)
    if not span:
        return f"{crash.function} is not in {crash.path} any more", ""
    lines = source.splitlines(keepends=True)
    start = sum(len(x) for x in lines[:span[0] - 1])
    end = sum(len(x) for x in lines[:span[1]])
    func = source[start:end]
    changed = 0
    for edit in edits:
        if not isinstance(edit, dict) or edit.get("path") != crash.path:
            return f"an edit is outside {crash.path}", ""
        old, new = str(edit.get("old") or ""), str(edit.get("new") or "")
        if not old or func.count(old) != 1:
            return "an edit does not match exactly one place in the function", ""
        if touches_security("", new) and not touches_security("", old):
            return "an edit brings in security-related code", ""
        func = func.replace(old, new)
        changed += max(old.count("\n"), new.count("\n")) + 1
    if changed > MAX_CHANGED_LINES:
        return f"the change is too big ({changed} lines; the limit is {MAX_CHANGED_LINES})", ""
    patched = source[:start] + func + source[end:]
    try:
        compile(patched, crash.path, "exec")
        compile(test, "test_heal.py", "exec")
    except SyntaxError as exc:
        return f"the result does not compile: {exc.msg} (line {exc.lineno})", ""
    return None, patched


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40] or "fix"


def git(root: Path, *args: str, check: bool = True) -> str:
    r = subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True, timeout=120)
    if check and r.returncode:
        raise RuntimeError(f"git {' '.join(args[:2])} failed: {r.stderr.strip()[-300:]}")
    return r.stdout


def make_workspace(root: Path, job_id: int, crash: Crash) -> tuple[Path, str]:
    """A worktree of the committed code on a new branch. Never the running checkout itself."""
    branch = f"heal/{slug(crash.function)}-{job_id}"
    work = root / ".heal" / str(job_id)
    if work.exists():
        remove_workspace(root, work, branch)
    work.parent.mkdir(exist_ok=True)
    git(root, "worktree", "add", "-q", "-b", branch, str(work), "HEAD")
    return work, branch


def remove_workspace(root: Path, work: Path, branch: str, delete_branch: bool = True) -> None:
    git(root, "worktree", "remove", "--force", str(work), check=False)
    shutil.rmtree(work, ignore_errors=True)
    git(root, "worktree", "prune", check=False)
    if delete_branch:
        git(root, "branch", "-D", branch, check=False)


def docker_sandbox(docker_factory, root: Path):
    """A function that runs one command inside a locked-down container over a copy of `work`.

    Raises RuntimeError when Docker is not reachable: the job then waits rather than running
    model-written code on the host.
    """
    def ensure_image(client) -> None:
        try:
            client.images.get(SANDBOX_IMAGE)
            return
        except Exception:
            pass
        with tempfile.TemporaryDirectory() as ctx:
            shutil.copy(root / "requirements.lock", Path(ctx) / "requirements.lock")
            (Path(ctx) / "Dockerfile").write_text(
                "FROM python:3.12-slim\nCOPY requirements.lock /tmp/requirements.lock\n"
                "RUN pip install --no-cache-dir -r /tmp/requirements.lock\nWORKDIR /work\n")
            client.images.build(path=ctx, tag=SANDBOX_IMAGE, rm=True)

    def run(work: Path, argv: list[str]) -> tuple[int, str]:
        client = docker_factory()
        ensure_image(client)
        with tempfile.TemporaryDirectory() as tmp:
            copy = Path(tmp) / "work"
            shutil.copytree(work, copy, ignore=shutil.ignore_patterns(".git", "__pycache__", "*.db"))
            box = client.containers.run(
                SANDBOX_IMAGE, argv, working_dir="/work", detach=True, network_disabled=True,
                volumes={str(copy): {"bind": "/work", "mode": "rw"}}, mem_limit="2g", nano_cpus=2_000_000_000,
                pids_limit=256, cap_drop=["ALL"], security_opt=["no-new-privileges"],
                environment={"PYTHONDONTWRITEBYTECODE": "1", "STELLAR_HEAL_SANDBOX": "1"})
            try:
                code = box.wait(timeout=TEST_TIMEOUT).get("StatusCode", 1)
                output = box.logs().decode(errors="replace")
            finally:
                try:
                    box.remove(force=True)
                except Exception:
                    pass
        return int(code), output[-6000:]
    return run


def prove(work: Path, crash: Crash, patched: str, test_code: str, job_id: int, run) -> dict:
    """Write the test, see it fail on the old code, apply the fix, see it and the core suite pass."""
    tests = work / "tests" / "heal"
    tests.mkdir(parents=True, exist_ok=True)
    (tests / "__init__.py").write_text("")
    name = f"test_heal_{job_id}"
    (tests / f"{name}.py").write_text(test_code, encoding="utf-8")
    module = f"tests.heal.{name}"
    before_code, before = run(work, ["python", "-m", "unittest", module])
    if before_code == 0:
        return {"ok": False, "why": "the new test passes on the old code, so it does not reproduce the crash",
                "before": before}
    (work / crash.path).write_text(patched, encoding="utf-8", newline="\n")
    after_code, after = run(work, ["python", "-m", "unittest", module, *SUITE])
    if after_code != 0:
        return {"ok": False, "why": "with the fix, the new test or the core suite fails", "before": before,
                "after": after}
    return {"ok": True, "before": before, "after": after}


def commit_fix(root: Path, work: Path, branch: str, crash: Crash, diagnosis: str) -> str:
    """Commit on the heal branch; returns the diff for the person who approves it."""
    git(work, "add", "-A")
    git(work, "-c", "user.name=Stellar (self-repair)", "-c", "user.email=heal@stellar.invalid",
        "commit", "-q", "-m", f"fix: {crash.kind} in {crash.function} (self-repair)\n\n{diagnosis}")
    return git(work, "show", "--stat", "--patch", "--format=%H%n%s", "HEAD")[:20000]


def push_branch(root: Path, branch: str) -> bool:
    """Send a heal branch to origin for review. Only heal/ branches; never main, never a merge."""
    if not branch.startswith("heal/"):
        return False
    r = subprocess.run(["git", "-C", str(root), "push", "-q", "origin", f"refs/heads/{branch}:refs/heads/{branch}"],
                       capture_output=True, text=True, timeout=120)
    return r.returncode == 0


def parse_json(text: str) -> dict:
    """The model's JSON, tolerating a ```json fence around it."""
    text = (text or "").strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[1].rsplit("```", 1)[0]
    return json.loads(text)
