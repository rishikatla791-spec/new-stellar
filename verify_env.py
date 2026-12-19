"""Environment check: is this machine ready to run Vormir?

Run it after setting up, and again whenever something mysteriously breaks:

    .venv/Scripts/python.exe verify_env.py     (Windows)
    .venv/bin/python verify_env.py             (Linux/WSL)

Most "the AI doesn't work" bugs are really environment bugs. This script
separates the two so you never debug the wrong layer.

Each check reports one of:
    PASS  - working
    SKIP  - optional, and not set up
    FAIL  - required and missing, or set up but broken

Settings follow the app's own rule: a blank NAME= line counts as unset.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).parent


GREEN, YELLOW, RED, DIM, RESET = (
    "\033[32m", "\033[33m", "\033[31m", "\033[2m", "\033[0m"
)

results: list[tuple[str, str, str]] = []


# Checks that are genuinely optional: the app works without them, so a
# missing one reports SKIP rather than FAIL.
OPTIONAL = {"Tavily search", "YouTube API", "Email (SMTP)", "Google sign-in",
            "SSH gateway", "Production settings"}


def record(status: str, name: str, detail: str = "") -> None:
    results.append((status, name, detail))
    colour = {"PASS": GREEN, "SKIP": YELLOW, "FAIL": RED}[status]
    print(f"  {colour}{status:<4}{RESET}  {name}")
    if detail:
        print(f"        {DIM}{detail}{RESET}")


# ----------------------------------------------------------------------
# 1. Python version
# ----------------------------------------------------------------------
def check_python() -> None:
    major, minor = sys.version_info[:2]
    version = f"{major}.{minor}.{sys.version_info[2]}"
    if (major, minor) < (3, 12):
        record("FAIL", f"Python {version}",
               "Vormir is built and locked for Python 3.12. Recreate the venv: "
               "uv venv --python 3.12 .venv && uv pip sync requirements.lock")
    elif sys.prefix == sys.base_prefix:
        record(
            "FAIL",
            f"Python {version}",
            f"Not running inside a virtual environment (prefix={sys.prefix}). "
            "Use .venv/Scripts/python.exe (or .venv/bin/python) explicitly.",
        )
    else:
        record("PASS", f"Python {version}", f"venv at {sys.prefix}")


# ----------------------------------------------------------------------
# 2. Config file
# ----------------------------------------------------------------------
def check_config() -> dict[str, str]:
    env_path = PROJECT_ROOT / "keys.env"
    if not env_path.exists():
        record(
            "FAIL",
            "keys.env",
            "Missing. Run: cp keys.env.example keys.env  then fill it in.",
        )
        return {}

    try:
        from dotenv import dotenv_values
    except ImportError:
        record("FAIL", "keys.env", "python-dotenv not installed.")
        return {}

    # dotenv_values reads the file without mutating os.environ, so this
    # check cannot accidentally leak config into the rest of the process.
    values = {k: v.strip() for k, v in dotenv_values(env_path).items() if v and v.strip()}
    # Settings from before the rename (STELLAR_...) still count, as in app.py.
    values = {**{"VORMIR_" + k.removeprefix("STELLAR_"): v for k, v in values.items() if k.startswith("STELLAR_")}, **values}
    record("PASS", "keys.env", f"{len(values)} value(s) set")
    return values


def check_secret_key(config: dict[str, str]) -> None:
    key = config.get("FLASK_SECRET_KEY", "")
    if not key:
        record("FAIL", "Secret key",
               "FLASK_SECRET_KEY is not set, and the app refuses to start without it. "
               'Generate one: python -c "import secrets; print(secrets.token_hex(32))"')
    elif len(key) < 32:
        record("FAIL", "Secret key",
               f"FLASK_SECRET_KEY is only {len(key)} characters; anyone who guesses it "
               "can forge a login. Use at least 32 (token_hex(32) gives 64).")
    else:
        record("PASS", "Secret key", f"{len(key)} characters")


def check_database(config: dict[str, str]) -> None:
    import sqlite3
    path = PROJECT_ROOT / (config.get("DATABASE_NAME") or ("stellar_local.db" if (PROJECT_ROOT / "stellar_local.db").exists() else "vormir_local.db"))
    folder = path.parent
    if not path.exists():
        if os.access(folder, os.W_OK):
            record("PASS", "Database", f"{path.name} will be created on first start")
        else:
            record("FAIL", "Database", f"cannot create {path}: {folder} is not writable")
        return
    if not os.access(path, os.W_OK) or not os.access(folder, os.W_OK):
        # SQLite in WAL mode writes -wal and -shm files next to the database,
        # so the folder must be writable too, not just the file.
        record("FAIL", "Database", f"{path} or its folder is not writable")
        return
    try:
        conn = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True, timeout=5)
        ok = conn.execute("PRAGMA quick_check").fetchone()[0]
        mode = conn.execute("PRAGMA journal_mode").fetchone()[0]
        conn.close()
    except Exception as exc:
        record("FAIL", "Database", f"{path.name}: {type(exc).__name__}: {exc}")
        return
    if ok != "ok":
        record("FAIL", "Database", f"{path.name} failed its integrity check: {ok}")
    else:
        record("PASS", "Database", f"{path.name}, integrity ok, journal {mode}")


def check_production(config: dict[str, str]) -> None:
    """Settings that only matter once the site is public."""
    domain = config.get("VORMIR_DOMAIN", "")
    if not domain:
        record("SKIP", "Production settings",
               "VORMIR_DOMAIN not set, so this is a local install: deployed apps "
               "are reached as <name>.localhost:5000.")
        return
    if config.get("SESSION_COOKIE_SECURE") != "1":
        record("FAIL", "Production settings",
               f"VORMIR_DOMAIN is {domain} but SESSION_COOKIE_SECURE is not 1, so the "
               "login cookie would also travel over plain http.")
        return
    record("PASS", "Production settings", f"domain {domain}, secure cookies on")


def check_ssh_gateway(config: dict[str, str]) -> None:
    key = PROJECT_ROOT / "ssh_host_rsa.key"
    port = config.get("VORMIR_SSH_PORT", "2222")
    host = config.get("VORMIR_SSH_HOST", "127.0.0.1")
    if not key.exists():
        record("SKIP", "SSH gateway",
               "no host key yet; ssh_gateway.py creates one on its first start.")
        return
    note = "" if host in ("127.0.0.1", "localhost") else " (reachable from other machines)"
    record("PASS", "SSH gateway", f"host key present; listens on {host}:{port}{note}")


# ----------------------------------------------------------------------
# 3. Gemini API  (required)
# ----------------------------------------------------------------------
def _pool(config: dict[str, str], name: str) -> list[str]:
    """Collect a numbered credential family, mirroring app.collect_keys."""
    found = []
    exact = (config.get(name) or "").strip()
    if exact:
        found.append(exact)
    i = 1
    while (val := (config.get(f"{name}_{i}") or "").strip()):
        found.append(val)
        i += 1
    return list(dict.fromkeys(found))


def check_gemini(config: dict[str, str]) -> None:
    """Prove at least one key can reach the model.

    Every key in the pool is tried, not just the first. The app skips an
    exhausted key rather than failing on it, so a
    check that gives up on key one contradicts the app it is checking - and
    on the free tier, key one is exhausted most evenings.
    """
    pool = _pool(config, "PRIMARY_API_KEY") + _pool(config, "BACKUP_API_KEY")
    pool = list(dict.fromkeys(pool))
    if not pool:
        record(
            "FAIL",
            "Gemini API",
            "No Gemini key. Set PRIMARY_API_KEY or BACKUP_API_KEY_1 in keys.env "
            "- free at aistudio.google.com/apikey",
        )
        return

    try:
        from google import genai
    except ImportError:
        record("FAIL", "Gemini API", "google-genai not installed.")
        return

    limited, broken = [], []
    for i, key in enumerate(pool, 1):
        try:
            # Smallest possible real call: proves the key, the network path
            # and the SDK all work, for a negligible number of tokens.
            # The client must stay referenced for the whole call. Chaining
            # off a temporary lets it be collected mid-request, and the SDK
            # then raises "client has been closed" - which looks like a
            # broken key and is nothing of the sort.
            client = genai.Client(api_key=key)
            resp = client.models.generate_content(
                model="gemini-3-flash-preview",
                contents="Reply with the single word: OK",
            )
            detail = f"key {i} of {len(pool)} answered: {(resp.text or '').strip()!r}"
            if limited:
                detail += (f"; rate-limited today: {', '.join(map(str, limited))}"
                           f" (expected on the free tier)")
            if broken:
                detail += f"; broken: {', '.join(broken)}"
            record("PASS", "Gemini API", detail)
            return
        except Exception as exc:
            msg = str(exc)
            if "429" in msg or "RESOURCE_EXHAUSTED" in msg:
                limited.append(i)
            elif "API_KEY_INVALID" in msg or "API key not valid" in msg:
                broken.append(f"{i} (invalid key)")
            elif "NOT_FOUND" in msg or "404" in msg:
                broken.append(f"{i} (model not available)")
            else:
                broken.append(f"{i} ({type(exc).__name__})")

    if limited and not broken:
        record(
            "FAIL",
            "Gemini API",
            f"all {len(pool)} key(s) are rate-limited right now. They are valid; "
            f"the free daily quota resets at midnight US Pacific.",
        )
    else:
        record(
            "FAIL",
            "Gemini API",
            f"no key reached the model. Rate-limited: "
            f"{', '.join(map(str, limited)) or 'none'}. Broken: "
            f"{', '.join(broken) or 'none'}.",
        )


# ----------------------------------------------------------------------
# 4. Redis  (required)
# ----------------------------------------------------------------------
def check_redis(config: dict[str, str]) -> None:
    url = config.get("REDIS_URL", "redis://localhost:6379/0")
    try:
        import redis as redis_lib
    except ImportError:
        record("FAIL", "Redis", "redis package not installed: install from requirements.lock")
        return

    from urllib.parse import urlsplit
    parts = urlsplit(url)
    # Never print the URL itself: it carries the Redis password.
    where = f"{parts.hostname or 'localhost'}:{parts.port or 6379}{parts.path or '/0'}"
    try:
        client = redis_lib.from_url(url, socket_connect_timeout=2)
        client.ping()
        # Prove a real round trip, not just a handshake.
        client.set("vormir:verify", "1", ex=10)
        assert client.get("vormir:verify") in (b"1", "1")
    except Exception as exc:
        hint = ("REDIS_URL has no password but Redis requires one"
                if "NOAUTH" in str(exc) or "Authentication" in type(exc).__name__
                else "start it with: .venv/Scripts/python.exe docker_setup.py --secure-redis")
        record("FAIL", "Redis", f"not usable at {where} ({type(exc).__name__}). {hint}")
        return

    # Code in a sandbox can reach the host. A Redis that answers without a
    # password is a Redis every sandbox can read and write.
    try:
        redis_lib.Redis(host=parts.hostname or "localhost", port=parts.port or 6379,
                        socket_connect_timeout=2).ping()
        open_to_all = True
    except Exception:
        open_to_all = False
    if open_to_all:
        record("FAIL", "Redis",
               f"answers at {where} WITHOUT a password, so sandboxes can read it. "
               "Run: .venv/Scripts/python.exe docker_setup.py --secure-redis")
    else:
        record("PASS", "Redis", f"ping + set/get ok at {where}; password required")


# ----------------------------------------------------------------------
# 5. Docker  (the sandbox and deployed apps)
# ----------------------------------------------------------------------
def check_docker() -> None:
    import shutil
    import subprocess

    if not shutil.which("docker"):
        record("FAIL", "Docker", "docker CLI not on PATH. The sandbox tools need it.")
        return

    try:
        out = subprocess.run(
            ["docker", "info", "--format", "{{.ServerVersion}}/{{.OSType}}"],
            capture_output=True, text=True, timeout=15,
        )
        if out.returncode != 0 or not out.stdout.strip():
            record("FAIL", "Docker",
                   "CLI present but the daemon is not responding. Start Docker Desktop.")
            return
        image = subprocess.run(["docker", "image", "inspect", "stellar-lab:latest",
                                "--format", "{{.Id}}"],
                               capture_output=True, text=True, timeout=15)
        if image.returncode != 0:
            record("FAIL", "Docker",
                   f"daemon {out.stdout.strip()}, but the sandbox image stellar-lab:latest "
                   "is not built. Run: .venv/Scripts/python.exe docker_setup.py")
            return
        record("PASS", "Docker", f"daemon {out.stdout.strip()}, sandbox image built")
    except Exception as exc:
        record("FAIL", "Docker", f"{type(exc).__name__}: {exc}")


# ----------------------------------------------------------------------
# 6. Tavily web search  (optional)
# ----------------------------------------------------------------------
def check_tavily(config: dict[str, str]) -> None:
    pool = _pool(config, "TAVILY_API_KEY")
    if not pool:
        record("SKIP", "Tavily search",
               "No TAVILY_API_KEY. web_search will say it is unconfigured. "
               "Free key at tavily.com")
        return

    import requests

    working, dead = [], []
    for i, key in enumerate(pool, 1):
        try:
            resp = requests.post(
                "https://api.tavily.com/search",
                json={"api_key": key, "query": "test", "max_results": 1},
                timeout=20,
            )
            (working if resp.status_code == 200 else dead).append(
                i if resp.status_code == 200 else f"{i} (HTTP {resp.status_code})")
        except Exception as exc:
            dead.append(f"{i} ({type(exc).__name__})")

    if working:
        detail = f"{len(working)} of {len(pool)} key(s) answering"
        if dead:
            detail += f"; not working: {', '.join(str(d) for d in dead)}"
        record("PASS", "Tavily search", detail)
    else:
        record("FAIL", "Tavily search",
               f"none of {len(pool)} key(s) answered: {', '.join(str(d) for d in dead)}")


# ----------------------------------------------------------------------
# 7. YouTube Data API  (optional)
# ----------------------------------------------------------------------
def check_youtube(config: dict[str, str]) -> None:
    key = (config.get("YOUTUBE_API_KEY") or "").strip()
    if not key:
        record("SKIP", "YouTube API",
               "No YOUTUBE_API_KEY. analyze_youtube_video can still WATCH videos "
               "(that uses the Gemini key); only its search falls back to Tavily.")
        return

    import requests

    try:
        # videos.list costs 1 unit of the 10,000-per-day quota.
        # search.list, which the tool uses, costs 100 - so this check is
        # deliberately not the same call.
        resp = requests.get(
            "https://www.googleapis.com/youtube/v3/videos",
            params={"part": "id", "id": "jNQXAC9IVRw", "key": key},
            timeout=15,
        )
    except Exception as exc:
        record("FAIL", "YouTube API", f"{type(exc).__name__}: {exc}")
        return

    if resp.status_code == 200:
        record("PASS", "YouTube API",
               "key accepted; ~100 searches a day on the free quota")
        return

    body = resp.json().get("error", {}) if resp.headers.get(
        "Content-Type", "").startswith("application/json") else {}
    reasons = {e.get("reason") for e in body.get("errors", [])}
    hint = ""
    if "accessNotConfigured" in reasons or "SERVICE_DISABLED" in str(body):
        hint = (" -> the key is fine but YouTube Data API v3 is not enabled on "
                "its Google Cloud project. Enable it in the console, then wait "
                "a minute.")
    elif "keyInvalid" in reasons or "API_KEY_INVALID" in str(body):
        hint = " -> the key itself is wrong; make a new one in the Cloud console."
    elif "quotaExceeded" in reasons or "dailyLimitExceeded" in reasons:
        hint = " -> valid, but today's quota is spent. It resets at midnight Pacific."
    elif "ipRefererBlocked" in reasons or "API_KEY_HTTP_REFERRER_BLOCKED" in str(body):
        hint = (" -> the key has an application restriction. A server key must be "
                "unrestricted or restricted by IP, not by HTTP referrer.")
    record("FAIL", "YouTube API",
           f"HTTP {resp.status_code}: {body.get('message', resp.text[:120])}{hint}")


# ----------------------------------------------------------------------
# 8. Outbound email  (optional)
# ----------------------------------------------------------------------
def check_email(config: dict[str, str]) -> None:
    """Log in to the mail server without sending anything.

    An SMTP login is the whole of what send_self_email needs, so proving it
    here means the tool will work - and a test email to yourself is not
    something a check should send on its own.
    """
    user = (config.get("EMAIL_USER") or "").strip()
    password = (config.get("EMAIL_PASS") or "").strip()
    if not user or not password:
        record("SKIP", "Email (SMTP)",
               "EMAIL_USER / EMAIL_PASS not set. send_self_email will tell the "
               "user it is unconfigured. EMAIL_PASS must be a Google App "
               "Password (Google Account > Security > 2-Step Verification > "
               "App passwords), not the account password.")
        return

    host = (config.get("SMTP_HOST") or "smtp.gmail.com").strip()
    try:
        port = int((config.get("SMTP_PORT") or "465").strip())
    except ValueError:
        port = 465

    import re
    import smtplib

    # A Google App Password is exactly sixteen lowercase letters, usually
    # shown in four groups of four. Anything else against Gmail is almost
    # certainly the account password, which Gmail refuses over SMTP.
    #
    # This is checked BEFORE connecting, deliberately. Trying it anyway
    # spends a failed sign-in against a real Google account, which is how
    # you collect "suspicious sign-in attempt" mail and, if repeated, a
    # temporary block. There is nothing to learn from an attempt whose
    # outcome is already known.
    if "gmail" in host or "google" in host:
        compact = re.sub(r"\s+", "", password)
        if not re.fullmatch(r"[a-z]{16}", compact):
            record(
                "FAIL",
                "Email (SMTP)",
                f"EMAIL_PASS is {len(compact)} character(s) and does not look like "
                f"a Google App Password, which is exactly 16 lowercase letters. "
                f"Gmail refuses account passwords over SMTP, so this would fail. "
                f"Make one at Google Account > Security > 2-Step Verification "
                f"(turn it on first) > App passwords, and paste it without spaces. "
                f"No sign-in was attempted.",
            )
            return

    try:
        with smtplib.SMTP_SSL(host, port, timeout=20) as smtp:
            smtp.login(user, password)
        record("PASS", "Email (SMTP)", f"logged in to {host}:{port} as {user}")
    except smtplib.SMTPAuthenticationError as exc:
        detail = str(getattr(exc, "smtp_error", b"") or "")
        hint = (" -> Gmail refuses account passwords over SMTP. Use an App "
                "Password: Google Account > Security > 2-Step Verification "
                "(must be on) > App passwords. Paste it with no spaces."
                if "gmail" in host else "")
        record("FAIL", "Email (SMTP)", f"login rejected by {host}. {detail[:120]}{hint}")
    except Exception as exc:
        record("FAIL", "Email (SMTP)",
               f"{type(exc).__name__} talking to {host}:{port}: {str(exc)[:120]}")


# ----------------------------------------------------------------------
# 9. Google sign-in through Firebase  (optional)
# ----------------------------------------------------------------------
def check_firebase(config: dict[str, str]) -> None:
    """Ask Google about the Firebase project, using only the public web key.

    These are the same calls the Firebase SDK makes in the browser, so what
    fails here is what would fail on the login page, but with a sentence
    saying which switch in the console to flip.
    """
    key = (config.get("FIREBASE_API_KEY") or "").strip()
    project = (config.get("FIREBASE_PROJECT_ID") or "").strip()
    if not key and not project:
        record("SKIP", "Google sign-in",
               "No FIREBASE_* values; the login page offers email and password only.")
        return
    if not (key and project):
        record("FAIL", "Google sign-in",
               "Set both FIREBASE_API_KEY and FIREBASE_PROJECT_ID (and ideally "
               "FIREBASE_AUTH_DOMAIN and FIREBASE_APP_ID).")
        return

    import requests

    base = "https://identitytoolkit.googleapis.com/v1"
    try:
        resp = requests.get(f"{base}/projects", params={"key": key}, timeout=15)
    except Exception as exc:
        record("FAIL", "Google sign-in", f"{type(exc).__name__}: {exc}")
        return
    body = resp.json() if resp.headers.get("Content-Type", "").startswith(
        "application/json") else {}
    if resp.status_code != 200:
        msg = str((body.get("error") or {}).get("message") or resp.text[:160])
        hint = ""
        if "API_KEY_INVALID" in msg or "API key not valid" in msg:
            hint = " -> FIREBASE_API_KEY is wrong; copy apiKey from the web app config again."
        elif "CONFIGURATION_NOT_FOUND" in msg:
            hint = (" -> Authentication is not set up in this project yet. Firebase "
                    "console -> Build -> Authentication -> Get started.")
        record("FAIL", "Google sign-in", f"HTTP {resp.status_code}: {msg}{hint}")
        return

    # Google answers with the project NUMBER, not its id. The web appId
    # carries the number too ("1:<number>:web:..."), so the two can be
    # compared when both are set. Comparing the number with the id - as
    # this check first did - fails for every correctly configured project.
    found = str(body.get("projectId") or "")
    app_id = (config.get("FIREBASE_APP_ID") or "").strip()
    app_number = app_id.split(":")[1] if app_id.count(":") >= 2 else ""
    mismatch = (found != project) if not found.isdigit() else (
        bool(app_number) and found != app_number)
    if found and mismatch:
        record("FAIL", "Google sign-in",
               f"The API key belongs to project '{found}', but the configured "
               f"project is '{project}' (app {app_id or 'not set'}). Copy all four "
               "values from the same Firebase web app.")
        return
    domains = body.get("authorizedDomains") or []

    # Is the Google provider switched on? Asking for its sign-in URL
    # answers that without signing anyone in.
    enabled = None
    try:
        probe = requests.post(f"{base}/accounts:createAuthUri", params={"key": key},
                              json={"providerId": "google.com",
                                    "continueUri": "http://localhost"}, timeout=15)
        text = probe.text
        if probe.status_code == 200 and "authUri" in text:
            enabled = True
        elif "OPERATION_NOT_ALLOWED" in text or "not enabled" in text.lower():
            enabled = False
    except Exception:
        pass
    if enabled is False:
        record("FAIL", "Google sign-in",
               "The Google provider is off. Firebase console -> Authentication -> "
               "Sign-in method -> Google -> Enable.")
        return

    detail = f"project {project}; authorized domains: {', '.join(domains) or 'none'}"
    if "127.0.0.1" not in domains:
        detail += (". Open Vormir at http://localhost:5000, or add 127.0.0.1 under "
                   "Authentication -> Settings -> Authorized domains")
    if enabled is None:
        detail += ". (Could not confirm the Google provider is enabled.)"
    record("PASS", "Google sign-in", detail)


# ----------------------------------------------------------------------
def main() -> int:
    print("\n  Vormir environment check\n")

    check_python()
    config = check_config()
    check_secret_key(config)
    check_database(config)
    check_gemini(config)
    check_redis(config)
    check_docker()
    check_tavily(config)
    check_youtube(config)
    check_email(config)
    check_firebase(config)
    check_ssh_gateway(config)
    check_production(config)

    failed = [name for status, name, _ in results if status == "FAIL"]
    skipped = [name for status, name, _ in results if status == "SKIP"]
    optional = [n for n in skipped if n in OPTIONAL]
    deferred = [n for n in skipped if n not in OPTIONAL]

    print()
    if failed:
        print(f"  {RED}{len(failed)} check(s) failed:{RESET} {', '.join(failed)}\n")
        return 1

    msg = f"  {GREEN}Environment ready.{RESET}"
    if deferred:
        msg += f" {DIM}({len(deferred)} deferred: {', '.join(deferred)}){RESET}"
    if optional:
        msg += f" {DIM}({len(optional)} optional, not set up: {', '.join(optional)}){RESET}"
    print(msg + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
