/* Service connectors (2026-12-19): the plug left of "Up to date".

   Each service Helios can reach through its own API, with its real logo: GitHub, Google, Vercel, Docker, WhatsApp,
   Spotify, Notion, npm, System. A connected service is the fastest tier of automation (an API call, not clicks).

   Connecting:
     - Google, Spotify: OAuth with PKCE. The first time, the panel asks for the user's own app (Client ID; Google also
       a client secret) and shows the redirect address to register. The sign-in opens in the Browser pane (desktop
       app) or a new tab (website); the panel watches until it is connected.
     - Notion, Vercel: a token pasted once, checked with the service before it is kept.
     - GitHub: the existing GitHub App sign-in.
     - WhatsApp: WhatsApp Desktop when installed; otherwise WhatsApp Web's QR code opens in the Browser pane.
     - Docker, npm, System: nothing to sign in to.
   Server: app.py (/api/connectors...), service_connectors.py. */
(function () {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const btn = $("#vx-sc-btn");
  const panel = $("#vx-sc-panel");
  const list = $("#vx-sc-list");
  const count = $("#vx-sc-count");
  if (!btn || !panel || !list) return;

  const CSRF = (document.querySelector('meta[name="csrf-token"]') || {}).content || "";
  const WATCH_MS = 3000;
  const WATCH_FOR_MS = 4 * 60 * 1000;
  let rows = [];
  let openForm = "";       // the service whose form is showing
  let watching = 0;        // a timer while an OAuth sign-in is in progress

  async function api(path, body) {
    const opts = body === undefined
      ? { headers: { Accept: "application/json" } }
      : { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json", "X-CSRF-Token": CSRF },
          body: JSON.stringify(body) };
    const r = await fetch(path, { credentials: "same-origin", ...opts });
    let data = {};
    try { data = await r.json(); } catch (e) { /* not JSON */ }
    if (!r.ok) throw new Error(data.error || `The server answered ${r.status}.`);
    return data;
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function openPage(url, sameWindow) {
    if (sameWindow) { location.href = url; return; }
    if (window.vxDesk && typeof window.vxDesk.openInBrowser === "function") {
      window.vxDesk.openInBrowser(url).catch(() => window.open(url, "_blank", "noopener"));
      return;
    }
    window.open(url, "_blank", "noopener");
  }

  function toast(msg, kind) { if (window.toast) window.toast(msg, { kind: kind || "info", timeout: 5000 }); }

  /* --- drawing ------------------------------------------------------------ */
  function render() {
    const on = rows.filter((r) => r.connected && r.available).length;
    if (count) { count.hidden = on === 0; count.textContent = String(on); }
    btn.title = on ? `Connectors: ${on} connected` : "Connectors";
    list.textContent = "";
    for (const r of rows) list.appendChild(row(r));
  }

  function row(r) {
    const li = el("li", "vx-sc-row " + (!r.available ? "is-na" : r.connected ? "is-on" : "is-off"));
    li.dataset.id = r.id;
    const main = el("div", "vx-sc-main");
    const logo = el("span", "vx-sc-logo");
    const img = el("img");
    img.src = "/static/" + r.icon;
    img.alt = "";
    img.width = 17; img.height = 17;
    logo.appendChild(img);
    const text = el("div", "vx-sc-text");
    text.appendChild(el("span", "vx-sc-name", r.name));
    text.appendChild(el("span", "vx-sc-detail", r.detail || r.unlocks));
    text.title = r.unlocks;
    main.append(logo, text);

    if (r.available && r.connected) {
      main.appendChild(el("span", "vx-sc-state", "Connected"));
      if (r.auth === "oauth" || r.auth === "token" || r.id === "github") {
        const off = el("button", "vx-sc-act is-quiet", "Disconnect");
        off.type = "button";
        off.addEventListener("click", () => disconnect(r, off));
        main.appendChild(off);
      }
    } else if (r.available) {
      const go = el("button", "vx-sc-act", r.id === "docker" ? "Check" : "Connect");
      go.type = "button";
      go.addEventListener("click", () => connect(r, go));
      main.appendChild(go);
    }
    li.appendChild(main);
    if (openForm === r.id && !r.connected) li.appendChild(form(r));
    return li;
  }

  // What a service needs before it can connect: the user's OAuth app, or a token.
  function form(r) {
    const box = el("form", "vx-sc-form");
    box.noValidate = true;
    const err = el("p", "vx-sc-err");
    err.hidden = true;
    const fields = [];
    const input = (name, placeholder, secret) => {
      const i = el("input");
      i.name = name; i.placeholder = placeholder; i.autocomplete = "off"; i.spellcheck = false;
      if (secret) i.type = "password";
      fields.push(i);
      return i;
    };
    const help = (lead, linkText) => {
      const p = el("p", null, lead + " ");
      if (r.help_url) {
        const a = el("a", null, linkText);
        a.href = r.help_url; a.target = "_blank"; a.rel = "noopener";
        a.addEventListener("click", (e) => { e.preventDefault(); openPage(r.help_url); });
        p.appendChild(a);
      }
      return p;
    };
    let submit;
    if (r.auth === "oauth") {
      box.appendChild(help(r.id === "spotify"
        ? "Create a free app in the Spotify dashboard, add this Redirect URI, then paste its Client ID."
        : "Create a free OAuth client (Web application) in Google Cloud, add this redirect URI, then paste its ID and secret.",
        r.id === "spotify" ? "Open the Spotify dashboard" : "Open Google Cloud credentials"));
      box.appendChild(el("code", null, r.redirect_uri || ""));
      box.appendChild(input("client_id", "Client ID"));
      if (r.id === "google") box.appendChild(input("client_secret", "Client secret", true));
      submit = async () => {
        const body = Object.fromEntries(fields.map((f) => [f.name, f.value.trim()]));
        await api(`/api/connectors/${r.id}/app`, body);
        openForm = "";
        await connect(r);
      };
    } else {
      box.appendChild(help(`Paste your ${r.token_hint}. Vormir checks it with ${r.name}, then keeps it encrypted here.`,
        r.id === "notion" ? "Open Notion integrations" : "Open Vercel tokens"));
      box.appendChild(input("token", r.token_hint, true));
      submit = async () => {
        const res = await api(`/api/connectors/${r.id}/token`, { token: fields[0].value.trim() });
        openForm = "";
        toast(`${r.name} connected${res.detail ? ": " + res.detail : ""}.`);
        await load();
      };
    }
    box.appendChild(err);
    const actions = el("div", "vx-sc-form-row");
    const cancel = el("button", "vx-sc-act is-quiet", "Cancel");
    cancel.type = "button";
    cancel.addEventListener("click", () => { openForm = ""; render(); });
    const save = el("button", "vx-sc-act", r.auth === "oauth" ? "Save and sign in" : "Connect");
    save.type = "submit";
    actions.append(cancel, save);
    box.appendChild(actions);
    box.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (fields.some((f) => !f.value.trim())) { err.hidden = false; err.textContent = "Fill in every field."; return; }
      save.disabled = true;
      err.hidden = true;
      try { await submit(); } catch (ex) { err.hidden = false; err.textContent = ex.message; save.disabled = false; }
    });
    setTimeout(() => { if (fields[0]) fields[0].focus(); }, 0);
    return box;
  }

  /* --- actions ------------------------------------------------------------ */
  async function connect(r, button) {
    if (button) button.disabled = true;
    try {
      const res = await api(`/api/connectors/${r.id}/connect`, {});
      if (res.needs) {
        openForm = r.id;
        if (res.redirect_uri) r.redirect_uri = res.redirect_uri;
        render();
        return;
      }
      if (res.open) {
        openPage(res.open, res.same_window);
        if (r.auth === "oauth") watch(r.id);
        if (r.id === "whatsapp") toast("Scan the QR code with WhatsApp on your phone to link it.");
        return;
      }
      if (r.id === "docker" && res.state !== "running") {
        toast(res.state === "missing" ? "Docker isn't installed on this PC." : "Docker isn't running. Start Docker Desktop, then check again.");
      }
      await load(true);
    } catch (ex) {
      toast(ex.message, "error");
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function disconnect(r, button) {
    button.disabled = true;
    try {
      await api(`/api/connectors/${r.id}/disconnect`, {});
      toast(`${r.name} disconnected.`);
      await load();
    } catch (ex) {
      toast(ex.message, "error");
      button.disabled = false;
    }
  }

  // While a sign-in is open elsewhere, check every few seconds until it lands.
  function watch(id) {
    clearInterval(watching);
    const until = Date.now() + WATCH_FOR_MS;
    watching = setInterval(async () => {
      if (Date.now() > until) { clearInterval(watching); return; }
      await load();
      const r = rows.find((x) => x.id === id);
      if (r && r.connected) {
        clearInterval(watching);
        toast(`${r.name} connected. Helios can use it now.`);
      }
    }, WATCH_MS);
  }

  async function load(fresh) {
    panel.classList.add("is-loading");
    try {
      const data = await api("/api/connectors" + (fresh ? "?fresh=1" : ""));
      rows = data.connectors || [];
      render();
    } catch (ex) {
      if (!panel.hidden) toast(ex.message, "error");
    } finally {
      panel.classList.remove("is-loading");
    }
  }

  /* --- the panel ---------------------------------------------------------- */
  function setOpen(next) {
    panel.hidden = !next;
    btn.setAttribute("aria-expanded", String(next));
    if (next) load();
    else openForm = "";
  }
  btn.addEventListener("click", (e) => { e.stopPropagation(); setOpen(panel.hidden); });
  $("#vx-sc-refresh").addEventListener("click", () => load(true));
  document.addEventListener("pointerdown", (e) => {
    if (!panel.hidden && !e.target.closest("#vx-sc")) setOpen(false);
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !panel.hidden) { setOpen(false); btn.focus(); } });

  load();   // the count on the plug, from the start
})();
