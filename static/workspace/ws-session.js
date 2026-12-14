/* One session in the workspace: the turns as a chat (your message, then Stellar's steps folded into one line, its
   answer, the result and its checks), the live turn as it works, and the composer for follow-ups.
   Everything the agent wrote is shown as text, never parsed as HTML. Used by ws-shell.js through window.WSSession. */
(function () {
  "use strict";
  const CSRF = document.querySelector('meta[name="csrf-token"]')?.content || "";
  const ICONS = document.getElementById("ws")?.dataset.icons || "";
  const VERBS = (window.LN && window.LN.VERBS) || ["Working"];
  const POLL_MS = 1000, POLL_HIDDEN_MS = 4000;

  /* ------------------------------------------------------------ small helpers */
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined && text !== null) n.textContent = text; return n; };
  const icon = (name) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "ws-i"); svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", `${ICONS}#i-${name}`); svg.append(use); return svg;
  };
  const short = (v, n = 90) => { const s = String(v ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
  const base = (p) => String(p || "").replace(/\\/g, "/").split("/").filter(Boolean).pop() || String(p || "");
  const kfmt = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "K" : String(n || 0);
  const dur = (a, b) => { const s = Math.max(0, Math.round(((b || Date.now() / 1000) - a))); return s < 90 ? `${s}s` : `${(s / 60).toFixed(1)} min`; };

  async function api(path, method, body) {
    const res = await fetch(path, {
      method: method || "GET", credentials: "same-origin", cache: "no-store",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-CSRF-Token": CSRF },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const err = new Error(data.error || `The server answered ${res.status}.`); err.status = res.status; throw err; }
    return data;
  }

  /* A small, safe Markdown: paragraphs, headings, lists, code blocks, `code` and **bold**. Builds nodes, not HTML. */
  function inline(parent, text) {
    const parts = String(text).split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
    for (const part of parts) {
      if (!part) continue;
      if (part.startsWith("`") && part.endsWith("`") && part.length > 2) parent.append(el("code", "", part.slice(1, -1)));
      else if (part.startsWith("**") && part.endsWith("**") && part.length > 4) parent.append(el("strong", "", part.slice(2, -2)));
      else parent.append(document.createTextNode(part));
    }
  }
  function markdown(text) {
    const box = el("div", "ws-answer");
    const lines = String(text || "").replace(/\r/g, "").split("\n");
    let list = null, para = null, code = null;
    const flush = () => { list = null; para = null; };
    for (const line of lines) {
      if (code) { if (/^```/.test(line)) { code = null; } else { code.textContent += (code.textContent ? "\n" : "") + line; } continue; }
      if (/^```/.test(line)) { flush(); const pre = el("pre"); code = el("code"); pre.append(code); box.append(pre); continue; }
      const h = line.match(/^#{1,4}\s+(.*)/);
      if (h) { flush(); const n = el("h4"); inline(n, h[1]); box.append(n); continue; }
      const li = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)/);
      if (li) { para = null; if (!list) { list = el(/^\s*\d/.test(line) ? "ol" : "ul"); box.append(list); } const n = el("li"); inline(n, li[1]); list.append(n); continue; }
      if (!line.trim()) { flush(); continue; }
      list = null;
      if (!para) { para = el("p"); box.append(para); } else { para.append(document.createTextNode(" ")); }
      inline(para, line.trim());
    }
    return box;
  }

  /* Plain words for each tool, so the steps read like a person's to-do list. */
  function describe(name, p) {
    p = p || {};
    const tool = String(name || "").replace(/^mcp_browser_/, "");
    const file = p.file_path || p.absolute_path || p.path || p.dir_path || "";
    switch (tool) {
      case "write_file": return `Write ${short(base(file))}`;
      case "replace": case "edit": return `Edit ${short(base(file))}`;
      case "read_file": return `Read ${short(base(file))}`;
      case "read_many_files": return `Read ${short((p.paths || p.include || []).map(base).join(", ") || "files")}`;
      case "list_directory": return `Look in ${short(base(file) || ".")}`;
      case "glob": case "search_file_content": case "grep_search": return `Search for ${short(p.pattern || p.query)}`;
      case "run_shell_command": return `Run ${short(p.command, 110)}`;
      case "web_fetch": return `Fetch ${short(p.prompt || p.url)}`;
      case "google_web_search": return `Search the web: ${short(p.query)}`;
      case "write_todos": return "Plan the steps";
      case "save_memory": return "Remember a fact";
      case "browser_navigate": return `Browser: open ${short(p.url)}`;
      case "browser_snapshot": return "Browser: read the page";
      case "browser_take_screenshot": return "Browser: take a screenshot";
      case "browser_click": return `Browser: click ${short(p.element || p.ref)}`;
      case "browser_type": return `Browser: type into ${short(p.element || p.ref)}`;
      case "browser_fill_form": return "Browser: fill in the form";
      case "browser_resize": return `Browser: resize to ${p.width}×${p.height}`;
      case "browser_close": return "Browser: close";
      case "browser_console_messages": return "Browser: read the console";
      default: return tool.startsWith("browser_") ? `Browser: ${tool.slice(8).replace(/_/g, " ")}` : tool.replace(/_/g, " ");
    }
  }

  /* What a finished turn did, in one line: "Read 2 files, wrote index.html, ran 2 commands, and 3 more actions". */
  function summarize(tally, total) {
    const bits = [];
    if (tally.read) bits.push(`read ${tally.read} file${tally.read > 1 ? "s" : ""}`);
    const wrote = [...tally.wrote];
    if (wrote.length === 1) bits.push(`wrote ${base(wrote[0])}`); else if (wrote.length) bits.push(`wrote ${wrote.length} files`);
    if (tally.edited.size) bits.push(`edited ${tally.edited.size === 1 ? base([...tally.edited][0]) : tally.edited.size + " files"}`);
    if (tally.ran) bits.push(`ran ${tally.ran} command${tally.ran > 1 ? "s" : ""}`);
    if (tally.opened) bits.push("opened the page");
    if (tally.web) bits.push("searched the web");
    const shown = bits.slice(0, 4);
    const counted = Math.min(total, tally.read + wrote.length + tally.edited.size + tally.ran + (tally.opened ? 1 : 0) + (tally.web ? 1 : 0));
    const rest = total - counted + bits.slice(4).length;
    let line = shown.join(", ");
    if (rest > 0) line += `${line ? ", and " : ""}${rest} more action${rest > 1 ? "s" : ""}`;
    if (!line) return total ? `${total} action${total > 1 ? "s" : ""}` : "No actions";
    return line.charAt(0).toUpperCase() + line.slice(1);
  }
  function diffstat(changes) {
    const last = String(changes || "").trim().split("\n").pop() || "";
    const plus = last.match(/(\d+) insertion/), minus = last.match(/(\d+) deletion/);
    return { plus: plus ? +plus[1] : 0, minus: minus ? +minus[1] : 0 };
  }
  const STATUS_WORDS = { done: "Done", failed: "Stopped with an error", cancelled: "Stopped", timed_out: "Stopped: the time limit was reached",
    interrupted: "Interrupted: Stellar restarted while it worked", running: "Working" };

  /* ------------------------------------------------------------ one turn: your message, then Stellar's block */
  function Turn(view, meta) {
    this.view = view; this.meta = meta;
    this.rows = new Map(); this.answer = ""; this.todos = null; this.stats = null; this.total = 0;
    this.tally = { read: 0, wrote: new Set(), edited: new Set(), ran: 0, opened: false, web: false };
    this.node = el("div", "ws-me");
    const who = el("div", "ws-me-who");
    const orb = el("span", "ln-orb-css"); orb.setAttribute("aria-hidden", "true");
    this.whoMeta = el("em");
    who.append(orb, document.createTextNode("Stellar"), this.whoMeta);
    this.summary = el("button", "ws-summary"); this.summary.type = "button"; this.summary.setAttribute("aria-expanded", "false");
    this.sumText = el("span", "ws-t", "Starting…"); this.sumAdd = el("span", "add");
    this.summary.append(icon("check"), this.sumText, this.sumAdd, icon("chevron-right"));
    this.steps = el("ol", "ws-steps"); this.steps.hidden = true;
    this.summary.addEventListener("click", () => this.fold(this.steps.hidden));
    this.answerBox = el("div"); this.extras = el("div", "ws-me"); this.live = el("div", "ws-me");
    this.node.append(who, this.summary, this.steps, this.answerBox, this.live, this.extras);
  }
  Turn.prototype.fold = function (open) { this.steps.hidden = !open; this.summary.setAttribute("aria-expanded", String(open)); };
  Turn.prototype.step = function (text, cls, out) {
    const li = el("li", "ws-step " + (cls || "")); li.append(el("span", "what", text), el("em", "", ""));
    if (out) li.append(el("pre", "", short(out, 900)));
    this.steps.append(li); return li;
  };
  Turn.prototype.onEvent = function (e) {
    switch (e.type) {
      case "tool_use": {
        const name = String(e.tool_name || ""), p = e.parameters || {};
        if (name === "update_topic") return;
        if (name === "write_todos") { this.todos = p.todos || this.todos; this.paintLive(); return; }
        this.total += 1;
        const file = p.file_path || p.absolute_path || p.path || "";
        if (name === "read_file" || name === "read_many_files") this.tally.read += name === "read_many_files" ? Math.max(1, (p.paths || []).length) : 1;
        else if (name === "write_file") this.tally.wrote.add(file);
        else if (name === "replace" || name === "edit") this.tally.edited.add(file);
        else if (name === "run_shell_command") this.tally.ran += 1;
        else if (/browser_navigate$/.test(name)) this.tally.opened = true;
        else if (name === "google_web_search" || name === "web_fetch") this.tally.web = true;
        const li = this.step(describe(name, p), "run");
        if (e.timestamp) li.querySelector("em").textContent = new Date(e.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
        this.rows.set(e.tool_id, li);
        break;
      }
      case "tool_result": {
        const li = this.rows.get(e.tool_id); if (!li) return;
        const failed = e.status && e.status !== "success";
        li.classList.remove("run"); li.classList.add(failed ? "bad" : "ok");
        if (failed) {
          const err = e.error || {};
          const policy = err.type === "policy_violation";
          const text = policy ? "Blocked by Stellar's safety rules." : (err.message || (typeof err === "string" ? err : "") || e.output || "");
          if (text) li.append(el("pre", "", short(text, 700)));
        }
        break;
      }
      case "message": this.answer += e.content || ""; this.paintAnswer(); break;
      case "note": this.step(short(e.text, 300), "note"); break;
      case "warning": this.step(short(e.text, 400), "bad"); break;
      case "retry": this.step(short(e.text || `Trying again with ${e.model || "another model"}`, 300), "note"); break;
      case "error": this.step(short(e.message || e.text || "The agent reported an error.", 300), "bad"); break;
      case "result": this.stats = e.stats || null; break;
      default: break;
    }
    this.paintSummary();
  };
  Turn.prototype.paintAnswer = function () {
    if (this._answerTimer) return;
    this._answerTimer = requestAnimationFrame(() => { this._answerTimer = 0; this.answerBox.replaceChildren(markdown(this.answer)); });
  };
  Turn.prototype.paintSummary = function () {
    const m = this.meta;
    this.sumText.textContent = m.status === "running" && !this.total ? "Getting started…" : summarize(this.tally, this.total);
    const d = diffstat(m.changes);
    this.sumAdd.textContent = d.plus || d.minus ? `+${d.plus}${d.minus ? " −" + d.minus : ""}` : "";
    const tokens = (this.stats && this.stats.total_tokens) || m.tokens;
    this.whoMeta.textContent = [dur(m.started, m.ended), tokens ? `${kfmt(tokens)} tokens` : ""].filter(Boolean).join(" · ");
  };
  Turn.prototype.paintLive = function () {
    const m = this.meta;
    if (m.status !== "running") { this.live.replaceChildren(); clearInterval(this._verbTimer); this._verbTimer = 0; return; }
    const parts = [];
    if (Array.isArray(this.todos) && this.todos.length) {
      const card = el("div", "ws-card");
      const top = el("div", "ws-card-top");
      const done = this.todos.filter(t => t.status === "completed").length;
      top.append(el("b", "", "Working"), document.createTextNode(` · ${done} of ${this.todos.length} steps`));
      card.append(top);
      for (const t of this.todos.slice(0, 12)) {
        const row = el("div", "ws-todo " + (t.status || "pending")); row.append(el("span", "ws-box"), el("span", "", short(t.description, 160)));
        card.append(row);
      }
      parts.push(card);
    }
    if (!this.verb) { this.verb = el("div", "ws-verb"); this.verb.append(el("span", "ws-spin"), el("span", "", VERBS[0] + "…")); }
    parts.push(this.verb);
    this.live.replaceChildren(...parts);
    if (!this._verbTimer) {
      let i = Math.floor(Math.random() * VERBS.length);
      this._verbTimer = setInterval(() => { i = (i + 1) % VERBS.length; this.verb.lastChild.textContent = VERBS[i] + "…"; }, 3200);
    }
  };
  /* After the turn: its state, the result card (a page it built) and Stellar's own checks. */
  Turn.prototype.paintEnd = function (isLast, details) {
    const m = this.meta, view = this.view;
    this.paintLive();
    this.extras.replaceChildren();
    this.fold(false);
    if (m.undone) { this.extras.append(this.status("muted", "Undone. The folder is back as it was before this turn.")); return; }
    if (m.status !== "done") {
      const st = this.status(m.status === "cancelled" ? "muted" : "bad", STATUS_WORDS[m.status] || m.status);
      if (isLast && m.status !== "cancelled") {
        const again = el("button", "ws-pill", "Try again"); again.type = "button";
        again.addEventListener("click", () => view.send(`Carry on with the task. The last attempt ended: ${STATUS_WORDS[m.status] || m.status}.`));
        st.append(again);
      }
      if (m.result && m.status !== "done") st.title = m.result;
      this.extras.append(st);
    }
    if (!isLast) return;
    const pages = ((details && details.outputs) || []).filter(f => /\.html?$/i.test(f));
    if (m.status === "done" && pages.length) {
      const card = el("div", "ws-artifact");
      const page = pages.find(f => /(^|\/)index\.html?$/i.test(f)) || pages[0];
      const thumb = el("div", "ws-thumb", view.data.project);
      const text = el("div"); text.append(el("b", "", `${view.data.project} · ${base(page)}`), el("span", "", `${pages.length} page${pages.length > 1 ? "s" : ""} · ${(details.outputs || []).length} files`));
      const open = el("button", "ws-pill", "Open"); open.type = "button";
      open.addEventListener("click", () => view.opts.onOpenPanel && view.opts.onOpenPanel("preview"));
      card.append(thumb, text, open);
      this.extras.append(card);
    }
    const problems = [...(m.review || [])];
    if (m.unverified) problems.unshift("The report says the work was checked, but the browser never opened a page.");
    if (problems.length) {
      const box = el("div", "ws-checks");
      const body = el("div"); body.append(el("b", "", "Stellar's checks"));
      const ul = el("ul"); problems.slice(0, 8).forEach(p => ul.append(el("li", "", short(p, 240)))); body.append(ul);
      const fix = el("button", "ws-pill dark", "Fix these"); fix.type = "button";
      fix.addEventListener("click", () => view.send("Stellar's review found these problems. Fix each one, then check the result again in the browser:\n- " + problems.join("\n- ")));
      box.append(icon("alert"), body, fix);
      this.extras.append(box);
    }
  };
  Turn.prototype.status = function (kind, text) { const n = el("div", `ws-status ${kind}`); n.append(el("span", "", text)); return n; };
  Turn.prototype.dispose = function () { clearInterval(this._verbTimer); if (this._answerTimer) cancelAnimationFrame(this._answerTimer); };

  /* ------------------------------------------------------------ the session view */
  function WSSession(opts) {
    this.opts = opts || {};
    const tpl = document.getElementById("ws-session-tpl");
    this.root = tpl.content.firstElementChild.cloneNode(true);
    const head = el("div", "ws-pane-head"); this.headTitle = el("b"); const close = el("button"); close.type = "button";
    close.setAttribute("aria-label", "Close this side of the split"); close.append(icon("close"));
    close.addEventListener("click", () => this.opts.onClose && this.opts.onClose(this));
    head.append(icon("chat"), this.headTitle, close);
    this.root.prepend(head);
    this.scroller = this.root.querySelector(".ws-scroll");
    this.thread = this.root.querySelector(".ws-thread");
    this.form = this.root.querySelector(".ws-composer");
    this.input = this.form.querySelector("textarea");
    this.model = this.form.querySelector("select");
    this.optBrowser = this.form.querySelector(".ws-opt-browser");
    this.optBrand = this.form.querySelector(".ws-opt-brand");
    this.stopBtn = this.form.querySelector(".ws-stop");
    this.sendBtn = this.form.querySelector(".ws-send");
    this.queueNote = this.form.querySelector(".ws-queue");
    this.folderChip = this.form.querySelector(".ws-folder-chip span");
    this.error = el("div", "ws-error"); this.error.hidden = true; this.error.setAttribute("role", "alert");
    this.form.before(this.error);
    this.turns = []; this.gen = 0; this.timer = 0; this.failures = 0; this.data = null; this.liveTurn = null; this.offset = 0;
    this.root.addEventListener("focusin", () => this.opts.onFocus && this.opts.onFocus(this));
    this.root.addEventListener("pointerdown", () => this.opts.onFocus && this.opts.onFocus(this));
    this.input.addEventListener("input", () => this.grow());
    this.input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); this.form.requestSubmit(); }
    });
    this.form.addEventListener("submit", (ev) => { ev.preventDefault(); this.send(this.input.value); });
    this.stopBtn.addEventListener("click", () => this.stop());
    const saveSettings = () => this.data && api(`/api/workspace/sessions/${this.data.id}`, "PATCH",
      { settings: { model: this.model.value, browser: this.optBrowser.checked, brand: this.optBrand.checked } }).catch(err => this.fail(err));
    [this.model, this.optBrowser, this.optBrand].forEach(n => n.addEventListener("change", saveSettings));
    this.onVisible = () => { if (!document.hidden && this.liveTurn) { clearTimeout(this.timer); this.poll(this.gen); } };
    document.addEventListener("visibilitychange", this.onVisible);
  }
  WSSession.prototype.grow = function () { this.input.style.height = "auto"; this.input.style.height = Math.min(220, this.input.scrollHeight) + "px"; };
  WSSession.prototype.fail = function (err) { this.error.textContent = err && err.message ? err.message : String(err); this.error.hidden = false; };
  WSSession.prototype.nearBottom = function () { const s = this.scroller; return s.scrollHeight - s.scrollTop - s.clientHeight < 140; };
  WSSession.prototype.toBottom = function (force) { if (force || this.stick) this.scroller.scrollTop = this.scroller.scrollHeight; };

  /* Open a session: load its turns (compact, cached on the server), then follow the live one. */
  WSSession.prototype.open = async function (sid) {
    const gen = ++this.gen;
    clearTimeout(this.timer);
    this.turns.forEach(t => t.dispose()); this.turns = []; this.liveTurn = null;
    this.thread.replaceChildren(el("p", "ws-empty", "Loading the session…"));
    this.error.hidden = true;
    try {
      const data = await api(`/api/workspace/sessions/${sid}`);
      if (gen !== this.gen) return;
      await this.render(data, gen);
      if (data.unread) api(`/api/workspace/sessions/${sid}`, "PATCH", { unread: false }).then(() => this.opts.onChange && this.opts.onChange()).catch(() => {});
    } catch (err) {
      if (gen !== this.gen) return;
      this.thread.replaceChildren(el("p", "ws-empty", err.status === 404 ? "This session no longer exists." : `Could not open the session: ${err.message}`));
    }
  };
  WSSession.prototype.render = async function (data, gen) {
    this.data = data;
    this.headTitle.textContent = data.title;
    this.folderChip.textContent = data.project;
    this.folderChip.parentElement.title = data.folder;
    const s = data.settings || {};
    if (s.model && [...this.model.options].some(o => o.value === s.model)) this.model.value = s.model;
    this.optBrowser.checked = s.browser !== false; this.optBrand.checked = s.brand !== false;
    const records = await Promise.all(data.turns.map(t => api(`/api/workspace/sessions/${data.id}/turns/${t.id}`).catch(() => ({ events: [], offset: 0 }))));
    if (gen !== this.gen) return;
    const last = data.turns[data.turns.length - 1];
    const details = last && last.status !== "running" ? await api(`/api/workspace/sessions/${data.id}/details`).catch(() => null) : null;
    if (gen !== this.gen) return;
    this.thread.replaceChildren();
    data.turns.forEach((meta, i) => {
      this.thread.append(el("div", "ws-you", meta.task));
      const turn = new Turn(this, meta);
      records[i].events.forEach(e => turn.onEvent(e));
      turn.paintSummary();
      this.thread.append(turn.node);
      this.turns.push(turn);
      if (meta.status === "running") { this.liveTurn = turn; this.offset = records[i].offset; turn.fold(true); turn.paintLive(); }
      else turn.paintEnd(i === data.turns.length - 1, details);
    });
    data.queue.forEach(q => this.thread.append(el("div", "ws-you queued", q)));
    if (!data.turns.length) this.thread.append(el("p", "ws-empty", "No turns yet."));
    this.paintComposer();
    this.stick = true;
    requestAnimationFrame(() => this.toBottom(true));
    if (this.liveTurn) this.poll(gen);
    this.opts.onLoad && this.opts.onLoad(this);
  };
  WSSession.prototype.paintComposer = function () {
    const running = !!this.liveTurn, queued = (this.data && this.data.queue.length) || 0;
    this.stopBtn.hidden = !running;
    this.queueNote.hidden = !queued;
    this.queueNote.textContent = queued ? `${queued} message${queued > 1 ? "s" : ""} waiting` : "";
    this.input.placeholder = running ? "Add to the task while it works. Your message goes next…" : "Ask for a change, or give the next task…";
    this.sendBtn.textContent = running ? "Queue" : "Send";
  };

  /* Follow the live turn: new events from the byte offset; when it ends, reload the session (its next queued turn
     may have started) and tell the shell. Slower when the tab is hidden; backs off while the server is away. */
  WSSession.prototype.poll = async function (gen) {
    const turn = this.liveTurn; if (!turn || gen !== this.gen) return;
    this.stick = this.nearBottom();
    try {
      const data = await api(`/api/agent/runs/${turn.meta.id}/events?offset=${this.offset}`);
      if (gen !== this.gen) return;
      data.events.forEach(e => turn.onEvent(e));
      this.offset = data.offset; this.failures = 0; this.error.hidden = true;
      turn.meta = { ...turn.meta, ...data.run };
      turn.paintSummary();
      this.toBottom();
      if (data.run.status !== "running" && !data.events.length) {
        this.liveTurn = null;
        this.opts.onTurnEnd && this.opts.onTurnEnd(this, data.run);
        const fresh = await api(`/api/workspace/sessions/${this.data.id}`);
        if (gen === this.gen) await this.render(fresh, gen);
        return;
      }
      this.timer = setTimeout(() => this.poll(gen), document.hidden ? POLL_HIDDEN_MS : (data.events.length ? 300 : POLL_MS));
    } catch (err) {
      if (gen !== this.gen) return;
      this.failures += 1;
      if (this.failures > 2) this.fail(`Reconnecting… (${err.message})`);
      this.timer = setTimeout(() => this.poll(gen), Math.min(15000, 1000 * 2 ** Math.min(this.failures, 4)));
    }
  };

  /* A message: starts the next turn, or waits in the queue while one works. */
  WSSession.prototype.send = async function (text) {
    text = String(text || "").trim();
    if (!text || !this.data || this.sending) return;
    this.sending = true; this.sendBtn.disabled = true; this.error.hidden = true;
    const label = this.sendBtn.textContent; this.sendBtn.textContent = this.liveTurn ? "Queueing…" : "Starting…";
    try {
      const res = await api(`/api/workspace/sessions/${this.data.id}/messages`, "POST", { text });
      this.input.value = ""; this.grow();
      this.opts.onChange && this.opts.onChange();
      if (res.queued) {
        this.data = res.session; this.thread.append(el("div", "ws-you queued", text)); this.paintComposer(); this.toBottom(true);
      } else {
        await this.render(res.session, this.gen);
      }
    } catch (err) {
      this.fail(err);
    } finally {
      this.sending = false; this.sendBtn.disabled = false;
      if (/…$/.test(this.sendBtn.textContent)) this.sendBtn.textContent = label;
      this.paintComposer();
    }
  };
  WSSession.prototype.stop = async function () {
    if (!this.data) return;
    this.stopBtn.disabled = true;
    try { await api(`/api/workspace/sessions/${this.data.id}/stop`, "POST", {}); }
    catch (err) { this.fail(err); }
    finally { this.stopBtn.disabled = false; }
  };
  WSSession.prototype.undo = async function () {
    if (!this.data) return;
    try { await api(`/api/workspace/sessions/${this.data.id}/undo`, "POST", {}); await this.open(this.data.id); this.opts.onChange && this.opts.onChange(); }
    catch (err) { this.fail(err); }
  };
  WSSession.prototype.destroy = function () {
    this.gen += 1; clearTimeout(this.timer);
    this.turns.forEach(t => t.dispose());
    document.removeEventListener("visibilitychange", this.onVisible);
    this.root.remove();
  };

  window.WSSession = WSSession;
  window.WSUtil = { api, el, icon, short, base, kfmt, markdown, diffstat };
})();
