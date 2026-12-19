/* Vormir's layers on the screen while Desktop is on.

   - The stone at the top of the screen, and the bar it opens (desk-bar.js).
   - An overlay over each display (overlay.html): transparent, always on top, clicks
     pass through. It shows Helios's pointer. It is excluded from screen captures, so
     Helios's screenshots and the user's recordings show the apps, not Vormir's layers.
   - The approval card (approval.html): a small window in the corner of the display
     Helios is working on, asking the user before a risky step (not with full access).

   Events come in physical screen pixels (from the helper) and are turned into each
   display's own CSS pixels here. */
"use strict";

const path = require("node:path");
const { BrowserWindow, screen, ipcMain } = require("electron");
const { DeskBar } = require("./desk-bar");

const PRELOAD = path.join(__dirname, "hud-preload.js");
const APPROVAL_SECONDS = 90;
const CARD = { width: 420, height: 214 };
// The layers are kept out of screen captures, so Helios's screenshots show only the apps.
// VORMIR_HUD_CAPTURE=1 lets recordings show them (for demos and testing).
const PROTECT = process.env.VORMIR_HUD_CAPTURE !== "1";

class Hud {
  constructor({ onStop, ...bar }) {
    this.bar = new DeskBar({ protect: PROTECT, ...bar });
    this.overlays = new Map();          // display id -> { win, display, ready, queue }
    this.approval = null;               // { win, finish }
    this.active = false;

    ipcMain.on("hud:stop", (e) => { if (this._isApproval(e.sender)) onStop("you pressed Stop"); });
    ipcMain.on("hud:decide", (e, allow) => {
      if (this._isApproval(e.sender)) this.approval.finish(allow === true);
    });
    const rebuild = () => { if (this.active) { this.hideOverlays(); this.showOverlays(); } };
    screen.on("display-added", rebuild);
    screen.on("display-removed", rebuild);
    screen.on("display-metrics-changed", rebuild);
  }

  _isApproval(sender) {
    return !!(this.approval && !this.approval.win.isDestroyed() && this.approval.win.webContents === sender);
  }

  /** Desktop was switched on or off. */
  show() { this.showOverlays(); this.bar.show(); }
  hide() { this.hideOverlays(); this.bar.hide(); }
  destroy() { this.hideOverlays(); this.bar.destroy(); }

  /** Helios is about to click here (physical pixels): the stone and the bar let it through. */
  clearPath(x, y) {
    const p = screen.screenToDipPoint({ x, y });
    this.bar.clearPath(p.x, p.y);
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
        hasShadow: false, alwaysOnTop: true, backgroundColor: "#00000000", title: "Vormir Desktop",
        webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
      });
      win.setAlwaysOnTop(true, "screen-saver");
      win.setIgnoreMouseEvents(true);
      win.setContentProtection(PROTECT);
      win.setBounds({ x, y, width, height });
      const o = { win, display, ready: false, queue: [] };
      win.webContents.once("did-finish-load", () => {
        o.ready = true;
        win.showInactive();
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

  // Physical screen pixels -> { display, local CSS point } (on the given display, if any).
  _locate(x, y, on) {
    const dip = screen.screenToDipPoint({ x, y });
    const display = on || screen.getDisplayNearestPoint(dip);
    return { display, x: dip.x - display.bounds.x, y: dip.y - display.bounds.y };
  }

  /** What Helios is doing, for the bar. */
  state(s) { this.bar.state(s); }

  /** One step's effect: the pointer going to a point, or a drag. In physical screen pixels. */
  effect(ev) {
    if (!this.active) return;
    const drag = ev.type === "drag";
    const a = drag ? this._locate(ev.x1, ev.y1) : this._locate(ev.x, ev.y);
    const o = this.overlays.get(a.display.id);
    if (!o) return;
    if (!drag) { this._send(o, { ...ev, x: a.x, y: a.y }); return; }
    const b = this._locate(ev.x2, ev.y2, a.display);
    this._send(o, { ...ev, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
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
    wins.push(...this.bar.windows());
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
