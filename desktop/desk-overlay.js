/* Vormir's layers on the screen while Desktops is on.

   - An overlay over each display (overlay.html): transparent, always on top, clicks
     pass through except on its HUD. It shows the ghost cursor and the effects of
     each step. It is excluded from screen captures, so Helios's screenshots and
     the user's recordings show the apps, not Vormir's effects.
   - The approval card (approval.html): a small window in the corner of the display
     Helios is working on, asking the user before a risky step.

   Events come in physical screen pixels (from the helper) and are turned into each
   display's own CSS pixels here. */
"use strict";

const path = require("node:path");
const { BrowserWindow, screen, ipcMain } = require("electron");

const PRELOAD = path.join(__dirname, "hud-preload.js");
const APPROVAL_SECONDS = 90;
const CARD = { width: 420, height: 214 };
// The layers are kept out of screen captures, so Helios's screenshots show only the apps.
// VORMIR_HUD_CAPTURE=1 lets recordings show them (for demos and testing).
const PROTECT = process.env.VORMIR_HUD_CAPTURE !== "1";

class Hud {
  constructor({ onStop, onResume }) {
    this.overlays = new Map();          // display id -> { win, display, ready, queue }
    this.approval = null;               // { win, finish }
    this.lastState = null;
    this.active = false;

    ipcMain.on("hud:interactive", (e, on) => {
      const o = this._overlayOf(e.sender);
      if (o) o.win.setIgnoreMouseEvents(on !== true, { forward: true });
    });
    ipcMain.on("hud:stop", (e) => { if (this._isOurs(e.sender)) onStop("You pressed Stop."); });
    ipcMain.on("hud:resume", (e) => { if (this._overlayOf(e.sender)) onResume(); });
    ipcMain.on("hud:decide", (e, allow) => {
      const a = this.approval;
      if (a && !a.win.isDestroyed() && e.sender === a.win.webContents) a.finish(allow === true);
    });
    const rebuild = () => { if (this.active) { this.hideOverlays(); this.showOverlays(); } };
    screen.on("display-added", rebuild);
    screen.on("display-removed", rebuild);
    screen.on("display-metrics-changed", rebuild);
  }

  _overlayOf(sender) {
    for (const o of this.overlays.values()) if (!o.win.isDestroyed() && o.win.webContents === sender) return o;
    return null;
  }
  _isOurs(sender) {
    return !!this._overlayOf(sender) || !!(this.approval && !this.approval.win.isDestroyed() && this.approval.win.webContents === sender);
  }

  /* --- overlays ------------------------------------------------------------ */
  showOverlays() {
    this.active = true;
    for (const display of screen.getAllDisplays()) {
      if (this.overlays.has(display.id)) continue;
      const { x, y, width, height } = display.bounds;
      const win = new BrowserWindow({
        x, y, width, height, show: false, frame: false, transparent: true, resizable: false, movable: false,
        minimizable: false, maximizable: false, fullscreenable: false, focusable: false, skipTaskbar: true,
        hasShadow: false, alwaysOnTop: true, backgroundColor: "#00000000", title: "Vormir Desktops",
        webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
      });
      win.setAlwaysOnTop(true, "screen-saver");
      win.setIgnoreMouseEvents(true, { forward: true });
      win.setContentProtection(PROTECT);
      win.setBounds({ x, y, width, height });
      const o = { win, display, ready: false, queue: [] };
      win.webContents.once("did-finish-load", () => {
        o.ready = true;
        win.showInactive();
        if (this.lastState) this._send(o, { ...this.lastState, primary: display.id === screen.getPrimaryDisplay().id });
        for (const ev of o.queue.splice(0)) this._send(o, ev);
      });
      win.on("closed", () => { if (this.overlays.get(display.id) === o) this.overlays.delete(display.id); });
      win.loadFile(path.join(__dirname, "overlay.html"));
      this.overlays.set(display.id, o);
    }
  }

  hideOverlays() {
    this.active = false;
    for (const o of this.overlays.values()) if (!o.win.isDestroyed()) o.win.destroy();
    this.overlays.clear();
  }

  _send(o, ev) {
    if (o.win.isDestroyed()) return;
    if (!o.ready) { o.queue.push(ev); return; }
    o.win.webContents.send("hud:event", ev);
  }

  // Physical screen pixels -> { display, local CSS point }.
  _locate(x, y) {
    const dip = screen.screenToDipPoint({ x, y });
    const display = screen.getDisplayNearestPoint(dip);
    return { display, x: dip.x - display.bounds.x, y: dip.y - display.bounds.y };
  }
  _rect(r, display) {
    if (!Array.isArray(r) || r.length !== 4) return undefined;
    const d = screen.screenToDipRect(null, { x: r[0], y: r[1], width: r[2], height: r[3] });
    return [d.x - display.bounds.x, d.y - display.bounds.y, d.width, d.height];
  }

  /** The session's state, shown by every overlay (the HUD only on the primary display). */
  state(s) {
    this.lastState = { type: "state", ...s };
    const primary = screen.getPrimaryDisplay().id;
    for (const o of this.overlays.values()) this._send(o, { ...this.lastState, primary: o.display.id === primary });
  }

  /** One step's effect. Points and rects are physical screen pixels. */
  effect(ev) {
    if (!this.active) return;
    let anchor = null;
    if (Number.isFinite(ev.x) && Number.isFinite(ev.y)) anchor = [ev.x, ev.y];
    else if (Number.isFinite(ev.x1)) anchor = [ev.x1, ev.y1];
    else if (Array.isArray(ev.rect)) anchor = [ev.rect[0] + ev.rect[2] / 2, ev.rect[1] + ev.rect[3] / 2];
    const where = anchor ? this._locate(anchor[0], anchor[1]) : null;
    const target = where ? where.display.id : screen.getPrimaryDisplay().id;
    const o = this.overlays.get(target);
    if (!o) return;
    const out = { ...ev };
    const disp = o.display;
    if (Number.isFinite(ev.x) && Number.isFinite(ev.y)) { const p = this._locate(ev.x, ev.y); out.x = p.x; out.y = p.y; }
    if (Number.isFinite(ev.x1)) {
      const a = this._locate(ev.x1, ev.y1), b = this._locate(ev.x2, ev.y2);
      Object.assign(out, { x1: a.x, y1: a.y, x2: b.x, y2: b.y });
    }
    if (ev.rect) out.rect = this._rect(ev.rect, disp);
    if (ev.boxes) out.boxes = ev.boxes.map((r) => this._rect(r, disp)).filter(Boolean);
    this._send(o, out);
  }

  /* --- approvals ----------------------------------------------------------- */
  /** Ask the user; resolves true (allow) or false (deny, timeout, stop). */
  ask({ title, reason, near }) {
    this.cancelAsk();
    const display = Array.isArray(near) ? this._locate(near[0], near[1]).display : screen.getPrimaryDisplay();
    const wa = display.workArea;
    const win = new BrowserWindow({
      width: CARD.width, height: CARD.height, x: wa.x + wa.width - CARD.width - 12, y: wa.y + wa.height - CARD.height - 12,
      show: false, frame: false, transparent: true, resizable: false, movable: true, minimizable: false, maximizable: false,
      fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, backgroundColor: "#00000000", title: "Allow this step?",
      webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    win.setAlwaysOnTop(true, "screen-saver");
    win.setContentProtection(PROTECT);
    return new Promise((resolve) => {
      let done = false;
      const finish = (allow) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (this.approval && this.approval.win === win) this.approval = null;
        setTimeout(() => { if (!win.isDestroyed()) win.destroy(); }, 240);
        resolve(allow);
      };
      const timer = setTimeout(() => finish(false), APPROVAL_SECONDS * 1000);
      this.approval = { win, finish };
      win.on("closed", () => finish(false));
      win.webContents.once("did-finish-load", () => {
        win.webContents.send("hud:event", { type: "ask", title, reason, seconds: APPROVAL_SECONDS });
        win.showInactive();
      });
      win.loadFile(path.join(__dirname, "approval.html"));
    });
  }

  cancelAsk() {
    if (this.approval) this.approval.finish(false);
  }

  // The native handles of these layers, so the windows list leaves them out.
  handles() {
    const wins = [...this.overlays.values()].map((o) => o.win);
    if (this.approval) wins.push(this.approval.win);
    const out = new Set();
    for (const w of wins) {
      if (w.isDestroyed()) continue;
      const buf = w.getNativeWindowHandle();
      out.add(Number(buf.length >= 8 ? buf.readBigUInt64LE(0) : buf.readUInt32LE(0)));
    }
    return out;
  }
}

module.exports = { Hud };
