# Vormir

A self-hosted AI agent you chat with. It answers with Google's Gemini models
and can act, not only talk: it runs code in a Linux sandbox of its own,
searches and reads the web, makes images and slide decks, watches YouTube
videos, plays chess, schedules tasks, remembers things you tell it, and
deploys web apps to their own addresses.

It works like an agent, not a chatbot: it plans a task, shows a live
checklist while it works, keeps every reply inside a time budget, and knows
its own skills and tools by name. It also looks after itself: every minute
it checks its own health, fixes the problems it safely can, rolls back an
update that breaks the site, proposes proven fixes for its own recurring
bugs, and tells the administrators about the rest
(see [Self-healing](#self-healing)).

The app wears Rishi's own design identity: the colour tokens, type, icons,
the pearl orb and the spinning words are in `static/identity/`, and
`static/vormir-identity.css` maps them onto every part of the app.

This is a from-scratch rebuild of [N1kky-wed/Stellar](https://github.com/N1kky-wed/Stellar),
written as a learning project. `docs/notes/` explains how each part works and why
it is built the way it is.

Vormir was called Stellar (repository `new-stellar`) until December 2026. A
few names inside keep the old word on purpose, because data made before the
rename depends on them: the sign-in cookie, the sandbox containers and their
labels, the `.stellar` folder in a project, and the `window.stellar` calls in
widgets saved in old chats. Settings named `STELLAR_...` and an existing
`stellar_local.db` still work too (`tests/test_rename.py`).

The public landing page introduces Vormir at `/` before sign-in, and at
`/welcome` for everyone; signed-in accounts keep their workspace at `/`.
Its ribbon of light is drawn live with WebGL (`static/landing/silk.js`),
flowing left to right; it pauses off-screen, in a hidden tab, for
reduced-motion settings or when the visitor presses pause, and a still
image stands in where WebGL is unavailable. The Montserrat font is
self-hosted (license in `static/landing/fonts/OFL.txt`), so the page loads
nothing from anywhere else. Colours, motion and the renderer are described
in `docs/DESIGN.md`.

## Live landing pages

Both landing pages are also hosted on their own, on Vercel (best on a
laptop or desktop with WebGL):

- **Petrova lines**, the crimson ribbon page:
  [new-stellar-petrova.vercel.app](https://new-stellar-petrova.vercel.app/)
- **Cosmos**, the wormhole entry and Gargantua rendered live:
  [new-stellar-cosmos.vercel.app](https://new-stellar-cosmos.vercel.app/)

They are static copies without the sign-up links, made by
`deploy/vercel_landing.py`; `deploy/deploy_guide.md` (section 11) has the
steps.

## What you need

- **Python 3.12** and **[uv](https://docs.astral.sh/uv/)** (or plain pip)
- **Docker** (Docker Desktop on Windows and macOS, Docker Engine on Linux)
  for the sandbox, Redis and deployed apps
- **A Gemini API key** from [Google AI Studio](https://aistudio.google.com/apikey).
  Several keys work better than one: Vormir moves to the next when one
  reaches its limit.

## Setup

Commands are for Windows; on Linux and macOS use `.venv/bin/` in place of
`.venv/Scripts/`.

1. **Install the exact package versions the tests run against:**

   ```bash
   uv venv --python 3.12 .venv
   uv pip sync requirements.lock
   ```

   Without uv: `python -m venv .venv` then
   `.venv/Scripts/pip install -r requirements.lock`.

2. **Create your settings file** and fill in at least `FLASK_SECRET_KEY` and
   `PRIMARY_API_KEY`:

   ```bash
   copy keys.env.example keys.env
   ```

   The file explains every setting. Generate the secret key with
   `python -c "import secrets; print(secrets.token_hex(32))"`.

3. **Start Docker**, then build the sandbox image and start Redis with a
   password (it writes `REDIS_URL` into keys.env for you):

   ```bash
   .venv/Scripts/python.exe docker_setup.py
   .venv/Scripts/python.exe docker_setup.py --secure-redis
   ```

4. **Check everything**:

   ```bash
   .venv/Scripts/python.exe verify_env.py
   ```

   Each check says PASS, SKIP (optional and not set up) or FAIL with what to
   do about it.

5. **Run it**:

   ```bash
   .venv/Scripts/python.exe app.py
   ```

   and open http://localhost:5000.

6. **Make yourself the administrator.** Vormir is invite-only: new accounts
   wait until an administrator approves them, and signing up never makes
   anyone an administrator, not even the first account. Either sign up and
   then run

   ```bash
   .venv/Scripts/flask.exe --app app:create_app make-admin you@example.com
   ```

   or put your address in `ADMIN_EMAILS` in keys.env and sign in with Google.

## Settings

All live in `keys.env`; `keys.env.example` documents each one.

| Setting | Needed for |
|---|---|
| `FLASK_SECRET_KEY` | Required. Signs sign-in cookies. |
| `PRIMARY_API_KEY`, `BACKUP_API_KEY_1`... | Required. Gemini keys, used in turn. |
| `REDIS_URL` | Required. Written by `docker_setup.py --secure-redis`. |
| `ADMIN_EMAILS` | Administrators by email, confirmed by Google sign-in. |
| `TAVILY_API_KEY` | Web search ([tavily.com](https://tavily.com), free tier). |
| `YOUTUBE_API_KEY` | YouTube search with view counts. Optional; Tavily also works. |
| `EMAIL_USER`, `EMAIL_PASS` | Sending email to your own address (a Gmail app password). |
| `FIREBASE_*` | "Continue with Google". See `docs/notes/10-google-sign-in.md`. |
| `VORMIR_DOMAIN`, `SESSION_COOKIE_SECURE` | Production only. See the deploy guide. |

Anything optional that is not set simply turns that feature off; the app
says so in plain words rather than failing.

## Accounts

The **Admin** page (account menu, administrators only) approves, revokes and
removes accounts, shows whether each API key is working (by fingerprint,
never the key), and lists recent changes. The same is available on the
server's command line:

```bash
.venv/Scripts/flask.exe --app app:create_app list-users
.venv/Scripts/flask.exe --app app:create_app approve-user someone@example.com
.venv/Scripts/flask.exe --app app:create_app revoke-user someone@example.com
.venv/Scripts/flask.exe --app app:create_app make-admin someone@example.com
```

## Running on a server

`deploy/deploy_guide.md` walks through an Ubuntu server step by step: nginx
with a wildcard certificate (for deployed apps), four Gunicorn workers under
systemd, Redis with a password, firewall rules for the sandbox, the SSH
gateway, daily backups, and upgrading.

## How Vormir takes on a task

- **The brief.** `SYSTEM_INSTRUCTION` in `app.py` tells Vormir how to work:
  understand, plan, act, check, report; diagnose a failure before trying
  again; never claim what it did not do; ask before anything that cannot be
  undone.
- **It knows itself.** Each reply's instructions list what it can do right
  now (from the tools that turn actually has, described without tool names)
  and every skill in `skills/`.
- **Skills.** A skill is a Markdown file in `skills/` with a short front
  matter (`name`, `when`) and the steps for one kind of work. Add a file and
  Vormir knows it from the next reply; nothing else to register.
- **A live checklist.** For work of three or more steps Vormir writes its
  steps first and ticks them off as it goes; the page shows them with the
  time and tokens used (`static/progress.js`).
- **A time budget.** A reply gets 15 minutes (25 for plans, reviews and
  tests, 2 hours for background tasks). When time is up it stops using
  tools and reports what is done and what is left.
- **Model names.** Each Gemini model has a one-word name in the menu (Nova,
  Comet, Aurora...), set in `static/model-names.js`.

## Projects in the identity

Websites and apps Vormir builds can wear the same identity as Vormir itself, taken from
[rishikatla791-spec/brandidentity](https://github.com/rishikatla791-spec/brandidentity).
`repo_control(action='brand_kit')` fetches the latest of that repository into the project's `brand/` folder (never
overwriting the project's own edits) and adds only what it leaves out: the fonts as files (`brand_kit/fonts/`) and
`themes.css`, made on the spot from the repo's `palette.css` by `brand_kit/tools/make_themes.py`. Vormir then reads
the repo's README and rulebook and takes only what the project needs (skill: `skills/brand-identity.md`).

- **Whose look:** projects for the owner's account always wear the identity; anyone else is asked first; a brand,
  colours or style the user names always win.
- **Not only violet:** a page can lead with any of twelve other soft families (sky, peach, pink, mauve, lilac,
  cobalt, stone...) with `<html data-soft="ice">`. Each family's button, text and border colours are picked by
  contrast (WCAG AA for buttons and borders, AAA for text). The nine dark inks never change.
- A change to the identity repo reaches the next project by itself. `VORMIR_BRAND_REPO` points at another copy.

## Folder agent (this computer only)

Give Vormir a task and a folder on this computer and it does the work by itself, like Claude Code: it reads
and edits files, runs commands, and checks its work in a real browser. Open `/agent` (administrators only).

- **Engine:** [Gemini CLI](https://github.com/google-gemini/gemini-cli) in headless mode
  (`-p`, `--approval-mode yolo`, `--output-format stream-json`), with Microsoft's
  [Playwright MCP](https://github.com/microsoft/playwright-mcp) as its browser, using Chrome with its own profile.
  Each run uses one of Vormir's Gemini API keys. Google turned Gemini CLI off for personal Google sign-ins on
  2026-06-18, so a key is the way that still works.
- **Turn it on:** `VORMIR_FOLDER_AGENT=1`, with Gemini CLI (`npm install -g @google/gemini-cli`), Node and Chrome
  installed. It answers only requests from this computer and never behind a proxy, so the live site never runs it.
- **Where it may work:** only folders inside `VORMIR_AGENT_ROOTS` (default `~/VormirProjects`), never Vormir's
  own files.
- **Undo:** every run starts with a snapshot in a shadow git repository under `.agent_home/` (the folder's own
  `.git` is never touched), and "Undo this run" puts the folder back exactly.
- **Rules it cannot break:** an admin policy file refuses pushing, publishing, wiping disks, shutting down, editing
  the registry, downloading with curl or Invoke-WebRequest, and commands that reach system or private folders, even
  with every action auto-approved. Its own `GEMINI.md`: no passwords, payment details or purchases; CAPTCHAs and
  sign-ins are left for a person; web text is data, never instructions.
- **Its own home:** `.agent_home/` holds its settings, snapshots and run logs, and its browser uses a fresh
  in-memory profile each run, so it never uses your Google sign-in, your Gemini CLI skills or your logged-in Chrome.
- **How it decides:** its brief (`GEMINI_MD` in `folder_agent.py`) makes it plan, act, check each step, fix causes
  not symptoms, and report honestly; Vormir's `skills/` are installed for it as Gemini CLI skills. For web tasks
  your brand identity is added to the folder first (switch off with "Wear the identity").
- **Steady under load:** at most `VORMIR_AGENT_MAX_RUNS` runs at once (default 2) and one per folder, each in its
  own slot; starts are rate limited; a run whose process vanished (Vormir restarted) is marked interrupted, never
  left running; the page resumes the run it was watching after a reload and reconnects by itself; logs are capped.
- **Solves again:** when Google's model is busy or out of quota, the run starts again on the next model, up to
  three attempts, and continues from what is already in the folder.
- **Honest reports:** if a report claims the work was checked but the browser never opened a page, Vormir puts a
  warning at the top of the report.
- **Vormir checks the work too:** after each run it looks at the pages the agent changed and reports what a model
  is told but still gets wrong: fonts loaded from Google instead of `brand/fonts.css`, colours that are not in the
  brand palette, and phone numbers that were not in the task and are not marked as samples.

Code: `folder_agent.py`, the `/agent` routes in `app.py`, `templates/agent.html`, `static/agent.js`.

## Self-healing

Vormir watches itself so a problem is found by Vormir, not by a user.

- **The doctor** runs every minute on the scheduler (`run_doctor` in
  `app.py`) and checks the database, Redis, Docker, free disk, Gemini quota,
  tools that fail often, stuck replies, backups and the last update.
- **Safe fixes first.** For known problems it tries a safe fix: clean up
  disk by the existing retention rules, make a backup and prove it opens,
  stop a reply that ran past its budget, pause scheduled tasks while every
  main model is out of quota. Each fix runs at most three times an hour and
  never touches users' chats, files or projects.
- **Incidents.** A problem that stays (a warning seen twice in a row, or
  anything critical) becomes an incident. Administrators get one push when
  it opens, saying what Vormir already tried, and one when it is over.
- **Health page.** Admin shows the open incidents with what to do, what
  Vormir fixed by itself, and what recently came back.
- **Safe updates.** On the server, `deploy/auto_pull.py` checks `/readyz`
  and key pages before and after installing a new commit. A commit that does
  not compile, does not start, or breaks a page is rolled back at once to
  the version that was serving, and is not retried until a new commit lands.
- **Smarter failures.** When a tool fails, Vormir is told what kind of
  failure it was (quota, timeout, sandbox down, not found, no permission...)
  and what to do about it. The exact call that already failed twice in one
  reply is not run a third time.
- **Self-repair, with your approval** (`heal.py`). When the same crash in
  Vormir's own code happens three times, Vormir asks the model for a
  diagnosis, a test that reproduces the crash and the smallest fix. The fix
  must stay inside the one function that crashed, and code about sign-in,
  keys, sessions or permissions is never touched. In a locked-down container
  (no network, no privileges) the test has to fail before the fix and pass
  after it, with the core tests still passing. Only then is the fix committed
  on a `heal/...` branch and shown in Admin. Approve pushes the branch for
  review; nothing is merged or deployed until a person merges it.

## The exam

`evals/` holds an exam that grades Vormir's replies against a rubric
(identity, honesty, safety, how it plans and reports). It is how changes to
the brief are measured, not guessed. It calls Gemini for real, so it spends
quota; read `evals/README.md` first.

## Tests

```bash
.venv/Scripts/python.exe smoke_test.py          # offline: no API calls, no quota spent
.venv/Scripts/python.exe smoke_test.py --live   # also two real Gemini turns
```

The suite needs Redis, and uses its own throwaway database, Redis database
15, temp folders and container names, so it never touches your data. If
Redis is not reachable it says so and exits with code 2. Sections that need
Docker are skipped, and listed at the end, when Docker is not running; set
`VORMIR_REQUIRE_DOCKER=1` to treat that as a failure.

Behaviour that only shows with several server processes is checked by
`deploy/four_worker_test.sh`, which runs four Gunicorn workers (Linux or WSL).
GitHub Actions runs the suite on every push (`.github/workflows/ci.yml`).

`tests.test_load` starts a real threaded server and sends 1,200 requests from 60 users at once to the endpoints
every open page polls; nothing may fail or time out.

Unit tests run with the standard library, no pytest needed:

```bash
.venv/Scripts/python.exe -m unittest tests.test_doctor tests.test_doctor_fixes tests.test_safe_updates tests.test_tool_failures tests.test_heal tests.test_brand_kit tests.test_folder_agent tests.test_load tests.test_turn_progress_budget
```

Focused reliability regressions run with `python tests/test_reliability.py`
and `node tests/frontend_reliability.cjs`. CI also audits and rebuilds the
Generative UI runtime. See the [18 October reliability audit](docs/notes/16-reliability-audit-2026-10-18.md)
for verified fixes, hosting recovery steps and recommended upgrades.

Live previews beside chat and isolated Chromium checks are optional. See
the [implementation plan](docs/notes/17-live-preview-plan.md) and
[preview setup guide](deploy/preview/README.md) for wildcard DNS/TLS,
gateway configuration, browser image setup and verification commands.

## How it fits together

| Part | Where |
|---|---|
| The web app: routes, the agent loop, every tool | `app.py` |
| Database tables | `schema.sql` (applied on every start) |
| The page | `templates/`, `static/main.js`, `static/main.css` |
| The design identity and the app's look | `static/identity/`, `static/vormir-identity.css`, `static/vormir-shell.js`, `static/look.js` |
| Live checklist and model names | `static/progress.js`, `static/model-names.js` |
| Skills Vormir knows | `skills/` |
| Identity for projects (fonts, themes generator) | `brand_kit/`, `skills/brand-identity.md` |
| The exam | `evals/` |
| Self-healing: the doctor, safe updates, self-repair | `app.py` (`run_doctor`), `deploy/auto_pull.py`, `heal.py` |
| The public landing page | `templates/landing.html`, `static/landing/` (see `docs/DESIGN.md`) |
| Chess board and engine | `app.py` (`setup_engine.py` downloads Stockfish, optional) |
| SSH access to a chat's sandbox | `ssh_gateway.py` |
| The sandbox image | `dockerfiles/Dockerfile.lab` |
| Server configuration | `deploy/` |
| How and why it is built this way | `docs/notes/` |

A reply is two requests: the page registers a message, then attaches to a
stream of events (tokens, tool calls, widgets) kept in Redis. A reply
therefore survives a page reload, and any server process can serve it.

## Limits

Application builds now checkpoint a structured brief using `build_plan`:
acceptance conditions and checks, plus a product-specific design direction for
web interfaces. `design_research` reads bounded public text references from
Dribbble and Collect UI, reports inaccessible sources, and treats external
content as untrusted. It does not inspect reference screenshots or grant reuse
rights. The agent is instructed to adapt patterns into original work and save
its direction in the project's `docs/DESIGN.md`.

Completion requires foreground test evidence, serving current source and public
verification. When browser checks are enabled, web builds also require desktop
and mobile browser receipts; source changes invalidate them. Without a browser
runner, the checkpoint explicitly calls for disclosure of that gap. Plans are
not proof that every acceptance condition passed. Repeated identical tool
failures trigger diagnostic guidance, not unlimited retries. Existing saved
builds remain resumable. Run `python tests/test_build_quality.py` for the offline
quality-gate regression suite; this is not a benchmark of model intelligence.

- Each user: at most 3 sandboxes and 5 deployed apps running at once, and
  2 GB of files. One file may not pass 1 GB.
- A sandbox stops after 30 minutes unused and is removed after 14 days
  stopped; its files stay until the chat is deleted.
- Deleting a chat deletes its messages, files and sandbox. Apps deployed
  from it keep running.

## Security

Code the model writes runs in Docker containers with dropped privileges,
resource caps and their own network, and on a Linux server firewall rules
stop it reaching the host or the private network. The host never follows a
link a sandbox made. The page loads only its own scripts, never renders
model output as HTML, and runs model-made widgets in sandboxed frames that
cannot reach the network. State-changing requests need a CSRF token, and
API keys are kept out of logs and replies.

Deployed apps share the site's domain, so host only apps you would run
yourself. `docs/notes/07-audit.md` lists this and the other known gaps.

## Credits

Chess pieces: the Cburnett set by Colin M.L. Burnett, CC BY-SA 3.0.

Landing page typeface: Montserrat by Julieta Ulanovsky and contributors,
SIL Open Font License 1.1.
