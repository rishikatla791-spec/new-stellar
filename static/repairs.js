/* Self-repair (self-healing, section 6): proposed fixes waiting for an administrator. Text only, no HTML. */
(function () {
  "use strict";
  const list = document.getElementById("repairs-jobs");
  if (!list) return;
  const crashes = document.getElementById("repairs-crashes");
  const CSRF = document.querySelector('meta[name="csrf-token"]')?.content || "";
  const LABEL = {
    queued: "Queued", working: "Working on a fix", waiting_sandbox: "Waiting for the sandbox",
    ready: "Fix ready: waiting for you", approved: "Approved", rejected: "Rejected",
    not_fixed: "Could not fix", needs_person: "Needs a person",
  };
  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };

  async function decide(id, action, button) {
    button.disabled = true;
    try {
      const res = await fetch(`/api/admin/repairs/${id}/${action}`, {
        method: "POST", credentials: "same-origin",
        headers: { Accept: "application/json", "X-CSRF-Token": CSRF },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `The server answered ${res.status}.`);
      await refresh();
    } catch (error) {
      button.disabled = false;
      button.after(el("span", ` ${error.message}`));
    }
  }

  function job(j) {
    const ready = j.status === "ready";
    const li = el("li", undefined, `incident ${ready ? "is-critical" : j.status === "approved" ? "is-resolved" : ""}`);
    li.append(el("strong", `${LABEL[j.status] || j.status} · ${j.title}`), el("span", ` ${j.updated_at} UTC`));
    if (j.diagnosis) li.append(el("p", j.diagnosis));
    if (j.why) li.append(el("p", j.why, "incident-hint"));
    if (j.diff) li.append(el("pre", j.diff, "repair-diff"));
    if (ready || ["needs_person", "not_fixed", "waiting_sandbox", "queued"].includes(j.status)) {
      const row = el("div", undefined, "repair-actions");
      if (ready) {
        const approve = el("button", "Approve: push the branch for review", "btn-sm");
        approve.addEventListener("click", () => decide(j.id, "approve", approve));
        row.append(approve);
      }
      const reject = el("button", ready ? "Reject" : "Dismiss for a week", "btn-sm");
      reject.addEventListener("click", () => decide(j.id, "reject", reject));
      row.append(reject);
      li.append(row);
    }
    return li;
  }

  async function refresh() {
    try {
      const res = await fetch("/api/admin/repairs", { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      list.replaceChildren(...(data.jobs.length ? data.jobs.map(job)
        : [el("li", `No repairs yet. A crash has to happen ${data.repeats_before_repair} times first.`)]));
      crashes.replaceChildren(...(data.crashes.length ? data.crashes.map(c => {
        const li = el("li", undefined, "incident");
        li.append(el("strong", `${c.kind} in ${c.function} · ${c.count} times`), el("span", ` last ${c.last_seen} UTC`),
          el("p", `${c.path}: ${c.message}`));
        return li;
      }) : [el("li", "No crashes recorded.")]));
    } catch (error) {
      list.replaceChildren(el("li", "Could not load repairs. Retry shortly."));
    }
  }
  refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, 60000);
})();
