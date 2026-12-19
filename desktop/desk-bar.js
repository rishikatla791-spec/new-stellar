/* The stone and the bar: how Desktop shows itself over every app while it is on.

   At the top middle of the screen there is only the stone (stone.html), turning, for what
   Helios is doing. Pointing at it opens the bar under it (bar.html): a box to ask Helios
   anything, Stop or Resume, and close. The bar goes again when the pointer leaves, unless
   the user is writing in it. Pressing the stone opens the bar ready to type.
   They are two windows, each the size of what it shows, so neither blocks the apps around it.

   Both are hidden while Vormir's own window is in front, which has its own message box.
   Sending gives the focus back to the app the user was in, so Helios types there. Both are
   kept out of screen captures, and clicks go through them where Helios clicks. */
"use strict";

const path = require("node:path");
const { BrowserWindow, screen, ipcMain } = require("electron");
const { FILES, LABELS } = require("./desk-stone");

const STONE = Object.freeze({ width: 84, height: 84 });
const BAR = Object.freeze({ width: 620, height: 64 });
const TOP = 2;                       // from the top of the screen to the stone
const DWELL_MS = 110;                // a pointer only passing over the stone opens nothing
const WATCH_MS = 120;
const LINGER_MS = 450;               // how long the bar stays once the pointer has left
const SHUT_MS = 180;                 // the bar folding away (bar.css)
const NEAR = 6;                      // this close to the stone or the bar still counts as on it
const CLEAR_MS = 1500;               // how long clicks go through after Helios clicks under them
const GOODBYE_MS = 1400;             // the red stone, before it goes (stone.js)
const MAX_ASK = 8000;

const within = (p, b, by = 0) => p.x >= b.x - by && p.y >= b.y - by && p.x < b.x + b.width + by && p.y < b.y + b.height + by;

class DeskBar {
  constructor({ protect, onAsk, onHalt, onResume, onClose, onOpenApp, onLeave }) {
    this.protect = protect;
    this.onLeave = onLeave;
    this.stone = null;
    this.bar = null;
    this.loaded = new Set();           // the windows whose page is ready
    this.last = null;
    this.covered = false;              // Vormir's own window is in front
    this.open = false;
    this.writing = false;              // the cursor is in the bar's box
    this.heliosAt = null;              // where Helios last clicked over the stone: not the user pointing at it
    this.dwell = this.watch = this.shutting = this.clearTimer = this.goodbye = null;
    this.leftAt = 0;

    const on = (channel, from, fn) => ipcMain.on(channel, (e, ...args) => {
      const win = this[from];
      if (this._alive(win) && e.sender === win.webContents) fn(...args);
    });
    on("bar:hover", "stone", (over) => this._hover(over === true));
    on("bar:press", "stone", () => this._press());
    on("bar:ask", "bar", (text) => {
      const t = typeof text === "string" ? text.trim().slice(0, MAX_ASK) : "";
      if (t) onAsk(t);
    });
    on("bar:halt", "bar", () => onHalt());
    on("bar:resume", "bar", () => onResume());
    on("bar:close", "bar", () => onClose());
    on("bar:open-app", "bar", () => onOpenApp());
    on("bar:leave", "bar", () => this._leave());
    on("bar:writing", "bar", (yes) => { this.writing = yes === true; });
    screen.on("display-metrics-changed", () => this._place());
    screen.on("display-removed", () => this._place());
  }

  _alive(win) { return !!win && !win.isDestroyed(); }
  windows() { return [this.stone, this.bar].filter((w) => this._alive(w)); }
  isFocused() { return this.windows().some((w) => w.isFocused()); }

  _place(on) {
    if (!this._alive(this.stone) || !this._alive(this.bar)) return;
    const wa = (on || screen.getDisplayMatching(this.stone.getBounds())).workArea;
    const middle = (width) => Math.round(wa.x + (wa.width - width) / 2);
    const width = Math.min(BAR.width, wa.width), y = wa.y + TOP;
    this.stone.setBounds({ x: middle(STONE.width), y, ...STONE });
    this.bar.setBounds({ x: middle(width), y: y + STONE.height, width, height: BAR.height });
  }

  _make(page, size, extra) {
    const win = new BrowserWindow({
      ...size, show: false, frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false,
      fullscreenable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, backgroundColor: "#00000000",
      type: "toolbar",                 // a tool window: on every virtual desktop, and not in Alt+Tab
      ...extra,
      webPreferences: { preload: path.join(__dirname, "bar-preload.js"), sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    win.setAlwaysOnTop(true, "screen-saver");
    win.setContentProtection(this.protect);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.webContents.once("did-finish-load", () => { this.loaded.add(win); this._sync(); });
    win.on("closed", () => this.loaded.delete(win));
    win.loadFile(path.join(__dirname, page));
    return win;
  }

  show() {
    clearTimeout(this.goodbye);
    if (this._alive(this.stone) && this._alive(this.bar)) { this._sync(); return; }
    this.destroy();
    // Pressing the stone must not take the focus from the app in use before the bar is there.
    this.stone = this._make("stone.html", STONE, { focusable: false, title: "Vormir stone" });
    this.bar = this._make("bar.html", BAR, { title: "Vormir bar" });
    this._place(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()));
  }

  // Put the windows in step with what is known: shown or hidden, and the latest state.
  _sync() {
    for (const win of this.windows()) if (this.loaded.has(win) && this.last) win.webContents.send("bar:state", this.last);
    if (!this._alive(this.stone) || !this.loaded.has(this.stone)) return;
    if (this.covered) { this._shut(true); this.stone.hide(); }
    else if (!this.stone.isVisible()) this._raise(this.stone);
  }
  _raise(win) { win.showInactive(); win.setAlwaysOnTop(true, "screen-saver"); }

  /* --- the bar under the stone ------------------------------------------------- */
  _hover(over) {
    clearTimeout(this.dwell);
    if (!over) return;
    this.dwell = setTimeout(() => {
      if (!this._alive(this.stone) || !this.stone.isVisible()) return;
      const p = screen.getCursorScreenPoint(), h = this.heliosAt;
      if (h && Math.abs(p.x - h.x) < 4 && Math.abs(p.y - h.y) < 4) return;
      if (within(p, this.stone.getBounds())) this._open();
    }, DWELL_MS);
  }
  _press() {
    clearTimeout(this.dwell);
    if (!this._open()) return;
    this.bar.focus();
    this.bar.webContents.send("bar:focus");
  }
  _open() {
    if (this.covered || !this._alive(this.bar) || !this.loaded.has(this.bar) || (this.last && this.last.bye)) return false;
    clearTimeout(this.shutting);
    if (this.open) return true;
    this.open = true;
    this.leftAt = 0;
    if (!this.bar.isVisible()) this._raise(this.bar);
    this.bar.webContents.send("bar:open", true);
    clearInterval(this.watch);
    this.watch = setInterval(() => this._watch(), WATCH_MS);
    return true;
  }
  // Open while the pointer is on the stone or the bar, or the user is writing.
  _watch() {
    if (!this._alive(this.stone) || !this._alive(this.bar)) { clearInterval(this.watch); this.open = false; return; }
    const p = screen.getCursorScreenPoint();
    const here = (this.writing && this.bar.isFocused()) || [this.stone, this.bar].some((w) => within(p, w.getBounds(), NEAR));
    if (here) { this.leftAt = 0; return; }
    if (!this.leftAt) this.leftAt = Date.now();
    else if (Date.now() - this.leftAt >= LINGER_MS) this._leave();
  }
  // Give the focus back first: a window that hides while it has it leaves Windows to pick the next one.
  _leave() {
    clearInterval(this.watch);
    if (!this._alive(this.bar) || !this.bar.isFocused()) { this._shut(); return; }
    Promise.resolve(this.onLeave()).catch(() => {}).then(() => this._shut());
  }
  _shut(atOnce = false) {
    clearTimeout(this.dwell);
    clearInterval(this.watch);
    if (!this._alive(this.bar)) { this.open = false; return; }
    if (this.open) this.bar.webContents.send("bar:open", false);
    this.open = false;
    clearTimeout(this.shutting);
    const hide = () => { if (this._alive(this.bar) && !this.open) this.bar.hide(); };
    if (atOnce) hide();
    else this.shutting = setTimeout(hide, SHUT_MS);
  }

  /** The red stone for a moment, then gone. */
  hide() {
    if (!this._alive(this.stone)) return;
    this.state({ state: "terminated", line: "Desktop is off", bye: true });
    this._shut();
    clearTimeout(this.goodbye);
    this.goodbye = setTimeout(() => this.destroy(), GOODBYE_MS);
  }
  destroy() {
    for (const timer of [this.goodbye, this.dwell, this.shutting, this.clearTimer]) clearTimeout(timer);
    clearInterval(this.watch);
    this.open = false;
    for (const win of this.windows()) win.destroy();
    this.stone = this.bar = null;
  }

  /** Vormir's own window came to the front (true), or left it. */
  setCovered(on) {
    this.covered = on === true;
    this._sync();
  }

  state(s) {
    if (s.state === "off") return;     // hide() says goodbye itself
    this.last = {
      state: s.state, stone: FILES[s.state], label: LABELS[s.state], acting: s.acting || "",
      line: s.paused ? `Paused: ${s.paused}` : s.line || "",
      busy: s.state === "thinking" || s.state === "acting", shortcut: s.shortcut || "", bye: s.bye === true,
    };
    this._sync();
  }

  /** Helios is about to click at this point (in DIPs): if the stone or the bar is over it, let the click through. */
  clearPath(x, y) {
    const over = this.windows().filter((w) => w.isVisible() && within({ x, y }, w.getBounds()));
    if (!over.length) return;
    this.heliosAt = { x, y };
    for (const win of over) { win.setIgnoreMouseEvents(true); win.setOpacity(0.35); }
    clearTimeout(this.clearTimer);
    this.clearTimer = setTimeout(() => {
      for (const win of this.windows()) { win.setIgnoreMouseEvents(false); win.setOpacity(1); }
    }, CLEAR_MS);
  }
}

module.exports = { DeskBar };
