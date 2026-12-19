/* What Helios may do on this PC, decided before every Desktop action.

   Per app (by its .exe), the user picks one of:
     full    Helios may see it and use it (the default)
     view    Helios may see it, but not click or type in it
     hidden  Helios may not see it: blacked out in screenshots, left out of window
             lists, never read, never used
   Vormir's own windows are always view only: Helios must never approve its own
   requests or type into its own chat.

   Approvals: in "risky" mode (the default) Helios asks before actions that may
   send, delete, buy or close; in "every" mode it asks before each action; in
   "never" mode it never asks (the app rules, Stop and the mouse pause still hold).
   The title bar's Desktop button starts with full access (withFullAccess): "never",
   with every app usable except the hidden ones.
   Pure functions only: easy to test, nothing here touches the screen. */
"use strict";

const LEVELS = Object.freeze(["full", "view", "hidden"]);
const MODES = Object.freeze(["risky", "every", "never"]);
const MAX_APPS = 300;
const APP_RE = /^[\w .()+&-]{1,80}\.exe$/i;

// Password managers start hidden, and shells and system tools view only (typing into
// them runs commands). The user can change any of these; what they set is kept.
const DEFAULT_APPS = Object.freeze({
  "keepass.exe": "hidden", "keepassxc.exe": "hidden", "1password.exe": "hidden",
  "bitwarden.exe": "hidden", "dashlane.exe": "hidden", "lastpass.exe": "hidden", "enpass.exe": "hidden",
  "cmd.exe": "view", "powershell.exe": "view", "pwsh.exe": "view", "windowsterminal.exe": "view", "wt.exe": "view",
  "conhost.exe": "view", "openconsole.exe": "view", "regedit.exe": "view", "mmc.exe": "view", "taskmgr.exe": "view",
  "wsl.exe": "view", "bash.exe": "view", "mintty.exe": "view",
});
const DEFAULT_RULES = Object.freeze({ mode: "risky", apps: DEFAULT_APPS });

/** A clean copy of stored rules: unknown modes, apps and levels are dropped. */
function cleanRules(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const mode = MODES.includes(src.mode) ? src.mode : DEFAULT_RULES.mode;
  const given = src.apps && typeof src.apps === "object" && !Array.isArray(src.apps) ? src.apps : {};
  const apps = {};
  // Defaults first, so rules saved before a default was added still get it; the user's own choices win.
  for (const [name, level] of Object.entries({ ...DEFAULT_APPS, ...given }).slice(0, MAX_APPS)) {
    const app = String(name).toLowerCase();
    if (APP_RE.test(app) && LEVELS.includes(level)) apps[app] = level;
  }
  return Object.freeze({ mode, apps: Object.freeze(apps) });
}

/** New rules with one app's level changed. */
function withAppLevel(rules, app, level) {
  const name = String(app || "").toLowerCase();
  if (!APP_RE.test(name)) throw new Error("That isn't an app name.");
  if (!LEVELS.includes(level)) throw new Error("The level is full, view or hidden.");
  return cleanRules({ mode: rules.mode, apps: { ...rules.apps, [name]: level } });
}

/** New rules with the approval mode changed. */
function withMode(rules, mode) {
  if (!MODES.includes(mode)) throw new Error("The approval mode is risky, every or never.");
  return cleanRules({ mode, apps: rules.apps });
}

/** Full access, as the Desktop button gives: never asks, and every app may be used,
    terminals included. Only apps that are hidden (password managers) stay hidden. */
function withFullAccess(rules) {
  const apps = Object.fromEntries(Object.entries(rules.apps).map(([app, level]) => [app, level === "hidden" ? "hidden" : "full"]));
  return cleanRules({ mode: "never", apps });
}

/** "full", "view", "hidden", or "self" for Vormir's own windows. self holds Vormir's
    process ids and its program's name (so a second copy of Vormir counts too). */
function levelFor(rules, win, self) {
  if (!win || !win.app) return "full";
  if (self && (self.has(Number(win.pid)) || self.has(String(win.app).toLowerCase()))) return "self";
  return rules.apps[String(win.app).toLowerCase()] || "full";
}

const canSee = (level) => level !== "hidden";
const canUse = (level) => level === "full";

function hiddenApps(rules) {
  return Object.entries(rules.apps).filter(([, level]) => level === "hidden").map(([app]) => app);
}

// Words on a button that usually mean "this can't be taken back", or answer a question
// that may (a "Delete this file?" dialog's Yes).
const RISKY_LABEL = /\b(send|delete|remove|erase|discard|uninstall|format|pay|purchase|buy|checkout|check out|place order|order now|transfer|submit|post|publish|tweet|reply all|share|sign out|log out|logout|sign in|log in|empty|reset|wipe|confirm|accept|approve|install|overwrite|replace|yes|ok|okay|run|allow|grant|continue|proceed|agree|save|apply|unsubscribe|deny|block|end task|restart|shut down|sleep)\b/i;
// Shortcuts that close, delete, send or run (compared after normaliseKeys sorts the modifiers).
const RISKY_KEYS = new Set(["alt+f4", "ctrl+f4", "shift+delete", "ctrl+shift+delete", "delete", "ctrl+delete", "enter", "ctrl+enter",
  "ctrl+shift+enter", "alt+enter", "shift+enter", "ctrl+w", "ctrl+shift+w", "ctrl+q", "ctrl+shift+q", "ctrl+shift+esc", "ctrl+alt+delete"]);
const MODIFIERS = ["ctrl", "alt", "shift", "win"];

/** "Shift + Control + Delete" -> "ctrl+shift+delete": aliases resolved, modifiers in one order. */
function normaliseKeys(keys) {
  const alias = { control: "ctrl", windows: "win", cmd: "win", meta: "win", super: "win", escape: "esc", del: "delete", return: "enter", option: "alt" };
  const parts = String(keys || "").toLowerCase().replace(/\s+/g, "").split("+").filter(Boolean).map((k) => alias[k] || k);
  const mods = MODIFIERS.filter((m) => parts.includes(m));
  const rest = parts.filter((k) => !MODIFIERS.includes(k));
  return [...mods, ...rest].join("+");
}

/** Why this step needs the user's OK, or null when it doesn't. */
function approvalReason(rules, step) {
  if (!step || step.kind === "read" || rules.mode === "never") return null;
  if (rules.mode === "every") return "You asked to approve every step.";
  if (step.risk) return step.risk;                    // the tool knows why (desk-quick.js)
  const label = String(step.label || "").trim();
  const pointing = step.kind === "click" || step.kind === "drag" || (step.kind === "act" && step.action !== "focus" && step.action !== "scroll_into_view" && step.action !== "set_value");
  if (pointing && RISKY_LABEL.test(label)) return "This may send, delete, buy or change something that can't be undone.";
  if ((step.kind === "click" || step.kind === "drag") && !label) return "Helios can't tell what this is from its name, so it can't judge whether it's safe.";
  const text = String(step.text || "");
  if ((step.kind === "type" || (step.kind === "act" && step.action === "set_value")) && (step.newline || /[\r\n]/.test(text))) {
    return "Typing a new line presses Enter, which can send or run something.";
  }
  if (step.kind === "key") {
    const combo = normaliseKeys(step.keys);
    if (RISKY_KEYS.has(combo)) return "This key can send, delete, run or close something.";
    if (combo.split("+").includes("win")) return "Windows-key shortcuts can open or run things outside this app.";
  }
  if (step.kind === "launch") return "Opening an app starts a program on this PC.";
  if (step.kind === "window" && step.action === "close") return "Closing a window can lose unsaved work.";
  return null;
}

const quote = (s) => `\u201c${String(s).slice(0, 60)}\u201d`;
const VERBS = {
  click: "Click", double: "Double-click", right: "Right-click", drag: "Drag", scroll: "Scroll", type: "Type",
  key: "Press", act: "Use", window: "Arrange", launch: "Open", clipboard: "Copy to clipboard", read: "Read", screenshot: "Look at",
};

/** A short line for the log, the overlay and the approval card: "Click “Save” in Notepad". */
function describe(step) {
  if (step.line) return step.line;
  const app = step.appName ? ` in ${step.appName}` : "";
  switch (step.kind) {
    case "click": {
      const verb = step.count === 2 ? VERBS.double : step.button === "right" ? VERBS.right : VERBS.click;
      return `${verb} ${step.label ? quote(step.label) : "the screen"}${app}`;
    }
    case "act": {
      const verbs = { click: "Click", double_click: "Double-click", right_click: "Right-click", focus: "Focus", set_value: "Fill in",
        toggle: "Toggle", expand: "Open", collapse: "Close", select: "Select", scroll_into_view: "Scroll to" };
      return `${verbs[step.action] || "Use"} ${step.label ? quote(step.label) : "an element"}${app}`;
    }
    case "type": return `Type ${quote(step.text || "")}${app}`;
    case "key": return `Press ${String(step.keys || "").split("+").map((k) => k.trim()).filter(Boolean).map((k) => k[0].toUpperCase() + k.slice(1)).join(" + ")}${app}`;
    case "drag": return `Drag on the screen${app}`;
    case "scroll": return `Scroll ${step.direction || "down"}${app}`;
    case "window": {
      const verbs = { focus: "Switch to", minimize: "Minimise", maximize: "Maximise", restore: "Restore", close: "Close", move: "Move" };
      return `${verbs[step.action] || "Arrange"} ${step.label ? quote(step.label) : "a window"}`;
    }
    case "launch": return `Open ${step.label || "an app"}`;
    case "clipboard": return step.action === "write" ? "Copy text to the clipboard" : "Read the clipboard";
    case "read": return `Read ${step.appName || "the window"}`;
    case "screenshot": return "Look at the screen";
    case "paint": return "Draw in Paint";
    default: return VERBS[step.kind] || "Act";
  }
}

/** Screenshot pixels (what Helios saw) to screen pixels. */
function toScreen(shot, x, y) {
  if (!shot) throw new Error("Take a desktop_screenshot first: click positions are in its pixels.");
  const nx = Number(x), ny = Number(y);
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) throw new Error("x and y must be numbers.");
  if (nx < 0 || ny < 0 || nx > shot.width || ny > shot.height) {
    throw new Error(`That point is outside the last screenshot (${shot.width}\u00d7${shot.height}).`);
  }
  return { x: Math.round(shot.origin[0] + nx / shot.scale), y: Math.round(shot.origin[1] + ny / shot.scale) };
}

/** Did the user move the mouse away from where Helios left it, while Helios was working? */
function userTookOver(last, now, at, { distance = 40, within = 20000 } = {}) {
  if (!last || !now) return false;
  if (at - last.t > within) return false;
  return Math.hypot(now.x - last.x, now.y - last.y) > distance;
}

module.exports = {
  LEVELS, MODES, DEFAULT_RULES, cleanRules, withAppLevel, withMode, withFullAccess, levelFor, canSee, canUse, hiddenApps,
  approvalReason, describe, normaliseKeys, toScreen, userTookOver,
};
