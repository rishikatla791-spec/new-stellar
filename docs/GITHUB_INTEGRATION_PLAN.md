# GitHub in Stellar — research and build plan (2026-12-14)

Goal (Rishi): Stellar works with GitHub the way Claude does. A user connects GitHub once, then just asks:
"make a repo called chai-point and put this project in it", "clone my portfolio repo and fix the navbar",
"open a pull request". Stellar creates the repo, clones, branches, commits, pushes and opens the PR by itself.

---

## 1. How Claude does it (what we copy)

| Step | Claude | Source |
|---|---|---|
| Connect | User installs the **Claude GitHub App** on their account and picks repos. No password is ever given to Claude. | [Claude Code on the web](https://code.claude.com/docs/en/claude-code-on-the-web) |
| Work | Each task runs in a **cloud sandbox** that clones the repo, on its **own branch**. | same |
| Secrets | The sandbox **never holds the real GitHub token**. Git goes through a proxy that checks the request (e.g. only pushes to the task's branch), then adds the token. | [InfoQ on Claude Code sandboxing](https://www.infoq.com/news/2025/11/anthropic-claude-code-sandbox/) |
| Finish | Pushes the branch; the user reviews the diff and the PR is opened. Merging stays the user's choice. | [Claude Code docs](https://code.claude.com/docs/en/claude-code-on-the-web) |

The three ideas that matter: **sign in on GitHub's own page**, **short-lived scoped tokens**, and **the AI never
sees the token**.

## 2. Why users never type their GitHub password into Stellar

- GitHub stopped accepting passwords for git in 2021, and most accounts have two-factor login.
- A site that collects GitHub passwords looks exactly like a phishing site, and would hold the keys to every
  user's code.
- So the "login" is a button: **Connect GitHub** → GitHub's own page (user signs in there, with 2FA) →
  **Authorize** and choose repos → back to Stellar, showing "Connected as @username".

## 3. GitHub App, not an OAuth App or personal tokens

| | GitHub App (chosen) | OAuth App | Personal token pasted by user |
|---|---|---|---|
| Access | Only the repos the user picks, only the permissions we ask for | Broad scopes over all repos | Whatever the user ticked |
| Token life | User token **8 hours**, refresh token **6 months**; repo token **1 hour** | Does not expire | Often never expires |
| Can create repos | Yes, with "Administration" or the narrower "Repository creation" permission | Yes | Yes |
| What Claude uses | ✅ | | |

Sources: [GitHub REST: repositories](https://docs.github.com/en/rest/repos/repos) (create repo with a GitHub App user
token and Administration or Repository-creation write), [Choosing permissions for a GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app),
[Refreshing user access tokens](https://docs.github.com/en/enterprise-server@3.18/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens) (8 h / 6 months, each refresh gives a new refresh token),
[Authenticating as an installation](https://docs.github.com/en/enterprise-cloud@latest/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation) (git over https with `x-access-token`, Contents permission, 1 h).

**Permissions to ask for (least needed):**
- Repository: **Contents** read/write (clone, commit, push), **Pull requests** read/write, **Metadata** read
  (always on), **Repository creation** write (or Administration write if creation alone is not offered),
  Issues read/write (optional, phase 4), Checks/Actions read (phase 4, CI status).
- Not asked: Workflows write (editing `.github/workflows` can run code with repo secrets), Administration beyond
  creation (delete/transfer repos), anything organisation-wide.

## 4. What Stellar has today (code survey)

- **No GitHub sign-in, no stored GitHub tokens, no GitHub write calls.** `github_research` (app.py ~8140) only reads;
  one server-wide `GITHUB_TOKEN` is used for code search.
- Projects already live in `deployments/u{uid}_{pid}`, run in the `stellar-lab` container (git installed) with
  local git history (`_checkpoint`, `_git_ready`). `repo_control deploy` can clone a public https repo anonymously.
- Per-user secrets are already encrypted with Fernet (`users.gemini_key_enc`, `STELLAR_ENCRYPTION_KEY`): reuse it.
- `request_user_interaction` exists: use it to ask before creating, pushing or opening PRs.
- `heal.py` pushes only `heal/*` branches: the same "own branches only" rule fits here.

## 5. Design

### Connect (phase 1)
- `GET /github/connect` → redirect to GitHub with a signed `state` (CSRF). `GET /github/callback` → exchange the
  code for the user token + refresh token, read `/user`, store.
- New table `github_accounts(user_id PK, github_id, login, access_enc, refresh_enc, expires_at, refresh_expires_at,
  connected_at)`; tokens Fernet-encrypted like the Gemini key. Never logged, never sent to the page or the model.
- `github_token(user_id)` returns a fresh token, refreshing it when under 5 minutes are left; a dead refresh token
  marks the account "reconnect needed".
- Settings shows "Connected as @login · repos it can use · Disconnect" (disconnect also revokes the grant on GitHub).

### Where git runs: nowhere (as built, 2026-12-14)
The first draft ran `git` on the server against project folders. That was dropped: those folders are written by
sandboxes and by the model, and a crafted `.git/config` (`core.fsmonitor`, hooks, filters) or a `.git` link would
run commands on the server. The live site also has no Docker, so container-side git is not available there either.

So **every GitHub step goes through GitHub's REST API from the Stellar server** (`github_api.py`, `github_link.py`):
- The token is decrypted for the one request and never reaches the model, a sandbox, a file or a log.
- `clone` downloads the tarball and writes only regular files through the link-refusing sandbox helpers (no links,
  no `..`, size and count caps). The folder is linked: repo, branch, the commit it is in step with, and every file's
  git blob id at that commit.
- `push` compares the folder with that base (blob ids computed locally), uploads blobs, builds one tree and one
  commit, and moves the branch with `force: false`. If someone pushed meanwhile, their changes come down first when
  they touch other files; the same file changed on both sides stops the push and names the files
  (`pull` with `prefer='remote'|'local'` settles it).
- Push rules, checked by Stellar, not the model: new branches are always `stellar/…`; a cloned folder pushes to a
  new `stellar/…` branch unless the user asks for `main` by name (then **every** such push waits for their click);
  never force, never delete branches; never upload `.env`/key files; refuse a push whose files hold a key or token;
  never change `.github/workflows` (the app has no Workflows permission); `.gitignore` applies to new files.
- Approval cards: `create_repo`, the first push of a folder, any push straight to an existing branch, `open_pr` and
  `merge` show a card made by the server (with a nonce) and wait for the user's click; the model cannot answer it.
  Where no card can be shown (scheduled tasks) these steps are refused.
- When a folder's pull request is merged or closed, the folder follows the default branch again and the next push
  starts a fresh branch from it.

### The `github` tool (as built)
| Action | Does | Asks the user first |
|---|---|---|
| `status` | Connected? as whom? linked folders in this chat | |
| `list_repos` / `read` | Repos the app may use; a file or folder of any of them without cloning | |
| `clone` | Repo (any branch) into a new folder of `/lab`, linked | |
| `create_repo` | New repo (private by default); with `folder`, uploads it as the first commit | ✅ once |
| `publish` | Link an existing folder to an existing repo, upload it on a new branch | ✅ first push |
| `changes` | What changed in a linked folder, and what will not be uploaded | |
| `pull` | GitHub's changes into the folder (`prefer` for files changed on both sides) | |
| `push` | One commit of the folder's changes | ✅ first push; every push to `main` |
| `open_pr` | Pull request from the folder's branch | ✅ |
| `pr_status` | Checks, reviews, mergeable | |
| `merge` | Squash (or merge/rebase) | ✅ always |
| `unlink` | Forget the link; files stay | |

Tests: `tests/test_github.py` (70) against a fake GitHub with an in-memory git: tokens and refresh (one refresh for
many callers), clone safety (crafted tarballs, links), pushes, someone pushing meanwhile, conflicts, secrets,
workflows, approvals declined/timed out/unavailable, pull requests through merge, connect/callback/disconnect routes.
An independent review then found, and tests now cover: a pull never overwrites an untracked local file (a `.env`,
say) or anything that is a link/folder here; an unreadable folder stops a push instead of counting its files as
deleted; a tracked file turned into a link is left alone on GitHub; removing many files asks again on the card;
merges are pinned to the commit the user approved; a refused token is refreshed once before asking to reconnect;
POSTs are never retried (no double repository or double merge).

### Later (phase 4): the auto-fix loop like Claude's
- Webhooks (live site only: it has a public URL) for check runs and review comments on Stellar's PRs →
  Stellar reads the failure or comment, fixes on the same branch, pushes again, and tells the user.
- Optional: GitHub's official remote MCP server (OAuth) for issues/projects browsing, once MCP lands in Stellar.
  Core git stays in Stellar's own tool, where the push rules are enforced. ([GitHub MCP server GA](https://github.blog/changelog/2025-09-04-remote-github-mcp-server-is-now-generally-available/))

## 6. Limits so it holds up with many users
- GitHub allows ~5,000 API calls an hour per user token: cache `list_repos`/`status` for a minute.
- Per user: at most N pushes and 5 repo creations an hour; clone size cap (e.g. 500 MB) and shallow clones.
- Network git runs in a small worker pool with timeouts, so one huge clone cannot block the server.

## 7. Phases and rough effort
1. **Connect GitHub** — app registration, connect/callback/disconnect, encrypted tokens, refresh, settings card. ~1 day
2. **Create repo + publish a project** — "make a repo called chai-point and put this in it". ~1–2 days
3. **Clone, branch, commit, push, open PR** on existing repos, with push rules and secret check. ~2–3 days
4. **CI status + review comments → auto-fix**, webhooks. ~2 days

Each phase: tests first (GitHub API mocked, a local bare repo stands in for github.com), then a real check on
new-stellar.stellarai.site with a throwaway repo.

## 8. What Rishi does (Stellar cannot do these for him)
1. Register the GitHub App on his account: GitHub → Settings → Developer settings → GitHub Apps → New GitHub App.
   - Name (e.g. "Vormir" or "Stellar AI"); homepage `https://new-stellar.stellarai.site`.
   - Callback URLs: `https://new-stellar.stellarai.site/github/callback` and, for local tests,
     `http://localhost:5051/github/callback`. Tick "Expire user authorization tokens". Leave "Request user
     authorization (OAuth) during installation" unticked.
   - Setup URL: `https://new-stellar.stellarai.site/github/callback`, and tick "Redirect on update".
   - Webhook: untick "Active" (not used yet).
   - Repository permissions: Contents read & write, Pull requests read & write, Administration read & write
     (to create repositories), Checks read, Commit statuses read, Metadata read (automatic). Nothing else.
   - "Where can this GitHub App be installed?": Any account.
2. Generate a client secret, and put these in `keys.env` on the server, **not in chat**:
   `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_APP_SLUG` (the name in the app's URL,
   `github.com/apps/<slug>`). No private key is needed: Stellar acts with each user's own sign-in.
3. Restart Stellar, open Settings → GitHub → Connect GitHub, choose the repositories, and try it in a chat:
   "make a private repo called test-stellar and put a hello page in it".
