// Settings → GitHub (2026-12-14): connect a GitHub account, choose the repositories Stellar may use, disconnect.
// The sign-in itself happens on github.com; this page never sees a password or a token.
(function () {
  "use strict";
  const dialog = document.getElementById("settings-dialog");
  const before = document.getElementById("set-memory");
  if (!dialog || !before || !before.previousElementSibling) return;

  const MESSAGES = {
    connected: ["GitHub is connected. Stellar can now work with the repositories you chose.", "ok"],
    installed: ["Your repository choice was saved on GitHub.", "ok"],
    denied: ["GitHub was not connected: the request was declined on GitHub.", "error"],
    expired: ["That GitHub sign-in link had expired. Press Connect GitHub again.", "error"],
    error: ["GitHub could not be connected. Try again in a minute.", "error"],
    busy: ["Too many tries. Wait a while, then connect GitHub again.", "error"],
    unconfigured: ["GitHub is not set up on this Stellar yet.", "error"],
  };

  const section = document.createElement("div");
  section.className = "github-settings";
  section.innerHTML = `
    <h3 class="settings-heading">GitHub</h3>
    <p class="field-help" id="set-gh-state">Loading…</p>
    <div class="ssh-row" id="set-gh-actions">
      <a class="btn-secondary" id="set-gh-connect" href="/github/connect" hidden>Connect GitHub</a>
      <a class="btn-secondary" id="set-gh-repos" href="/github/install" hidden>Choose repositories</a>
      <button class="btn-ghost btn-sm" id="set-gh-disconnect" type="button" hidden>Disconnect</button>
    </div>
    <p class="field-help" id="set-gh-note" role="status"></p>`;
  before.previousElementSibling.before(section);

  const el = {
    state: section.querySelector("#set-gh-state"),
    connect: section.querySelector("#set-gh-connect"),
    repos: section.querySelector("#set-gh-repos"),
    disconnect: section.querySelector("#set-gh-disconnect"),
    note: section.querySelector("#set-gh-note"),
  };

  function say(text, kind) {
    el.note.textContent = text || "";
    el.note.className = "field-help" + (kind ? " settings-status " + kind : "");
    el.note.style.textAlign = "left";
  }

  function csrf() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    return meta ? meta.content : "";
  }

  function show(info) {
    el.connect.hidden = !info.configured || info.connected;
    el.repos.hidden = !info.connected;
    el.disconnect.hidden = !(info.connected || info.needs_reconnect);
    if (!info.configured) {
      el.state.textContent = "GitHub is not set up on this Stellar yet (an administrator adds Stellar's GitHub App).";
    } else if (info.connected) {
      el.state.textContent = `Connected as @${info.login}. Stellar can clone, push and open pull requests in the ` +
        "repositories you chose, and asks you before anything that changes GitHub.";
    } else if (info.needs_reconnect) {
      el.state.textContent = `GitHub (@${info.login}) needs to be connected again.`;
      el.connect.textContent = "Connect again";
      el.connect.hidden = false;
    } else {
      el.state.textContent = "Not connected. You sign in on github.com and choose which repositories Stellar may use.";
    }
  }

  async function load() {
    try {
      const res = await fetch("/api/github", { headers: { Accept: "application/json" }, credentials: "same-origin" });
      if (!res.ok) throw new Error(res.status === 401 ? "You are signed out." : `HTTP ${res.status}`);
      show(await res.json());
    } catch (err) {
      el.state.textContent = "Couldn't load your GitHub connection: " + err.message;
    }
  }

  el.disconnect.addEventListener("click", async () => {
    if (!window.confirm("Disconnect GitHub? Stellar stops using your repositories until you connect again.")) return;
    el.disconnect.disabled = true;
    try {
      const res = await fetch("/api/github/disconnect", {
        method: "POST", credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-CSRF-Token": csrf() },
        body: "{}",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      show({ configured: true, ...(await res.json()) });
      say("GitHub was disconnected.", "ok");
    } catch (err) {
      say("Couldn't disconnect: " + err.message, "error");
    } finally {
      el.disconnect.disabled = false;
    }
  });

  // Refresh whenever Settings opens.
  new MutationObserver(() => { if (dialog.open) load(); }).observe(dialog, { attributes: true, attributeFilter: ["open"] });

  // Back from github.com: say how it went, in Settings, and drop the marker from the address.
  const params = new URLSearchParams(window.location.search);
  const outcome = params.get("github");
  if (outcome) {
    params.delete("github");
    const query = params.toString();
    window.history.replaceState(null, "", window.location.pathname + (query ? "?" + query : "") + window.location.hash);
    const [text, kind] = Object.prototype.hasOwnProperty.call(MESSAGES, outcome) ? MESSAGES[outcome] : MESSAGES.error;
    if (typeof window.openSettings === "function") {
      Promise.resolve(window.openSettings()).catch(() => {}).finally(() => {
        say(text, kind);
        section.scrollIntoView({ block: "center" });
      });
    }
  }
})();
