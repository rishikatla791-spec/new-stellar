/* The bar: Vormir's message box floating over every app while Desktop is on (bar.html).

   One slim pill at the bottom of the screen: the stone for what Helios is doing, a box
   to ask it anything, Stop (or Resume) and close. It is hidden only while Vormir's own
   window is in front, which has its own message box. Sending gives the focus back to
   the app the user was in, so Helios types there and not here.
   It is kept out of screen captures, and clicks go through it where Helios clicks. */
"use strict";

const path = require("node:path");
const { BrowserWindow, screen, ipcMain } = require("electron");
const { LABELS } = require("./desk-stone");

const SIZE = Object.freeze({ width: 620, height: 64 });
const GAP = 12;                      // above the taskbar
const CLEAR_MS = 1500;               // how long clicks go through after Helios clicks under the bar
const GOODBYE_MS = 900;              // the red stone, before the bar goes
const MAX_ASK = 8000;

class DeskBar {
  constructor({ protect, onAsk, onHalt, onResume, onClose, onOpenApp, onLeave }) {
    this.protect = protect;
    this.win = null;
    this.ready = false;
    this.last = null;
    this.covered = false;              // Vormir's own window is in front
    this.clearTimer = null;
    this.goodbye = null;
    const on = (channel, fn) => ipcMain.on(channel, (e, ...args) => {
      if (this._alive() && e.sender === this.win.webContents) fn(...args);
    });
    on("bar:ask", (text) => {
      const t = typeof text === "string" ? text.trim().slice(0, MAX_ASK) : "";
      if (t) onAsk(t);
    });
    on("bar:halt", () => onHalt());
    on("bar:resume", () => onResume());
    on("bar:close", () => onClose());
    on("bar:open-app", () => onOpenApp());
    on("bar:leave", () => onLeave());
    screen.on("display-metrics-changed", () => this._place());
    screen.on("display-removed", () => this._place());
  }

  isFocused() { return this._alive() && this.win.isFocused(); }
  _alive() { return !!this.win && !this.win.isDestroyed(); }

  _place(on) {
    if (!this._alive()) return;
    const wa = (on || screen.getDisplayMatching(this.win.getBounds())).workArea;
    const width = Math.min(SIZE.width, wa.width);
    this.win.setBounds({ x: Math.round(wa.x + (wa.width - width) / 2), y: wa.y + wa.height - SIZE.height - GAP, width, height: SIZE.height });
  }

  show() {
    clearTimeout(this.goodbye);
    if (this._alive()) { this._sync(); return; }
    this.ready = false;
    const win = new BrowserWindow({
      ...SIZE, show: false, frame: false, transparent: true, resizable: false, minimizable: false, maximizable: false,
      fullscreenable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, backgroundColor: "#00000000",
      type: "toolbar",                 // a tool window: on every virtual desktop, and not in Alt+Tab
      title: "Vormir bar",
      webPreferences: { preload: path.join(__dirname, "bar-preload.js"), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    this.win = win;
    win.setAlwaysOnTop(true, "screen-saver");
    win.setContentProtection(this.protect);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    this._place(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()));
    win.webContents.once("did-finish-load", () => { if (this.win === win) { this.ready = true; this._sync(); } });
    win.on("closed", () => { if (this.win === win) { this.win = null; this.ready = false; } });
    win.loadFile(path.join(__dirname, "bar.html"));
  }

  // Put the window in step with what is known: shown or hidden, and the latest state.
  _sync() {
    if (!this._alive() || !this.ready) return;
    if (this.last) this.win.webContents.send("bar:state", this.last);
    if (this.covered) this.win.hide();
    else if (!this.win.isVisible()) { this.win.showInactive(); this.win.setAlwaysOnTop(true, "screen-saver"); }
  }

  /** The red stone for a moment, then gone. */
  hide() {
    if (!this._alive()) return;
    const win = this.win;
    this.state({ state: "terminated", line: "Desktop is off" });
    clearTimeout(this.goodbye);
    this.goodbye = setTimeout(() => { if (!win.isDestroyed()) win.destroy(); }, GOODBYE_MS);
  }
  destroy() {
    clearTimeout(this.goodbye);
    if (this._alive()) this.win.destroy();
  }

  /** Vormir's own window came to the front (true), or left it. */
  setCovered(on) {
    this.covered = on === true;
    this._sync();
  }

  state(s) {
    if (s.state === "off") return;     // hide() says goodbye itself
    this.last = {
      state: s.state, label: LABELS[s.state], acting: s.acting || "", line: s.paused ? `Paused: ${s.paused}` : s.line || "",
      busy: s.state === "thinking" || s.state === "acting", shortcut: s.shortcut || "",
    };
    this._sync();
  }

  /** Helios is about to click at this point (in DIPs): if the bar is over it, let the click through. */
  clearPath(x, y) {
    if (!this._alive() || !this.win.isVisible()) return;
    const b = this.win.getBounds();
    if (x < b.x || y < b.y || x > b.x + b.width || y > b.y + b.height) return;
    this.win.setIgnoreMouseEvents(true);
    this.win.setOpacity(0.35);
    clearTimeout(this.clearTimer);
    this.clearTimer = setTimeout(() => {
      if (!this._alive()) return;
      this.win.setIgnoreMouseEvents(false);
      this.win.setOpacity(1);
    }, CLEAR_MS);
  }
}

module.exports = { DeskBar };
