/* The Desktops connector: Helios seeing and using this PC, under the user's control.

   Every step goes the same way (step()):
     1. Desktops must be on and not paused.
     2. If the user moved the mouse away while Helios was working, Helios stops
        and hands it back (paused until the user resumes).
     3. The user's per-app rules (desk-policy.js): hidden apps are never seen,
        view-only apps never used, Vormir's own windows never used.
     4. Risky steps (or every step, if the user chose that) wait for the user's
        OK on a card in the corner of the screen.
     5. The step is shown on screen (desk-overlay.js), done (desk-helper.js),
        and logged for the Desktops panel.
   Steps run one at a time. Stop (the HUD, the panel, or the shortcut) switches
   Desktops off at once and kills any step in progress. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const policy = require("./desk-policy");

const IDLE_AFTER_MS = 3500;
const GLIDE_MS = 110;                // how long the pointer glides to a click: quick, but still visible
const FOCUS_SETTLE_MS = 60;
const OPEN_WAIT_MS = 8000;           // how long an opening app may take to show its window
const OPEN_POLL_MS = 120;
const OTHER_WINDOW_MS = 2500;        // when to settle for a new window that isn't named like the app
const MAX_BATCH = 30;
const OPEN_READ_MS = 4000;           // how long to wait for an opened app's content
const OPEN_MIN_PARTS = 5;
const MAX_WAIT_MS = 5000;       // after bringing a window forward, before checking what is under a point
const LOG_KEEP = 200;
const LOG_FILE_MAX = 1024 * 1024;
const MAX_TYPE = 5000;
const STEP_TIMEOUT_MS = 25000;

const clip = (s, n) => { const t = String(s == null ? "" : s).replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n) + "\u2026" : t; };
const center = (b) => [Math.round(b[0] + b[2] / 2), Math.round(b[1] + b[3] / 2)];
const short = (r) => clip(typeof r === "string" ? r : JSON.stringify(r), 120);

class DesktopConnector {
  constructor({ helper, system = null, office = null, hud, dataDir, selfPids, send }) {
    this.helper = helper;
    this.system = system;              // the desk-system.ps1 helper, for desk-quick.js
    this.office = office;              // the desk-office.ps1 helper, started when first used
    this.quick = null;                 // desk-quick.js's tools, as steps of run()
    this.hud = hud;
    this.dataDir = dataDir;            // () => folder for rules and the log
    this.selfPids = selfPids;          // () => Set of Vormir's own process ids
    this.send = send;
    this.enabled = false;
    this.paused = null;                // why, while paused
    this.acting = null;                // the step being done
    this.waiting = null;               // the step waiting for the user's OK
    this.shortcut = "";
    this.lastShot = null;              // how the last screenshot maps to the screen
    this.epoch = 0;                    // bumped by stop, pause and switching: a step started before is dead
    this.stepEpoch = null;             // the epoch the running step started in
    this.dragging = false;
    this.lastPointer = null;           // where Helios left the pointer, and when
    this.lastStepAt = 0;
    this.items = new Map();            // element id -> what desktop_read found
    this.itemsWindow = null;
    this.chain = Promise.resolve();
    this.idleTimer = null;
    this.rules = policy.cleanRules(this._readJson("desktop-rules.json"));
    this.log = this._readLog();
  }

  /* --- files --------------------------------------------------------------- */
  _file(name) { return path.join(this.dataDir(), name); }
  _readJson(name) { try { return JSON.parse(fs.readFileSync(this._file(name), "utf8")); } catch (e) { return null; } }
  _readLog() {
    try {
      return fs.readFileSync(this._file("desktop-log.jsonl"), "utf8").trim().split("\n").slice(-LOG_KEEP)
        .map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
    } catch (e) { return []; }
  }
  _saveRules() { fs.writeFileSync(this._file("desktop-rules.json"), JSON.stringify(this.rules, null, 1)); }
  _record(entry) {
    const e = { t: Date.now(), ...entry };
    this.log = [...this.log.slice(-(LOG_KEEP - 1)), e];
    this.send("connector:desktop-log", e);
    const file = this._file("desktop-log.jsonl");
    fs.stat(file, (err, st) => {
      const write = () => fs.appendFile(file, JSON.stringify(e) + "\n", () => {});
      if (!err && st.size > LOG_FILE_MAX) {
        fs.writeFile(file, this.log.map((x) => JSON.stringify(x)).join("\n") + "\n", () => {});
      } else write();
    });
    return e;
  }

  /* --- the session ----------------------------------------------------------- */
  snapshot() {
    return {
      enabled: this.enabled, paused: this.paused, acting: this.acting, waiting: this.waiting,
      active: this.enabled && (!!this.acting || !!this.waiting || Date.now() - this.lastStepAt < IDLE_AFTER_MS),
      mode: this.rules.mode, shortcut: this.shortcut,
    };
  }
  emitState() {
    const s = this.snapshot();
    this.send("connector:desktop-state", s);
    this.hud.state(s);
    clearTimeout(this.idleTimer);
    if (s.active && !this.acting && !this.waiting) this.idleTimer = setTimeout(() => this.emitState(), IDLE_AFTER_MS);
  }

  setEnabled(on) {
    const next = on === true;
    if (next === this.enabled) { this.emitState(); return this.snapshot(); }
    this.epoch += 1;
    this.enabled = next;
    this.paused = null;
    this.lastPointer = null;
    if (next) {
      this._record({ kind: "session", text: "Desktops switched on", status: "info" });
      // Answer the switch at once; the helper and the on-screen layers start right after.
      setImmediate(() => {
        if (!this.enabled) return;
        this.helper.start()
          // Warm the list of Start apps now, so the first "open WhatsApp" doesn't wait for it.
          .then(() => this.helper.call("start_apps").catch(() => {}))
          .catch((err) => this._record({ kind: "session", text: "Desktops couldn't start its helper", status: "failed", detail: String(err && err.message || err) }));
        if (this.system) this.system.start().catch(() => {});   // warm; a failure shows on the first call
        this.hud.showOverlays();
        this.hud.state(this.snapshot());
      });
    } else {
      this.hud.cancelAsk();
      this.hud.hideOverlays();
      this._record({ kind: "session", text: "Desktops switched off", status: "info" });
    }
    this.emitState();
    return this.snapshot();
  }

  /** Stop at once: switch off, and kill a step in progress. */
  stop(why) {
    if (!this.enabled) return this.snapshot();
    this._record({ kind: "session", text: `Stopped: ${why || "you pressed Stop"}`, status: "stopped" });
    this.epoch += 1;
    const wasDragging = this.dragging;
    this.dragging = false;
    this.helper.kill();
    if (this.system) this.system.kill();
    if (this.office) this.office.kill();
    // Killed mid-drag, the mouse button would stay held down: let it go.
    if (wasDragging) this.helper.call("release").catch(() => {}).finally(() => this.helper.kill());
    this.acting = null;
    this.waiting = null;
    return this.setEnabled(false);
  }

  pause(why) {
    this.epoch += 1;
    this.paused = why;
    this.hud.cancelAsk();
    this._record({ kind: "session", text: `Paused: ${why}`, status: "stopped" });
    this.emitState();
  }

  resume() {
    if (!this.enabled || !this.paused) return this.snapshot();
    this.paused = null;
    this.lastPointer = null;
    this._record({ kind: "session", text: "Resumed", status: "info" });
    this.emitState();
    return this.snapshot();
  }

  /* --- rules, for the panel --------------------------------------------------- */
  setLevel(app, level) { this.rules = policy.withAppLevel(this.rules, app, level); this._saveRules(); this.emitState(); return this.rules; }
  setMode(mode) { this.rules = policy.withMode(this.rules, mode); this._saveRules(); this.emitState(); return this.rules; }

  /** The apps with windows open now, and the apps with a rule, with their levels. */
  async apps() {
    const wins = await this.helper.call("windows").catch(() => []);
    const self = this.selfPids();
    const byApp = new Map();
    for (const w of wins) {
      const level = policy.levelFor(this.rules, w, self);
      const key = level === "self" ? "vormir" : w.app;
      const a = byApp.get(key) || { app: w.app, name: level === "self" ? "Vormir" : w.appName, windows: 0, open: true, level };
      a.windows += 1;
      byApp.set(key, a);
    }
    for (const [app, level] of Object.entries(this.rules.apps)) {
      if (!byApp.has(app)) byApp.set(app, { app, name: app.replace(/\.exe$/, ""), windows: 0, open: false, level });
    }
    return { mode: this.rules.mode, apps: [...byApp.values()].sort((a, b) => (b.open - a.open) || a.name.localeCompare(b.name)) };
  }

  recentLog() { return this.log.slice(-100); }
  note(text) { this._record({ kind: "session", text, status: "info" }); }

  /* --- one step ----------------------------------------------------------------- */
  // Every helper call Helios's steps make. Once Desktops is stopped, paused or switched,
  // a step that was under way can't do anything more (nor start the helper again).
  _h(op, args, timeoutMs) {
    const stale = this.stepEpoch !== null && this.stepEpoch !== this.epoch;
    if (!this.enabled || stale || (this.paused && op !== "cursor")) {
      return Promise.reject(new Error("Desktops was stopped or paused, so this step didn't happen. Tell the user what you were doing."));
    }
    return this.helper.call(op, args, timeoutMs);
  }
  _alive(epoch) {
    if (epoch !== this.epoch) throw new Error("Desktops was stopped or paused, so this step didn't happen. Tell the user what you were doing.");
    this._guard();
  }
  _guard() {
    if (!this.enabled) throw new Error("The Desktops connector is off. Ask the user to switch it on in Vormir's title bar.");
    if (this.paused) throw new Error(`Desktops is paused (${this.paused}). Tell the user, and wait for them to press Resume in Vormir.`);
  }

  async _checkTakeover() {
    if (!this.lastPointer) return;
    const now = await this._h("cursor").catch(() => null);
    if (policy.userTookOver(this.lastPointer, now, Date.now())) {
      this.lastPointer = null;
      this.pause("you moved the mouse");
      throw new Error("The user moved the mouse, so Desktops paused and handed control back. Stop here, say what you were doing, and wait for them to press Resume.");
    }
  }

  _levelError(level, win) {
    const app = (win && win.appName) || "that app";
    if (level === "self") return new Error("That is Vormir's own window. Helios can't click or type in Vormir; ask the user to do it.");
    if (level === "hidden") return new Error(`The user hid ${app} from Helios. Don't use it or ask about what's in it.`);
    return new Error(`The user set ${app} to view only. You may look at it, but not click or type in it. Ask the user to do this step.`);
  }

  /**
   * Run one step. spec: { kind, input, approve (changes something without input), target: async () => ({ win, label, near }),
   *   details: {...for describe/approval}, show: (t) => void, perform: async (t) => result, after: (t, r) => void }
   */
  step(spec) {
    const run = async () => {
      this._guard();
      const epoch = this.epoch;
      this.stepEpoch = epoch;
      try { return await runStep(epoch); } finally { this.stepEpoch = null; }
    };
    const runStep = async (epoch) => {
      if (spec.input) await this._checkTakeover();
      const t = (await spec.target()) || {};
      const level = policy.levelFor(this.rules, t.win, this.selfPids());
      if (spec.input ? !policy.canUse(level) : !policy.canSee(level)) {
        const err = this._levelError(level, t.win);
        this._record({ kind: spec.kind, text: policy.describe({ kind: spec.kind, label: t.label, appName: t.win && t.win.appName, ...spec.details }), app: t.win && t.win.appName, status: "blocked", detail: err.message });
        throw err;
      }
      const desc = { kind: spec.kind, label: t.label, appName: t.win && t.win.appName, ...spec.details };
      const text = policy.describe(desc);
      // "Never ask" is the user's own choice: then nothing asks, not even the clipboard.
      const reason = this.rules.mode === "never" ? null
        : spec.input || spec.approve || spec.ask ? (spec.ask || policy.approvalReason(this.rules, desc)) : null;
      if (reason) {
        this.waiting = text;
        this.emitState();
        let allow = false;
        try { allow = await this.hud.ask({ title: text.charAt(0).toLowerCase() + text.slice(1), reason, near: t.near }); }
        finally { this.waiting = null; }
        if (!allow) {
          this._record({ kind: spec.kind, text, app: t.win && t.win.appName, status: "denied" });
          this.emitState();
          throw new Error(`The user said no to: ${text}. Don't try to do it another way; ask them what they'd like instead.`);
        }
        this._alive(epoch);
        // The pointer moved to the card and back: don't take that for the user taking over.
        this.lastPointer = null;
        // The card may have taken the focus: give it back before typing or pressing keys.
        if ((spec.kind === "type" || spec.kind === "key") && t.win && t.win.handle) {
          await this._h("window", { handle: t.win.handle, action: "focus" }).catch(() => {});
        }
      }
      this._alive(epoch);
      this.acting = text;
      this.emitState();
      try {
        if (spec.show) spec.show(t, text);
        const result = await spec.perform(t);
        if (spec.after) spec.after(t, result);
        this._record({ kind: spec.kind, text, app: t.win && t.win.appName, status: "done", at: t.near });
        return result;
      } catch (err) {
        this._record({ kind: spec.kind, text, app: t.win && t.win.appName, status: "failed", detail: clip(err.message, 200) });
        throw err;
      } finally {
        this.acting = null;
        this.lastStepAt = Date.now();
        this.emitState();
      }
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }

  async _window(handle) {
    const wins = await this._h("windows");
    const layers = this.hud.handles();
    const w = wins.find((x) => String(x.handle) === String(handle) && !layers.has(Number(x.handle)));
    if (!w) throw new Error("No window with that handle. Call desktop_windows for the current list.");
    return w;
  }
  _foreground() { return this._h("foreground"); }

  // What a point of the last screenshot will land on. A window's own screenshot shows it
  // even under other windows, so if it is covered there, bring it to the front first
  // (when Helios may use it), so the click lands on what Helios saw.
  async _landing(pt) {
    let w = await this._at(pt);
    const want = this.lastShot && this.lastShot.handle;
    if (!want || String(w.handle) === String(want)) return w;
    const shotWin = (await this._h("windows")).find((x) => String(x.handle) === String(want));
    if (!shotWin || !policy.canUse(policy.levelFor(this.rules, shotWin, this.selfPids()))) return w;
    await this._h("window", { handle: Number(want), action: "focus" });
    await new Promise((r) => setTimeout(r, FOCUS_SETTLE_MS));
    w = await this._at(pt);
    return w;
  }
  _at(pt) { return this._h("at", pt); }

  /* --- the tools -------------------------------------------------------------- */
  async screenshot({ display, window_handle: handle } = {}) {
    return this.step({
      kind: "screenshot", input: false,
      target: async () => (handle ? { win: await this._window(handle) } : {}),
      perform: async () => {
        const shot = await this._h("screenshot", {
          display: Number.isInteger(display) ? display : -1, handle: handle ? Number(handle) : 0,
          max: 1600, quality: 78, hide: policy.hiddenApps(this.rules), self: [...this.selfPids()].filter(Number.isInteger),
        });
        this.lastShot = { width: shot.width, height: shot.height, scale: shot.scale, origin: shot.origin, handle: handle ? Number(handle) : 0 };
        this.hud.effect({ type: "flash", rect: [shot.origin[0], shot.origin[1], Math.round(shot.width / shot.scale), Math.round(shot.height / shot.scale)] });
        return shot;
      },
    });
  }

  async read({ window_handle: handle, find } = {}) {
    return this.step({
      kind: "read", input: false,
      target: async () => {
        const win = handle ? await this._window(handle) : await this._foreground();
        return { win, near: win.bounds ? center(win.bounds) : undefined };
      },
      perform: async (t) => {
        const res = await this._h("ui_read", { handle: Number(t.win.handle), query: clip(find, 80), max: 260 }, STEP_TIMEOUT_MS);
        this.items = new Map(res.elements.map((e) => [e.id, e]));
        this.itemsWindow = res.window;
        this.hud.effect({ type: "scan", rect: res.window.bounds, boxes: res.elements.filter((e) => e.actions).slice(0, 160).map((e) => e.bounds) });
        return res;
      },
    });
  }

  async act({ element_id: id, action = "click", text = "" } = {}) {
    if (id == null || id === "") throw new Error("Give element_id: a part's number from desktop_read.");
    const item = this.items.get(Number(id));
    if (!item) throw new Error(`No part ${id}. Call desktop_read for fresh ids (they change each time).`);
    const pt = center(item.bounds);
    const kindOf = { click: "left", double_click: "double", right_click: "right" };
    return this.step({
      kind: "act", input: true, details: { action, text },
      target: async () => ({ win: this.itemsWindow, label: item.name || item.role, near: pt }),
      show: (t, line) => {
        if (action === "set_value") this.hud.effect({ type: "type", rect: item.bounds, text: clip(text, 160) });
        else this.hud.effect({ type: "pointer", x: pt[0], y: pt[1], rect: item.bounds, label: line, kind: kindOf[action] || "move", ms: GLIDE_MS });
      },
      perform: async () => {
        const r = await this._h("ui_act", { element: Number(id), action, text: String(text).slice(0, MAX_TYPE) }, STEP_TIMEOUT_MS);
        if (r.via === "mouse") this.lastPointer = { x: pt[0], y: pt[1], t: Date.now() };
        return r;
      },
    });
  }

  async click({ x, y, button = "left", clicks = 1 } = {}) {
    const pt = policy.toScreen(this.lastShot, x, y);
    const btn = ["left", "right", "middle"].includes(button) ? button : "left";
    const count = Math.max(1, Math.min(Number(clicks) || 1, 3));
    return this.step({
      kind: "click", input: true, details: { button: btn, count },
      target: async () => { const w = await this._landing(pt); return { win: w, label: w.element && w.element.name, near: [pt.x, pt.y] }; },
      show: (t, line) => this.hud.effect({ type: "pointer", x: pt.x, y: pt.y, label: line, kind: count === 2 ? "double" : btn === "right" ? "right" : "left", ms: GLIDE_MS }),
      perform: async () => {
        const r = await this._h("click", { x: pt.x, y: pt.y, button: btn, count, glide: GLIDE_MS });
        this.lastPointer = { ...pt, t: Date.now() };
        return r;
      },
    });
  }

  async drag({ from_x, from_y, to_x, to_y } = {}) {
    const a = policy.toScreen(this.lastShot, from_x, from_y);
    const b = policy.toScreen(this.lastShot, to_x, to_y);
    return this.step({
      kind: "drag", input: true,
      target: async () => { const w = await this._landing(a); return { win: w, label: w.element && w.element.name, near: [a.x, a.y] }; },
      show: (t, line) => this.hud.effect({ type: "drag", x1: a.x, y1: a.y, x2: b.x, y2: b.y, label: line }),
      perform: async () => {
        this.dragging = true;
        try {
          const r = await this._h("drag", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, glide: 240 });
          this.lastPointer = { ...b, t: Date.now() };
          return r;
        } finally { this.dragging = false; }
      },
    });
  }

  async scroll({ direction = "down", amount = 5, x, y } = {}) {
    const dir = ["up", "down", "left", "right"].includes(direction) ? direction : "down";
    const pt = x !== undefined && y !== undefined ? policy.toScreen(this.lastShot, x, y) : null;
    return this.step({
      kind: "scroll", input: true, details: { direction: dir },
      target: async () => {
        const w = pt ? await this._landing(pt) : await this._foreground();
        return { win: w, near: pt ? [pt.x, pt.y] : (w.bounds ? center(w.bounds) : undefined) };
      },
      show: (t, line) => {
        const at = pt || (t.near ? { x: t.near[0], y: t.near[1] } : null);
        if (at) this.hud.effect({ type: "scroll", x: at.x, y: at.y, direction: dir, label: line });
      },
      perform: async () => {
        const r = await this._h("scroll", { ...(pt || {}), direction: dir, amount: Math.max(1, Math.min(Number(amount) || 5, 50)), glide: pt ? 200 : 0 });
        if (pt) this.lastPointer = { ...pt, t: Date.now() };
        return r;
      },
    });
  }

  async type({ text = "" } = {}) {
    const value = String(text);
    if (!value) throw new Error("Give the text to type.");
    if (value.length > MAX_TYPE) throw new Error(`That's more than ${MAX_TYPE} characters; type it in parts or use the clipboard.`);
    return this.step({
      kind: "type", input: true, details: { text: clip(value, 60), newline: /[\r\n]/.test(value) },
      target: async () => { const w = await this._foreground(); return { win: w, near: w.bounds ? center(w.bounds) : undefined }; },
      show: () => this.hud.effect({ type: "type", text: clip(value, 160) }),
      perform: () => this._h("type", { text: value }, STEP_TIMEOUT_MS),
    });
  }

  async key({ keys = "", repeat = 1 } = {}) {
    const combo = String(keys).trim();
    if (!/^[\w+ \-=[\];',./`\\]{1,40}$/.test(combo)) throw new Error("Keys look like ctrl+s, alt+tab, enter or f5.");
    return this.step({
      kind: "key", input: true, details: { keys: combo },
      target: async () => { const w = await this._foreground(); return { win: w, near: w.bounds ? center(w.bounds) : undefined }; },
      show: () => this.hud.effect({ type: "key", keys: combo }),
      perform: () => this._h("key", { keys: combo, repeat: Math.max(1, Math.min(Number(repeat) || 1, 50)) }),
    });
  }

  async windows() {
    return this.step({
      kind: "read", input: false, details: { appName: "the open windows" },
      target: async () => ({}),
      perform: async () => {
        const self = this.selfPids();
        const layers = this.hud.handles();
        return (await this._h("windows"))
          .filter((w) => !layers.has(Number(w.handle)))
          .map((w) => ({ ...w, level: policy.levelFor(this.rules, w, self) }))
          .filter((w) => policy.canSee(w.level));
      },
    });
  }

  async window({ window_handle: handle, action = "focus", x, y, width, height } = {}) {
    const act = ["focus", "minimize", "maximize", "restore", "close", "move"].includes(action) ? action : "focus";
    return this.step({
      kind: "window", input: true, details: { action: act },
      target: async () => { const w = await this._window(handle); return { win: w, label: clip(w.title, 60), near: w.bounds ? center(w.bounds) : undefined }; },
      perform: async (t) => {
        const r = await this._h("window", { handle: Number(t.win.handle), action: act, x, y, width, height });
        if (r && r.bounds && act !== "minimize" && act !== "close") this.hud.effect({ type: "window", rect: r.bounds, label: `${policy.describe({ kind: "window", action: act, label: t.win.appName })}` });
        return r;
      },
    });
  }

  /** Open an app, wait just until its window is in front, and read that window. */
  async openApp({ name = "" } = {}) {
    const app = clip(name, 80);
    if (!app) throw new Error("Give the app's name, like Notepad, Excel or WhatsApp.");
    const opened = await this.step({
      kind: "launch", input: true, details: {},
      target: async () => ({ label: app }),
      perform: async () => {
        const before = await this._foreground().catch(() => null);
        const r = await this._h("launch", { name: app });
        const want = String(r.opened || app).toLowerCase().replace(/[^a-z0-9]/g, "");
        const matches = (w) => w && w.handle && [w.title, w.appName, w.app]
          .some((s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "").includes(want.slice(0, 12)));
        let fg = null;
        for (const since = Date.now(); Date.now() - since < OPEN_WAIT_MS;) {
          await new Promise((res) => setTimeout(res, OPEN_POLL_MS));
          fg = await this._foreground().catch(() => null);
          if (matches(fg)) break;
          if (Date.now() - since < OTHER_WINDOW_MS) continue;
          // Something else is in front (a screenshot overlay, a notification): the app's own window counts, wherever it is.
          const own = (await this._h("windows")).find(matches);
          if (own) {
            await this._h("window", { handle: Number(own.handle), action: "focus" }).catch(() => {});
            fg = own;
            break;
          }
          if (fg && fg.handle && fg.title && (!before || String(fg.handle) !== String(before.handle))) break;
        }
        if (fg && fg.bounds) this.hud.effect({ type: "window", rect: fg.bounds, label: `Opened ${r.opened}` });
        return { ...r, window: fg && fg.handle ? { handle: fg.handle, app: fg.appName, title: fg.title } : null };
      },
    });
    // Its parts come back with it, so Helios can act at once without another round trip.
    return opened.window ? { ...opened, ...(await this.readSoon(opened.window.handle)) } : opened;
  }

  /** Read a window that is still opening. A Store app shows its frame before its content (and
      before it's listed), so try again briefly until ready(read) says its parts are there. */
  async readSoon(handle, ready = (r) => r.elements.length >= OPEN_MIN_PARTS) {
    const until = Date.now() + OPEN_READ_MS;
    let read = null, readError = null;
    for (;;) {
      try {
        read = await this.read({ window_handle: String(handle) });
        readError = null;
        if (ready(read)) break;
      } catch (err) { readError = err.message; }
      if (Date.now() > until || !this.enabled || this.paused) break;
      await new Promise((res) => setTimeout(res, OPEN_POLL_MS * 2));
    }
    return { read, readError };
  }

  /**
   * Several steps in one call (Helios thinks once, not before every click). Runs them
   * in order, each with the same rules as on its own; stops at the first that fails.
   * Then reads the window in front, so Helios sees the result.
   */
  async run({ steps = [], read_after: readAfter = true } = {}) {
    if (!Array.isArray(steps) || !steps.length) throw new Error("Give steps: a list like [{\"do\": \"open_app\", \"name\": \"Notepad\"}, {\"do\": \"type\", \"text\": \"hi\"}].");
    if (steps.length > MAX_BATCH) throw new Error(`At most ${MAX_BATCH} steps at a time.`);
    const done = [];
    let failed = null;
    for (const [i, raw] of steps.entries()) {
      const s = raw && typeof raw === "object" ? raw : {};
      try {
        const r = await this._one(s);
        done.push(`${i + 1}. ${s.do}: ${short(r)}`);
      } catch (err) {
        failed = `Step ${i + 1} (${s.do || "?"}) failed: ${err.message}`;
        break;
      }
    }
    const out = { done, failed, read: null };
    if (readAfter && this.enabled && !this.paused) {
      try { out.read = await this.read({}); } catch (err) { out.readError = err.message; }
    }
    return out;
  }

  _one(s) {
    switch (s.do) {
      case "act": return this.act(s);
      case "click": return this.click(s);
      case "drag": return this.drag(s);
      case "scroll": return this.scroll(s);
      case "type": return this.type(s);
      case "key": return this.key(s);
      case "window": return this.window(s);
      case "open_app": return this.openApp(s).then((r) => ({ opened: r.opened, window: r.window && r.window.title }));
      case "read": return this.read(s).then((r) => `${r.elements.length} parts`);
      case "wait": return new Promise((res) => setTimeout(() => res("waited"), Math.max(0, Math.min(Number(s.ms) || 500, MAX_WAIT_MS))));
      default: {
        const r = this.quick && this.quick.runStep(s);
        if (r) return r;
        throw new Error("do is one of act, click, drag, scroll, type, key, window, open_app, read, wait, system, media, files, find_file, open_file, office.");
      }
    }
  }

  async clipboard({ action = "read", text = "" } = {}) {
    const write = action === "write";
    return this.step({
      kind: "clipboard", input: true, details: { action: write ? "write" : "read" },
      // Reading the clipboard can show a copied password: always ask.
      ask: write ? null : "The clipboard may hold something private, like a copied password.",
      target: async () => ({}),
      perform: () => (write ? this._h("clipboard_set", { text: String(text).slice(0, 100000) }) : this._h("clipboard_get")),
    });
  }
}

module.exports = { DesktopConnector };
