/* The folder agent page: start a run, then show its Gemini CLI events as a live checklist. Text only, no HTML. */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const CSRF = document.querySelector('meta[name="csrf-token"]')?.content || "";
  const live = $("agent-live"), steps = $("agent-steps"), answerBox = $("agent-answer");
  let current = null, offset = 0, timer = null, answer = "", failures = 0;
  const rows = new Map();          // tool_id -> <li>

  const el = (tag, text, cls) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; };
  const short = (v, n = 90) => { const s = String(v ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
  const ago = t => t ? new Date(t * 1000).toLocaleString() : "";

  async function call(path, body) {
    const res = await fetch(path, {
      method: body === undefined ? "GET" : "POST", credentials: "same-origin", cache: "no-store",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-CSRF-Token": CSRF },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `The server answered ${res.status}.`);
    return data;
  }

  /* Plain words for each tool, so the checklist reads like a person's to-do list. */
  function describe(name, p) {
    p = p || {};
    const tool = String(name || "").replace(/^mcp_browser_/, "");
    const file = p.file_path || p.absolute_path || p.path || p.dir_path || "";
    switch (tool) {
      case "write_file": return `Write ${short(file)}`;
      case "replace": case "edit": return `Edit ${short(file)}`;
      case "read_file": case "read_many_files": return `Read ${short(file || (p.paths || []).join(", "))}`;
      case "list_directory": return `Look in ${short(file || ".")}`;
      case "glob": case "search_file_content": case "grep_search": return `Search for ${short(p.pattern || p.query)}`;
      case "run_shell_command": return `Run ${short(p.command, 110)}`;
      case "web_fetch": return `Fetch ${short(p.prompt || p.url)}`;
      case "google_web_search": return `Search the web: ${short(p.query)}`;
      case "write_todos": return "Plan the steps";
      case "browser_navigate": return `Browser: open ${short(p.url)}`;
      case "browser_snapshot": return "Browser: read the page";
      case "browser_take_screenshot": return "Browser: take a screenshot";
      case "browser_click": return `Browser: click ${short(p.element || p.ref)}`;
      case "browser_type": return `Browser: type into ${short(p.element || p.ref)}`;
      case "browser_close": return "Browser: close";
      case "browser_console_messages": return "Browser: read the console";
      default: return tool.startsWith("browser_") ? `Browser: ${tool.slice(8).replace(/_/g, " ")}` : tool.replace(/_/g, " ");
    }
  }

  function addStep(text, cls, when) {
    const li = el("li", undefined, cls || "");
    li.append(el("span", text, "step-what"), el("span", when || "", "step-when"));   // the dot is li::before
    steps.append(li);
    return li;
  }

  function onEvent(e) {
    const when = e.timestamp ? new Date(e.timestamp).toLocaleTimeString() : "";
    if (e.type === "tool_use") {
      if (e.tool_name === "update_topic") { $("agent-topic").textContent = (e.parameters || {}).title || ""; rows.set(e.tool_id, null); return; }
      rows.set(e.tool_id, addStep(describe(e.tool_name, e.parameters), "", when));
    } else if (e.type === "tool_result") {
      const li = rows.get(e.tool_id);
      if (!li) return;
      const failed = e.status && e.status !== "success";
      li.classList.add(failed ? "is-failed" : "is-done");
      const policy = e.error && e.error.type === "policy_violation";
      const out = policy ? "Blocked by Stellar's safety rules." : failed ? (e.error && (e.error.message || e.error)) || e.output : "";
      if (out) li.append(el("pre", short(out, 600), "step-out"));
    } else if (e.type === "message" && e.role === "assistant") {
      answer += e.content || "";
      answerBox.hidden = false;
      $("agent-answer-text").textContent = answer;
    } else if (e.type === "warning") {
      addStep(short(e.text, 400), "is-failed is-note", when);
    } else if (e.type === "note") {
      addStep(short(e.text, 300), "is-note", when);
    } else if (e.type === "error") {
      addStep(short(e.message || JSON.stringify(e), 300), "is-failed is-note", when);
    } else if (e.type === "result" && e.stats) {
      $("agent-meta").textContent = `${(e.stats.total_tokens || 0).toLocaleString()} tokens · ${e.stats.tool_calls || 0} actions · ${Math.round((e.stats.duration_ms || 0) / 1000)}s`;
    }
  }

  function showRun(run) {
    const over = run.status !== "running";
    live.classList.toggle("is-over", over);
    $("agent-state").textContent = { running: "Working", done: "Done", failed: "Stopped with an error", cancelled: "Stopped",
      timed_out: "Stopped: time limit reached", interrupted: "Interrupted (Stellar restarted)" }[run.status] || run.status;
    $("agent-cancel").hidden = over;
    $("agent-undo").hidden = !over || run.undone;
    if (over && run.changes) { $("agent-changes").hidden = false; $("agent-changes").textContent = "Changed files:\n" + run.changes; }
    if (over && !run.changes) { $("agent-changes").hidden = false; $("agent-changes").textContent = "No files changed."; }
    if (run.undone) { $("agent-changes").textContent = "Undone. The folder is back as it was before this run.\n" + (run.undo_changes || ""); }
  }

  async function poll() {
    if (!current) return;
    try {
      const id = current;
      const data = await call(`/api/agent/runs/${id}/events?offset=${offset}`);
      if (id !== current) return;                       // another run was opened meanwhile
      data.events.forEach(onEvent);
      offset = data.offset;
      failures = 0;
      showRun(data.run);
      if (data.run.status === "running" || data.events.length) { timer = setTimeout(poll, 1000); } else { loadHistory(); }
    } catch (err) {
      // The server restarted or the network dropped: keep the place (offset) and try again, slower each time.
      failures += 1;
      $("agent-state").textContent = `Reconnecting… (${err.message})`;
      timer = setTimeout(poll, Math.min(15000, 1000 * 2 ** Math.min(failures, 4)));
    }
  }

  function open(id) {
    clearTimeout(timer);
    current = id; offset = 0; answer = ""; failures = 0; rows.clear();
    try { history.replaceState(null, "", `#${id}`); } catch (e) { /* the page still works */ }
    steps.replaceChildren(); $("agent-topic").textContent = ""; $("agent-meta").textContent = "";
    answerBox.hidden = true; $("agent-answer-text").textContent = ""; $("agent-changes").hidden = true;
    live.hidden = false;
    poll();
  }

  async function loadHistory() {
    try {
      const data = await call("/api/agent/runs");
      $("agent-history").replaceChildren(...data.runs.map(r => {
        const b = el("button"); b.type = "button";
        b.append(el("span", `${short(r.task, 80)} — ${short(r.folder, 50)}`), el("span", `${r.status}${r.undone ? " · undone" : ""} · ${ago(r.started)}`, "run-state"));
        b.addEventListener("click", () => open(r.id));
        const li = el("li"); li.append(b); return li;
      }));
      const folders = [...new Set(data.runs.map(r => r.folder))];
      $("agent-folders").replaceChildren(...folders.map(f => { const o = el("option"); o.value = f; return o; }));
    } catch (err) { /* the page still works without history */ }
  }

  $("agent-form").addEventListener("submit", async ev => {
    ev.preventDefault();
    const button = $("agent-run"), error = $("agent-error");
    button.disabled = true; error.hidden = true;
    try {
      const run = await call("/api/agent/runs", { folder: $("agent-folder").value, task: $("agent-task").value,
        model: $("agent-model").value, browser: $("agent-browser").checked, brand: $("agent-brand").checked });
      open(run.id);
      loadHistory();
    } catch (err) { error.textContent = err.message; error.hidden = false; }
    finally { button.disabled = false; }
  });
  $("agent-cancel").addEventListener("click", async () => { if (current) { try { showRun(await call(`/api/agent/runs/${current}/cancel`, {})); } catch (e) { $("agent-state").textContent = e.message; } } });
  $("agent-undo").addEventListener("click", async () => {
    if (!current || !confirm("Put the folder back exactly as it was before this run? Files the run created are removed.")) return;
    try { showRun(await call(`/api/agent/runs/${current}/undo`, {})); loadHistory(); } catch (e) { $("agent-state").textContent = e.message; }
  });
  loadHistory();
  const resume = (location.hash || "").slice(1);
  if (/^[a-f0-9]{6,40}$/.test(resume)) open(resume);      // a reload carries on watching the same run
  window.addEventListener("hashchange", () => {            // a pasted #run link on an open page
    const id = (location.hash || "").slice(1);
    if (/^[a-f0-9]{6,40}$/.test(id) && id !== current) open(id);
  });
})();
