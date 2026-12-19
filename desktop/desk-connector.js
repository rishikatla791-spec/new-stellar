/* The Desktop connector: Helios seeing and using this PC.

   The title bar's Desktop button switches it on with full access (policy.withFullAccess):
   no questions, every app except the hidden ones. Every step goes the same way (step()):
     1. Desktop must be on, not stopped and not paused.
     2. If the user moved the mouse away while Helios was working, Helios stops
        and hands it back (paused until they resume or ask for something new).
     3. The per-app rules (desk-policy.js): hidden apps are never seen, Vormir's
        own windows never used.
     4. The pointer is shown moving to it (desk-overlay.js), then it is done
        (desk-helper.js) and kept in desktop-log.jsonl.
   A drawing in Paint (desk-paint.js) is one step that goes on after it returns; until it
   ends, Helios may look but not click or type.
   Steps run one at a time. Stop on the bar (halt) ends the task and leaves Desktop
   on; the shortcut, the bar's close button or the title bar (stop, setEnabled) switch
   it off at once. Either way a step in progress is killed. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const policy = require("./desk-policy");
const { FLASH_MS, stoneState } = require("./desk-stone");
const { Painter } = require("./desk-paint");
const { ByName } = require("./desk-byname");

const IDLE_AFTER_MS = 3500;
const GLIDE_MS = 110;                // how long the pointer glides to a click: quick, but still visible
const FOCUS_SETTLE_MS = 60;
const OPEN_WAIT_MS = 8000;           // how long an opening app may take to show its window
const OPEN_POLL_MS = 30;             // asking which window is in front takes a fraction of a millisecond
const READ_POLL_MS = 150;            // reading one takes about a tenth of a second
const STUCK_AFTER = 3;               // the same step failing this often needs another way
const SAME_WINDOW_MS = 700;          // how long a new window of an app already in front may take
const OTHER_WINDOW_MS = 2500;        // when to settle for a new window that isn't named like the app
const MAX_BATCH = 30;
const OPEN_READ_MS = 4000;           // how long to wait for an opened app's content
const OPEN_MIN_PARTS = 5;
const MAX_WAIT_MS = 5000;       // after bringing a window forward, before checking what is under a point
const LOG_KEEP = 200;
const LOG_FILE_MAX = 1024 * 1024;
const MAX_TYPE = 5000;
const STEP_TIMEOUT_MS = 25000;
const HALT_MS = 20000;         // how long Stop holds when no Vormir chat is running (AGY used from a terminal)
const MAX_LINE = 300;
const MIN_REGION = 8;
const PAINT_APP = "mspaint.exe";
const PAINT_FIRST_MS = 20000;  // how long starting a drawing waits: short ones are then over
const PAINT_WAIT_MS = 45000;   // how long asking about one waits
const STOPPED = "Desktop was stopped or paused, so this step didn't happen. Tell the user what you were doing.";

const clip = (s, n) => { const t = String(s == null ? "" : s).replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n) + "\u2026" : t; };
const center = (b) => [Math.round(b[0] + b[2] / 2), Math.round(b[1] + b[3] / 2)];
const short = (r) => clip(typeof r === "string" ? r : JSON.stringify(r), 120);

/** A part used by its id, as a step that finds it again by its name. Without a name it can't be repeated. */
function actedOn(item, action, text, win) {
  const name = item.name || "", app = win && win.appName, shown = { name, app };
  if (action === "scroll_into_view" || action === "focus") return null;
  if (!name && action !== "set_value") return { do: "click" };
  if (action === "set_value") return { do: "fill", ...shown, text };
  if (typeof item.checked === "boolean" && (action === "click" || action === "toggle")) return { do: "check", ...shown, on: !item.checked };
  if (["click", "double_click", "right_click"].includes(action)) return { do: "press", ...shown, role: item.role, ...(action === "click" ? {} : { action }) };
  return { do: "press", ...shown, role: item.role };
}

class DesktopConnector {
  constructor({ helper, system = null, office = null, painter = new Painter(), hud, dataDir, selfPids, send }) {
    this.helper = helper;
    this.system = system;              // the desk-system.ps1 helper, for desk-quick.js
    this.office = office;              // the desk-office.ps1 helper, started when first used
    this.quick = null;                 // desk-quick.js's tools, as steps of run()
    this.byName = new ByName(this);    // press, fill, check and expect, by the names on screen
    this.did = () => {};               // told of every step that worked, so a task can be repeated (desk-recipes.js)
    this.failing = { text: "", times: 0 };
    this.painter = painter;            // a drawing in Paint
    painter.onChange = () => this._painted();
    this.hud = hud;
    this.dataDir = dataDir;            // () => folder for rules and the log
    this.selfPids = selfPids;          // () => Set of Vormir's own process ids
    this.send = send;
    this.enabled = false;
    this.paused = null;                // why, while paused
    this.acting = null;                // the step being done
    this.waiting = null;               // the step waiting for the user's OK
    this.halted = false;               // the user pressed Stop: no steps until they ask again
    this.haltTimer = null;
    this.thinking = false;             // a Vormir chat is answering
    this.flash = null;                 // { state: "completed" | "terminated", until }
    this.line = "";                    // what the bar says: the reply's start, or what went wrong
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
  _record(entry) {
    const e = { t: Date.now(), ...entry };
    this.log = [...this.log.slice(-(LOG_KEEP - 1)), e];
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
    const acting = this.acting || (this.painter.busy ? `Draw in Paint${this.painter.layer ? `: ${this.painter.layer}` : ""}` : null);
    const s = {
      enabled: this.enabled, paused: this.paused, halted: this.halted, acting, waiting: this.waiting,
      thinking: this.thinking, flash: this.flash, line: this.line, shortcut: this.shortcut,
      active: this.enabled && (!!acting || !!this.waiting || Date.now() - this.lastStepAt < IDLE_AFTER_MS),
    };
    return { ...s, state: stoneState(s, Date.now()) };
  }
  emitState() {
    const s = this.snapshot();
    this.send("connector:desktop-state", s);
    this.hud.state(s);
    clearTimeout(this.idleTimer);
    const now = Date.now();
    const waits = [s.active && !s.acting && !s.waiting ? IDLE_AFTER_MS : 0, s.flash ? s.flash.until - now : 0].filter((ms) => ms > 0);
    if (this.enabled && waits.length) this.idleTimer = setTimeout(() => this.emitState(), Math.min(...waits) + 20);
  }
  _flash(state) { this.flash = { state, until: Date.now() + FLASH_MS }; }
  _clearHalt() { clearTimeout(this.haltTimer); this.halted = false; }

  /** On: full access at once, with the bar over every app. Off: everything goes. */
  setEnabled(on) {
    const next = on === true;
    if (next === this.enabled) { this.emitState(); return this.snapshot(); }
    this.epoch += 1;
    this.enabled = next;
    this.paused = null;
    this.lastPointer = null;
    this.thinking = false;
    this.flash = null;
    this.line = "";
    this._clearHalt();
    if (next) {
      this.rules = policy.withFullAccess(this.rules);
      this._record({ kind: "session", text: "Desktop switched on", status: "info" });
      // Answer the button at once; the helper and the on-screen layers start right after.
      setImmediate(() => {
        if (!this.enabled) return;
        this.helper.start()
          // Warm the list of Start apps now, so the first "open WhatsApp" doesn't wait for it.
          .then(() => this.helper.call("start_apps").catch(() => {}))
          .catch((err) => {
            this._record({ kind: "session", text: "Desktop couldn't start its helper", status: "failed", detail: String(err && err.message || err) });
            if (this.enabled) { this.line = "Windows control couldn't start. Switch Desktop off and on again."; this.emitState(); }
          });
        if (this.system) this.system.start().catch(() => {});   // warm; a failure shows on the first call
        this.hud.show();
        this.hud.state(this.snapshot());
      });
    } else {
      this._kill();
      this.hud.hide();
      this._record({ kind: "session", text: "Desktop switched off", status: "info" });
    }
    this.emitState();
    return this.snapshot();
  }

  /* --- the user's requests and Helios's turns ------------------------------------ */
  /** The user asked for something new: whatever was stopped or paused is over. From the bar
      a reply is sure to follow; from Vormir's own box the chat says when one begins. */
  asked({ thinking = true } = {}) {
    if (!this.enabled) return;
    this._clearHalt();
    this.paused = null;
    this.lastPointer = null;           // they moved the mouse to write it: not a takeover
    this.flash = null;
    this.line = "";
    this.failing = { text: "", times: 0 };
    this.thinking = this.thinking || thinking;
    this.emitState();
  }

  /** Back to the app the user was in before they clicked the bar: the frontmost window that
      isn't Vormir's. (Windows itself may pick Vormir's clear pointer layer instead.)
      stillHere says whether the bar still has the focus by the time the windows are known. */
  async refocus(stillHere) {
    const wins = await this.helper.call("windows");
    const layers = this.hud.handles(), self = this.selfPids();
    const last = wins.find((w) => !w.minimized && !layers.has(Number(w.handle)) && policy.levelFor(this.rules, w, self) !== "self");
    if (last && this.enabled && stillHere()) await this.helper.call("window", { handle: Number(last.handle), action: "focus" });
  }

  /** What Vormir's chat is doing: thinking, done (with the reply), failed (with why) or idle. */
  turn(phase, text = "") {
    if (!this.enabled) return;
    // The reply was stopped or broke off: nobody is left to look after a drawing.
    if (this.thinking && (phase === "failed" || phase === "idle")) this._stopPainting();
    const wasHalted = this.halted;
    this.line = clip(text, MAX_LINE);
    this.thinking = phase === "thinking";
    if (!this.thinking) {
      this._clearHalt();
      this.paused = null;
      if (phase === "done" && !wasHalted) this._flash("completed");
      if (phase === "failed" || wasHalted) this._flash("terminated");
    }
    this.emitState();
  }

  // Kill the step in progress, if any. Killed mid-drag, the mouse button would stay
  // held down: let it go.
  _kill() {
    this.epoch += 1;
    const wasDragging = this.dragging;
    this.dragging = false;
    this.hud.cancelAsk();
    const wasPainting = this.painter.busy;       // planning has no mouse button to let go of
    this.painter.kill();
    this.helper.kill();
    if (this.system) this.system.kill();
    if (this.office) this.office.kill();
    if (wasDragging || wasPainting) this.helper.call("release").catch(() => {}).finally(() => this.helper.kill());
    this.acting = null;
    this.waiting = null;
  }

  // Stop a drawing, or planning one, but nothing else. Killed mid-stroke, a drawing leaves the mouse button down: let it go.
  _stopPainting() {
    const wasPainting = this.painter.busy;
    if (!this.painter.kill()) return false;
    if (wasPainting) this.helper.call("release").catch(() => {});
    return true;
  }

  // The drawing moved on or ended.
  _painted() {
    if (!this.enabled) return;
    if (this.painter.hands && !this.painter.busy) {
      this.lastPointer = null;         // the drawing moved the mouse, not the user
      this.lastStepAt = Date.now();
      const how = this.painter.result || "";
      this._record({ kind: "paint", text: "Draw in Paint", app: "Paint", status: how.startsWith("DONE") ? "done" : "stopped", detail: clip(how, 200) });
      if (/the user moved the mouse/.test(how)) { this.pause("you moved the mouse"); return; }
    }
    this.emitState();
  }

  /** Stop the task; Desktop stays on, ready for the next request. */
  halt() {
    if (!this.enabled) return this.snapshot();
    this._record({ kind: "session", text: "Stopped the task", status: "stopped" });
    this._kill();
    this._clearHalt();
    this.halted = true;
    this.paused = null;
    this.line = "";
    this._flash("terminated");
    if (!this.thinking) this.haltTimer = setTimeout(() => { this._clearHalt(); this.emitState(); }, HALT_MS);
    this.emitState();
    return this.snapshot();
  }

  /** Switch off at once, and kill a step in progress. */
  stop(why) {
    if (!this.enabled) return this.snapshot();
    this._record({ kind: "session", text: `Stopped: ${why || "you pressed Stop"}`, status: "stopped" });
    return this.setEnabled(false);
  }

  pause(why) {
    this.epoch += 1;
    this._stopPainting();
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

  note(text) { this._record({ kind: "session", text, status: "info" }); }

  /* --- one step ----------------------------------------------------------------- */
  // Every helper call Helios's steps make. Once Desktop is stopped, paused or switched,
  // a step that was under way can't do anything more (nor start the helper again).
  _h(op, args, timeoutMs) {
    const stale = this.stepEpoch !== null && this.stepEpoch !== this.epoch;
    if (!this.enabled || this.halted || stale || (this.paused && op !== "cursor")) {
      return Promise.reject(new Error(STOPPED));
    }
    return this.helper.call(op, args, timeoutMs);
  }
  _alive(epoch) {
    if (epoch !== this.epoch) throw new Error(STOPPED);
    this._guard();
  }
  _guard() {
    if (!this.enabled) throw new Error("The Desktop connector is off. Ask the user to switch it on in Vormir's title bar.");
    if (this.halted) throw new Error("The user pressed Stop, so the task is stopped. Do nothing more on this PC until they ask.");
    if (this.paused) throw new Error(`Desktop is paused (${this.paused}). Tell the user, and wait for them to press Resume on the bar.`);
  }

  async _checkTakeover() {
    if (!this.lastPointer) return;
    const now = await this._h("cursor").catch(() => null);
    if (policy.userTookOver(this.lastPointer, now, Date.now())) {
      this.lastPointer = null;
      this.pause("you moved the mouse");
      throw new Error("The user moved the mouse, so Desktop paused and handed control back. Stop here, say what you were doing, and wait for them to press Resume.");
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
      if (spec.input && this.painter.busy) {
        throw new Error("A drawing is under way in Paint and has the mouse. Call desktop_paint with action status until it is done, or with action stop to end it.");
      }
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
        if (spec.replay) this.did(spec.replay(t, result));
        if (spec.input) this.failing = { text: "", times: 0 };
        return result;
      } catch (err) {
        this._record({ kind: spec.kind, text, app: t.win && t.win.appName, status: "failed", detail: clip(err.message, 200) });
        throw this._stuck(text, err);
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

  /** The same step failing again and again: say so, or a model may try it forever. */
  _stuck(text, err) {
    this.failing = { text, times: this.failing.text === text ? this.failing.times + 1 : 1 };
    if (this.failing.times >= STUCK_AFTER && this.enabled && !this.halted && !this.paused) {
      err.message += ` This same step has now failed ${this.failing.times} times: don't repeat it. Look with desktop_screenshot, then try another way or tell the user what is in the way.`;
    }
    return err;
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
  // The bar may lie over the point: let the click through it.
  _at(pt) { this.hud.clearPath(pt.x, pt.y); return this._h("at", pt); }

  /* --- the tools -------------------------------------------------------------- */
  async screenshot({ display, window_handle: windowHandle, region } = {}, { max = 1600, quality = 78 } = {}) {
    const part = region ? this._region(region) : null;       // a close-up is of the screen
    const handle = part ? null : windowHandle;
    return this.step({
      kind: "screenshot", input: false,
      target: async () => (handle ? { win: await this._window(handle) } : {}),
      perform: async () => {
        const shot = await this._h("screenshot", {
          display: Number.isInteger(display) ? display : -1, handle: handle ? Number(handle) : 0,
          ...(part ? { region: part } : {}), max, quality, hide: policy.hiddenApps(this.rules), self: [...this.selfPids()].filter(Number.isInteger),
        });
        this.lastShot = { width: shot.width, height: shot.height, scale: shot.scale, origin: shot.origin, handle: handle ? Number(handle) : 0 };
        return shot;
      },
    });
  }

  // Two corners in the last screenshot's pixels, as a place on the screen: [left, top, width, height].
  _region(region) {
    if (!Array.isArray(region) || region.length !== 4) throw new Error("region is [left, top, right, bottom] in the last screenshot's pixels.");
    const a = policy.toScreen(this.lastShot, region[0], region[1]), b = policy.toScreen(this.lastShot, region[2], region[3]);
    if (b.x - a.x < MIN_REGION || b.y - a.y < MIN_REGION) throw new Error("That region is too small, or its corners are the wrong way round: left, top, right, bottom.");
    return [a.x, a.y, b.x - a.x, b.y - a.y];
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
      replay: (t) => actedOn(item, action, text, t.win),
      show: () => this.hud.effect({ type: "pointer", x: pt[0], y: pt[1], kind: kindOf[action] || "move", ms: GLIDE_MS }),
      perform: async () => {
        this.hud.clearPath(pt[0], pt[1]);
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
      show: () => this.hud.effect({ type: "pointer", x: pt.x, y: pt.y, kind: count === 2 ? "double" : btn === "right" ? "right" : "left", ms: GLIDE_MS }),
      perform: async () => {
        const r = await this._h("click", { x: pt.x, y: pt.y, button: btn, count, glide: GLIDE_MS });
        this.lastPointer = { ...pt, t: Date.now() };
        return r;
      },
      replay: () => ({ do: "click" }),
    });
  }

  async drag({ from_x, from_y, to_x, to_y } = {}) {
    const a = policy.toScreen(this.lastShot, from_x, from_y);
    const b = policy.toScreen(this.lastShot, to_x, to_y);
    return this.step({
      kind: "drag", input: true,
      target: async () => { const w = await this._landing(a); return { win: w, label: w.element && w.element.name, near: [a.x, a.y] }; },
      show: () => { this.hud.clearPath(b.x, b.y); this.hud.effect({ type: "drag", x1: a.x, y1: a.y, x2: b.x, y2: b.y }); },
      perform: async () => {
        this.dragging = true;
        try {
          const r = await this._h("drag", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, glide: 240 });
          this.lastPointer = { ...b, t: Date.now() };
          return r;
        } finally { this.dragging = false; }
      },
      replay: () => ({ do: "drag" }),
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
      show: () => { if (pt) this.hud.effect({ type: "pointer", x: pt.x, y: pt.y, kind: "move", ms: GLIDE_MS }); },
      perform: async () => {
        const r = await this._h("scroll", { ...(pt || {}), direction: dir, amount: Math.max(1, Math.min(Number(amount) || 5, 50)), glide: pt ? 200 : 0 });
        if (pt) this.lastPointer = { ...pt, t: Date.now() };
        return r;
      },
      replay: (t) => ({ do: pt ? "click" : "scroll", direction: dir, amount, app: t.win.appName }),
    });
  }

  async type({ text = "" } = {}) {
    const value = String(text);
    if (!value) throw new Error("Give the text to type.");
    if (value.length > MAX_TYPE) throw new Error(`That's more than ${MAX_TYPE} characters; type it in parts or use the clipboard.`);
    return this.step({
      kind: "type", input: true, details: { text: clip(value, 60), newline: /[\r\n]/.test(value) },
      target: async () => { const w = await this._foreground(); return { win: w, near: w.bounds ? center(w.bounds) : undefined }; },
      perform: async () => {
        const r = await this._h("type", { text: value }, STEP_TIMEOUT_MS);
        // Look in the box: what was typed is only called typed when it is there (null: the box can't be read).
        const { seen = null } = (await this._h("has_text", { text: value }).catch(() => null)) || {};
        return { ...r, seen, ...(seen === false ? { note: "The box doesn't hold exactly this text. Read it before going on; don't type it again blindly." } : {}) };
      },
      replay: (t, r) => ({ do: "type", text: value, app: t.win.appName, ...(r.seen === false ? { unsure: true } : {}) }),
    });
  }

  async key({ keys = "", repeat = 1 } = {}) {
    const combo = String(keys).trim();
    if (!/^[\w+ \-=[\];',./`\\]{1,40}$/.test(combo)) throw new Error("Keys look like ctrl+s, alt+tab, enter or f5.");
    return this.step({
      kind: "key", input: true, details: { keys: combo },
      target: async () => { const w = await this._foreground(); return { win: w, near: w.bounds ? center(w.bounds) : undefined }; },
      perform: () => this._h("key", { keys: combo, repeat: Math.max(1, Math.min(Number(repeat) || 1, 50)) }),
      replay: (t) => ({ do: "key", keys: combo, ...(Number(repeat) > 1 ? { repeat: Number(repeat) } : {}), app: t.win.appName }),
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

  async window({ window_handle: given, app = "", action = "focus", x, y, width, height } = {}) {
    const handle = given || (app ? await this.byName.window(app) : given);
    const act = ["focus", "minimize", "maximize", "restore", "close", "move", "left", "right"].includes(action) ? action : "focus";
    return this.step({
      kind: "window", input: true, details: { action: act },
      target: async () => { const w = await this._window(handle); return { win: w, label: clip(w.title, 60), near: w.bounds ? center(w.bounds) : undefined }; },
      perform: (t) => this._h("window", { handle: Number(t.win.handle), action: act, x, y, width, height }),
      replay: (t) => (act === "move" ? { do: "click" } : { do: "window", action: act, app: t.win.appName }),
    });
  }

  /** Open an app and wait until its window is in front, but no longer than waitMs. */
  async launchApp({ name = "", waitMs = OPEN_WAIT_MS } = {}) {
    const app = clip(name, 80);
    if (!app) throw new Error("Give the app's name, like Notepad, Excel or WhatsApp.");
    return this.step({
      kind: "launch", input: true, details: {},
      target: async () => ({ label: app }),
      replay: () => ({ do: "open_app", name: app }),
      perform: async () => {
        const before = await this._foreground().catch(() => null);
        const r = await this._h("launch", { name: app });
        const want = String(r.opened || app).toLowerCase().replace(/[^a-z0-9]/g, "");
        const matches = (w) => w && w.handle && [w.title, w.appName, w.app]
          .some((s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "").includes(want.slice(0, 12)));
        let fg = null;
        for (const since = Date.now(); Date.now() - since < waitMs;) {
          await new Promise((res) => setTimeout(res, OPEN_POLL_MS));
          fg = await this._foreground().catch(() => null);
          // With the app already in front, give its new window a moment to come before taking the old one.
          const old = matches(fg) && before && String(fg.handle) === String(before.handle);
          if (matches(fg) && !(old && Date.now() - since < SAME_WINDOW_MS)) break;
          if (old) continue;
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
        return { ...r, shown: !!matches(fg), window: fg && fg.handle ? { handle: fg.handle, app: fg.appName, title: fg.title } : null };
      },
    });
  }

  /** Open an app and read its window. */
  async openApp({ name = "" } = {}) {
    const opened = await this.launchApp({ name });
    // Its parts come back with it, so Helios can act at once without another round trip.
    return opened.window ? { ...opened, ...(await this.readSoon(opened.window.handle)) } : opened;
  }

  /** Read a window that is still opening. A Store app shows its frame before its content (and
      before it's listed), so try again briefly until ready(read) says its parts are there. */
  async readSoon(handle, ready = (r) => r.elements.length >= OPEN_MIN_PARTS, waitMs = OPEN_READ_MS) {
    const until = Date.now() + waitMs;
    let read = null, readError = null;
    for (;;) {
      try {
        read = await this.read({ window_handle: String(handle) });
        readError = null;
        if (ready(read)) break;
      } catch (err) { readError = err.message; }
      if (Date.now() > until || !this.enabled || this.halted || this.paused) break;
      await new Promise((res) => setTimeout(res, READ_POLL_MS));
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
    if (readAfter && this.enabled && !this.halted && !this.paused) {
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
      case "press": case "fill": case "check": case "expect": return this.byName[s.do](s);
      case "wait": return new Promise((res) => setTimeout(() => res("waited"), Math.max(0, Math.min(Number(s.ms) || 500, MAX_WAIT_MS))));
      default: {
        const r = this.quick && this.quick.runStep(s);
        if (r) return r;
        throw new Error("do is one of press, fill, check, expect, act, click, drag, scroll, type, key, window, open_app, read, wait, system, media, files, find_file, open_file, office.");
      }
    }
  }

  /**
   * Draw in Microsoft Paint (skills/paint-draw). windows, layout and check only look; plan and fix turn a
   * picture into strokes; marks and draw take the mouse. Those four go on after this returns, and status
   * and stop are about them. Returns what to say, and the picture a finished plan made, if any.
   */
  async paint(request = {}) {
    const { action } = request;
    if (action === "stop") {
      const was = this._stopPainting();
      return was ? "Stopped. What is on the canvas stays." : "No drawing was under way.";
    }
    if (action === "status") {
      await this.painter.wait(PAINT_WAIT_MS);
      return this._paintReport();
    }
    const draws = action === "draw" || action === "marks";
    const plans = action === "plan" || action === "fix";
    const about = request.hwnd === undefined || request.hwnd === null || request.hwnd === "" ? null : request.hwnd;
    const epoch = this.epoch;
    const said = await this.step({
      kind: draws ? "paint" : "read", input: draws, details: {},
      target: async () => {
        const win = about === null ? { appName: "Paint" } : await this._window(about);
        if (about !== null && String(win.app || "").toLowerCase() !== PAINT_APP) throw new Error("That window isn't Paint. Use action windows for the open Paint windows.");
        return { win, near: win.bounds ? center(win.bounds) : undefined };
      },
      perform: async (t) => {
        if (!draws && !plans) return this.painter.look(request);
        if (draws && about !== null) {
          await this._h("window", { handle: Number(t.win.handle), action: "focus" });
          await new Promise((r) => setTimeout(r, FOCUS_SETTLE_MS));
        }
        await this.painter.begin(request, () => epoch === this.epoch && this.enabled && !this.halted && !this.paused);
        return null;
      },
    });
    if (!draws && !plans) return said;
    await this.painter.wait(plans ? PAINT_WAIT_MS : PAINT_FIRST_MS);
    return this._paintReport();
  }

  _paintReport() {
    const picture = this.painter.picture;
    return picture ? { text: this.painter.report(), picture } : this.painter.report();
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
