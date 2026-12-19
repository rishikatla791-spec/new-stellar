/* Drawing in Microsoft Paint: runs the paint-draw skill's scripts/paint.py.

   A drawing is thousands of mouse strokes over several minutes, far more than one step may
   take. So it goes on in a process of its own, kept here: the connector starts it as one
   step, Helios asks how far it is (wait), and Stop, the panic key, Pause or switching
   Desktop off kill it like any other step. paint.py itself stops on Esc and when the user
   moves the real mouse, and draws only while that Paint window is in front. Its stdin is a
   lifeline (--hand-back): when that closes, because it is stopped here or because Vormir quit
   or crashed, it lets go of the mouse button and ends at once. */
"use strict";

const { spawn, execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const SCRIPT = path.resolve(__dirname, "..", "skills", "paint-draw", "scripts", "paint.py");
const PYTHONS = [["py", "-3.12"], ["py", "-3"], ["python"]];
const PROBE = "import numpy,cv2,scipy,sys;print(sys.executable)";
const PROBE_MS = 30000;
const LOOK_MS = 60000;                // windows, layout and check answer within seconds
const LET_GO_MS = 1500;               // a drawing told to end that is still there after this is killed
const KEEP_LINES = 400;
const SHOW_LINES = 6;
const HAND_ACTIONS = ["marks", "draw"];
const LOOK_ACTIONS = ["windows", "layout", "check"];

const whole = (v, name) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number, 0 or more.`);
  return String(n);
};

/** paint.py's arguments for one request, or an error Helios can act on. */
function paintArgs({ action, plan, hwnd, at, from, to, pace, verify } = {}, exists = fs.existsSync) {
  if (action === "windows") return ["windows"];
  if (!LOOK_ACTIONS.includes(action) && !HAND_ACTIONS.includes(action)) {
    throw new Error("action is one of windows, layout, check, marks, draw, status, stop.");
  }
  if (hwnd === undefined || hwnd === null || hwnd === "") throw new Error("Give hwnd: the Paint window's number, from action windows.");
  const args = [action];
  if (action === "check" || action === "draw") {
    const file = String(plan || "");
    if (!path.isAbsolute(file) || !/\.json(\.gz)?$/i.test(file)) throw new Error("Give plan: the full path of a plan, a .json or .json.gz file.");
    if (!exists(file)) throw new Error(`There is no plan at ${file}.`);
    args.push(file);
  }
  args.push("--hwnd", whole(hwnd, "hwnd"));
  if (at !== undefined && at !== null && at !== "") {
    if (!/^\d{1,5},\d{1,5}$/.test(String(at).replace(/\s/g, ""))) throw new Error("at looks like 3,34: where the picture's corner goes on the canvas.");
    args.push("--at", String(at).replace(/\s/g, ""));
  }
  if (from !== undefined) args.push("--from", whole(from, "from"));
  if (to !== undefined) args.push("--to", whole(to, "to"));
  if (pace !== undefined) {
    const p = Number(pace);
    if (!(p >= 0.0005 && p <= 0.05)) throw new Error("pace is the seconds between mouse moves, 0.0005 to 0.05.");
    args.push("--pace", String(p));
  }
  if (verify === false) args.push("--no-verify");
  if (HAND_ACTIONS.includes(action)) args.push("--hand-back");
  return args;
}

const run = (file, args, timeout) => new Promise((resolve, reject) => {
  execFile(file, args, { windowsHide: true, timeout, env: environment(), encoding: "utf8" }, (err, out, errOut) => {
    if (err) reject(new Error(String(errOut || "").trim().split("\n").pop() || err.message)); else resolve(String(out).trim());
  });
});
const environment = () => ({ ...process.env, PYTHONUTF8: "1", PYTHONDONTWRITEBYTECODE: "1" });

class Painter {
  /** onChange(): the drawing started, moved on to its next layer, or ended. */
  constructor({ script = SCRIPT, start = spawn, look = run, onChange = () => {} } = {}) {
    this.script = script;
    this._spawn = start;
    this._look = look;
    this.onChange = onChange;
    this.python = null;
    this.proc = null;                  // the drawing under way
    this.lines = [];
    this.startedAt = 0;
    this.result = null;                // how the last one ended: DONE ..., STOPPED ...
    this.waiters = new Set();
  }

  get busy() { return !!this.proc; }

  /** The Python that has what the skill needs. Its own path, not the py launcher: killing that one isn't sure to stop it. */
  async findPython() {
    if (this.python) return this.python;
    const own = process.env.VORMIR_PAINT_PYTHON;
    for (const [file, ...args] of [...(own ? [[own]] : []), ...PYTHONS]) {
      try {
        this.python = await this._look(file, [...args, "-c", PROBE], PROBE_MS);
        return this.python;
      } catch (e) { /* the next one */ }
    }
    throw new Error("Drawing needs Python with numpy, opencv-python and scipy, and none was found. Tell the user: py -3.12 -m pip install numpy opencv-python scipy");
  }

  /** windows, layout or check: no mouse, answers at once. */
  async look(request) {
    const args = paintArgs(request);
    const python = await this.findPython();
    const said = await this._look(python, [this.script, ...args], LOOK_MS);
    return request.action === "windows" ? `${said}\nPlan with this Python: ${python}` : said;
  }

  /** Start marks or draw; it goes on after this returns. alive() says whether it may still start. */
  async begin(request, alive = () => true) {
    const args = paintArgs(request);
    const python = await this.findPython();
    if (this.proc) throw new Error("A drawing is already under way. Ask for action status.");
    if (!alive()) throw new Error("Desktop was stopped, so the drawing didn't start.");
    const proc = this._spawn(python, ["-u", this.script, ...args], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: environment() });
    proc.stdin.on("error", () => {});         // it ended first
    this.proc = proc;
    this.lines = [];
    this.result = null;
    this.startedAt = Date.now();
    let rest = "";
    const read = (chunk) => {
      const parts = (rest + chunk).split(/\r?\n/);
      rest = parts.pop();
      const fresh = parts.filter((l) => l.trim());
      if (!fresh.length || this.proc !== proc) return;
      this.lines = [...this.lines, ...fresh].slice(-KEEP_LINES);
      this.onChange();
    };
    for (const stream of [proc.stdout, proc.stderr]) { stream.setEncoding("utf8"); stream.on("data", read); }
    proc.on("error", (err) => this._end(proc, `STOPPED: it couldn't start (${err.message})`));
    proc.on("close", () => {                  // all its output has been read
      if (rest.trim()) read("\n");
      this._end(proc, [...this.lines].reverse().find((l) => /^(DONE|STOPPED)/.test(l)) || `STOPPED: ${this.lines[this.lines.length - 1] || "it ended without a word"}`);
    });
    this.onChange();
  }

  _end(proc, how) {
    if (this.proc !== proc) return;
    this.proc = null;
    this.result = how;
    for (const done of [...this.waiters]) done();
    this.onChange();
  }

  /** Resolves when the drawing ends, or after ms. */
  wait(ms) {
    if (!this.proc) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); this.waiters.delete(done); resolve(); };
      const timer = setTimeout(done, ms);
      this.waiters.add(done);
    });
  }

  /** The layer it is on, for the bar: "shade". */
  get layer() {
    const last = [...this.lines].reverse().find((l) => /^\d+ .+ \d+ \d+s$/.test(l));
    return last ? last.replace(/^\d+ /, "").replace(/ \d+ \d+s$/, "").replace(/ \d+$/, "") : "";
  }

  report() {
    if (!this.proc && !this.result) return "Nothing has been drawn since Vormir started.";
    const seconds = Math.round((Date.now() - this.startedAt) / 1000);
    const head = this.proc ? `STILL DRAWING, ${seconds} s so far. Call status again until it says DONE or STOPPED.` : this.result;
    const plan = this.lines.find((l) => /^\d+ groups, /.test(l));
    const recent = this.lines.filter((l) => l !== plan && l !== this.result).slice(-SHOW_LINES);
    return [head, ...(plan ? [plan] : []), ...(recent.length ? ["Last finished (group, layer, strokes, time):", ...recent] : [])].join("\n");
  }

  /** Stop it now. True if one was under way: then the mouse button may still be down. */
  kill() {
    const proc = this.proc;
    if (!proc) return false;
    this._end(proc, "STOPPED: it was stopped from Vormir.");
    proc.stdin.end();
    const timer = setTimeout(() => { try { proc.kill(); } catch (e) { /* already gone */ } }, LET_GO_MS);
    proc.once("close", () => clearTimeout(timer));
    return true;
  }
}

module.exports = { Painter, paintArgs, SCRIPT };
