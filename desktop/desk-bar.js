/* The stone and the bar: how Desktop shows itself over every app while it is on.

   At the top middle of the screen floats the stone of what Helios is doing. Pressed, it
   lands and opens into the bar (bar.html): a box to ask Helios anything, Stop or Resume,
   and close. It goes back to a stone when the pointer leaves, unless the user is writing,
   or when the stone is pressed again.

   Both live in one clear window, so one becomes the other without a seam. Only the stone,
   or the open bar, takes the mouse: everywhere else clicks go to the app below.

   It is hidden while Vormir's own window is in front, which has its own message box.
   Sending gives the focus back to the app the user was in, so Helios types there. It is
   kept out of screen captures, and clicks go through it where Helios clicks. */
"use strict";

const path = require("node:path");
const { BrowserWindow, screen, ipcMain } = require("electron");
const { FILES, LABELS } = require("./desk-stone");

const SIZE = Object.freeze({ width: 620, height: 112 });
// Where things are in the window: the same numbers as in bar-stage.js.
const FLOAT_Y = 34, REACH = 24;      // the floating stone's middle, and how far from it counts as on it
const EDGE = 14, BAR_Y = 42, BAR_H = 48;
const NEAR_MS = 40, FAR_MS = 150;    // how often the pointer is looked at: close by, and elsewhere
const CLOSE_BY = 160;
const LINGER_MS = 450;               // how long the bar stays once the pointer has left
const MARGIN = 10;                   // this close to the bar still counts as on it
const CLEAR_MS = 1500;               // how long clicks go through after Helios clicks under it
const GOODBYE_MS = 2400;             // the red stone, before it goes (bar-stage.js)
const MAX_ASK = 8000;

/** Is this point of the window on the stone, or on the open bar? */
function touches(p, open, width, margin = 0) {
  if (!open) return Math.hypot(p.x - width / 2, p.y - FLOAT_Y) <= REACH;
  return p.x >= EDGE - margin && p.x < width - EDGE + margin && p.y >= BAR_Y - margin && p.y < BAR_Y + BAR_H + margin;
}

class DeskBar {
  constructor({ protect, onAsk, onHalt, onResume, onClose, onOpenApp, onLeave, onWriting = () => {} }) {
    this.protect = protect;
    this.onLeave = onLeave;
    this.win = null;
    this.ready = false;                // its page has loaded
    this.last = null;
    this.covered = false;              // Vormir's own window is in front
    this.open = false;
    this.writing = false;              // the cursor is in the bar's box
    this.clearing = false;             // Helios is clicking here
    this.near = false;
    this.catching = null;              // the window takes the mouse (null: not set yet)
    this.leftAt = 0;
    this.watch = this.clearTimer = this.goodbye = null;

    const on = (channel, fn) => ipcMain.on(channel, (e, ...args) => {
      if (this._alive() && e.sender === this.win.webContents) fn(...args);
    });
    on("bar:press", () => (this.open ? this._leave() : this._open()));
    on("bar:ask", (text) => {
      const t = typeof text === "string" ? text.trim().slice(0, MAX_ASK) : "";
      if (t) onAsk(t);
    });
    on("bar:halt", () => onHalt());
    on("bar:resume", () => onResume());
    on("bar:close", () => onClose());
    on("bar:open-app", () => onOpenApp());
    on("bar:leave", () => this._leave());
    on("bar:writing", (yes) => { this.writing = yes === true; if (this.writing) onWriting(); });
    screen.on("display-metrics-changed", () => this._place());
    screen.on("display-removed", () => this._place());
  }

  _alive() { return !!this.win && !this.win.isDestroyed(); }
  windows() { return this._alive() ? [this.win] : []; }
  isFocused() { return this._alive() && this.win.isFocused(); }

  _place(on) {
    if (!this._alive()) return;
    const wa = (on || screen.getDisplayMatching(this.win.getBounds())).workArea;
    const width = Math.min(SIZE.width, wa.width);
    this.win.setBounds({ x: Math.round(wa.x + (wa.width - width) / 2), y: wa.y, width, height: SIZE.height });
  }

  show() {
    clearTimeout(this.goodbye);
    if (this._alive()) { this._sync(); return; }
    const win = this.win = new BrowserWindow({
      ...SIZE, title: "Vormir stone", show: false, frame: false, transparent: true, resizable: false, movable: false, minimizable: false,
      maximizable: false, fullscreenable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, backgroundColor: "#00000000",
      type: "toolbar",                 // a tool window: on every virtual desktop, and not in Alt+Tab
      webPreferences: { preload: path.join(__dirname, "bar-preload.js"), sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    this.ready = false;
    this.catching = null;
    win.setAlwaysOnTop(true, "screen-saver");
    win.setContentProtection(this.protect);
    this._catch(false);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.webContents.once("did-finish-load", () => { if (this.win === win) { this.ready = true; this._sync(); } });
    win.loadFile(path.join(__dirname, "bar.html"));
    this._place(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()));
  }

  // Put the window in step with what is known: shown or hidden, and the latest state.
  _sync() {
    if (!this._alive() || !this.ready) return;
    if (this.last) this.win.webContents.send("bar:state", this.last);
    if (this.covered) {
      this._fold();
      this.win.webContents.send("bar:shown", false);
      this.win.hide();
      clearTimeout(this.watch);
    } else if (!this.win.isVisible()) {
      this.win.webContents.send("bar:shown", true);
      this.win.showInactive();
      this.win.setAlwaysOnTop(true, "screen-saver");
      this._look();
    }
  }

  /* --- the pointer -------------------------------------------------------------- */
  _catch(on) {
    if (this.catching === on || !this._alive()) return;
    this.catching = on;
    this.win.setIgnoreMouseEvents(!on);
  }
  _look() {
    clearTimeout(this.watch);
    if (!this._alive() || !this.win.isVisible()) return;
    const b = this.win.getBounds(), c = screen.getCursorScreenPoint(), p = { x: c.x - b.x, y: c.y - b.y };
    const over = touches(p, this.open, b.width);
    this._catch(over && !this.clearing);
    const near = over && !this.clearing;
    if (near !== this.near) { this.near = near; this.win.webContents.send("bar:near", near); }
    if (this.open) this._linger(p, b.width);
    const far = p.x < -CLOSE_BY || p.y > b.height + CLOSE_BY || p.x > b.width + CLOSE_BY;
    this.watch = setTimeout(() => this._look(), far ? FAR_MS : NEAR_MS);
  }
  // The bar stays while the pointer is on it or the user is writing.
  _linger(p, width) {
    if ((this.writing && this.win.isFocused()) || touches(p, true, width, MARGIN)) { this.leftAt = 0; return; }
    if (!this.leftAt) this.leftAt = Date.now();
    else if (Date.now() - this.leftAt >= LINGER_MS) this._leave();
  }

  /* --- the bar ------------------------------------------------------------------ */
  _open() {
    if (this.open || this.covered || !this.ready || (this.last && this.last.bye)) return;
    this.open = true;
    this.leftAt = 0;
    this.win.focus();
    this.win.webContents.focus();
    this.win.webContents.send("bar:open", true);
    this._look();
  }
  _fold() {
    if (!this.open || !this._alive()) return;
    this.open = false;
    this.win.webContents.send("bar:open", false);
  }
  // Back to a stone, and the focus back to the app the user was in.
  _leave() {
    if (!this.open) return;
    const focused = this.win.isFocused();
    this._fold();
    if (focused) Promise.resolve(this.onLeave()).catch(() => {}).then(() => { if (this.isFocused() && !this.open) this.win.blur(); });
  }

  /** The red stone for a moment, then gone. */
  hide() {
    if (!this._alive()) return;
    this.state({ state: "terminated", line: "Desktop is off", bye: true });
    this._leave();
    clearTimeout(this.goodbye);
    this.goodbye = setTimeout(() => this.destroy(), GOODBYE_MS);
  }
  destroy() {
    for (const timer of [this.goodbye, this.watch, this.clearTimer]) clearTimeout(timer);
    this.open = this.near = this.writing = this.clearing = this.ready = false;
    if (this._alive()) this.win.destroy();
    this.win = null;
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

  /** Helios is about to click at this point (in DIPs): if the stone or the bar is there, let the click through. */
  clearPath(x, y) {
    if (!this._alive() || !this.win.isVisible()) return;
    const b = this.win.getBounds();
    if (!touches({ x: x - b.x, y: y - b.y }, this.open, b.width, MARGIN)) return;
    this.clearing = true;
    this._catch(false);
    this.win.setOpacity(0.35);
    clearTimeout(this.clearTimer);
    this.clearTimer = setTimeout(() => {
      this.clearing = false;
      if (this._alive()) this.win.setOpacity(1);
    }, CLEAR_MS);
  }
}

module.exports = { DeskBar, touches };
