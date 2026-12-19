/* Vormir frontend.
 *
 * No framework, matching the original.
 *
 * A turn is two requests - register, then attach to the stream - and the
 * stream is replayable by index. Together those let a reply survive losing
 * the page it was started from, and let a page rejoin a reply running in
 * another chat. See attachStream() and selectChat().
 *
 * Model output is Markdown, rendered by renderMarkdown() into DOM nodes,
 * never through innerHTML. The page also carries a Content-Security-Policy
 * that allows only its own files, so even a mistake here could not load an
 * outside script or image.
 */

"use strict";

const state = {
  chatId: null,
  chats: [],          // [{id, name, generating}]
  turn: null,         // the reply being watched in the open chat, if any
  me: null,
};

const el = {
  app:        document.querySelector(".app"),
  sidebar:    document.getElementById("sidebar"),
  backdrop:   document.getElementById("drawer-backdrop"),
  menuBtn:    document.getElementById("menu-btn"),
  topTitle:   document.getElementById("top-title"),
  topNew:     document.getElementById("top-new-chat"),
  chatList:   document.getElementById("chat-list"),
  messages:   document.getElementById("messages"),
  jump:       document.getElementById("jump-latest"),
  banner:     document.getElementById("conn-banner"),
  composer:   document.getElementById("composer"),
  input:      document.getElementById("input"),
  send:       document.getElementById("send"),
  stop:       document.getElementById("stop"),
  hint:       document.getElementById("composer-hint"),
  newChat:    document.getElementById("new-chat"),
  userBtn:    document.getElementById("user-btn"),
  userMenu:   document.getElementById("user-menu"),
  toasts:     document.getElementById("toasts"),
  srStatus:   document.getElementById("sr-status"),
  confirm:    document.getElementById("confirm-dialog"),
  prompt:     document.getElementById("prompt-dialog"),
  settings:   document.getElementById("settings-dialog"),
};

const TOUCH = window.matchMedia("(pointer: coarse)").matches;

/* ------------------------------------------------------------------ */
/* talking to the server                                               */
/* ------------------------------------------------------------------ */

/* Every request that changes something carries the page's CSRF token: the
   server refuses state-changing requests without it (see check_csrf). */
const CSRF_TOKEN = (document.querySelector('meta[name="csrf-token"]') || {}).content || "";

function jsonHeaders() {
  return {
    "Content-Type": "application/json",
    // Without this the server could not tell an API call from a page load,
    // and an expired session got a redirect to the login page as its answer.
    Accept: "application/json",
    "X-CSRF-Token": CSRF_TOKEN,
  };
}

function goToSignIn() {
  location.href = "/auth/login?next=" + encodeURIComponent(location.pathname);
}

/* The one place responses are interpreted. Signed out goes to sign-in, an
   account that lost its approval reloads into the waiting page, and every
   other failure becomes an Error whose message is a sentence. */
async function api(path, options = {}) {
  let res;
  try {
    res = await fetch(path, {
      ...options,
      headers: { ...jsonHeaders(), ...(options.headers || {}) },
    });
  } catch (err) {
    throw new Error("Can't reach Vormir. Check your connection and try again.");
  }

  if (res.status === 401) {
    goToSignIn();
    throw new Error("You are signed out.");
  }
  if (res.status === 403) {
    const body = await res.clone().json().catch(() => null);
    if (body && /approval|access/i.test(body.error || "")) {
      location.reload();             // the server shows the waiting page
      throw new Error(body.error);
    }
  }
  if (res.status === 204) return null;

  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error((body && body.error) || `Something went wrong (${res.status}).`);
    err.status = res.status;
    throw err;
  }
  if (body === null) {
    const err = new Error("Vormir returned an unexpected response. Reload the page and try again.");
    err.status = res.status;
    throw err;
  }
  return body;
}

/* ------------------------------------------------------------------ */
/* messages to the person: toasts, announcements, dialogs              */
/* ------------------------------------------------------------------ */

/* Failures used to reach only the console. Every one now lands here: a
   toast that says what happened and, where it helps, offers a retry. */
function toast(message, { kind = "error", action = null, timeout = 7000 } = {}) {
  const t = document.createElement("div");
  t.className = `toast ${kind}`;
  t.setAttribute("role", kind === "error" ? "alert" : "status");
  const text = document.createElement("span");
  text.textContent = message;
  t.appendChild(text);
  if (action) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn-ghost btn-sm";
    b.textContent = action.label;
    b.addEventListener("click", () => { t.remove(); action.fn(); });
    t.appendChild(b);
  }
  const x = document.createElement("button");
  x.type = "button";
  x.className = "toast-close";
  x.setAttribute("aria-label", "Dismiss");
  x.textContent = "×";
  x.addEventListener("click", () => t.remove());
  t.appendChild(x);
  el.toasts.appendChild(t);
  if (timeout) setTimeout(() => t.remove(), timeout);
  return t;
}

/* For screen readers: what is happening, said once, politely. */
function announce(text) {
  el.srStatus.textContent = "";
  setTimeout(() => { el.srStatus.textContent = text; }, 30);
}

/* A yes/no question in a native <dialog>: focus is trapped and Escape
   cancels, for free. Resolves true only on the confirming button. */
function confirmDialog({ title, body, confirmLabel = "OK", danger = false }) {
  const d = el.confirm;
  d.querySelector(".dialog-title").textContent = title;
  d.querySelector(".dialog-body").textContent = body;
  const ok = d.querySelector("[value=ok]");
  ok.textContent = confirmLabel;
  ok.className = danger ? "btn-danger" : "btn-primary";
  d.returnValue = "";
  d.showModal();
  return new Promise((resolve) => {
    d.addEventListener("close", () => resolve(d.returnValue === "ok"), { once: true });
  });
}

function promptDialog({ title, label, value = "", confirmLabel = "Save" }) {
  const d = el.prompt;
  d.querySelector(".dialog-title").textContent = title;
  d.querySelector("label").textContent = label;
  const input = d.querySelector("input");
  input.value = value;
  d.querySelector("[value=ok]").textContent = confirmLabel;
  d.returnValue = "";
  d.showModal();
  input.select();
  return new Promise((resolve) => {
    d.addEventListener("close", () => {
      resolve(d.returnValue === "ok" ? input.value.trim() : null);
    }, { once: true });
  });
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {
    // Clipboard API needs a secure context; plain-http development is not.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.className = "offscreen";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }
}

function copyButton(getText, label = "Copy") {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "copy-btn";
  b.textContent = label;
  b.setAttribute("aria-label", label === "Copy" ? "Copy to clipboard" : label);
  b.addEventListener("click", async () => {
    const ok = await copyText(getText());
    b.textContent = ok ? "Copied" : "Couldn't copy";
    announce(ok ? "Copied to the clipboard" : "Couldn't copy");
    setTimeout(() => { b.textContent = label; }, 1600);
  });
  return b;
}

/* ------------------------------------------------------------------ */
/* layout: the sidebar is a drawer on phones                           */
/* ------------------------------------------------------------------ */

const NARROW = window.matchMedia("(max-width: 767px)");

function drawerOpen() { return el.app.classList.contains("drawer-open"); }

function openDrawer() {
  el.app.classList.add("drawer-open");
  el.menuBtn.setAttribute("aria-expanded", "true");
  el.backdrop.hidden = false;
  const first = el.sidebar.querySelector("button, a");
  if (first) first.focus();
}

function closeDrawer({ restoreFocus = true } = {}) {
  if (!drawerOpen()) return;
  el.app.classList.remove("drawer-open");
  el.menuBtn.setAttribute("aria-expanded", "false");
  el.backdrop.hidden = true;
  if (restoreFocus && NARROW.matches) el.menuBtn.focus();
}

el.menuBtn.addEventListener("click", () => (drawerOpen() ? closeDrawer() : openDrawer()));
el.backdrop.addEventListener("click", () => closeDrawer());
NARROW.addEventListener("change", () => closeDrawer({ restoreFocus: false }));

/* Inside the open drawer, Tab cycles through the drawer: the page behind
   it is covered and should not take focus. */
el.sidebar.addEventListener("keydown", (e) => {
  if (!drawerOpen() || e.key !== "Tab") return;
  const items = [...el.sidebar.querySelectorAll("button:not([disabled]), a[href]")]
    .filter((n) => n.offsetParent !== null);
  if (!items.length) return;
  const first = items[0], last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

/* ------------------------------------------------------------------ */
/* menus                                                               */
/* ------------------------------------------------------------------ */

let openMenu = null;

function closeMenu() {
  if (!openMenu) return;
  const { menu, button } = openMenu;
  menu.hidden = true;
  button.setAttribute("aria-expanded", "false");
  openMenu = null;
}

function showMenu(menu, button) {
  if (openMenu && openMenu.menu === menu) { closeMenu(); return; }
  closeMenu();
  menu.hidden = false;
  button.setAttribute("aria-expanded", "true");
  openMenu = { menu, button };
  const first = menu.querySelector("[role=menuitem]");
  if (first) first.focus();
}

document.addEventListener("click", (e) => {
  if (openMenu && !openMenu.menu.contains(e.target) && !openMenu.button.contains(e.target)) {
    closeMenu();
  }
});

document.addEventListener("keydown", (e) => {
  if (openMenu) {
    const items = [...openMenu.menu.querySelectorAll("[role=menuitem]")];
    const i = items.indexOf(document.activeElement);
    if (e.key === "Escape") { const b = openMenu.button; closeMenu(); b.focus(); e.preventDefault(); return; }
    if (e.key === "ArrowDown") { items[(i + 1) % items.length].focus(); e.preventDefault(); return; }
    if (e.key === "ArrowUp") { items[(i - 1 + items.length) % items.length].focus(); e.preventDefault(); return; }
  }
  if (e.key === "Escape" && drawerOpen()) { closeDrawer(); return; }
  // Esc stops a reply - unless a dialog, menu or the terminal has it.
  if (e.key === "Escape" && state.turn && !state.turn.stopping
      && !document.querySelector("dialog[open]") && !e.target.closest(".terminal-screen")) {
    stopGeneration();
  }
});

function menuItem(label, fn, { danger = false } = {}) {
  const b = document.createElement("button");
  b.type = "button";
  b.setAttribute("role", "menuitem");
  b.className = "menu-item" + (danger ? " danger" : "");
  b.textContent = label;
  b.addEventListener("click", () => { closeMenu(); fn(); });
  return b;
}

/* ------------------------------------------------------------------ */
/* tool activity                                                       */
/* ------------------------------------------------------------------ */

/* A widget from before widgets were saved: what came of it, as a card. */
function widgetSummary(tool) {
  const w = tool.widget;
  const card = document.createElement("div");
  card.className = "widget-summary";
  const head = document.createElement("div");
  head.className = "widget-summary-head";
  head.textContent = w.kind === "chess" ? "Chess board · closed" : "Interactive widget · closed";
  card.appendChild(head);
  if (w.goal && w.goal !== "chess") {
    const goal = document.createElement("div");
    goal.className = "widget-summary-goal";
    goal.textContent = w.goal;
    card.appendChild(goal);
  }
  if (w.result) {
    const res = document.createElement("div");
    res.className = "widget-summary-result";
    res.textContent = w.result.length >= 240 ? w.result + "…" : w.result;
    card.appendChild(res);
  }
  const wrap = document.createElement("div");
  wrap.className = "msg stellar widget-summary-wrap";
  wrap.appendChild(card);
  return wrap;
}

/* ------------------------------------------------------------------ */
/* markdown                                                            */
/* ------------------------------------------------------------------ */

/* A deliberately small Markdown dialect, rendered straight to DOM nodes.
 *
 * Every piece of text ends up in a text node via textContent, so there is
 * no HTML parsing anywhere in this path and therefore no XSS surface - even
 * though the model's output is untrusted (it can be steered by anything in
 * the conversation). Supported: fenced code with a language, inline code,
 * headings, bold, italic, strikethrough, links, images, lists (one level
 * of nesting), blockquotes, tables and rules. Anything else renders as
 * literal text, which is the safe failure mode. */

const INLINE_PATTERNS = [
  // code first, so nothing inside it is read as Markdown
  ["code", /`([^`\n]+)`/],
  ["image", /!\[([^\]\n]*)\]\(([^)\s]+)\)/],
  ["link", /\[([^\]\n]+)\]\(([^)\s]+)\)/],
  ["bold", /\*\*(?=\S)([^\n]*?\S)\*\*/],
  ["strike", /~~(?=\S)([^\n]*?\S)~~/],
  // An asterisk opens italics only against a word, so "2 * 3 * 4" is
  // arithmetic and not "2 *3* 4" in italics.
  ["em", /(?<![\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])/],
];

function ownFile(url) {
  return /^\/api\/(outputs|chats)\//.test(url);
}

function hostOf(url) {
  try { return new URL(url).host; } catch (e) { return "another site"; }
}

function renderInline(target, text) {
  let rest = text;
  while (rest) {
    let best = null;
    for (const [kind, re] of INLINE_PATTERNS) {
      const m = re.exec(rest);
      if (m && (best === null || m.index < best.m.index)) best = { kind, m };
    }
    if (!best) { target.appendChild(document.createTextNode(rest)); break; }
    const { kind, m } = best;
    if (m.index) target.appendChild(document.createTextNode(rest.slice(0, m.index)));
    rest = rest.slice(m.index + m[0].length);

    if (kind === "code") {
      const c = document.createElement("code");
      c.textContent = m[1];
      target.appendChild(c);
    } else if (kind === "bold" || kind === "em" || kind === "strike") {
      const n = document.createElement(kind === "bold" ? "strong" : kind === "em" ? "em" : "del");
      renderInline(n, m[1]);
      target.appendChild(n);
    } else if (kind === "image") {
      target.appendChild(renderImage(m[1], m[2], m[0]));
    } else if (kind === "link") {
      target.appendChild(renderLink(m[1], m[2], m[0]));
    }
  }
}

function renderImage(alt, url, raw) {
  if (ownFile(url)) {
    // This chat's own files: shown directly.
    const img = document.createElement("img");
    img.src = url;
    img.alt = alt;
    img.loading = "lazy";
    img.className = "md-img";
    return img;
  }
  if (/^https:\/\//i.test(url)) {
    // An outside image would tell that site who is reading and when, and
    // the model can be steered into embedding one. It loads only if the
    // reader chooses to open it.
    const a = document.createElement("a");
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.className = "ext-image";
    a.textContent = `Open image from ${hostOf(url)}` + (alt ? ` (${alt})` : "");
    return a;
  }
  return document.createTextNode(raw);
}

function renderLink(label, url, raw) {
  // A file on the machine Helios ran on: its name, not a link the page can't open.
  if (/^file:\/\//i.test(url)) {
    const name = document.createElement("span");
    name.className = "local-file";
    name.textContent = label;
    const path = url.replace(/^file:\/\/\/?/i, "");
    try { name.title = decodeURI(path); } catch (e) { name.title = path; }
    return name;
  }
  // Scheme allowlist: a javascript: or data: href would execute on click,
  // which is exactly the hole avoiding innerHTML was meant to close.
  if (!/^(https?:\/\/|mailto:|\/)/i.test(url)) return document.createTextNode(raw);
  if (/^\/api\/outputs\//.test(url)) return fileCard(label, url);
  const a = document.createElement("a");
  a.textContent = label;
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

/* A file a tool made, shown like an uploaded one: a card with its name and
   size rather than a bare link. The size is asked for once, lazily. */
function fileCard(label, url) {
  const name = decodeURIComponent(url.split("/").pop() || label);
  const a = document.createElement("a");
  a.className = "att-file file-card";
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.title = label;
  a.appendChild(kindBadge(kindFromName(name), name));
  const txt = document.createElement("span");
  txt.className = "att-text";
  const nm = document.createElement("span");
  nm.className = "att-name";
  nm.textContent = name;
  const meta = document.createElement("span");
  meta.className = "att-meta";
  meta.textContent = "Download";
  txt.append(nm, meta);
  a.appendChild(txt);
  fetch(url, { method: "HEAD" }).then((r) => {
    if (r.status === 404) meta.textContent = "File no longer exists";
    const size = Number(r.headers.get("Content-Length"));
    if (r.ok && size) meta.textContent = fmtBytes(size);
  }).catch(() => {});
  return a;
}

/* --- syntax highlighting: a tokenizer, not a parser ------------------- */

const KEYWORDS = {
  js: "async await break case catch class const continue default delete do else export extends false finally for from function if import in instanceof let new null of return super switch this throw true try typeof undefined var void while yield",
  py: "and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return self True try while with yield",
  sh: "case do done elif else esac export fi for function if in local return then until while echo cd sudo",
  sql: "select from where insert into values update set delete create table drop alter join left right inner outer on group by order having limit as and or not null primary key index distinct union",
  go: "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false",
  c: "auto break case char const continue default do double else enum extern float for goto if int long return short signed sizeof static struct switch typedef union unsigned void volatile while class public private protected new delete true false null fn let mut impl pub use match",
};
const LANG_ALIASES = {
  javascript: "js", ts: "js", typescript: "js", jsx: "js", tsx: "js", json: "js", node: "js",
  python: "py", python3: "py", py3: "py",
  bash: "sh", shell: "sh", zsh: "sh", console: "sh",
  golang: "go", cpp: "c", "c++": "c", java: "c", rust: "c", rs: "c", csharp: "c", cs: "c",
  kotlin: "c", swift: "c", php: "c",
};

function highlight(code, lang) {
  const frag = document.createDocumentFragment();
  const key = LANG_ALIASES[lang] || lang;
  const words = KEYWORDS[key] ? new Set(KEYWORDS[key].split(" ")) : null;
  if (!words) { frag.appendChild(document.createTextNode(code)); return frag; }
  const hashComment = key === "py" || key === "sh";
  const re = hashComment
    ? /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)/g
    : key === "sql"
      ? /(--[^\n]*)|('(?:''|[^'\n])*')|(\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)/g
      : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)/g;
  let last = 0;
  for (const m of code.matchAll(re)) {
    const word = m[4];
    const cls = m[1] ? "tok-comment" : m[2] ? "tok-string" : m[3] ? "tok-number"
      : (word && words.has(key === "sql" ? word.toLowerCase() : word)) ? "tok-keyword" : null;
    if (!cls) continue;
    if (m.index > last) frag.appendChild(document.createTextNode(code.slice(last, m.index)));
    const span = document.createElement("span");
    span.className = cls;
    span.textContent = m[0];
    frag.appendChild(span);
    last = m.index + m[0].length;
  }
  if (last < code.length) frag.appendChild(document.createTextNode(code.slice(last)));
  return frag;
}

function codeBlock(body, lang) {
  const wrap = document.createElement("div");
  wrap.className = "code-block";
  const head = document.createElement("div");
  head.className = "code-head";
  const label = document.createElement("span");
  label.className = "code-lang";
  label.textContent = lang || "text";
  head.append(label, copyButton(() => body));
  const pre = document.createElement("pre");
  const code = document.createElement("code");
  code.appendChild(highlight(body, (lang || "").toLowerCase()));
  pre.appendChild(code);
  pre.tabIndex = 0;                 // a long line scrolls by keyboard too
  wrap.append(head, pre);
  return wrap;
}

/* --- blocks ------------------------------------------------------------ */

const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function splitRow(line) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

function renderTable(header, sep, rows) {
  const aligns = splitRow(sep).map((c) =>
    c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "");
  const wrap = document.createElement("div");
  wrap.className = "table-wrap";
  wrap.tabIndex = 0;                // wide tables scroll by keyboard
  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const tr = document.createElement("tr");
  splitRow(header).forEach((c, i) => {
    const th = document.createElement("th");
    th.scope = "col";
    if (aligns[i]) th.style.textAlign = aligns[i];
    renderInline(th, c);
    tr.appendChild(th);
  });
  thead.appendChild(tr);
  const tbody = document.createElement("tbody");
  for (const row of rows) {
    const r = document.createElement("tr");
    splitRow(row).forEach((c, i) => {
      const td = document.createElement("td");
      if (aligns[i]) td.style.textAlign = aligns[i];
      renderInline(td, c);
      r.appendChild(td);
    });
    tbody.appendChild(r);
  }
  table.append(thead, tbody);
  wrap.appendChild(table);
  return wrap;
}

function renderList(lines, start) {
  // Items at the first line's indent; deeper lines nest one level.
  const baseIndent = LIST_RE.exec(lines[start])[1].length;
  const ordered = /\d/.test(LIST_RE.exec(lines[start])[2]);
  const list = document.createElement(ordered ? "ol" : "ul");
  let i = start;
  let li = null;
  while (i < lines.length) {
    const m = LIST_RE.exec(lines[i]);
    if (!m) {
      // A wrapped line belongs to the item above it.
      if (li && lines[i].trim() && /^\s{2,}/.test(lines[i])) {
        li.appendChild(document.createTextNode(" "));
        renderInline(li, lines[i].trim());
        i++;
        continue;
      }
      break;
    }
    const indent = m[1].length;
    if (indent < baseIndent) break;
    if (indent > baseIndent && li) {
      const [sub, next] = renderList(lines, i);
      li.appendChild(sub);
      i = next;
      continue;
    }
    li = document.createElement("li");
    renderInline(li, lines[i].slice(m[0].length));
    list.appendChild(li);
    i++;
  }
  return [list, i];
}

function isBlockStart(lines, i) {
  const line = lines[i];
  return line.startsWith("```") || /^#{1,6}\s/.test(line) || LIST_RE.test(line)
    || /^\s*>/.test(line) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line)
    || (line.includes("|") && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1]));
}

function renderMarkdown(text) {
  const frag = document.createDocumentFragment();
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.startsWith("```")) {
      const lang = line.slice(3).trim().split(/\s+/)[0] || "";
      const body = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) body.push(lines[i++]);
      i++;                                   // the closing fence
      frag.appendChild(codeBlock(body.join("\n"), lang));
      continue;
    }

    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const level = Math.min(h[1].length + 2, 6);   // h3..h6: the page owns h1/h2
      const node = document.createElement(`h${level}`);
      renderInline(node, h[2].replace(/\s+#+\s*$/, ""));
      frag.appendChild(node);
      i++;
      continue;
    }

    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      frag.appendChild(document.createElement("hr"));
      i++;
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
      const header = line, sep = lines[i + 1];
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(lines[i++]);
      frag.appendChild(renderTable(header, sep, rows));
      continue;
    }

    if (/^\s*>/.test(line)) {
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ""));
      const q = document.createElement("blockquote");
      q.appendChild(renderMarkdown(body.join("\n")));
      frag.appendChild(q);
      continue;
    }

    if (LIST_RE.test(line)) {
      const [list, next] = renderList(lines, i);
      frag.appendChild(list);
      i = next;
      continue;
    }

    if (!line.trim()) { i++; continue; }

    const para = document.createElement("p");
    const buf = [];
    while (i < lines.length && lines[i].trim() && (buf.length === 0 || !isBlockStart(lines, i))) {
      buf.push(lines[i++]);
    }
    buf.forEach((b, n) => {
      if (n) para.appendChild(document.createElement("br"));
      renderInline(para, b);
    });
    frag.appendChild(para);
  }

  return frag;
}

/* Replace a bubble's contents with rendered Markdown. Done once a reply is
   complete: re-parsing on every token would flicker on half-written syntax.
   Tokens stream as plain text; the bubble is upgraded when the turn ends. */
function renderBubble(bubble, text) {
  bubble.replaceChildren(renderMarkdown(text));
  bubble.classList.add("md");
  bubble.dataset.raw = text;
  addReplyActions(bubble);
}

/* A reply's copy action is an icon (Rishi: no "Copy reply" words); a tick confirms it. */
const COPY_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"'
  + ' fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M5 15V6.5A1.5 1.5 0 0 1 6.5 5H15" fill="none"'
  + ' stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
const COPIED_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"'
  + ' fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function copyIconButton(getText, label) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "copy-btn copy-icon";
  b.setAttribute("aria-label", label);
  b.title = "Copy";
  b.innerHTML = COPY_ICON;
  b.addEventListener("click", async () => {
    const ok = await copyText(getText());
    b.innerHTML = ok ? COPIED_ICON : COPY_ICON;
    b.classList.toggle("is-done", ok);
    announce(ok ? "Copied to the clipboard" : "Couldn't copy");
    setTimeout(() => { b.innerHTML = COPY_ICON; b.classList.remove("is-done"); }, 1600);
  });
  return b;
}

function addReplyActions(bubble) {
  const wrap = bubble.parentElement;
  if (!wrap || wrap.querySelector(".reply-actions")) return;
  const bar = document.createElement("div");
  bar.className = "reply-actions";
  bar.appendChild(copyIconButton(() => bubble.dataset.raw || bubble.textContent, "Copy reply"));
  // Which tier answered under Auto, and why (the router's own reason). The model shows by its
  // one-word name (static/model-names.js); its real id is in the tooltip.
  if (wrap.dataset.routeLabel) {
    const tag = document.createElement("span");
    tag.className = `route-tag route-${wrap.dataset.routeTier || "core"}`;
    const model = wrap.dataset.routeModel;
    const named = model && window.vormirModelName ? window.vormirModelName(model) : model;
    tag.textContent = model ? `${wrap.dataset.routeLabel} · ${named}` : wrap.dataset.routeLabel;
    const instant = wrap.dataset.routeTier === "instant";
    if (instant && wrap.dataset.routeReason) tag.textContent += ` · ${wrap.dataset.routeReason}`;
    const why = instant ? "Done by Vormir itself, without a model" : wrap.dataset.routeReason ? `Routed here for ${wrap.dataset.routeReason}` : "";
    tag.title = [model, why].filter(Boolean).join(" · ");
    bar.appendChild(tag);
  }
  wrap.appendChild(bar);
}

const ROUTE_LABELS = { swift: "Swift", core: "Core", obsidian: "Obsidian", lunarity: "Lunarity", manual: "Manual", backup: "Backup", agy: "Helios", instant: "Instant" };

/* Puts a turn's routing on a reply's row, for addReplyActions to show. */
function stampRoute(wrap, route) {
  if (!wrap || !route || !route.tier) return;
  wrap.dataset.routeTier = route.tier;
  wrap.dataset.routeLabel = route.label || ROUTE_LABELS[route.tier] || route.tier;
  if (route.model) wrap.dataset.routeModel = route.model;
  if (route.reason) wrap.dataset.routeReason = route.reason;
}

/* ------------------------------------------------------------------ */
/* the transcript                                                      */
/* ------------------------------------------------------------------ */

function clearEmptyState() {
  const empty = document.getElementById("empty-state");
  if (empty) empty.remove();
}

function renderEmptyState() {
  const empty = document.createElement("div");
  empty.className = "empty";
  empty.id = "empty-state";
  const h = document.createElement("h2");
  h.textContent = "What can I help with?";
  const p = document.createElement("p");
  p.textContent = "Ask a question, attach a file, or ask Vormir to run code, search the web or build something. It can work in its own Linux sandbox.";
  empty.append(h, p);
  el.messages.appendChild(empty);
}

/* {id, text} for the message a scheduled task starts its turn with
   ("[Scheduled task #3] ..."), else null. */
function scheduledTask(content) {
  const m = /^\[Scheduled task #(\d+)\]\s*([\s\S]*)$/.exec(content || "");
  if (!m) return null;
  const text = m[2].replace(/\s*\(This task is running on its schedule;[\s\S]*$/, "");
  return { id: m[1], text };
}

function appendMessage(msg, { markdown = false } = {}) {
  clearEmptyState();

  // Widgets are shown before the reply they led to: saved ones drawn
  // again, older ones (saved before widgets were kept) as what came of them.
  for (const wd of msg.widgets || []) restoreWidget(wd);
  for (const t of msg.tools || []) {
    if (t.widget) el.messages.appendChild(widgetSummary(t));
  }

  // A scheduled task's turn opens with the task, not with words the user
  // typed, so it is shown as a small note. Rows saved before the model's
  // orders moved out of the message still end with them; they are cut.
  const task = msg.message_type === "user" ? scheduledTask(msg.message_content) : null;

  const wrap = document.createElement("div");
  wrap.className = `msg ${task ? "task" : msg.message_type}`;
  wrap.dataset.id = msg.id;
  if (msg.route_tier) {
    stampRoute(wrap, { tier: msg.route_tier, model: msg.route_model, reason: msg.route_reason });
  }

  const who = document.createElement("span");
  who.className = "sr-only";
  who.textContent = task ? "Scheduled task:" : msg.message_type === "user" ? "You said:" : "Vormir said:";
  wrap.appendChild(who);

  const bubble = document.createElement("div");
  bubble.className = "bubble";
  wrap.appendChild(bubble);
  el.messages.appendChild(wrap);

  // User messages are shown verbatim: they typed it, they should see
  // exactly what they typed, not a Markdown interpretation of it.
  if (task) {
    const label = document.createElement("span");
    label.className = "task-label";
    label.textContent = `Scheduled task #${task.id}`;
    bubble.append(label, task.text);
  } else if (msg.route_tier === "instant") {
    // Done by the app itself (keepInstant): plain words and file names, so nothing in it is Markdown.
    bubble.classList.add("is-plain");
    bubble.textContent = bubble.dataset.raw = msg.message_content;
    addReplyActions(bubble);
  } else if (markdown && msg.message_type === "stellar") {
    renderBubble(bubble, msg.message_content);
  } else {
    bubble.textContent = msg.message_content;
  }

  if (msg.attachments && msg.attachments.length) {
    bubble.appendChild(renderAttachments(msg.attachments));
  }
  // For the shell's additions around a message (static/vormir-runs.js: the run card, the saved mark).
  document.dispatchEvent(new CustomEvent("vormir:message", { detail: { msg, wrap } }));
  return bubble;
}

/* An error goes UNDER whatever the reply had said, never in place of it. */
function appendError(message, { retry = null } = {}) {
  clearEmptyState();
  const card = document.createElement("div");
  card.className = "msg stellar error-card";
  card.setAttribute("role", "alert");
  const text = document.createElement("span");
  text.textContent = message;
  card.appendChild(text);
  if (retry) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn-ghost btn-sm";
    b.textContent = "Retry";
    b.addEventListener("click", () => { card.remove(); retry(); });
    card.appendChild(b);
  }
  el.messages.appendChild(card);
  maybeScroll();
  return card;
}

/* --- scrolling: follow the reply only if the reader is at the end ------ */

let stickToBottom = true;

function nearBottom() {
  const m = el.messages;
  return m.scrollHeight - m.scrollTop - m.clientHeight < 80;
}

el.messages.addEventListener("scroll", () => {
  stickToBottom = nearBottom();
  if (stickToBottom) el.jump.hidden = true;
});

function scrollToBottom() {
  el.messages.scrollTop = el.messages.scrollHeight;
  stickToBottom = true;
  el.jump.hidden = true;
}

function maybeScroll() {
  if (stickToBottom) scrollToBottom();
  else el.jump.hidden = false;
}

el.jump.addEventListener("click", () => { scrollToBottom(); el.input.focus(); });

/* ------------------------------------------------------------------ */
/* chats                                                               */
/* ------------------------------------------------------------------ */

function chatName(chat) { return (chat && chat.name) || "New chat"; }

function updateTitle() {
  const chat = state.chats.find((c) => c.id === state.chatId);
  const name = chatName(chat);
  el.topTitle.textContent = name;
  document.title = (titleMarker ? "● " : "") + `${name} · Vormir`;
}

/* A reply finishing in a background tab marks the tab until it is seen. */
let titleMarker = false;
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && titleMarker) { titleMarker = false; updateTitle(); }
});

/* In the desktop app a chat can belong to a folder on the user's PC; the
 * sidebar's Folders section (vormir-folders.js) lists those, Recents the rest. */
function renderChatList() {
  el.chatList.replaceChildren();
  const loose = window.vormirDesktop ? state.chats.filter((c) => !c.folder) : state.chats;
  if (!loose.length) {
    const p = document.createElement("p");
    p.className = "chat-list-empty";
    p.textContent = "No chats yet.";
    el.chatList.appendChild(p);
  }
  for (const chat of loose) el.chatList.appendChild(chatItem(chat));
  document.dispatchEvent(new CustomEvent("vormir:chats", { detail: { chats: state.chats, current: state.chatId } }));
}

/* One chat's row in the sidebar: open it, or rename or delete it. */
function chatItem(chat) {
  {
    const li = document.createElement("li");
    li.className = "chat-item" + (chat.id === state.chatId ? " active" : "");
    li.dataset.id = chat.id;

    const open = document.createElement("button");
    open.type = "button";
    open.className = "chat-open";
    if (chat.id === state.chatId) open.setAttribute("aria-current", "page");
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = chatName(chat);
    open.appendChild(name);
    if (chat.generating) {
      const dot = document.createElement("span");
      dot.className = "gen-dot";
      dot.title = "Replying";
      const sr = document.createElement("span");
      sr.className = "sr-only";
      sr.textContent = " (replying)";
      open.append(dot, sr);
    }
    open.addEventListener("click", () => selectChat(chat.id));
    li.appendChild(open);

    const more = document.createElement("button");
    more.type = "button";
    more.className = "chat-more";
    more.setAttribute("aria-label", `Options for ${chatName(chat)}`);
    more.setAttribute("aria-haspopup", "menu");
    more.setAttribute("aria-expanded", "false");
    more.textContent = "⋯";
    const menu = document.createElement("div");
    menu.className = "menu chat-menu";
    menu.setAttribute("role", "menu");
    menu.hidden = true;
    menu.append(
      menuItem("Rename", () => renameChat(chat.id)),
      menuItem("Delete…", () => deleteChat(chat.id), { danger: true }),
    );
    more.addEventListener("click", (e) => { e.stopPropagation(); showMenu(menu, more); });
    li.append(more, menu);
    return li;
  }
}

async function loadChats() {
  state.chats = await api("/api/chats");
  renderChatList();
  updateTitle();
}

function setGenerating(chatId, on) {
  const chat = state.chats.find((c) => c.id === chatId);
  if (chat && chat.generating !== on) { chat.generating = on; renderChatList(); }
}

let selecting = 0;

async function selectChat(chatId) {
  const token = ++selecting;
  // Unsent files belong to the chat they were uploaded to. Carrying them
  // into another chat would send them somewhere the user did not choose.
  if (state.chatId !== chatId) discardPending();
  // Leaving a chat mid-reply stops WATCHING the reply, not the reply: it
  // runs on in the server and is rejoined on the way back.
  if (state.turn && state.turn.chatId !== chatId) detachTurn();

  state.chatId = chatId;
  document.dispatchEvent(new CustomEvent("vormir:chat", { detail: { id: chatId } }));
  const priorBuildStatus = document.getElementById("build-run-status");
  if (priorBuildStatus) priorBuildStatus.hidden = true;
  try { localStorage.setItem("stellar:lastChat", chatId); } catch (e) { /* private mode */ }
  // The chat's own mode (Plan / Develop / Chat), as it was left.
  setMode((state.chats.find((c) => c.id === chatId) || {}).mode || "develop");
  renderChatList();
  updateTitle();
  closeDrawer({ restoreFocus: false });

  el.messages.replaceChildren();
  const loading = document.createElement("p");
  loading.className = "loading";
  loading.textContent = "Loading…";
  el.messages.appendChild(loading);
  el.messages.setAttribute("aria-busy", "true");

  let messages;
  try {
    messages = await api(`/api/chats/${chatId}/messages`);
  } catch (err) {
    if (token !== selecting) return;
    el.messages.replaceChildren();
    el.messages.removeAttribute("aria-busy");
    if (err.status === 404) {
      toast("That chat no longer exists.");
      await loadChats().catch(() => {});
      return openFirstChat();
    }
    appendError("Couldn't load this chat. " + err.message, { retry: () => selectChat(chatId) });
    return;
  }
  if (token !== selecting) return;          // the user moved on meanwhile
  el.messages.replaceChildren();
  el.messages.removeAttribute("aria-busy");
  if (messages.length === 0) renderEmptyState();
  else messages.forEach((m) => appendMessage(m, { markdown: true }));
  scrollToBottom();
  setComposerMode();
  if (!TOUCH) el.input.focus();
  refreshBuildRun().catch(() => {});

  if (typeof termState !== "undefined" && termState.open && termState.connectedChatId !== chatId) {
    connectTerminal(chatId);
  }

  // A reply still running here - started in another tab, before a reload,
  // or before this chat was left - is rejoined where it is.
  try {
    const { query_id } = await api(`/api/chats/${chatId}/active`);
    if (query_id && token === selecting && !state.turn) {
      setGenerating(chatId, true);
      runTurn(query_id, chatId, { rejoin: true });
    } else if (!query_id) {
      setGenerating(chatId, false);   // it finished while the page was elsewhere
    }
  } catch (err) { /* not worth interrupting anyone over */ }
}

async function openFirstChat() {
  if (state.chats.length) return selectChat(state.chats[0].id);
  return newChat();
}

/* The new chat being made, if one is: a message sent meanwhile waits for
   it. Without that, New chat then a quick Enter sent the message to the
   chat being left, while the screen already showed the new one. */
let creating = null;

function newChat(opts) {
  if (creating) return creating;
  // A folder only from the desktop app's Folders section (an event when it is a click).
  const folder = opts && typeof opts.folder === "string" ? opts.folder : null;
  el.newChat.disabled = el.topNew.disabled = true;
  creating = (async () => {
    try {
      const chat = await api("/api/chats", folder
        ? { method: "POST", body: JSON.stringify({ folder }) }
        : { method: "POST" });
      state.chats.unshift({ id: chat.id, name: null, generating: false, mode: "develop", folder: chat.folder || null });
      await selectChat(chat.id);
    } catch (err) {
      toast("Couldn't start a new chat. " + err.message, { action: { label: "Retry", fn: newChat } });
    } finally {
      creating = null;
      el.newChat.disabled = el.topNew.disabled = false;
    }
  })();
  return creating;
}

async function renameChat(chatId) {
  const chat = state.chats.find((c) => c.id === chatId);
  const name = await promptDialog({ title: "Rename chat", label: "Name", value: chatName(chat) });
  if (!name) return;
  try {
    const res = await api(`/api/chats/${chatId}/name`, {
      method: "POST", body: JSON.stringify({ name }),
    });
    if (chat) chat.name = res.name;
    renderChatList();
    updateTitle();
    announce("Chat renamed");
  } catch (err) {
    toast("Couldn't rename the chat. " + err.message);
  }
}

async function deleteChat(chatId) {
  const chat = state.chats.find((c) => c.id === chatId);
  const ok = await confirmDialog({
    title: `Delete “${chatName(chat)}”?`,
    body: "Its messages, uploaded files, generated files and sandbox workspace are deleted for good, and a reply still running in it is stopped. Apps you deployed from it keep running.",
    confirmLabel: "Delete chat",
    danger: true,
  });
  if (!ok) return;
  try {
    await api(`/api/chats/${chatId}`, { method: "DELETE" });
  } catch (err) {
    toast("Couldn't delete the chat. " + err.message);
    return;
  }
  state.chats = state.chats.filter((c) => c.id !== chatId);
  announce("Chat deleted");
  if (state.chatId === chatId) {
    if (state.turn) detachTurn();
    state.chatId = null;
    try { localStorage.removeItem("stellar:lastChat"); } catch (e) { /* private mode */ }
    await openFirstChat();
  } else {
    renderChatList();
  }
}

/* ------------------------------------------------------------------ */
/* replies                                                             */
/* ------------------------------------------------------------------ */

/* The composer: Send always sends - a new message when idle, an addition
 * to the current answer while one runs - and a separate Stop button stops.
 * Esc stops too. One button that changed meaning sent a follow-up when the
 * user meant to stop, whenever there was text in the box. */
function setComposerMode() {
  const running = !!(state.turn && state.turn.chatId === state.chatId);
  // No Stop button in the bar (Rishi asked for a clean bar): Esc or /stop.
  el.stop.hidden = true;
  el.stop.disabled = running && state.turn.stopping;
  el.stop.querySelector(".stop-label").textContent =
    running && state.turn.stopping ? "Stopping…" : "Stop";
  el.composer.classList.toggle("running", running);
  refreshPlaceholder();
  el.hint.textContent = running
    ? "What you send now is added to the answer in progress. Esc or /stop stops it."
    : "";
}

async function stopGeneration() {
  const turn = state.turn;
  if (!turn || turn.stopping) return;
  turn.stopping = true;
  setComposerMode();
  try {
    await api(`/api/stream/${turn.qid}/stop`, { method: "POST" });
    announce("Stopping the reply");
  } catch (err) {
    turn.stopping = false;
    setComposerMode();
    toast("Couldn't stop the reply. " + err.message, { action: { label: "Try again", fn: stopGeneration } });
  }
}

function setBanner(text, { retry = null } = {}) {
  if (!text) { el.banner.hidden = true; el.banner.replaceChildren(); return; }
  el.banner.replaceChildren();
  const span = document.createElement("span");
  span.textContent = text;
  el.banner.appendChild(span);
  if (retry) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn-ghost btn-sm";
    b.textContent = "Retry";
    b.addEventListener("click", retry);
    el.banner.appendChild(b);
  }
  el.banner.hidden = false;
}

/* Watching one reply: an EventSource on its stream, rendering into the
 * open chat. Only one is ever open, for the chat on screen. */
function runTurn(qid, chatId, { rejoin = false } = {}) {
  return new Promise((resolve) => {
    const turn = {
      qid, chatId, stopping: false, resolve, source: null,
      bubble: null, text: "", statusEl: null,
      lastId: -1, lostTimer: null, finished: false,
    };
    state.turn = turn;
    setComposerMode();
    announce(rejoin ? "Rejoined a reply in progress" : "Vormir is replying");
    openSource(turn, 0);
  });
}

function openSource(turn, from) {
  const source = new EventSource(`/api/stream/${turn.qid}?from=${from}`);
  turn.source = source;
  source.onmessage = (e) => {
    if (state.turn !== turn) { source.close(); return; }
    if (e.lastEventId) turn.lastId = Number(e.lastEventId);
    if (turn.lostTimer) { clearTimeout(turn.lostTimer); turn.lostTimer = null; setBanner(null); }
    handleEvent(turn, JSON.parse(e.data));
  };
  /* EventSource retries by itself on a dropped connection, resuming from
   * Last-Event-ID, so an error is usually a blip: say "Reconnecting", and
   * only call the connection lost if it does not come back. */
  source.onerror = () => {
    if (state.turn !== turn || turn.finished) return;
    if (source.readyState === EventSource.CLOSED) { connectionLost(turn); return; }
    setBanner("Reconnecting…");
    if (!turn.lostTimer) turn.lostTimer = setTimeout(() => connectionLost(turn), 20000);
  };
}

function connectionLost(turn) {
  if (turn.source) turn.source.close();
  if (turn.lostTimer) { clearTimeout(turn.lostTimer); turn.lostTimer = null; }
  setBanner("Connection lost. The reply may still be running on the server.", {
    retry: () => {
      setBanner("Reconnecting…");
      openSource(turn, turn.lastId + 1);
    },
  });
}

/* While a reply is on its way: the identity's eight-dot spinner and its own calm
   words (brand.js LN.VERBS, plus Vormir's below), never "Loading…". General
   states ("Thinking…", "Switching model…") rotate through the words; a tool's
   own line ("Searching the web for …") stays as written, because it says what
   is really happening. */
const VORMIR_VERBS = [
  "Reading your message", "Weighing the options", "Sketching a plan", "Lining up the steps",
  "Connecting the dots", "Checking the details", "Finding the right words", "Gathering sources",
  "Warming up the sandbox", "Tidying the answer",
];
const GENERAL_STATUS = /^(thinking|working|switching model|loading|one moment)/i;

function statusWords() {
  return [...((window.LN && window.LN.VERBS) || []), ...VORMIR_VERBS];
}

function ensureStatus(turn) {
  if (!turn.statusEl) {
    const s = document.createElement("div");
    s.className = "status ln-verb";
    s.setAttribute("aria-hidden", "true");
    const spin = document.createElement("span");
    spin.className = "ln-spin";
    for (let i = 0; i < 8; i++) spin.appendChild(document.createElement("i"));
    const word = document.createElement("span");
    word.className = "ln-verb-word status-word";
    s.append(spin, word);
    el.messages.appendChild(s);
    turn.statusEl = s;
  }
  return turn.statusEl;
}

function setStatus(turn, text) {
  const word = ensureStatus(turn).querySelector(".status-word");
  clearInterval(turn.statusTimer);
  turn.statusTimer = 0;
  if (!GENERAL_STATUS.test(text || "")) { word.textContent = text || ""; return; }
  const words = statusWords();
  let i = Math.floor(Math.random() * words.length);
  word.textContent = `${words[i]}…`;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  turn.statusTimer = setInterval(() => {
    word.classList.add("is-out");
    setTimeout(() => {
      i = (i + 1) % words.length;
      word.textContent = `${words[i]}…`;
      word.classList.remove("is-out");
      word.classList.add("is-in");
      void word.offsetWidth;
      word.classList.remove("is-in");
    }, 260);
  }, 2200);
}

function dropStatus(turn) {
  clearInterval(turn.statusTimer);
  turn.statusTimer = 0;
  if (turn.statusEl) { turn.statusEl.remove(); turn.statusEl = null; }
}

/* A finished answer that the page already shows (it was saved before this
   page joined the stream) is not shown twice. */
function settleBubble(turn, id) {
  if (!turn.bubble) return;
  const wrap = turn.bubble.parentElement;
  const twin = id && el.messages.querySelector(`.msg[data-id="${id}"]`);
  if (twin && twin !== wrap) {
    wrap.remove();
  } else {
    if (id) wrap.dataset.id = id;
    stampRoute(wrap, turn.route);
    renderBubble(turn.bubble, turn.text);
  }
  turn.bubble = null;
  turn.text = "";
}

function handleEvent(turn, ev) {
  // Every turn event, for the live checklist and the time/tokens line (static/progress.js).
  document.dispatchEvent(new CustomEvent("vormir:turn-event", { detail: { turn, ev } }));
  switch (ev.type) {
    case "user_message":
      if (!el.messages.querySelector(`.msg[data-id="${ev.id}"]`)) {
        appendMessage({
          id: ev.id,
          message_type: "user",
          message_content: ev.text ?? turn.sentText ?? "",
          attachments: ev.attachments || turn.sentAttachments || [],
        });
        maybeScroll();
      }
      break;

    case "chat_title": {
      const chat = state.chats.find((c) => c.id === ev.chat_id);
      if (chat) { chat.name = ev.name; renderChatList(); updateTitle(); }
      break;
    }

    case "status":
      setStatus(turn, ev.text);
      if ((ev.text || "").startsWith("Build checkpoint")) refreshBuildRun().catch(() => {});
      maybeScroll();
      break;

    case "route":
      // Kept until the reply is settled, then shown under it.
      turn.route = ev;
      break;

    case "tool_start":
      // The model wrote this line itself, via the tool's status argument.
      setStatus(turn, ev.status);
      maybeScroll();
      break;

    case "stream_reset":
      // The model finished answering and a follow-up was waiting. That
      // answer is saved as a message of its own (ev.id); the follow-up's
      // answer opens a fresh bubble.
      settleBubble(turn, ev.id);
      break;

    case "interaction": {
      dropStatus(turn);
      // A widget ends the current text bubble: what was said before it
      // belongs above it. Not an update to a live view already on screen,
      // which changes in place, wherever it is.
      const prior = ev.replaces && WIDGETS.get(ev.replaces);
      const inPlace = ev.live && prior && prior.wrap.isConnected;
      if (turn.bubble && !inPlace) settleBubble(turn, null);
      renderInteraction(ev);
      break;
    }

    case "interaction_closed":
      closeInteraction(ev.id);
      break;

    case "token":
      if (!turn.bubble) {
        dropStatus(turn);
        turn.bubble = appendMessage({ id: "streaming", message_type: "stellar", message_content: "" });
        turn.bubble.parentElement.classList.add("streaming");
      }
      turn.text += ev.text;
      turn.bubble.textContent = turn.text;
      maybeScroll();
      break;

    case "message":
      if (turn.bubble && typeof ev.text === "string") turn.text = ev.text;
      if (!turn.bubble && ev.text && !el.messages.querySelector(`.msg[data-id="${ev.id}"]`)) {
        appendMessage({id:ev.id,message_type:"stellar",message_content:ev.text}, {markdown:true});
      }
      if (turn.bubble) {
        turn.bubble.parentElement.classList.remove("streaming");
        settleBubble(turn, ev.id);
      }
      if (ev.build_status && ev.build_status !== "completed") announce("Build " + ev.build_status);
      finishTurn(turn, { done: !ev.build_status || ev.build_status === "completed" });
      break;

    case "cancelled":
      dropStatus(turn);
      if (turn.bubble) settleBubble(turn, null);
      announce("Reply stopped");
      finishTurn(turn, {});
      break;

    case "error":
      dropStatus(turn);
      if (turn.bubble) settleBubble(turn, null);
      appendError(ev.message || "Something went wrong.");
      finishTurn(turn, {});
      break;

    case "done":
      if (turn.bubble) settleBubble(turn, null);
      finishTurn(turn, { done: true });
      break;
  }
}

function finishTurn(turn, { done = false } = {}) {
  if (turn.finished) return;
  turn.finished = true;
  document.dispatchEvent(new CustomEvent("vormir:turn-end", { detail: { turn, done } }));
  if (turn.source) turn.source.close();
  if (turn.lostTimer) clearTimeout(turn.lostTimer);
  dropStatus(turn);
  setBanner(null);
  setGenerating(turn.chatId, false);
  if (state.turn === turn) state.turn = null;
  setComposerMode();
  if (done) {
    announce("Reply finished");
    if (document.hidden) { titleMarker = true; updateTitle(); }
  }
  turn.resolve();
  appendNewMessages(turn.chatId).catch(() => {});
  refreshBuildRun().catch(() => {});
}

async function refreshBuildRun() {
  const chatId = state.chatId;
  if (chatId === null) return;
  const run = await api(`/api/chats/${chatId}/build-run`);
  if (state.chatId !== chatId) return;
  let box = document.getElementById("build-run-status");
  if (!box) {
    box = document.createElement("div");
    box.id = "build-run-status";
    box.className = "banner";
    box.setAttribute("role", "status");
    el.messages.parentElement.insertBefore(box, el.messages);
  }
  box.hidden = !run;
  box.replaceChildren();
  if (!run) return;
  const label = document.createElement("span");
  label.textContent = `Build ${run.status} · ${run.steps} steps · ${run.checkpoints} checkpoints. ${run.detail || ""}`;
  box.appendChild(label);
  if (run.can_resume && !state.turn) {
    const button = document.createElement("button");
    button.className = "btn-ghost btn-sm";
    button.textContent = "Resume build";
    button.onclick = async () => {
      button.disabled = true;
      try {
        const queued = await api(`/api/chats/${chatId}/build-run/resume`, {method:"POST",body:"{}"});
        if (state.chatId === chatId) await runTurn(queued.query_id,chatId);
      } catch (error) { toast(error.message); }
      finally { if (state.chatId === chatId) refreshBuildRun().catch(() => {}); }
    };
    box.appendChild(button);
  }
}

/* Leave a reply running on the server, without watching it any more. */
function detachTurn() {
  const turn = state.turn;
  if (!turn) return;
  if (turn.source) turn.source.close();
  if (turn.lostTimer) clearTimeout(turn.lostTimer);
  turn.finished = true;
  state.turn = null;
  setBanner(null);
  setComposerMode();
  turn.resolve();
}

/* Background mode: a long job Vormir works through on its own (up to 30
   steps, no questions) while the user does something else, with a
   notification when it is done. Also "/bg " in front of a message. One
   send at a time: the switch turns itself off after sending. */
/* Background mode: a long job Vormir works through on its own (up to 30
   steps, no questions) while the user does something else, with a
   notification when it is done. Turned on by /bg (no button: Rishi asked
   for a clean message bar); it applies to the next message only. */
const bgMode = {
  on: false,
  set(on) { bgMode.on = on; refreshPlaceholder(); },
};

async function sendMessage(text, files, opts = {}) {
  if (creating) await creating;
  if (state.chatId === null) await newChat();
  const chatId = state.chatId;
  const background = !!bgMode.on;
  let query_id;
  try {
    ({ query_id } = await api(`/api/chats/${chatId}/query`, {
      method: "POST",
      body: JSON.stringify({
        message: text, attachment_ids: files.map((f) => f.id), background,
        mode: opts.mode || state.mode, command: opts.command || null, done_note: opts.note || undefined,
      }),
    }));
    if (background) {
      bgMode.set(false);
      toast("Working on it in the background - you can close Vormir; you'll be notified when it's done.", { kind: "info", timeout: 6000 });
    }
  } catch (err) {
    // The text stays in the box until a message is actually accepted.
    toast("Your message wasn't sent. " + err.message);
    return false;
  }
  el.input.value = "";
  autosize();
  for (const f of files) forget(f);
  renderTray();
  setGenerating(chatId, true);
  const pending = runTurn(query_id, chatId);
  state.turn.sentText = text;
  state.turn.sentAttachments = files.map(attachmentMeta);
  pending.then(() => { if (!TOUCH && state.chatId === chatId) el.input.focus(); });
  return true;
}

/* A follow-up typed while the answer runs. Cleared only once the server
 * has it; if the answer has just ended (409) it goes as a new message
 * instead, and any other failure leaves the text where it was. */
async function sendFollowUp(text) {
  const chatId = state.chatId;
  try {
    const res = await api(`/api/chats/${chatId}/inject`, {
      method: "POST", body: JSON.stringify({ message: text }),
    });
    el.input.value = "";
    autosize();
    if (state.chatId === chatId) {
      appendMessage({ id: res.id, message_type: "user", message_content: text });
      maybeScroll();
    }
    return true;
  } catch (err) {
    if (err.status === 409) {
      if (state.turn && state.turn.chatId === chatId) detachTurn();
      return sendMessage(text, []);
    }
    toast("Couldn't add that to the answer. " + err.message);
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* attachments                                                         */
/* ------------------------------------------------------------------ */
/* A file is uploaded the moment it is chosen, dropped or pasted, so Send is
 * never waiting on a large upload, and it sits in the tray as a chip that
 * can be removed until the message goes. */

const UPLOAD_LIMIT = 25 * 1024 * 1024;   // must match UPLOAD_MAX_BYTES

const attach = {
  pending: [],
  tray: document.getElementById("attach-tray"),
  button: document.getElementById("attach"),
  input: document.getElementById("file-input"),
  overlay: document.getElementById("drop-overlay"),
};

function fmtBytes(n) {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

function kindOf(file) {
  const t = file.type || "";
  if (t.startsWith("image/")) return "image";
  if (t === "application/pdf") return "pdf";
  if (t.startsWith("audio/")) return "audio";
  if (t.startsWith("video/")) return "video";
  if (t.startsWith("text/")) return "text";
  return "file";
}

function kindFromName(name) {
  const ext = (name.split(".").pop() || "").toLowerCase();
  if (["png", "jpg", "jpeg", "gif", "webp"].includes(ext)) return "image";
  if (ext === "pdf") return "pdf";
  return "file";
}

function kindBadge(kind, name) {
  const b = document.createElement("span");
  b.className = "attach-badge";
  b.setAttribute("aria-hidden", "true");
  const ext = (name.split(".").pop() || "").slice(0, 4);
  b.textContent = { pdf: "PDF", audio: "AUD", video: "VID" }[kind] || ext.toUpperCase() || "FILE";
  return b;
}

function attachmentMeta(p) {
  return { id: p.id, name: p.name, size: p.size, kind: p.kind, url: p.url, mime: p.mime };
}

function renderTray() {
  attach.tray.replaceChildren();
  for (const p of attach.pending) {
    const chip = document.createElement("div");
    chip.className = "attach-chip" + (p.uploading ? " uploading" : "") + (p.error ? " failed" : "");
    if (p.kind === "image" && (p.preview || p.url)) {
      const img = document.createElement("img");
      img.src = p.preview || p.url;
      img.alt = "";
      chip.appendChild(img);
    } else {
      chip.appendChild(kindBadge(p.kind, p.name));
    }
    const txt = document.createElement("div");
    txt.className = "att-text";
    const nm = document.createElement("span");
    nm.className = "att-name";
    nm.textContent = p.name;
    nm.title = p.name;
    const meta = document.createElement("span");
    meta.className = "att-meta";
    meta.textContent = p.error ? p.error : p.uploading ? "uploading…" : fmtBytes(p.size);
    txt.append(nm, meta);
    chip.appendChild(txt);
    const x = document.createElement("button");
    x.type = "button";
    x.className = "att-remove";
    x.setAttribute("aria-label", p.error ? `Dismiss ${p.name}` : `Remove ${p.name}`);
    x.textContent = "×";
    x.addEventListener("click", () => removePending(p));
    chip.appendChild(x);
    attach.tray.appendChild(chip);
  }
  attach.tray.hidden = attach.tray.childElementCount === 0;
  const uploading = attach.pending.some((p) => p.uploading);
  el.send.disabled = uploading;
  el.send.title = uploading ? "Waiting for files to finish uploading" : "";
}

function forget(p) {
  if (p.preview) URL.revokeObjectURL(p.preview);
  attach.pending = attach.pending.filter((q) => q !== p);
}

function deleteOnServer(p) {
  if (!p.id || !p.chatId) return;
  fetch(`/api/chats/${p.chatId}/uploads/${p.id}`, {
    method: "DELETE",
    headers: { Accept: "application/json", "X-CSRF-Token": CSRF_TOKEN },
  }).catch(() => {});
}

function removePending(p) {
  deleteOnServer(p);
  forget(p);
  renderTray();
}

function discardPending() {
  for (const p of [...attach.pending]) {
    deleteOnServer(p);
    forget(p);
  }
  renderTray();
}

async function uploadFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  if (creating) await creating;
  if (state.chatId === null) await newChat();
  const chatId = state.chatId;

  for (const file of files) {
    const p = {
      name: file.name || "pasted-file",
      size: file.size,
      kind: kindOf(file),
      chatId,
      uploading: true,
      preview: (file.type || "").startsWith("image/") ? URL.createObjectURL(file) : null,
    };
    attach.pending.push(p);

    if (file.size > UPLOAD_LIMIT) {
      p.uploading = false;
      p.error = `Over ${UPLOAD_LIMIT / 1024 / 1024} MB, so it can't be attached`;
      renderTray();
      continue;
    }
    renderTray();

    const fd = new FormData();
    fd.append("file", file, p.name);
    try {
      const res = await fetch(`/api/chats/${chatId}/uploads`, {
        method: "POST",
        body: fd,
        headers: { Accept: "application/json", "X-CSRF-Token": CSRF_TOKEN },
      });
      if (res.status === 401) { goToSignIn(); return; }
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error((body && body.error) || `Upload failed (${res.status})`);
      Object.assign(p, body[0], { uploading: false });
    } catch (err) {
      p.uploading = false;
      // Stays until dismissed: a message that vanished after five seconds
      // was easy to miss entirely.
      p.error = err.message === "Failed to fetch" ? "Upload failed: no connection" : err.message;
    }

    // The user may have switched chats while this was uploading.
    if (state.chatId !== chatId && attach.pending.includes(p)) {
      deleteOnServer(p);
      forget(p);
    }
    renderTray();
  }
}

function renderAttachments(list) {
  const box = document.createElement("div");
  box.className = "msg-attachments";
  for (const a of list) {
    const link = document.createElement("a");
    link.href = a.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.title = a.name;
    if (a.kind === "image") {
      link.className = "att-image";
      const img = document.createElement("img");
      img.src = a.url;
      img.alt = a.name;
      img.loading = "lazy";
      link.appendChild(img);
    } else {
      link.className = "att-file";
      link.appendChild(kindBadge(a.kind, a.name));
      const txt = document.createElement("span");
      txt.className = "att-text";
      const nm = document.createElement("span");
      nm.className = "att-name";
      nm.textContent = a.name;
      const meta = document.createElement("span");
      meta.className = "att-meta";
      meta.textContent = fmtBytes(a.size || 0);
      txt.append(nm, meta);
      link.appendChild(txt);
    }
    box.appendChild(link);
  }
  return box;
}

attach.button.addEventListener("click", () => attach.input.click());
attach.input.addEventListener("change", () => {
  uploadFiles(attach.input.files);
  attach.input.value = "";   // choosing the same file again still fires
});

// Paste a screenshot straight into the message box.
el.input.addEventListener("paste", (e) => {
  const files = Array.from((e.clipboardData && e.clipboardData.files) || []);
  if (files.length) {
    e.preventDefault();
    uploadFiles(files);
  }
});

// Drop files anywhere on the page. dragenter and dragleave fire for every
// child element crossed, so a depth count decides when the overlay goes.
function carriesFiles(e) {
  return !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files"));
}
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  if (!carriesFiles(e)) return;
  dragDepth += 1;
  attach.overlay.hidden = false;
});
window.addEventListener("dragleave", (e) => {
  if (!carriesFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) attach.overlay.hidden = true;
});
window.addEventListener("dragover", (e) => {
  if (carriesFiles(e)) e.preventDefault();
});
window.addEventListener("drop", (e) => {
  if (!carriesFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  attach.overlay.hidden = true;
  uploadFiles(e.dataTransfer.files);
});

/* ------------------------------------------------------------------ */
/* composer                                                            */
/* ------------------------------------------------------------------ */

/* The box grows with what is typed, up to 200px, and scrolls only past
 * that: a scrollbar always on showed its arrows beside a single line. */
function autosize() {
  // Empty: its natural one-line height. Chrome counts a placeholder in
  // scrollHeight, and a long one wrapping in a narrow box made the empty
  // box 200px tall.
  if (!el.input.value) { el.input.style.height = ""; el.input.style.overflowY = "hidden"; return; }
  el.input.style.height = "auto";
  el.input.style.height = `${Math.min(el.input.scrollHeight, 200)}px`;
  el.input.style.overflowY = el.input.scrollHeight > 200 ? "auto" : "hidden";
}

let submitting = false;

/* ------------------------------------------------------------------ */
/* modes (Plan / Develop / Chat) and / commands                        */
/* ------------------------------------------------------------------ */

/* A mode is enforced by the server (which tools a turn may use, and the
   rules it works by); this is its switch, kept per chat. */
const MODES = {
  plan: {
    label: "Plan", hint: "Researches (web, docs, GitHub) and writes a step-by-step plan to approve. Changes nothing.",
    placeholder: "Plan anything. / commands",
    icon: '<path d="M9 4 3 6.5v13L9 17l6 2.5 6-2.5v-13L15 6.5 9 4Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M9 4v13M15 6.5v13" fill="none" stroke="currentColor" stroke-width="1.7"/>',
  },
  develop: {
    label: "Develop", hint: "Builds, runs and deploys in small verified steps, and reports what it checked.",
    placeholder: "Ask anything. / commands",
    icon: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  chat: {
    label: "Chat", hint: "Talks it through. No tools, short answers.",
    placeholder: "Chat about anything. / commands",
    icon: '<path d="M5 18.5 3.5 21l4-1.4A9 9 0 1 0 5 18.5Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
  },
};
state.mode = "develop";

function refreshPlaceholder() {
  const running = !!(state.turn && state.turn.chatId === state.chatId);
  el.input.placeholder = running ? "Add to the current answer…"
    : bgMode.on ? "Background task · describe it…"
      : (MODES[state.mode] || MODES.develop).placeholder;
}

/* No mode button in the bar (Rishi asked for a clean bar): /plan,
   /develop and /chat switch, and the placeholder says which is on. */
const modeSwitch = null;
/* The mode button under Vormir's chat bar (static/vormir.js) works through this. */
window.vormirMode = {
  get: () => state.mode,
  set: (mode) => setMode(mode, { save: true }),
  all: () => Object.entries(MODES).map(([id, m]) => ({ id, label: m.label, hint: m.hint })),
};

function setMode(mode, { save = false } = {}) {
  if (!MODES[mode]) return;
  state.mode = mode;
  if (modeSwitch) {
    modeSwitch.wrap.dataset.mode = mode;
    modeSwitch.button.querySelector(".mode-label").textContent = MODES[mode].label;
    modeSwitch.button.querySelector(".mode-icon").innerHTML = MODES[mode].icon;
    modeSwitch.button.title = `${MODES[mode].label}: ${MODES[mode].hint}`;
    for (const li of modeSwitch.menu.children) li.setAttribute("aria-selected", li.dataset.mode === mode ? "true" : "false");
  }
  const chat = state.chats.find((c) => c.id === state.chatId);
  if (chat) chat.mode = mode;
  refreshPlaceholder();
  document.dispatchEvent(new CustomEvent("vormir:mode", { detail: { mode } }));
  if (save && state.chatId !== null) {
    api(`/api/chats/${state.chatId}/mode`, { method: "POST", body: JSON.stringify({ mode }) }).catch(() => {});
  }
}
setMode("develop");

/* ---- dialogs for commands ---------------------------------------- */

function commandDialog({ title, wide = false }) {
  const d = document.createElement("dialog");
  d.className = "dialog cmd-dialog" + (wide ? " dialog-wide" : "");
  d.innerHTML = `<form method="dialog" class="cmd-form"><h2 class="dialog-title"></h2><div class="cmd-body"></div>
    <div class="dialog-actions reverse cmd-actions"></div></form>`;
  d.querySelector(".dialog-title").textContent = title;
  document.body.appendChild(d);
  d.addEventListener("close", () => d.remove());
  const body = d.querySelector(".cmd-body");
  const actions = d.querySelector(".cmd-actions");
  const addAction = (label, { primary = false, onClick = null, close = true } = {}) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = primary ? "btn-primary" : "btn-secondary";
    b.textContent = label;
    b.addEventListener("click", async () => {
      if (onClick) {
        b.disabled = true;
        try { const keep = await onClick(); if (close && keep !== false) d.close(); }
        catch (err) { toast(err.message); }
        finally { b.disabled = false; }
      } else d.close();
    });
    actions.appendChild(b);
    return b;
  };
  d.showModal();
  return { d, body, addAction };
}

function elt(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function whenText(stamp) {
  const t = Date.parse(String(stamp).includes("T") ? stamp : String(stamp).replace(" ", "T") + "Z");
  if (Number.isNaN(t)) return String(stamp || "");
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 1440) return `${Math.round(mins / 60)} h ago`;
  return new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

async function needChat() {
  if (creating) await creating;
  if (state.chatId === null) await newChat();
  return state.chatId;
}

/* /rewind: back to before one of your messages, projects optionally too. */
async function openRewind() {
  const chatId = state.chatId;
  if (chatId === null) { toast("Nothing to rewind yet.", { kind: "info" }); return; }
  const { body, addAction } = commandDialog({ title: "Rewind", wide: true });
  body.appendChild(elt("p", "field-help", "Go back to just before one of your messages. It and everything after it are removed, and its text comes back to the box so you can change it."));
  const list = elt("div", "cmd-list");
  list.textContent = "Loading…";
  body.appendChild(list);
  const projBox = elt("div", "cmd-projects");
  body.appendChild(projBox);
  let data;
  try { data = await api(`/api/chats/${chatId}/rewind`); }
  catch (err) { list.textContent = "Couldn't load: " + err.message; return; }
  if (!data.points.length) { list.textContent = "None of your messages here yet."; return; }
  list.replaceChildren();
  let chosen = data.points[0];
  const projectRows = [];
  const renderProjects = () => {
    projBox.replaceChildren();
    if (!data.projects.length) return;
    projBox.appendChild(elt("h3", "settings-heading", "Restore projects to that moment"));
    const t = Date.parse(String(chosen.at).replace(" ", "T") + "Z");
    projectRows.length = 0;
    for (const p of data.projects) {
      const cp = p.history.find((h) => Date.parse(h.at) <= t);
      const row = elt("label", "cmd-check");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.disabled = !cp;
      const text = elt("span", null, cp
        ? `${p.name}: back to “${cp.message}” (${cp.sha}, ${whenText(cp.at)})`
        : `${p.name}: no checkpoint from before then`);
      row.append(box, text);
      projBox.appendChild(row);
      if (cp) projectRows.push({ box, process_id: p.process_id, commit: cp.sha });
    }
  };
  data.points.forEach((pt, i) => {
    const row = elt("label", "cmd-option");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "rewind-point";
    radio.checked = i === 0;
    radio.addEventListener("change", () => { chosen = pt; renderProjects(); });
    const txt = elt("span", "cmd-option-text");
    txt.append(elt("span", "cmd-option-title", pt.text || "(attachment only)"), elt("span", "cmd-option-meta", whenText(pt.at)));
    row.append(radio, txt);
    list.appendChild(row);
  });
  renderProjects();
  addAction("Rewind", {
    primary: true,
    onClick: async () => {
      const restore = projectRows.filter((r) => r.box.checked).map((r) => ({ process_id: r.process_id, commit: r.commit }));
      const res = await api(`/api/chats/${chatId}/rewind`, { method: "POST", body: JSON.stringify({ message_id: chosen.id, restore }) });
      if (state.turn && state.turn.chatId === chatId) detachTurn();
      await selectChat(chatId);
      el.input.value = res.text || "";
      autosize();
      el.input.focus();
      const parts = [`Rewound: ${res.removed} message${res.removed === 1 ? "" : "s"} removed`];
      if (res.restored.length) parts.push(`restored ${res.restored.join(", ")}`);
      if (res.failed.length) parts.push(`couldn't restore ${res.failed.length} project(s)`);
      toast(parts.join("; ") + ".", { kind: res.failed.length ? "error" : "info" });
    },
  });
  addAction("Cancel");
}

/* /schedule: a real form, scheduled by the same code as the tool. */
async function openSchedule(rest = "") {
  const chatId = await needChat();
  const { body, addAction } = commandDialog({ title: "Schedule a task" });
  body.innerHTML = `
    <label class="field-label" for="sch-prompt">What should Vormir do?</label>
    <textarea id="sch-prompt" class="field" rows="3" placeholder="e.g. Summarise the top AI news and email it to me"></textarea>
    <span class="field-label">When</span>
    <div class="cmd-row">
      <label class="cmd-check"><input type="radio" name="sch-when" value="in" checked> In</label>
      <input id="sch-in" class="field cmd-num" type="number" min="1" value="30">
      <select id="sch-unit" class="field cmd-unit"><option value="1">minutes</option><option value="60">hours</option><option value="1440">days</option></select>
    </div>
    <div class="cmd-row">
      <label class="cmd-check"><input type="radio" name="sch-when" value="at"> At</label>
      <input id="sch-at" class="field" type="datetime-local">
    </div>
    <label class="field-label" for="sch-repeat">Repeat</label>
    <select id="sch-repeat" class="field">
      <option value="0">Once</option><option value="60">Every hour</option><option value="1440">Every day</option>
      <option value="10080">Every week</option>
    </select>
    <p class="field-help">It runs in this chat with nobody present, in your time zone, and its result appears here.</p>`;
  body.querySelector("#sch-prompt").value = rest;
  addAction("Schedule", {
    primary: true,
    onClick: async () => {
      const prompt = body.querySelector("#sch-prompt").value.trim();
      if (!prompt) throw new Error("Say what the task should do.");
      const at = body.querySelector('input[name="sch-when"]:checked').value === "at";
      const payload = { prompt, every_minutes: Number(body.querySelector("#sch-repeat").value) };
      if (at) {
        const v = body.querySelector("#sch-at").value;
        if (!v) throw new Error("Pick a date and time.");
        payload.run_at = v;
      } else {
        payload.delay_minutes = Math.max(1, Math.round(Number(body.querySelector("#sch-in").value || 0) * Number(body.querySelector("#sch-unit").value)));
      }
      const res = await api(`/api/chats/${chatId}/schedule`, { method: "POST", body: JSON.stringify(payload) });
      toast(res.message, { kind: "info", timeout: 8000 });
    },
  });
  addAction("Cancel");
  body.querySelector("#sch-prompt").focus();
}

/* /context: how full this chat is. */
async function showContext() {
  const chatId = state.chatId;
  if (chatId === null) { toast("Start a chat first.", { kind: "info" }); return; }
  const c = await api(`/api/chats/${chatId}/context`);
  const { body, addAction } = commandDialog({ title: "Context" });
  const pct = c.limit ? Math.min(100, (c.tokens / c.limit) * 100) : 0;
  body.innerHTML = `
    <div class="ctx-meter"><div class="ctx-bar"><span style="width:${pct.toFixed(1)}%"></span></div>
      <div class="ctx-figures"><b>${c.tokens.toLocaleString()}</b> of ${c.limit.toLocaleString()} tokens (${pct.toFixed(1)}%)</div></div>
    <ul class="ctx-list">
      <li><span>Messages</span><b>${c.messages}</b></li><li><span>Tool calls</span><b>${c.tool_calls}</b></li>
      <li><span>Files sent</span><b>${c.attachments}</b></li><li><span>Interfaces</span><b>${c.interfaces}</b></li>
      <li><span>Mode</span><b>${(MODES[c.mode] || MODES.develop).label}</b></li>
    </ul>
    <p class="field-help">${c.tokens ? "Measured on the last reply." : "Measured after the next reply."} Near the limit, /compact keeps what matters and frees the rest.</p>`;
  addAction("Compact now", { primary: true, onClick: () => runWork("compact", "Compress this conversation.") });
  addAction("Close");
}

function showHelp() {
  const { body, addAction } = commandDialog({ title: "Commands", wide: true });
  body.appendChild(elt("p", "field-help", "Type / in the message box. ↑ ↓ to choose, Enter or Tab to pick, Esc to close. Commands with a [task] take the rest of the line."));
  const groups = {};
  for (const c of COMMANDS) (groups[c.group] = groups[c.group] || []).push(c);
  for (const [g, cs] of Object.entries(groups)) {
    body.appendChild(elt("h3", "settings-heading", g));
    const ul = elt("ul", "help-list");
    for (const c of cs) {
      const li = elt("li");
      li.append(elt("code", null, `/${c.name}${c.args ? " " + c.args : ""}`), elt("span", null, c.desc));
      ul.appendChild(li);
    }
    body.appendChild(ul);
  }
  addAction("Close");
}

async function openRestore() {
  const { body, addAction } = commandDialog({ title: "Restore a project", wide: true });
  body.textContent = "Loading…";
  let projects;
  try { projects = await api("/api/projects"); } catch (err) { body.textContent = "Couldn't load: " + err.message; return; }
  const list = Array.isArray(projects) ? projects : (projects.projects || []);
  if (!list.length) { body.textContent = "You have no projects yet."; addAction("Close"); return; }
  body.replaceChildren();
  const sel = elt("select", "field");
  for (const p of list) sel.appendChild(new Option(p.name || p.project_name || p.process_id, p.process_id || p.id));
  body.append(elt("label", "field-label", "Project"), sel);
  const hist = elt("div", "cmd-list");
  body.appendChild(hist);
  let chosen = null;
  const load = async () => {
    hist.textContent = "Loading checkpoints…";
    chosen = null;
    try {
      const h = await api(`/api/projects/${sel.value}/history`);
      const entries = Array.isArray(h) ? h : (h.history || []);
      hist.replaceChildren();
      if (!entries.length) { hist.textContent = "No checkpoints yet."; return; }
      entries.forEach((e, i) => {
        const row = elt("label", "cmd-option");
        const r = document.createElement("input");
        r.type = "radio";
        r.name = "restore-point";
        r.addEventListener("change", () => { chosen = e.sha; });
        if (i === 1) { r.checked = true; chosen = e.sha; }
        const txt = elt("span", "cmd-option-text");
        txt.append(elt("span", "cmd-option-title", e.message), elt("span", "cmd-option-meta", `${e.sha} · ${whenText(e.at)}${i === 0 ? " · current" : ""}`));
        row.append(r, txt);
        hist.appendChild(row);
      });
    } catch (err) { hist.textContent = "Couldn't load: " + err.message; }
  };
  sel.addEventListener("change", load);
  await load();
  addAction("Restore", {
    primary: true,
    onClick: async () => {
      if (!chosen) throw new Error("Pick a checkpoint.");
      await api(`/api/projects/${sel.value}/restore`, { method: "POST", body: JSON.stringify({ commit: chosen }) });
      toast("Restored. What was there before is kept as a checkpoint too.", { kind: "info" });
    },
  });
  addAction("Cancel");
}

function openSettingsAt(id) {
  openSettings();
  setTimeout(() => { const n = document.getElementById(id); if (n) (n.previousElementSibling || n).scrollIntoView({ block: "start" }); }, 250);
}

function exportChat(rest) {
  if (state.chatId === null) { toast("Nothing to export yet.", { kind: "info" }); return; }
  const fmt = /json/i.test(rest || "") ? "json" : "md";
  const a = document.createElement("a");
  a.href = `/api/chats/${state.chatId}/export?format=${fmt}`;
  a.download = "";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/* Commands that send a message: a mode, or a work command the server
   gives its own tools and rules. */
function pendingFiles() { return attach.pending.filter((p) => p.id && !p.error); }

function busyHere() { return !!(state.turn && state.turn.chatId === state.chatId); }

async function runWork(command, text) {
  if (busyHere()) { toast("Wait for the current reply, or press Stop.", { kind: "info" }); return; }
  await needChat();
  await sendMessage(text, pendingFiles(), { command });
}

async function modeCommand(mode, rest) {
  if (state.chatId === null && rest) await needChat();
  setMode(mode, { save: true });
  if (!rest) { toast(`${MODES[mode].label} mode. ${MODES[mode].hint}`, { kind: "info", timeout: 4000 }); return; }
  if (busyHere()) { toast("Wait for the current reply, or press Stop.", { kind: "info" }); return; }
  await sendMessage(rest, pendingFiles(), { mode });
}

/* Preview, Terminal and Files have no button of their own: a command presses the kept one. */
function openKept(id) {
  const b = document.getElementById(id);
  if (b.disabled) { toast(b.title || "That isn't available right now.", { kind: "info" }); return; }
  if (b.getAttribute("aria-expanded") !== "true") b.click();
}

const COMMANDS = [
  { name: "plan", group: "Modes", args: "[task]", desc: "Research and a step-by-step plan to approve; changes nothing", run: (r) => modeCommand("plan", r) },
  { name: "develop", group: "Modes", args: "[task]", desc: "Build, run and deploy in verified steps", run: (r) => modeCommand("develop", r) },
  { name: "chat", group: "Modes", args: "[message]", desc: "Talk it through, no tools", run: (r) => modeCommand("chat", r) },
  { name: "rewind", group: "Chat", desc: "Go back to an earlier message (and restore projects)", run: openRewind },
  { name: "schedule", group: "Chat", args: "[task]", desc: "Run a task later or on a repeat", run: (r) => openSchedule(r) },
  { name: "export", group: "Chat", args: "[md|json]", desc: "Download this chat", run: exportChat },
  { name: "stop", group: "Chat", desc: "Stop the reply that is running (or press Esc)", run: () => (busyHere() ? stopGeneration() : toast("Nothing is running.", { kind: "info" })) },
  { name: "clear", group: "Chat", desc: "Start a fresh chat", run: () => newChat() },
  { name: "context", group: "Workspace", desc: "How full this chat's context is", run: showContext },
  { name: "compact", group: "Workspace", desc: "Compress the conversation, keep what matters", run: () => runWork("compact", "/compact") },
  { name: "model", group: "Workspace", desc: "Choose the model", run: () => { const b = document.getElementById("model-pill"); if (b) b.click(); } },
  { name: "tasks", group: "Workspace", desc: "Your scheduled tasks", run: () => openSettingsAt("set-tasks") },
  { name: "memory", group: "Workspace", desc: "What Vormir remembers about you", run: () => openSettingsAt("set-memory") },
  { name: "preview", group: "Workspace", desc: "See a running project beside the chat", run: () => openKept("nav-preview") },
  { name: "terminal", group: "Workspace", desc: "Open the terminal", run: () => openKept("btn-terminal-toggle") },
  { name: "files", group: "Workspace", desc: "Files this chat made", run: () => openKept("nav-files") },
  { name: "help", group: "Workspace", desc: "All commands", run: showHelp },
  { name: "bg", group: "Work", args: "<task>", desc: "Run a long task in the background, get notified", run: async (r) => { if (!r) { bgMode.set(true); refreshPlaceholder(); return; } bgMode.set(true); await needChat(); await sendMessage(r, pendingFiles()); } },
  { name: "review", group: "Work", args: "[what]", desc: "Structured review: verdict and findings with fixes", run: (r) => runWork("review", "/review " + (r || "the latest work in this chat")) },
  { name: "explain", group: "Work", args: "[what]", desc: "Step-by-step explanation of the latest result", run: (r) => runWork("explain", "/explain " + (r || "the latest result")) },
  { name: "test", group: "Work", args: "[what]", desc: "Verify what was just built, with a pass/fail report", run: (r) => runWork("test", "/test " + (r || "what was just built")) },
  { name: "deploy", group: "Projects", args: "[what]", desc: "Deploy the current project and check it is live", run: (r) => runWork("deploy", "/deploy " + (r || "the current project")) },
  // Only in the desktop app: see angel_allowed() in app.py.
  ...(!window.vormirDesktop ? [] : [{ name: "angel", group: "Security", args: "<url|repo>", desc: "Run Project ANGEL containerized security & secret audit", run: (r) => runWork("angel", "/angel " + (r || "")) }]),
  { name: "restore", group: "Projects", desc: "Roll a project back to a checkpoint", run: openRestore },
];

/* ---- the / palette ------------------------------------------------ */

const slash = (() => {
  const card = el.composer.querySelector(".composer-card") || el.composer;
  const menu = elt("div", "slash-menu");
  menu.setAttribute("role", "listbox");
  menu.setAttribute("aria-label", "Commands");
  menu.hidden = true;
  card.appendChild(menu);
  const s = { menu, items: [], at: 0, open: false };

  s.matches = (q) => {
    const t = q.toLowerCase();
    const starts = COMMANDS.filter((c) => c.name.startsWith(t));
    const has = COMMANDS.filter((c) => !c.name.startsWith(t) && (c.name.includes(t) || c.desc.toLowerCase().includes(t)));
    return [...starts, ...has];
  };
  s.render = () => {
    menu.replaceChildren();
    let group = null;
    s.items.forEach((c, i) => {
      if (c.group !== group) { group = c.group; menu.appendChild(elt("div", "slash-group", group)); }
      const row = elt("div", "slash-item" + (i === s.at ? " is-active" : ""));
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", i === s.at ? "true" : "false");
      const name = elt("span", "slash-name", "/" + c.name);
      if (c.args) name.appendChild(elt("span", "slash-args", " " + c.args));
      row.append(name, elt("span", "slash-desc", c.desc));
      row.addEventListener("mousedown", (e) => { e.preventDefault(); s.at = i; s.pick(); });
      row.addEventListener("mousemove", () => { if (s.at !== i) { s.at = i; s.render(); } });
      menu.appendChild(row);
    });
    if (!s.items.length) menu.appendChild(elt("div", "slash-empty", "No command matches. /help lists them all."));
    const active = menu.querySelector(".is-active");
    if (active) active.scrollIntoView({ block: "nearest" });
  };
  s.update = () => {
    const v = el.input.value;
    const m = v.match(/^\/(\S*)$/);
    if (!m) { s.close(); return; }
    s.items = s.matches(m[1]);
    s.at = Math.min(s.at, Math.max(0, s.items.length - 1));
    s.open = true;
    menu.hidden = false;
    s.render();
  };
  s.close = () => { s.open = false; menu.hidden = true; s.at = 0; };
  s.pick = async () => {
    const c = s.items[s.at];
    if (!c) return;
    s.close();
    if (c.args) {                     // takes the rest of the line
      el.input.value = `/${c.name} `;
      el.input.focus();
      autosize();
      return;
    }
    el.input.value = "";
    autosize();
    await c.run("");
  };
  return s;
})();

el.input.addEventListener("input", () => slash.update());
el.input.addEventListener("blur", () => setTimeout(() => slash.close(), 120));
el.input.addEventListener("keydown", (e) => {
  if (!slash.open) return;
  if (e.key === "ArrowDown") { e.preventDefault(); slash.at = (slash.at + 1) % Math.max(1, slash.items.length); slash.render(); }
  else if (e.key === "ArrowUp") { e.preventDefault(); slash.at = (slash.at - 1 + slash.items.length) % Math.max(1, slash.items.length); slash.render(); }
  else if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
    e.preventDefault();
    e.stopImmediatePropagation();
    slash.pick();
  } else if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); slash.close(); }
}, true);

/* A line starting with / that the palette did not pick: run it. Returns
   true when it was a command (known or not), so it is not sent as text. */
async function runSlash(text) {
  const m = text.match(/^\/([a-z]+)(?:\s+([\s\S]*))?$/i);
  if (!m) return false;
  const c = COMMANDS.find((x) => x.name === m[1].toLowerCase());
  if (!c) { toast(`Unknown command /${m[1]}. Type / to see them.`, { kind: "info" }); return true; }
  el.input.value = "";
  autosize();
  await c.run((m[2] || "").trim());
  return true;
}

/* Approve & build / Revise, from a plan card Vormir drew. */
async function handleCardCommand(w, name, data) {
  const planId = Number(data && data.plan);
  if (!Number.isInteger(planId) || planId <= 0) return;
  if (busyHere()) { toast("Wait for the current reply, or press Stop.", { kind: "info" }); return; }
  if (name === "approve_plan") {
    const res = await api(`/api/plans/${planId}/approve`, { method: "POST" });
    if (res.ops && w.ready) widgetPost(w, { __stellar: "ui-patch", ops: res.ops });
    setMode("develop");
    await sendMessage(`Build the approved plan #${planId}.`, [], { mode: "develop" });
  } else if (name === "revise_plan") {
    setMode("plan", { save: true });
    el.input.value = `Revise plan #${planId}: `;
    autosize();
    el.input.focus();
  }
}

el.composer.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (submitting) return;
  const text = el.input.value.trim();
  const running = !!(state.turn && state.turn.chatId === state.chatId);
  // A / command runs instead of being sent as text.
  if (text.startsWith("/") && !(running && !/^\/[a-z]+/i.test(text))) {
    submitting = true;
    try { if (await runSlash(text)) return; } finally { submitting = false; }
  }

  // Project ANGEL chat shorthand: <url> follows angels talent / <url> angel / angel <url>
  const urlCandidate = "(?:https?:\\/\\/\\S+|\\/lab\\/\\S*|(?:[a-zA-Z0-9-]+\\.)+[a-zA-Z]{2,}(?:\\/[^\\s]*)?)";
  const angelShorthand = "(?:the\\s+)?angels?'?s?\\s*(?:talent|audit|recon)?";
  const angelTrailRe = new RegExp(`^(${urlCandidate})\\s+(?:follows\\s+)?${angelShorthand}$`, "i");
  const angelLeadRe = new RegExp(`^(?:run\\s+)?${angelShorthand}\\s+(?:on\\s+|for\\s+|against\\s+)?(${urlCandidate})$`, "i");

  const angelUrlMatch = window.vormirDesktop && (text.match(angelTrailRe) || text.match(angelLeadRe));
  if (angelUrlMatch && !running) {
    let targetUrl = angelUrlMatch[1].replace(/^[<"']|[>"']$/g, "").replace(/[.,;!?]+$/, "");
    if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://") && !targetUrl.startsWith("/lab")) {
      targetUrl = "https://" + targetUrl;
    }
    el.input.value = "";
    autosize();
    submitting = true;
    try { await runWork("angel", "/angel " + targetUrl); return; } finally { submitting = false; }
  }

  if (running) {
    if (!text) return;
    submitting = true;
    try { await sendFollowUp(text); } finally { submitting = false; }
    return;
  }
  if (attach.pending.some((p) => p.uploading)) {
    toast("Still uploading. Send once the file is ready.", { kind: "info", timeout: 3500 });
    return;
  }
  const files = attach.pending.filter((p) => p.id && !p.error);
  if (!text && !files.length) return;
  submitting = true;
  el.send.disabled = true;
  try {
    // In the desktop app, what a ready-made function can do is done at once, without a model. Plan and Chat only talk.
    const quick = !files.length && window.vormirInstant && state.mode === "develop" ? await window.vormirInstant(text) : { handled: false };
    if (quick.handled) {
      el.input.value = "";
      autosize();
      await keepInstant({ text, reply: quick.reply, ms: quick.ms });
    } else await sendMessage(text, files, { note: quick.note });
  } finally {
    submitting = false;
    el.send.disabled = attach.pending.some((p) => p.uploading);
  }
});

el.input.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.shiftKey) return;
  // Not while an input method is composing a character (Chinese, Japanese,
  // Korean): there Enter picks the character, it does not send.
  if (e.isComposing || e.keyCode === 229) return;
  // On a touch keyboard Enter is a new line; the Send button sends.
  if (TOUCH) return;
  e.preventDefault();
  el.composer.requestSubmit();
});

el.input.addEventListener("input", autosize);
el.stop.addEventListener("click", stopGeneration);
el.newChat.addEventListener("click", () => newChat());
/* For the Vormir shell (vormir-folders.js, vormir.js): the chats, and opening or making one. */
window.vormirChats = {
  all: () => state.chats,
  current: () => state.chatId,
  item: chatItem,
  select: selectChat,
  create: newChat,
  ask: askFromBar,
  did: keepInstant,
  warm: (chatId) => api(`/api/chats/${chatId}/warm`, { method: "POST", body: JSON.stringify({ mode: state.mode }) }).catch(() => { /* the message starts it then */ }),
  stop: stopGeneration,
};
/* Something the desktop app did by itself (desktop/desk-instant.js), kept in the chat like any exchange. */
async function keepInstant({ text, reply, ms }) {
  if (creating) await creating;
  if (state.chatId === null) await newChat();
  const chatId = state.chatId;
  try {
    const saved = await api(`/api/chats/${chatId}/instant`, { method: "POST", body: JSON.stringify({ text, reply, ms }) });
    const chat = state.chats.find((c) => c.id === chatId);
    if (chat && saved.title) { chat.name = saved.title; renderChatList(); updateTitle(); }
    if (state.chatId !== chatId) return;
    appendMessage({ id: saved.user_id, message_type: "user", message_content: text });
    appendMessage({ id: saved.reply_id, message_type: "stellar", message_content: reply, route_tier: "instant", route_reason: saved.took }, { markdown: true });
    maybeScroll();
  } catch (err) {
    toast(`${reply} (It isn't in this chat: ${err.message})`, { kind: "info", timeout: 6000 });
  }
}
/* A message from the desktop app's bar (vormir-desktops.js): into the running reply, or
   as a new one. What is half-written in this page's own box stays there. */
async function askFromBar(text, note = "") {
  if (submitting) return false;
  submitting = true;
  const draft = el.input.value;
  try {
    if (state.turn && state.turn.chatId === state.chatId) return await sendFollowUp(text);
    return await sendMessage(text, [], { note });
  } finally {
    submitting = false;
    if (draft && el.input.value !== draft) { el.input.value = draft; autosize(); }
  }
}
el.topNew.addEventListener("click", () => newChat());

/* ------------------------------------------------------------------ */
/* widgets                                                             */
/* ------------------------------------------------------------------ */

/* The model writes a widget; it renders here and the reply waits for
 * whatever the user does with it.
 *
 * It runs in a sandboxed iframe: scripts, but an opaque origin, so no
 * access to Vormir's cookies, storage or API. The frame is loaded from
 * /widget-frame, whose own Content-Security-Policy blocks every network
 * request, so a widget cannot send what it shows or what is typed into it
 * anywhere either. It talks to the page through postMessage alone, which
 * is a channel we define. */

const WIDGETS = new Map();   // interaction id -> widget record

function widgetPrefs() {
  try { return JSON.parse(localStorage.getItem("stellar:widgetPrefs") || "{}"); }
  catch (e) { return {}; }
}

/* The Vormir widget kit: a design system and motion loaded into every
 * widget frame, so a widget built from its classes looks designed and
 * moves well without the model writing any of it. Numbers marked
 * data-count count up when shown and glide from the old value to the new
 * one on every update; bars, progress bars and rings (style="--v:.6")
 * grow into place and resize smoothly instead of jumping. Keyed by
 * data-key, so a widget that redraws itself on each update still
 * animates the change. Reduced-motion settings switch all of it off. */
const WIDGET_KIT_CSS = `
  @property --v { syntax: "<number>"; inherits: true; initial-value: 0; }
  :root{ --accent-2:#9b7bff; --warn:#f5b84b; --s-radius:14px;
         --s-ease:cubic-bezier(.22,1,.36,1); --s-fast:160ms; --s-med:420ms; --s-slow:900ms; }
  /* A widget built from the kit gets breathing room from the frame's edge;
     a hand-styled one (the chess board) keeps the edge it was drawn for. */
  #stellar-widget-root:has(> .s-stack, > .s-grid, > .s-card, > .s-row, > .s-between){padding:16px}
  .s-stack{display:flex;flex-direction:column;gap:12px}
  .s-row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
  .s-between{display:flex;gap:12px;align-items:center;justify-content:space-between}
  .s-grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
  .s-card{position:relative;overflow:hidden;padding:16px;border-radius:var(--s-radius);
    border:1px solid var(--border);
    background:linear-gradient(180deg,rgba(255,255,255,.035),rgba(255,255,255,0) 45%),var(--surface);
    transition:transform var(--s-med) var(--s-ease),border-color var(--s-med) var(--s-ease),box-shadow var(--s-med) var(--s-ease)}
  .s-card::before{content:"";position:absolute;left:0;right:0;top:0;height:1px;opacity:.7;
    background:linear-gradient(90deg,transparent,rgba(109,140,255,.6),transparent)}
  .s-card.s-hover:hover{transform:translateY(-2px);border-color:#3a4256;box-shadow:0 12px 32px -14px rgba(0,0,0,.7)}
  .s-title{font-size:16px;font-weight:600;letter-spacing:-.01em;margin:0}
  .s-sub{font-size:13px;color:var(--text-dim);margin:2px 0 0}
  .s-label{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--text-dim)}
  .s-value{font-size:26px;font-weight:600;letter-spacing:-.02em;font-variant-numeric:tabular-nums;margin-top:6px;line-height:1.2}
  .s-delta{display:inline-flex;align-items:center;gap:4px;margin-top:4px;font-size:12px;font-weight:500}
  .s-up{color:var(--good)} .s-down{color:var(--bad)}
  .s-badge{display:inline-flex;align-items:center;gap:6px;padding:3px 9px;border-radius:999px;
    font-size:11px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;
    color:var(--accent);background:rgba(109,140,255,.12);border:1px solid rgba(109,140,255,.28)}
  .s-badge.good{color:var(--good);background:rgba(79,199,159,.12);border-color:rgba(79,199,159,.3)}
  .s-badge.bad{color:var(--bad);background:rgba(255,107,107,.12);border-color:rgba(255,107,107,.3)}
  .s-badge.warn{color:var(--warn);background:rgba(245,184,75,.12);border-color:rgba(245,184,75,.3)}
  .s-badge.dim{color:var(--text-dim);background:rgba(255,255,255,.04);border-color:var(--border)}
  .s-dot{position:relative;display:inline-block;width:7px;height:7px;border-radius:50%;background:currentColor}
  .s-dot.s-live::after{content:"";position:absolute;inset:0;border-radius:50%;background:currentColor;
    animation:s-ping 1.8s var(--s-ease) infinite}
  @keyframes s-ping{from{transform:scale(1);opacity:.7}to{transform:scale(2.8);opacity:0}}
  .s-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:8px;
    padding:10px 16px;border-radius:10px;border:1px solid var(--border);background:var(--surface);
    color:var(--text);font-size:14px;font-weight:500;
    transition:transform var(--s-fast) var(--s-ease),background var(--s-fast),border-color var(--s-fast),box-shadow var(--s-med)}
  .s-btn:hover{background:#202534;border-color:#3a4256}
  .s-btn:active{transform:scale(.97)}
  .s-btn.primary{background:var(--accent);border-color:transparent;color:#0b0e16;
    box-shadow:0 8px 24px -10px rgba(109,140,255,.8)}
  .s-btn.primary:hover{background:#829dff}
  .s-btn[disabled]{opacity:.55;cursor:default;transform:none}
  .s-chip{appearance:none;padding:9px 14px;border-radius:10px;border:1px solid var(--border);
    background:transparent;color:var(--text-dim);font-size:14px;
    transition:all var(--s-fast) var(--s-ease)}
  .s-chip:hover{color:var(--text);border-color:#3a4256}
  .s-chip.on,.s-chip[aria-pressed="true"]{color:var(--text);border-color:var(--accent);
    background:rgba(109,140,255,.14);box-shadow:inset 0 0 0 1px rgba(109,140,255,.35)}
  .s-bars{display:flex;align-items:flex-end;gap:10px;height:var(--h,160px);padding-top:18px}
  .s-bar{flex:1;min-width:0;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:6px}
  .s-bar>i{display:block;width:100%;min-height:3px;height:calc(var(--v,0) * 100%);border-radius:8px 8px 3px 3px;
    background:linear-gradient(180deg,var(--accent),rgba(109,140,255,.3));
    transition:height var(--s-slow) var(--s-ease),background var(--s-med)}
  .s-bar.hi>i{background:linear-gradient(180deg,var(--good),rgba(79,199,159,.3))}
  .s-bar>b{font-size:11px;font-weight:500;color:var(--text-dim);font-variant-numeric:tabular-nums}
  .s-bar>span{font-size:11px;color:var(--text-dim)}
  .s-progress{height:8px;border-radius:999px;background:#232838;overflow:hidden}
  .s-progress>i{display:block;height:100%;width:calc(var(--v,0) * 100%);border-radius:inherit;
    background:linear-gradient(90deg,var(--accent),var(--accent-2));transition:width var(--s-slow) var(--s-ease)}
  .s-ring{--size:76px;position:relative;display:grid;place-items:center;width:var(--size);height:var(--size);
    border-radius:50%;background:conic-gradient(var(--accent) calc(var(--v,0) * 1turn),#232838 0);
    transition:--v var(--s-slow) var(--s-ease)}
  .s-ring>span{display:grid;place-items:center;width:calc(100% - 14px);height:calc(100% - 14px);
    border-radius:50%;background:var(--surface);font-size:15px;font-weight:600;font-variant-numeric:tabular-nums}
  .s-table{width:100%;border-collapse:collapse;font-size:13px}
  .s-table th{text-align:left;padding:8px 10px;border-bottom:1px solid var(--border);
    font-size:11px;font-weight:500;letter-spacing:.06em;text-transform:uppercase;color:var(--text-dim)}
  .s-table td{padding:10px;border-bottom:1px solid rgba(44,50,64,.6);font-variant-numeric:tabular-nums}
  .s-table tbody tr{transition:background var(--s-fast)}
  .s-table tbody tr:hover{background:rgba(255,255,255,.03)}
  .s-table .num{text-align:right}
  .s-steps{list-style:none;margin:0;padding:0}
  .s-step{position:relative;padding:0 0 18px 30px;color:var(--text-dim)}
  .s-step::before{content:"";position:absolute;left:0;top:3px;width:14px;height:14px;border-radius:50%;
    border:2px solid var(--border);background:var(--bg);transition:all var(--s-med) var(--s-ease)}
  .s-step::after{content:"";position:absolute;left:8px;top:21px;bottom:2px;width:2px;background:var(--border)}
  .s-step:last-child::after{display:none}
  .s-step.done{color:var(--text)}
  .s-step.done::before{background:var(--good);border-color:var(--good)}
  .s-step.done::after{background:linear-gradient(var(--good),var(--border))}
  .s-step.active{color:var(--text)}
  .s-step.active::before{border-color:var(--accent);box-shadow:0 0 0 4px rgba(109,140,255,.18);animation:s-breathe 2s ease-in-out infinite}
  @keyframes s-breathe{50%{box-shadow:0 0 0 7px rgba(109,140,255,.06)}}
  .s-skeleton{min-height:12px;border-radius:8px;background:linear-gradient(90deg,#1e2330 25%,#2b3142 37%,#1e2330 63%);
    background-size:400% 100%;animation:s-shimmer 1.4s ease infinite}
  @keyframes s-shimmer{from{background-position:100% 50%}to{background-position:0 50%}}
  .s-reveal>*{animation:s-rise var(--s-med) var(--s-ease) both;animation-delay:calc(var(--i,0) * 70ms)}
  html.s-ready .s-reveal>*{animation:none}
  @keyframes s-rise{from{opacity:0;transform:translateY(10px) scale(.98)}to{opacity:1;transform:none}}
  .s-flash{animation:s-flash 1.1s var(--s-ease)}
  @keyframes s-flash{from{box-shadow:inset 0 0 0 1px rgba(109,140,255,.7);background-color:rgba(109,140,255,.10)}}
`;

const WIDGET_KIT_JS = `
(function(){
  var root = document.getElementById("stellar-widget-root");
  if (!root) return;
  var reduce = !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  var last = new Map();        /* data-key -> the value last shown */
  var frames = new WeakMap();  /* element -> its running count */
  function ease(t){ return 1 - Math.pow(1 - t, 3); }
  function fmt(el, n){
    var d = parseInt(el.getAttribute("data-decimals") || "0", 10) || 0;
    var s = Number(n).toLocaleString(el.getAttribute("data-locale") || undefined,
                                     {minimumFractionDigits: d, maximumFractionDigits: d});
    return (el.getAttribute("data-prefix") || "") + s + (el.getAttribute("data-suffix") || "");
  }
  function key(el, kind, i){ return kind + ":" + (el.getAttribute("data-key") || i); }
  function flash(el){
    var host = el.closest(".s-card, td, li") || el;
    host.classList.remove("s-flash"); void host.offsetWidth; host.classList.add("s-flash");
  }
  /* Browsers pause animation frames in a frame that is off screen - a live
     view updated far above the reader. So the number is written at once,
     animated when frames run, and a timer guarantees it ends on the real
     value either way: never blank, never stuck half-way. */
  function count(el, from, to){
    var running = frames.get(el);
    if (running) { cancelAnimationFrame(running.raf); clearTimeout(running.timer); }
    if (reduce || from === to) { el.textContent = fmt(el, to); frames.delete(el); return; }
    el.textContent = fmt(el, from);
    var start = performance.now(), job = {};
    function done(){ cancelAnimationFrame(job.raf); clearTimeout(job.timer); el.textContent = fmt(el, to); frames.delete(el); }
    function step(now){
      var t = Math.min(1, (now - start) / 900);
      if (t >= 1) return done();
      el.textContent = fmt(el, from + (to - from) * ease(t));
      job.raf = requestAnimationFrame(step);
    }
    job.raf = requestAnimationFrame(step);
    job.timer = setTimeout(done, 1100);
    frames.set(el, job);
  }
  function scan(){
    var nums = root.querySelectorAll("[data-count]");
    for (var i = 0; i < nums.length; i++) {
      var el = nums[i], to = parseFloat(el.getAttribute("data-count"));
      if (isNaN(to) || el.__sTo === to) continue;
      var k = key(el, "c", i), from;
      if (el.__sSeen) from = el.__sTo;
      else { from = last.has(k) ? last.get(k) : 0; el.__sSeen = true; }
      if (last.has(k) && last.get(k) !== to) flash(el);
      el.__sTo = to; last.set(k, to);
      count(el, from, to);
    }
    var bars = root.querySelectorAll('[style*="--v"]');
    for (var j = 0; j < bars.length; j++) {
      var b = bars[j], v = parseFloat(b.style.getPropertyValue("--v"));
      if (isNaN(v) || b.__sSeen) { if (!isNaN(v)) last.set(key(b, "v", j), v); continue; }
      b.__sSeen = true;
      var kk = key(b, "v", j), was = last.has(kk) ? last.get(kk) : 0;
      last.set(kk, v);
      if (reduce || was === v) continue;
      b.style.setProperty("--v", String(was));
      void b.offsetWidth;
      if (b.firstElementChild) getComputedStyle(b.firstElementChild).height;
      (function(node, val){
        var went = false;
        function go(){ if (!went) { went = true; node.style.setProperty("--v", String(val)); } }
        requestAnimationFrame(go);
        setTimeout(go, 60);   /* frames may be paused off screen */
      })(b, v);
    }
  }
  function stagger(){
    var groups = root.querySelectorAll(".s-reveal");
    for (var g = 0; g < groups.length; g++) {
      for (var c = 0; c < groups[g].children.length; c++) groups[g].children[c].style.setProperty("--i", c);
    }
  }
  function refresh(){ stagger(); scan(); }
  /* Reacts in the same task as the redraw (observer callbacks are not
     paused off screen), so a redrawn number is never left blank. */
  new MutationObserver(function(list){
    for (var m = 0; m < list.length; m++) {
      var t = list[m].target;
      /* A count writing its own digits is not a change to react to. */
      if (list[m].type === "attributes" || !(t.closest && t.closest("[data-count]"))) {
        refresh();
        return;
      }
    }
  }).observe(root, {childList: true, subtree: true, attributes: true, attributeFilter: ["data-count"]});
  refresh();
  /* Entrances play once; after that an update moves, it does not re-enter. */
  setTimeout(function(){ document.documentElement.classList.add("s-ready"); }, 1600);
  if (window.stellar) window.stellar.kit = {refresh: refresh};
})();
`;

function widgetDocument(html, { state = null, live = false } = {}) {
  const prefs = JSON.stringify(widgetPrefs()).replace(/</g, "\\u003c");
  // In the head, so the widget's own script can read it as it runs.
  const saved = JSON.stringify(state && typeof state === "object" ? state : {})
    .replace(/</g, "\\u003c");
  return `<!doctype html><html><head><meta charset="utf-8">
<style>
  :root{
    --bg:#14171f; --surface:#1a1e28; --border:#2c3240;
    --text:#e6e8ee; --text-dim:#9aa0b0; --accent:#6d8cff;
    --good:#4fc79f; --bad:#ff6b6b;
    --font:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
    --mono:"SF Mono","Cascadia Code",Consolas,monospace;
    color-scheme: dark;
  }
  *{box-sizing:border-box}
  html,body{margin:0;padding:0;background:transparent;color:var(--text);
            font-family:var(--font);font-size:15px;line-height:1.55}
  /* Sized to its content by the page, so it must never scroll inside: a
     scrollbar would steal width on the first paint and reflow the layout. */
  html{overflow:hidden}
  body{padding:2px}
  button{font-family:inherit;cursor:pointer}
  a{color:var(--accent)}
  :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
  html.closed body{opacity:.75}
${WIDGET_KIT_CSS}
  @media (prefers-reduced-motion: reduce){*{animation:none!important;transition:none!important}}
</style><script>window.stellarPrefs=${prefs};window.stellarState=${saved};<\/script></head><body>
<div id="stellar-widget-root">${html}</div>
<script>
(function(){
  var done = false, live = ${live ? "true" : "false"};
  function post(m){ try { parent.postMessage(m, "*"); } catch (e) {} }
  window.stellar = {
    live: live,
    state: window.stellarState,
    finish: function(data){
      if (done || live) return;    // one answer per widget; a live view takes none
      done = true;
      post({__stellar:"finish", data: data || {}});
    },
    pref: function(key, value){ post({__stellar:"pref", key: key, value: value}); },
    intent: function(name){ post({__stellar:"intent", name: name}); }
  };
  var root = document.getElementById("stellar-widget-root");
  function report(){
    // To the bottom of the content plus whatever padding the widget gave
    // its own body: a widget that pads body by 16px was cut off by 32.
    var below = 0, top = 0;
    try {
      var cs = getComputedStyle(document.body);
      below = (parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.marginBottom) || 0)
            + (parseFloat(cs.borderBottomWidth) || 0);
      top = root ? Math.max(0, root.getBoundingClientRect().top) : 0;
    } catch (e) {}
    var h = Math.max(root ? root.scrollHeight : 0,
                     root ? Math.ceil(root.getBoundingClientRect().height) : 0) + top + below + 4;
    if (h > 4) post({__stellar:"height", height: h});
  }
  window.addEventListener("message", function(e){
    var m = e.data;
    if (e.source !== parent || !m || typeof m !== "object") return;
    if (m.__stellar === "update") {
      done = false;
      if (live && m.data && typeof m.data === "object") {
        window.stellarState = window.stellar.state = m.data;
      }
      try { window.dispatchEvent(new CustomEvent("stellar:update", {detail: m.data})); } catch (err) {}
      setTimeout(report, 30); setTimeout(report, 300);
    } else if (m.__stellar === "render" && typeof m.doc === "string") {
      document.open(); document.write(m.doc); document.close();
    } else if (m.__stellar === "rearm") {
      done = false;
      try { window.dispatchEvent(new CustomEvent("stellar:rearm")); } catch (err) {}
    } else if (m.__stellar === "closed") {
      var ev = new CustomEvent("stellar:closed", {cancelable: true});
      window.dispatchEvent(ev);
      if (!ev.defaultPrevented) {
        done = true;
        document.documentElement.classList.add("closed");
        document.documentElement.inert = true;
      }
    }
  });
  report();
  if (root) new ResizeObserver(report).observe(root);
  window.addEventListener("load", report);
  setTimeout(report, 60); setTimeout(report, 400); setTimeout(report, 1200);
})();
<\/script><script>${WIDGET_KIT_JS}<\/script></body></html>`;
}

function widgetPost(w, message) {
  try { w.frame.contentWindow.postMessage(message, "*"); } catch (e) { /* gone */ }
}

/* Writes the latest document into the frame once it can take one. While
   the frame is loading, only the newest state is kept: a reload mid-game
   replays every move in a burst, and the board must show the last one, not
   the first (CH-2). */
function widgetFlush(w) {
  if (!w.ready) return;
  if (w.pendingDoc) {
    widgetPost(w, { __stellar: "render", doc: w.pendingDoc });
    w.pendingDoc = null;
  }
  if (w.closed) widgetPost(w, { __stellar: "closed" });
}

/* The Generative UI runtime (static/genui/, built from genui/). Fetched
   once and written into each interface's frame, because a sandboxed frame
   may not fetch anything itself. */
let genuiAssets = null;
function genuiRuntime() {
  if (!genuiAssets) {
    const get = (path) => fetch(path).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.text();
    });
    genuiAssets = Promise.all([get("/static/genui/runtime.js"), get("/static/genui/runtime.css")])
      .then(([js, css]) => ({
        js: js.replace(/<\/script/gi, "<\\/script"),
        css: css.replace(/<\/style/gi, "<\\/style"),
      }))
      .catch((err) => { genuiAssets = null; throw err; });
  }
  return genuiAssets;
}

function genuiDocument(ev, assets) {
  const light = ev.theme === "light";
  const cfg = JSON.stringify({
    spec: ev.spec, state: ev.state || {}, theme: light ? "light" : "dark",
    mode: ev.mode === "ask" ? "ask" : "live",
  }).replace(/</g, "\\u003c");
  return `<!doctype html><html class="${light ? "" : "dark"}"><head><meta charset="utf-8">`
    + `<meta name="viewport" content="width=device-width,initial-scale=1"><style>${assets.css}</style>`
    + `<script>window.__STELLAR_UI__=${cfg};<\/script></head><body>`
    + `<div id="genui-root"></div><div id="genui-portal"></div>`
    + `<script>${assets.js}<\/script></body></html>`;
}

/* Writes the newest version of an interface into its frame once the
   runtime is here. Changes that arrive meanwhile are not lost: the frame
   is written from the latest full copy, not the first. */
function loadInterface(w, ev) {
  w.specEv = ev;
  w.loading = true;
  genuiRuntime().then((assets) => {
    w.pendingDoc = genuiDocument(w.specEv, assets);
    w.loading = false;
    widgetFlush(w);
  }).catch((err) => {
    w.loading = false;
    w.caption.textContent = "This interface couldn't load: " + err.message;
  });
}

function interfaceLabel(ev) {
  if (ev.live) return liveLabel(ev.goal);
  return ev.goal ? `Vormir asks · ${ev.goal}` : "Interactive widget from Vormir";
}

function renderInteraction(ev) {
  clearEmptyState();
  const live = !!ev.live;
  const isSpec = ev.format === "spec";
  const doc = () => widgetDocument(ev.html, { state: ev.state, live });
  let prior = ev.replaces && WIDGETS.get(ev.replaces);
  // A frame from a chat that is no longer on screen cannot be updated.
  if (prior && !prior.wrap.isConnected) {
    WIDGETS.delete(ev.replaces);
    prior = null;
  }
  if (prior) {
    // One frame that changes, not a stack of stale boards: a turn-based
    // widget calls this once per turn.
    WIDGETS.delete(ev.replaces);
    WIDGETS.set(ev.id, prior);
    prior.id = ev.id;
    prior.closed = false;
    prior.wrap.dataset.interaction = ev.id;
    prior.wrap.classList.remove("settled");
    prior.caption.textContent = "";
    prior.frame.classList.remove("awaiting");
    prior.live = live;
    prior.wrap.classList.toggle("is-live", live);
    if (live) {
      prior.label.textContent = liveLabel(ev.goal);
      // A light sweeps the frame's edge, so a change made far above where
      // the reader is still gets seen when they scroll to it.
      prior.wrap.classList.remove("just-updated");
      void prior.wrap.offsetWidth;
      prior.wrap.classList.add("just-updated");
    }
    if (isSpec) {
      // An interface changes by operations, applied in the running frame:
      // numbers glide, new parts slide in, what the user typed stays.
      prior.wid = ev.widget || prior.wid;
      prior.specEv = ev;
      if (!live) prior.label.textContent = interfaceLabel(ev);
      if (ev.rearm) widgetPost(prior, { __stellar: "rearm" });
      if (prior.ready && !prior.pendingDoc && !prior.loading && ev.patch) {
        widgetPost(prior, { __stellar: "ui-patch", ops: ev.patch, spec: ev.spec, state: ev.state, theme: ev.theme });
      } else {
        loadInterface(prior, ev);
      }
    } else if (prior.ready && ev.update && !prior.pendingDoc) {
      widgetPost(prior, { __stellar: "update", data: ev.update });
    } else {
      prior.pendingDoc = doc();
      widgetFlush(prior);
    }
    // A live view updated from a later turn stays where it was drawn; the
    // reader is not pulled back up to it.
    if (!live) maybeScroll();
    return prior;
  }

  const wrap = document.createElement("div");
  wrap.className = "msg stellar interaction" + (live ? " is-live" : "");
  wrap.dataset.interaction = ev.id;
  wrap.addEventListener("animationend", (e) => {
    if (e.animationName === "widget-updated") wrap.classList.remove("just-updated");
  });

  // Drawn by the page, outside the frame, so a widget cannot pass itself
  // off as part of Vormir's own interface.
  const label = document.createElement("div");
  label.className = "widget-label";
  label.textContent = isSpec ? interfaceLabel(ev) : live ? liveLabel(ev.goal) : "Interactive widget from Vormir";
  const frame = document.createElement("iframe");
  frame.className = "widget-frame";
  // allow-scripts WITHOUT allow-same-origin: the widget runs its own code
  // but is a foreign origin to us. Adding allow-same-origin here would
  // undo the whole protection.
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("title", ev.goal ? `Widget: ${ev.goal}` : "Interactive widget");
  frame.src = "/widget-frame";
  frame.style.height = "320px";
  const caption = document.createElement("div");
  caption.className = "widget-caption";
  caption.setAttribute("aria-live", "polite");

  wrap.append(label, frame, caption);
  el.messages.appendChild(wrap);
  maybeScroll();

  const w = {
    id: ev.id, frame, wrap, label, caption, ready: false, closed: false, live,
    kind: isSpec ? "interface" : live ? "live" : ev.goal === "chess" ? "chess" : "widget",
    wid: ev.widget || null,
    pendingDoc: isSpec ? null : doc(), intentUsed: false,
  };
  WIDGETS.set(ev.id, w);
  if (isSpec) loadInterface(w, ev);
  // Some embedded browser views refuse sandboxed frames outright. Say so,
  // rather than leave an empty box.
  setTimeout(() => {
    if (!w.ready) {
      w.caption.textContent = "This widget couldn't load in this browser. "
        + "Open Vormir in Chrome, Edge, Firefox or Safari to use it.";
    }
  }, 6000);
  return w;
}

/* Drawn by the page, so the title is text, never markup. */
function liveLabel(title) {
  return title ? `Live view · ${title}` : "Live view from Vormir";
}

/* A widget saved with the chat, drawn again after a reload. A live view
   keeps working (a later turn can still update it); the rest show the
   state they were left in, closed. */
function restoreWidget(wd) {
  const live = wd.kind === "live";
  if (wd.format === "spec") {
    renderInteraction({
      id: wd.id, widget: wd.wid, format: "spec", spec: wd.spec, state: wd.state,
      theme: wd.theme, live, mode: live ? "live" : "ask", goal: wd.title,
    });
    if (!live) {
      closeInteraction(wd.id, wd.status === "answered" ? "Answered: this no longer takes input." : null);
    }
    return;
  }
  renderInteraction({
    id: wd.id, html: wd.html, state: wd.state, live,
    goal: wd.kind === "chess" ? "chess" : wd.title,
  });
  if (!live) {
    closeInteraction(wd.id, wd.status === "answered" && wd.kind === "widget"
      ? "Answered: this widget no longer takes input." : null);
  }
}

function closeInteraction(id, text = null) {
  const w = WIDGETS.get(id);
  if (!w || w.live) return;
  w.closed = true;
  w.wrap.classList.add("settled");
  w.frame.classList.remove("awaiting");
  w.caption.textContent = text
    || (w.kind === "chess" ? "This board is closed." : "Closed: this widget no longer takes input.");
  widgetFlush(w);
}

function widgetFor(source) {
  for (const w of WIDGETS.values()) {
    if (w.frame.contentWindow === source) return w;
  }
  return null;
}

/* One listener for every widget, matching the source frame to its record.
 * Widgets are foreign-origin, so event.source identity is the only thing
 * that can be trusted here - never the contents of the message. */
window.addEventListener("message", async (e) => {
  const msg = e.data;
  if (!msg || typeof msg !== "object" || !msg.__stellar) return;
  const w = widgetFor(e.source);
  if (!w) return;

  switch (msg.__stellar) {
    case "frame-ready":
      w.ready = true;
      widgetFlush(w);
      break;

    case "height": {
      const h = Math.min(Math.max(Number(msg.height) || 320, 80), 2400);
      w.frame.style.height = h + "px";
      break;
    }

    case "finish":
      if (w.closed || w.live) return;
      w.frame.classList.add("awaiting");
      w.caption.textContent = "Sent.";
      try {
        await api(`/api/interaction/${w.id}/finish`, {
          method: "POST",
          body: JSON.stringify(msg.data ?? {}),
        });
      } catch (err) {
        // Re-armed, so the same answer can be given again.
        w.frame.classList.remove("awaiting");
        w.caption.textContent = "Couldn't send your answer: " + err.message;
        widgetPost(w, { __stellar: "rearm" });
      }
      break;

    case "state":
      // An interface's state as the user left it, saved for reloads and
      // for the model's next turn. The runtime debounces it already.
      if (w.kind !== "interface" || !w.wid || !msg.state || typeof msg.state !== "object") return;
      w.savedState = JSON.stringify(msg.state);   // so the sync does not echo it back
      api(`/api/widgets/${w.wid}/state`, { method: "POST", body: JSON.stringify({ state: msg.state }) })
        .catch(() => { /* the next change saves again */ });
      break;

    case "event": {
      if (w.kind !== "interface" || !w.wid || w.closed) return;
      if (msg.notify) {
        // The interface asks to talk to Vormir - a button like "Generate
        // more" that the user clicked. Its text goes as the user's next
        // message, marked with where it came from: one at a time, only
        // while no reply is running here, never in a burst.
        const text = String(msg.text || "").trim().slice(0, 300);
        if (!text || (w.notifiedAt && Date.now() - w.notifiedAt < 2000)) return;
        if (state.turn && state.turn.chatId === state.chatId) {
          toast("Vormir is still answering; try again in a moment.");
          return;
        }
        w.notifiedAt = Date.now();
        const from = (w.specEv && w.specEv.goal) ? `[${String(w.specEv.goal).slice(0, 60)}] ` : "";
        el.input.value = from + text;
        el.composer.requestSubmit();
        return;
      }
      api(`/api/widgets/${w.wid}/event`, {
        method: "POST",
        body: JSON.stringify({ name: String(msg.name || "").slice(0, 80), data: msg.data ?? null }),
      }).catch(() => { /* not worth interrupting anyone over */ });
      break;
    }

    case "display":
      w.wrap.classList.toggle("expanded", msg.mode === "expanded");
      break;

    case "command":
      // Only cards Vormir drew (interfaces), only the commands it knows.
      if (w.kind !== "interface" || !["approve_plan", "revise_plan"].includes(msg.name)) return;
      handleCardCommand(w, msg.name, msg.data).catch((err) => toast(err.message));
      break;

    case "reveal": {
      // A dialog opened inside a frame taller than the screen: bring it
      // into view rather than leave it opened somewhere off screen.
      const top = Number(msg.top), bottom = Number(msg.bottom);
      if (!Number.isFinite(top) || !Number.isFinite(bottom)) return;
      const frameTop = w.frame.getBoundingClientRect().top;
      const view = el.messages.getBoundingClientRect();
      const a = frameTop + top, b = frameTop + bottom;
      if (a < view.top + 12 || b > view.bottom - 12) {
        const centre = (a + b) / 2 - (view.top + view.bottom) / 2;
        el.messages.scrollBy({ top: centre, behavior: "smooth" });
      }
      break;
    }

    case "pref": {
      // Remembered for widgets here, because a sandboxed frame has no
      // storage of its own. Known keys only.
      if (!["chessMuted"].includes(msg.key)) return;
      const prefs = widgetPrefs();
      prefs[msg.key] = !!msg.value;
      try { localStorage.setItem("stellar:widgetPrefs", JSON.stringify(prefs)); } catch (err) { /* private mode */ }
      break;
    }

    case "intent":
      // A closed chess board's "Play again": the game's tool has returned,
      // so the rematch is asked for as an ordinary message. Only this one
      // fixed message, only once, and only from a closed chess board.
      if (msg.name === "chess:rematch" && w.kind === "chess" && w.closed && !w.intentUsed
          && !(state.turn && state.turn.chatId === state.chatId)) {
        w.intentUsed = true;
        el.input.value = "Let's play another game of chess.";
        el.composer.requestSubmit();
      }
      break;
  }
});

/* ------------------------------------------------------------------ */
/* the sandbox terminal (xterm.js over SSE)                            */
/* ------------------------------------------------------------------ */

const termState = {
  term: null,
  fitAddon: null,
  eventSource: null,
  open: false,
  connectedChatId: null,
  inputEpoch: 0,
};

let terminalInputQueue = Promise.resolve();
function sendTerminalInput(data) {
  const chatId = termState.connectedChatId;
  const epoch = termState.inputEpoch;
  if (!chatId || !termState.open) return Promise.resolve();
  // One request in flight preserves keystroke/paste order. Split large
  // pastes below the server limit without splitting a UTF-16 surrogate pair.
  for (let start = 0; start < data.length;) {
    let end = Math.min(start + 32000, data.length);
    if (end < data.length && /[\uD800-\uDBFF]/.test(data[end - 1])) end--;
    const chunk = data.slice(start, end);
    start = end;
    terminalInputQueue = terminalInputQueue.then(async () => {
      if (!termState.open || epoch !== termState.inputEpoch || chatId !== termState.connectedChatId) return;
      const response = await fetch("/api/terminal/input", {
        method: "POST", headers: jsonHeaders(),
        body: JSON.stringify({chat_id: chatId, data: chunk}),
      });
      if (response.status === 401) { goToSignIn(); throw new Error("You are signed out."); }
      if (!response.ok) throw new Error(response.status === 409 ? "Disconnected: reconnect to type" : `Terminal input failed (${response.status}). Reconnect before typing.`);
    }).catch(error => {
      if (epoch !== termState.inputEpoch || chatId !== termState.connectedChatId) return;
      ++termState.inputEpoch; // discard queued input after a failed send
      termStatus(error.message || "Couldn't send input", "disconnected");
    });
  }
  return terminalInputQueue;
}

const termEl = {
  drawer: document.getElementById("terminal-drawer"),
  screen: document.getElementById("terminal-screen"),
  status: document.getElementById("terminal-status"),
  title: document.getElementById("terminal-title-text"),
  path: document.getElementById("terminal-path"),
  toggleBtn: document.getElementById("btn-terminal-toggle"),
  closeBtn: document.getElementById("terminal-close"),
  clearBtn: document.getElementById("terminal-clear"),
  restartBtn: document.getElementById("terminal-restart"),
  uploadBtn: document.getElementById("terminal-upload"),
  fileInput: document.getElementById("terminal-file-input"),
  fullBtn: document.getElementById("terminal-fullscreen"),
  fontDown: document.getElementById("terminal-font-down"),
  fontUp: document.getElementById("terminal-font-up"),
};

const TERM_FONT_KEY = "stellar.terminalFontSize";
const TERM_FONT_MIN = 10, TERM_FONT_MAX = 24;

function termStatus(text, kind = "") {
  termState.statusText = text;
  termState.statusKind = kind;
  termEl.status.textContent = text;
  termEl.status.className = "terminal-status-badge" + (kind ? " " + kind : "");
}

/* A short note in the status badge ("Copied", "Uploaded…") that gives the
   connection state back after a moment. Toasts are no use here: in browser
   full screen only the terminal itself is drawn. */
let termNoteTimer = null;
function termNote(text, { sticky = false } = {}) {
  clearTimeout(termNoteTimer);
  termEl.status.textContent = text;
  termEl.status.className = "terminal-status-badge note";
  if (!sticky) {
    termNoteTimer = setTimeout(() => termStatus(termState.statusText || "", termState.statusKind || ""), 2200);
  }
}

function savedTermFont() {
  try {
    const n = parseInt(localStorage.getItem(TERM_FONT_KEY), 10);
    if (n >= TERM_FONT_MIN && n <= TERM_FONT_MAX) return n;
  } catch (e) { /* storage may be blocked */ }
  return 14;
}

function fitTerminal() {
  if (!termState.term || !termState.fitAddon || !termState.open) return;
  termState.fitAddon.fit();
  notifyTerminalResize();
}

async function copyTerminalSelection() {
  const text = termState.term && termState.term.getSelection();
  if (!text) return;
  const ok = await copyText(text);
  termState.term.clearSelection();
  termNote(ok ? "Copied" : "Couldn't copy");
}

function initTerminal() {
  if (termState.term || typeof Terminal === "undefined") return;

  termState.term = new Terminal({
    cursorBlink: true,
    fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, "SF Mono", Menlo, "DejaVu Sans Mono", monospace',
    fontSize: savedTermFont(),
    lineHeight: 1.25,
    scrollback: 5000,
    screenReaderMode: true,
    // Black, not the page's blue-black: a console reads best on true black.
    theme: {
      background: "#000000", foreground: "#e4e4e4", cursor: "#8aa2ff", cursorAccent: "#000000",
      selectionBackground: "#2e4a7d", selectionForeground: "#ffffff",
      black: "#000000", red: "#ff5f56", green: "#4ee07a", yellow: "#f5c451",
      blue: "#6ea8ff", magenta: "#c792ea", cyan: "#4fd6e0", white: "#cfcfcf",
      brightBlack: "#6b6b6b", brightRed: "#ff8a80", brightGreen: "#7af0a0",
      brightYellow: "#ffd97a", brightBlue: "#9ac2ff", brightMagenta: "#ddb3ff",
      brightCyan: "#86e7ef", brightWhite: "#ffffff",
    },
  });

  if (typeof FitAddon !== "undefined" && FitAddon.FitAddon) {
    termState.fitAddon = new FitAddon.FitAddon();
    termState.term.loadAddon(termState.fitAddon);
  }
  termState.term.open(termEl.screen);

  /* Keys the terminal must not simply hand to the shell.
     - F6 leaves the terminal: it takes Tab (completion) and Escape
       (editors), so a keyboard user needs another way out.
     - Copy: Ctrl+C copies when text is selected and stays the interrupt it
       always is when nothing is; Ctrl+Shift+C and Cmd+C always copy.
     - Paste: xterm turned Ctrl+V into the control character ^V and the
       paste never happened. Left to the browser, the paste lands in the
       terminal, bracketed, so a pasted command does not run by itself.
     - Ctrl+Shift+A selects everything; Ctrl+Shift+F toggles full screen. */
  termState.term.attachCustomKeyEventHandler((e) => {
    if (e.type !== "keydown") return true;
    if (e.key === "F6") { e.preventDefault(); el.input.focus(); return false; }
    const mod = e.ctrlKey || e.metaKey;
    const key = (e.key || "").toLowerCase();
    if (!mod) return true;
    if (key === "c" && (e.shiftKey || e.metaKey || termState.term.hasSelection())) {
      e.preventDefault();
      copyTerminalSelection();
      return false;
    }
    if (key === "v") return false;
    if (e.shiftKey && key === "a") { e.preventDefault(); termState.term.selectAll(); return false; }
    if (e.shiftKey && key === "f") { e.preventDefault(); setTerminalFullscreen(); return false; }
    return true;
  });

  // Right-click on a selection copies it, as in most terminals; without one
  // the browser's own menu, with Paste, still opens.
  termEl.screen.addEventListener("contextmenu", (e) => {
    if (termState.term.hasSelection()) { e.preventDefault(); copyTerminalSelection(); }
  });

  termState.term.onData(sendTerminalInput);

  // The drawer can be resized by its handle, and goes full screen; the
  // terminal follows.
  new ResizeObserver(() => fitTerminal()).observe(termEl.drawer);
}

/* Full screen: the "Vormir Console". The drawer covers the window and,
   where the browser allows, the whole screen. Escape stays with the shell
   while that lasts (editors need it): the browser then exits on a held
   Escape, and the button or Ctrl+Shift+F exit at any time. */
function setTerminalFullscreen(on) {
  const full = on === undefined ? !termEl.drawer.classList.contains("fullscreen") : on;
  termEl.drawer.classList.toggle("fullscreen", full);
  termEl.fullBtn.setAttribute("aria-pressed", String(full));
  termEl.fullBtn.textContent = full ? "Exit full screen" : "Full screen";
  termEl.title.textContent = full ? "Vormir Console" : "Sandbox terminal";
  const chat = state.chats.find((c) => c.id === state.chatId);
  termEl.path.textContent = full && chat && chat.name ? `/lab · ${chat.name}` : "/lab";
  if (full && termEl.drawer.requestFullscreen && !document.fullscreenElement) {
    termEl.drawer.requestFullscreen().then(() => {
      if (navigator.keyboard && navigator.keyboard.lock) navigator.keyboard.lock(["Escape"]).catch(() => {});
    }).catch(() => { /* the window-sized console still works */ });
  } else if (!full && document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }
  requestAnimationFrame(() => {
    fitTerminal();
    if (termState.term) termState.term.focus();
  });
}

document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && termEl.drawer.classList.contains("fullscreen")) {
    setTerminalFullscreen(false);
  }
});

function setTermFont(delta) {
  if (!termState.term) return;
  const size = Math.max(TERM_FONT_MIN, Math.min(TERM_FONT_MAX, termState.term.options.fontSize + delta));
  termState.term.options.fontSize = size;
  try { localStorage.setItem(TERM_FONT_KEY, String(size)); } catch (e) { /* storage may be blocked */ }
  fitTerminal();
}

/* Upload: straight into the sandbox at /lab/uploads, not attached to the
   next message. */
async function uploadToSandbox(files) {
  const chatId = state.chatId;
  if (!chatId || !files.length) return;
  const fd = new FormData();
  for (const f of files) fd.append("file", f, f.name);
  termNote(`Uploading ${files.length === 1 ? files[0].name : files.length + " files"}…`, { sticky: true });
  try {
    const res = await fetch(`/api/chats/${chatId}/sandbox-uploads`, {
      method: "POST",
      body: fd,
      headers: { Accept: "application/json", "X-CSRF-Token": CSRF_TOKEN },
    });
    if (res.status === 401) { goToSignIn(); return; }
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error((body && body.error) || `Upload failed (${res.status})`);
    const where = body.paths.length === 1 ? body.paths[0] : `${body.paths.length} files in /lab/uploads`;
    termNote(`Uploaded: ${where}`);
    announce(`Uploaded ${where}`);
  } catch (err) {
    termNote(err.message === "Failed to fetch" ? "Upload failed: no connection" : err.message);
  }
  if (termState.term) termState.term.focus();
}

let resizeTimer = null;
function notifyTerminalResize() {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const chatId = termState.connectedChatId;
    if (!chatId || !termState.term) return;
    fetch("/api/terminal/resize", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ chat_id: chatId, cols: termState.term.cols, rows: termState.term.rows }),
    }).catch(() => {});
  }, 150);
}

async function connectTerminal(chatId) {
  const connectionEpoch = ++termState.inputEpoch;
  if (!chatId) { termStatus("Open a chat first", "disconnected"); return; }
  initTerminal();

  /* Ask for the shell first. The stream below only attaches to a shell
     that was asked for this way, so a link from another site cannot start
     one. */
  termStatus("Connecting…");
  try {
    const res = await fetch("/api/terminal/open", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ chat_id: chatId }),
    });
    if (res.status === 401) { goToSignIn(); return; }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (err) {
    if (connectionEpoch !== termState.inputEpoch) return;
    termStatus("Couldn't open the terminal", "disconnected");
    return;
  }

  if (connectionEpoch !== termState.inputEpoch || !termState.open) return;

  if (termState.eventSource) {
    termState.eventSource.close();
    termState.eventSource = null;
  }
  termState.connectedChatId = chatId;

  const es = new EventSource(`/api/terminal/stream?chat_id=${chatId}`);
  termState.eventSource = es;

  es.addEventListener("ready", () => {
    termStatus("Connected", "connected");
    if (termState.fitAddon) { termState.fitAddon.fit(); notifyTerminalResize(); }
    if (termState.open && termState.term) termState.term.focus();
  });

  es.addEventListener("output", (e) => {
    try {
      const payload = JSON.parse(e.data);
      if (payload.b64 && termState.term) {
        // Bytes, not a string: atob() yields one character per BYTE, and a
        // Uint8Array lets xterm decode UTF-8 itself, even split across
        // chunks.
        const bin = atob(payload.b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        termState.term.write(bytes);
      } else if (payload.closed) {
        if (payload.reason === "idle" && termState.term) {
          termState.term.write("\r\n[Closed after 30 minutes without input. Restart to open a new shell.]\r\n");
        }
        termStatus("Session closed", "disconnected");
      }
    } catch (err) {
      termStatus("Couldn't read terminal output", "disconnected");
    }
  });

  /* The server ends the stream on purpose: the terminal was closed, never
     opened, or over the limit. Close our side too, or EventSource would
     reconnect every few seconds forever. */
  es.addEventListener("closed", (e) => {
    es.close();
    if (termState.eventSource === es) termState.eventSource = null;
    let message = "";
    try { message = JSON.parse(e.data || "{}").message || ""; } catch (err) { /* a plain close */ }
    if (message && termState.term) termState.term.write(`\r\n[${message}]\r\n`);
    termStatus(message ? "Not available" : "Closed", "disconnected");
  });

  es.onerror = () => {
    if (es.readyState === EventSource.CLOSED) termStatus("Disconnected", "disconnected");
    else termStatus("Reconnecting…");
  };
}

function openTerminal() {
  termEl.drawer.hidden = false;
  termState.open = true;
  termEl.toggleBtn.setAttribute("aria-expanded", "true");
  closeDrawer({ restoreFocus: false });
  if (!state.chatId) { termStatus("Open a chat first", "disconnected"); return; }
  if (termState.connectedChatId !== state.chatId || !termState.eventSource) {
    connectTerminal(state.chatId);
  } else {
    if (termState.fitAddon) termState.fitAddon.fit();
    if (termState.term) termState.term.focus();
  }
}

function closeTerminal() {
  ++termState.inputEpoch;
  if (termEl.drawer.classList.contains("fullscreen")) setTerminalFullscreen(false);
  termEl.drawer.hidden = true;
  termState.open = false;
  termEl.toggleBtn.setAttribute("aria-expanded", "false");
  termEl.toggleBtn.focus();
}

termEl.toggleBtn.addEventListener("click", () => (termState.open ? closeTerminal() : openTerminal()));
termEl.closeBtn.addEventListener("click", closeTerminal);
termEl.fullBtn.addEventListener("click", () => setTerminalFullscreen());
termEl.fontDown.addEventListener("click", () => setTermFont(-1));
termEl.fontUp.addEventListener("click", () => setTermFont(1));
termEl.uploadBtn.addEventListener("click", () => {
  if (!state.chatId) { termNote("Open a chat first"); return; }
  termEl.fileInput.click();
});
termEl.fileInput.addEventListener("change", () => {
  const files = [...termEl.fileInput.files];
  termEl.fileInput.value = "";
  uploadToSandbox(files);
});
termEl.clearBtn.addEventListener("click", () => { if (termState.term) termState.term.clear(); });
termEl.restartBtn.addEventListener("click", async () => {
  const chatId = state.chatId;
  if (!chatId) return;
  await fetch("/api/terminal/close", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify({ chat_id: chatId }),
  }).catch(() => {});
  if (termState.term) termState.term.reset();
  connectTerminal(chatId);
});

/* ------------------------------------------------------------------ */
/* settings                                                            */
/* ------------------------------------------------------------------ */

const settingsEl = {
  name: document.getElementById("set-name"),
  tz: document.getElementById("set-tz"),
  provider: document.getElementById("set-provider"),
  providerRow: document.getElementById("set-provider-row"),
  model: document.getElementById("set-model"),
  memory: document.getElementById("set-memory"),
  tasks: document.getElementById("set-tasks"),
  status: document.getElementById("set-status"),
};

/* Fill the model dropdown for whichever backend is selected: the Gemini API
   list (with an Auto option that routes), or AGY's own models. Kept in a
   function so switching backend rebuilds it without reloading the dialog. */
function fillModelOptions(me) {
  const named = (m) => (window.vormirModelName ? window.vormirModelName(m) : m);
  const option = (label, value, selected, id) => {
    const o = new Option(label, value, false, selected);
    if (id) o.title = id;
    return o;
  };
  const help = document.getElementById("set-model-help");
  if (settingsEl.provider.value === "agy") {
    const models = me.agy_models || [];
    const def = me.agy_default_model || models[0];
    settingsEl.model.replaceChildren(
      ...models.map((m) => option(named(m), m, m === me.preferred_model, m)),
    );
    if (!models.includes(me.preferred_model) && def) settingsEl.model.value = def;
    help.textContent = "Helios models; reasoning effort is part of the model.";
  } else {
    settingsEl.model.replaceChildren(
      option(`Auto (${named(me.default_model)})`, "", false, me.default_model),
      ...(me.models || []).filter((m) => m !== me.default_model)
        .map((m) => option(named(m), m, m === me.preferred_model, m)),
    );
    if (!me.preferred_model) settingsEl.model.value = "";
    const lite = (me.models || []).filter((m) => /lite/.test(m)).map(named);
    help.textContent = lite.length
      ? `${lite.join(" and ")} answer${lite.length > 1 ? "" : "s"} fastest, with a larger daily allowance and some loss in quality.`
      : "The models these API keys can use.";
  }
}

// Switching backend rebuilds the model list for that backend in place.
settingsEl.provider.addEventListener("change", () => {
  if (state.me) fillModelOptions(state.me);
});

function settingsSay(text, kind = "") {
  settingsEl.status.textContent = text;
  settingsEl.status.className = "settings-status" + (kind ? " " + kind : "");
}

function zoneList(current) {
  let zones = [];
  try { zones = Intl.supportedValuesOf("timeZone"); } catch (e) { zones = []; }
  if (current && !zones.includes(current)) zones.unshift(current);
  if (!zones.length) zones = [current || "UTC"];
  return zones;
}

function listRow(text, sub, actionLabel, onAction) {
  const li = document.createElement("li");
  const body = document.createElement("div");
  body.className = "settings-row-text";
  const main = document.createElement("span");
  main.textContent = text;
  body.appendChild(main);
  if (sub) {
    const s = document.createElement("span");
    s.className = "settings-row-sub";
    s.textContent = sub;
    body.appendChild(s);
  }
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn-ghost btn-sm";
  b.textContent = actionLabel;
  b.addEventListener("click", () => onAction(li, b));
  li.append(body, b);
  return li;
}

function emptyRow(text) {
  const li = document.createElement("li");
  li.className = "settings-empty";
  li.textContent = text;
  return li;
}

async function loadMemory() {
  const notes = await api("/api/me/memory");
  settingsEl.memory.replaceChildren();
  if (!notes.length) { settingsEl.memory.appendChild(emptyRow("Nothing saved yet.")); return; }
  for (const n of notes) {
    settingsEl.memory.appendChild(listRow(n.note, null, "Forget", async (li, b) => {
      b.disabled = true;
      try {
        await api(`/api/me/memory/${n.id}`, { method: "DELETE" });
        li.remove();
        if (!settingsEl.memory.children.length) settingsEl.memory.appendChild(emptyRow("Nothing saved yet."));
        announce("Forgotten");
      } catch (err) { b.disabled = false; settingsSay("Couldn't forget that. " + err.message, "error"); }
    }));
  }
}

async function loadTasks() {
  const tasks = await api("/api/me/tasks");
  settingsEl.tasks.replaceChildren();
  if (!tasks.length) { settingsEl.tasks.appendChild(emptyRow("No scheduled tasks.")); return; }
  for (const t of tasks) {
    const when = `${t.next_run}` + (t.every_minutes ? `, every ${t.every_minutes} min` : ", once")
      + (t.status === "running" ? " (running now)" : "");
    settingsEl.tasks.appendChild(listRow(t.prompt, when, "Cancel", async (li, b) => {
      b.disabled = true;
      try {
        await api(`/api/me/tasks/${t.id}`, { method: "DELETE" });
        li.remove();
        if (!settingsEl.tasks.children.length) settingsEl.tasks.appendChild(emptyRow("No scheduled tasks."));
        announce("Task cancelled");
      } catch (err) { b.disabled = false; settingsSay("Couldn't cancel it. " + err.message, "error"); }
    }));
  }
}

async function openSettings() {
  closeDrawer({ restoreFocus: false });
  settingsSay("");
  el.settings.showModal();
  settingsEl.memory.replaceChildren(emptyRow("Loading…"));
  settingsEl.tasks.replaceChildren(emptyRow("Loading…"));
  // Started first: the account load below can wait on Google's model list,
  // and these sections need nothing from it.
  loadMemory().catch((err) => settingsEl.memory.replaceChildren(emptyRow("Couldn't load: " + err.message)));
  loadTasks().catch((err) => settingsEl.tasks.replaceChildren(emptyRow("Couldn't load: " + err.message)));
  loadSsh().catch((err) => { sshEl.state.textContent = "Couldn't load: " + err.message; });
  refreshAppSettings();
  loadOwnKey().catch(() => {});
  try {
    const me = await api("/api/me?models=1");
    state.me = me;
    settingsEl.name.value = me.name || "";
    settingsEl.tz.replaceChildren(...zoneList(me.timezone).map((z) => new Option(z, z, false, z === me.timezone)));
    // The backend picker only appears where Antigravity is available to this account.
    settingsEl.providerRow.hidden = !me.agy_available;
    settingsEl.provider.value = me.agy_available && me.preferred_provider === "agy" ? "agy" : "gemini";
    // Every model by its one-word name (static/model-names.js); the real id stays in each option's tooltip.
    fillModelOptions(me);
  } catch (err) {
    settingsSay("Couldn't load your settings. " + err.message, "error");
  }
}

/* SSH sign-in: the command to run, and a password the gateway accepts. */
const sshEl = {
  command: document.getElementById("set-ssh-command"),
  password: document.getElementById("set-ssh-password"),
  save: document.getElementById("set-ssh-save"),
  remove: document.getElementById("set-ssh-remove"),
  state: document.getElementById("set-ssh-state"),
};

function showSsh(info) {
  sshEl.command.textContent = info.command;
  sshEl.state.textContent = info.password_set
    ? "An SSH password is set."
    : "No SSH password yet: connecting shows a code to approve here instead.";
  sshEl.remove.hidden = !info.password_set;
}

async function loadSsh() {
  showSsh(await api("/api/me/ssh"));
}

async function setSshPassword() {
  const password = sshEl.password.value;
  if (password.length < 12) { settingsSay("Use at least 12 characters for the SSH password.", "error"); return; }
  sshEl.save.disabled = true;
  try {
    showSsh(await api("/api/me/ssh-password", { method: "POST", body: JSON.stringify({ password }) }));
    sshEl.password.value = "";
    settingsSay("SSH password set.", "ok");
  } catch (err) {
    settingsSay("Couldn't set it. " + err.message, "error");
  } finally {
    sshEl.save.disabled = false;
  }
}

sshEl.save.addEventListener("click", setSshPassword);
// Enter in this field sets the SSH password, not the form's Save.
sshEl.password.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); setSshPassword(); }
});
sshEl.remove.addEventListener("click", async () => {
  sshEl.remove.disabled = true;
  try {
    showSsh(await api("/api/me/ssh-password", { method: "DELETE" }));
    settingsSay("SSH password removed.", "ok");
  } catch (err) {
    settingsSay("Couldn't remove it. " + err.message, "error");
  } finally {
    sshEl.remove.disabled = false;
  }
});

document.getElementById("settings-form").addEventListener("submit", async (e) => {
  if (e.submitter && e.submitter.value === "close") return;   // the dialog closes itself
  e.preventDefault();
  const save = document.getElementById("set-save");
  save.disabled = true;
  settingsSay("Saving…");
  try {
    await api("/api/me/preferences", {
      method: "POST",
      body: JSON.stringify({
        display_name: settingsEl.name.value,
        timezone: settingsEl.tz.value,
        preferred_provider: settingsEl.providerRow.hidden ? "gemini" : settingsEl.provider.value,
        preferred_model: settingsEl.model.value,
      }),
    });
    settingsSay("Saved.", "ok");
    const shown = settingsEl.name.value.trim() || (state.me && state.me.email) || "";
    el.userBtn.querySelector(".user-name").textContent = shown;
  } catch (err) {
    settingsSay("Couldn't save. " + err.message, "error");
  } finally {
    save.disabled = false;
  }
});

/* ------------------------------------------------------------------ */
/* the account menu                                                    */
/* ------------------------------------------------------------------ */

el.userBtn.addEventListener("click", (e) => { e.stopPropagation(); showMenu(el.userMenu, el.userBtn); });
document.getElementById("menu-settings").addEventListener("click", () => { closeMenu(); openSettings(); });

/* ------------------------------------------------------------------ */
/* boot                                                                */
/* ------------------------------------------------------------------ */

/* Tell the server this browser's time zone, so "every day at 9" means 9
   here rather than 9 UTC. Quiet on failure: scheduling still works, with
   times read as UTC. */
async function syncTimezone() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const me = await api("/api/me");
    state.me = me;
    if (tz && me && !me.timezone) {
      await api("/api/me/preferences", { method: "POST", body: JSON.stringify({ timezone: tz }) });
    }
  } catch (err) { /* not worth interrupting anyone over */ }
}

/* Replies that start without this page: a scheduled task firing, or a
   message sent from another tab. Every 15 seconds, while the tab is in
   view, the chat list is refreshed (its "replying" dots), and a reply
   running in the open chat is joined live, just as on a reload. */
async function appendNewMessages(chatId) {
  const messages = await api(`/api/chats/${chatId}/messages`);
  if (state.chatId !== chatId || state.turn) return;
  refreshBuildRun().catch(() => {});
  let added = 0;
  for (const m of messages) {
    if (!el.messages.querySelector(`.msg[data-id="${m.id}"]`)) {
      appendMessage(m, { markdown: true });
      added += 1;
    }
  }
  if (added) {
    maybeScroll();
    announce(added === 1 ? "A new message arrived in this chat" : `${added} new messages arrived in this chat`);
  }
}

async function watchForReplies() {
  if (document.hidden || state.chatId === null) return;
  try {
    const chats = await api("/api/chats");
    const before = state.chats.find((c) => c.id === state.chatId);
    // Deleted on another device while open here.
    if (before && !chats.some((c) => c.id === state.chatId) && !(state.turn && state.turn.chatId === state.chatId)) {
      state.chats = chats;
      renderChatList();
      toast("That chat was deleted on another device.", { kind: "info" });
      await openFirstChat();
      return;
    }
    let changed = chats.length !== state.chats.length;
    for (const fresh of chats) {
      const known = state.chats.find((c) => c.id === fresh.id);
      if (!known || known.generating !== !!fresh.generating || known.name !== fresh.name
          || known.updated_at !== fresh.updated_at) changed = true;
    }
    if (changed) {
      state.chats = chats;
      renderChatList();
      updateTitle();
    }
    const open = chats.find((c) => c.id === state.chatId);
    if (open && open.generating && !state.turn) {
      const chatId = state.chatId;
      const { query_id } = await api(`/api/chats/${chatId}/active`);
      if (query_id && !state.turn && state.chatId === chatId) {
        runTurn(query_id, chatId, { rejoin: true });
      }
    } else if (open && before && open.updated_at !== before.updated_at && !state.turn) {
      // A reply that started and finished between two checks - a short
      // scheduled reminder takes seconds - is shown from the history.
      await appendNewMessages(state.chatId);
    }
  } catch (err) { /* the next check will try again */ }
}
/* Multi-device sync. The server keeps one change counter per user (see
   _bump_sync); while this tab is visible it asks for it every few seconds
   and refetches only when it moved - a message sent on the phone, a chat
   renamed on the laptop, a row added to an interface elsewhere. It checks
   once more two seconds later, for a change whose save was still landing. */
const sync = { v: null, busy: false };

async function syncInterfaces(chatId) {
  const live = [...WIDGETS.values()].filter((w) => w.kind === "interface" && w.wrap.isConnected && w.wid);
  if (!live.length) return;
  const msgs = await api(`/api/chats/${chatId}/messages`);
  if (state.chatId !== chatId) return;
  for (const saved of msgs.flatMap((m) => m.widgets || [])) {
    if (saved.format !== "spec") continue;
    const w = live.find((x) => x.wid === saved.wid);
    if (!w || !w.ready || w.loading) continue;
    const text = JSON.stringify(saved.state || {});
    // Our own save coming back, or already shown: nothing to do.
    if (text === w.savedState || text === w.syncedState) continue;
    w.syncedState = text;
    widgetPost(w, { __stellar: "ui-patch", ops: [{ op: "set", path: "", value: saved.state || {} }] });
  }
}

async function syncCheck() {
  if (document.hidden || sync.busy) return;
  sync.busy = true;
  try {
    const { v } = await api("/api/sync");
    const moved = sync.v !== null && v !== sync.v;
    sync.v = v;
    if (moved) {
      await watchForReplies();
      if (state.chatId !== null && !(state.turn && state.turn.chatId === state.chatId)) {
        await syncInterfaces(state.chatId).catch(() => {});
      }
      setTimeout(() => { watchForReplies(); }, 2000);
    }
  } catch (err) { /* the next check will try again */ }
  finally { sync.busy = false; }
}
setInterval(syncCheck, 3000);
// A safety net, in case the counter is ever unavailable.
setInterval(watchForReplies, 60000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) { syncCheck(); watchForReplies(); } });

/* ------------------------------------------------------------------ */
/* the installable app and notifications                               */
/* ------------------------------------------------------------------ */

/* The service worker shows notifications and nothing else (see /sw.js in
   app.py): no cache, so the app works exactly as without it. */
const appEnv = { worker: null, installPrompt: null };

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").then((reg) => { appEnv.worker = reg; refreshAppSettings(); })
    .catch(() => { /* notifications simply stay unavailable */ });
  navigator.serviceWorker.addEventListener("message", (e) => {
    const m = e.data || {};
    // A notification was clicked while Vormir was already open.
    if (m.type === "open") openChatFromUrl(m.url);
  });
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();          // offered from Settings instead of a banner
  appEnv.installPrompt = e;
  refreshAppSettings();
});
window.addEventListener("appinstalled", () => { appEnv.installPrompt = null; refreshAppSettings(); });

/* "/?chat=12" - where a notification points. */
function chatFromUrl(url) {
  try { return Number(new URL(url, location.origin).searchParams.get("chat")) || null; }
  catch (e) { return null; }
}

async function openChatFromUrl(url) {
  const id = chatFromUrl(url);
  if (!id) return;
  if (!state.chats.some((c) => c.id === id)) await loadChats();
  if (state.chats.some((c) => c.id === id)) await selectChat(id);
}

function b64urlBytes(text) {
  const pad = "=".repeat((4 - (text.length % 4)) % 4);
  const raw = atob((text + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function currentPushSubscription() {
  if (!appEnv.worker || !("PushManager" in window)) return null;
  return appEnv.worker.pushManager.getSubscription();
}

async function enableNotifications() {
  if (!appEnv.worker || !("PushManager" in window) || !("Notification" in window)) {
    throw new Error(/iPhone|iPad/.test(navigator.userAgent)
      ? "On iPhone, add Vormir to your Home Screen first (Share → Add to Home Screen), then open it from there."
      : "This browser can't receive notifications.");
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Notifications are blocked for this site in your browser's settings.");
  const { publicKey } = await api("/api/push/key");
  let sub = await currentPushSubscription();
  if (!sub) {
    sub = await appEnv.worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlBytes(publicKey) });
  }
  await api("/api/push/subscribe", { method: "POST", body: JSON.stringify(sub.toJSON()) });
}

async function disableNotifications() {
  const sub = await currentPushSubscription();
  if (!sub) return;
  await api("/api/push/unsubscribe", { method: "POST", body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {});
  await sub.unsubscribe();
}

/* Settings: "App and notifications", built here rather than in the
   template so the section lives with the code that runs it. */
const appSettings = (() => {
  const anchor = document.getElementById("set-memory");
  if (!anchor) return null;
  const heading = anchor.previousElementSibling;
  const section = document.createElement("section");
  section.className = "app-settings";
  section.innerHTML = `
    <h3 class="settings-heading">App and notifications</h3>
    <p class="field-help" id="set-app-state"></p>
    <div class="app-settings-row">
      <button type="button" class="btn-secondary" id="set-push-toggle"></button>
      <button type="button" class="btn-ghost btn-sm" id="set-push-test" hidden>Send a test</button>
      <button type="button" class="btn-secondary" id="set-install" hidden>Install Vormir</button>
    </div>`;
  heading.parentNode.insertBefore(section, heading);
  return {
    state: section.querySelector("#set-app-state"),
    toggle: section.querySelector("#set-push-toggle"),
    test: section.querySelector("#set-push-test"),
    install: section.querySelector("#set-install"),
  };
})();

/* Settings: the user's own Gemini key. Saved only after Google accepts
   it, stored encrypted, never sent back - only its last four characters. */
const ownKey = (() => {
  const anchor = document.querySelector(".app-settings");
  if (!anchor) return null;
  const section = document.createElement("section");
  section.className = "own-key-settings";
  section.innerHTML = `
    <h3 class="settings-heading">Your own Gemini key</h3>
    <p class="field-help">Add a free key from Google AI Studio (aistudio.google.com/apikey) and Vormir
      uses it first for your messages, so the shared daily limit no longer applies to you.
      It is stored encrypted and never shown again.</p>
    <p class="field-help" id="set-key-state"></p>
    <div class="app-settings-row">
      <label for="set-key-input" class="sr-only">Gemini API key</label>
      <input id="set-key-input" class="field" type="password" autocomplete="off" spellcheck="false"
             placeholder="Paste your Gemini API key">
      <button type="button" class="btn-secondary" id="set-key-save">Save key</button>
      <button type="button" class="btn-ghost btn-sm" id="set-key-remove" hidden>Remove</button>
    </div>`;
  anchor.after(section);
  return {
    state: section.querySelector("#set-key-state"),
    input: section.querySelector("#set-key-input"),
    save: section.querySelector("#set-key-save"),
    remove: section.querySelector("#set-key-remove"),
  };
})();

function showOwnKey(info) {
  if (!ownKey) return;
  ownKey.state.textContent = info.set
    ? `Your key ending in …${info.hint} is in use for your messages.`
    : "No key of your own yet: you share the server's daily limit.";
  ownKey.remove.hidden = !info.set;
}

async function loadOwnKey() {
  if (ownKey) showOwnKey(await api("/api/me/gemini-key"));
}

if (ownKey) {
  ownKey.save.addEventListener("click", async () => {
    const key = ownKey.input.value.trim();
    if (!key) { settingsSay("Paste the key first.", "error"); return; }
    ownKey.save.disabled = true;
    settingsSay("Checking the key with Google…");
    try {
      showOwnKey(await api("/api/me/gemini-key", { method: "POST", body: JSON.stringify({ key }) }));
      ownKey.input.value = "";
      settingsSay("Key saved. Your messages now use it first.", "ok");
    } catch (err) {
      settingsSay(err.message, "error");
    } finally {
      ownKey.save.disabled = false;
    }
  });
  ownKey.remove.addEventListener("click", async () => {
    try { showOwnKey(await api("/api/me/gemini-key", { method: "DELETE" })); settingsSay("Your key was removed.", "ok"); }
    catch (err) { settingsSay("Couldn't remove it. " + err.message, "error"); }
  });
}

async function refreshAppSettings() {
  if (!appSettings) return;
  const supported = !!(appEnv.worker && "PushManager" in window && "Notification" in window);
  const sub = supported ? await currentPushSubscription().catch(() => null) : null;
  const blocked = "Notification" in window && Notification.permission === "denied";
  appSettings.toggle.textContent = sub ? "Turn off notifications" : "Turn on notifications";
  appSettings.toggle.disabled = blocked && !sub;
  appSettings.test.hidden = !sub;
  appSettings.install.hidden = !appEnv.installPrompt;
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  appSettings.state.textContent = blocked && !sub
    ? "Notifications are blocked for this site; allow them in your browser's site settings."
    : sub ? "Vormir notifies this device when a reply is ready or it is waiting for you - unless you are already looking at it."
      : "Get a notification when a reply is ready, a scheduled task has run, or Vormir is waiting for your answer."
        + (standalone ? "" : " You can also install Vormir as an app.");
}

if (appSettings) {
  appSettings.toggle.addEventListener("click", async () => {
    appSettings.toggle.disabled = true;
    try {
      if (await currentPushSubscription()) { await disableNotifications(); settingsSay("Notifications are off on this device.", "ok"); }
      else { await enableNotifications(); settingsSay("Notifications are on for this device.", "ok"); }
    } catch (err) {
      settingsSay(err.message, "error");
    } finally {
      appSettings.toggle.disabled = false;
      refreshAppSettings();
    }
  });
  appSettings.test.addEventListener("click", async () => {
    try { await api("/api/push/test", { method: "POST" }); settingsSay("Sent - switch to another app to see it.", "ok"); }
    catch (err) { settingsSay("Couldn't send it. " + err.message, "error"); }
  });
  appSettings.install.addEventListener("click", async () => {
    const prompt = appEnv.installPrompt;
    if (!prompt) return;
    appEnv.installPrompt = null;
    prompt.prompt();
    await prompt.userChoice.catch(() => null);
    refreshAppSettings();
  });
}

(async function init() {
  syncTimezone();
  try {
    await loadChats();
  } catch (err) {
    el.messages.replaceChildren();
    appendError("Couldn't load your chats. " + err.message, { retry: () => location.reload() });
    return;
  }
  // Opened from a notification ("/?chat=12"): that chat, then a clean URL.
  const linked = chatFromUrl(location.href);
  if (location.search) history.replaceState(null, "", "/");
  if (linked && state.chats.some((c) => c.id === linked)) { await selectChat(linked); return; }
  let remembered = null;
  try { remembered = Number(localStorage.getItem("stellar:lastChat")); } catch (e) { /* private mode */ }
  if (remembered && state.chats.some((c) => c.id === remembered)) await selectChat(remembered);
  else await openFirstChat();
})();
