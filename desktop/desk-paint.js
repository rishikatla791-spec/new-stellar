/* Drawing in Microsoft Paint: runs the paint-draw skill's scripts. picture.py turns any picture
   into a plan of strokes, and later one that repairs what came out differently (plan, fix);
   paint.py draws a plan with the mouse.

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
const os = require("node:os");
const path = require("node:path");

const SCRIPT = path.resolve(__dirname, "..", "skills", "paint-draw", "scripts", "paint.py");
const PLANNER = path.join(path.dirname(SCRIPT), "picture.py");
const WORK_DIR = path.join(os.homedir(), ".vormir", "paint");
const PYTHONS = [["py", "-3.12"], ["py", "-3"], ["python"]];
const PROBE = "import numpy,cv2,scipy,sys;print(sys.executable)";
const PROBE_MS = 30000;
const LOOK_MS = 60000;                // windows, layout and check answer within seconds
const LET_GO_MS = 1500;               // a drawing told to end that is still there after this is killed
const KEEP_LINES = 400;
const SHOW_LINES = 6;
const HAND_ACTIONS = ["marks", "draw"];
const PLAN_ACTIONS = ["plan", "fix"];
const MAX_MINUTES = 30;
const MAX_FOCUS = 12;
const LOOK_ACTIONS = ["windows", "layout", "check"];

const whole = (v, name) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number, 0 or more.`);
  return String(n);
};

const box = (v, name) => {
  if (!Array.isArray(v) || v.length !== 4 || !v.every((n) => Number.isFinite(Number(n)) && n !== null) || !(Number(v[2]) > Number(v[0]) && Number(v[3]) > Number(v[1]))) {
    throw new Error(`${name} is [left, top, right, bottom] in the picture's own pixels.`);
  }
  // Joined to its option: a part that starts left of the picture has a minus sign.
  return v.map((n) => Math.round(Number(n))).join(",");
};

/** picture.py's arguments for plan and fix. folder: where the plan's files go, or are. */
function pictureArgs({ action, image, hwnd, minutes, focus = [], crop, paper } = {}, folder, exists = fs.existsSync) {
  const args = [action];
  if (action === "plan") {
    const file = String(image || "");
    if (!path.isAbsolute(file)) throw new Error("Give image: the full path of the picture to draw.");
    if (!exists(file)) throw new Error(`There is no picture at ${file}.`);
    args.push(file);
  } else if (!folder || !exists(path.join(folder, "target.json"))) {
    throw new Error("Give folder: the one action plan made for this drawing.");
  }
  if (hwnd === undefined || hwnd === null || hwnd === "") throw new Error("Give hwnd: the Paint window's number, from action windows.");
  args.push(folder, "--hwnd", whole(hwnd, "hwnd"));
  if (minutes !== undefined) {
    const m = Number(minutes);
    if (!(m >= 0.5 && m <= MAX_MINUTES)) throw new Error(`minutes is the drawing time, 0.5 to ${MAX_MINUTES}.`);
    args.push("--minutes", String(m));
  }
  // One box, or several.
  const boxes = Array.isArray(focus) && focus.length && !Array.isArray(focus[0]) ? [focus] : focus;
  if (!Array.isArray(boxes) || boxes.length > MAX_FOCUS) throw new Error(`focus is a list of up to ${MAX_FOCUS} boxes, each [left, top, right, bottom].`);
  for (const b of boxes) args.push(`--focus=${box(b, "Each focus box")}`);
  if (action === "plan" && crop !== undefined) args.push(`--crop=${box(crop, "crop")}`);
  if (action === "plan" && paper === true) args.push("--paper");
  return args;
}

/** paint.py's arguments for one request, or an error Helios can act on. */
function paintArgs({ action, plan, hwnd, at, from, to, pace, verify } = {}, exists = fs.existsSync) {
  if (action === "windows") return ["windows"];
  if (!LOOK_ACTIONS.includes(action) && !HAND_ACTIONS.includes(action)) {
    throw new Error("action is one of windows, plan, draw, status, fix, stop, layout, check, marks.");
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
  constructor({ script = SCRIPT, planner = PLANNER, workDir = WORK_DIR, start = spawn, look = run, onChange = () => {} } = {}) {
    this.script = script;
    this.planner = planner;
    this.workDir = workDir;
    this._spawn = start;
    this._look = look;
    this.onChange = onChange;
    this.python = null;
    this.proc = null;                  // the drawing, or the planning, under way
    this.hands = false;                // it has the mouse: a drawing
    this.folder = null;                // of the latest plan
    this.lines = [];
    this.startedAt = 0;
    this.result = null;                // how the last one ended: DONE ..., STOPPED ...
    this.waiters = new Set();
  }

  /** A drawing has the mouse. Planning doesn't count: it only calculates. */
  get busy() { return !!this.proc && this.hands; }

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

  /** The comparison a finished plan or fix made: the picture, what Paint will show, and where they differ. */
  get picture() {
    const file = !this.proc && !this.hands && this.folder && /^DONE/.test(this.result || "") ? path.join(this.folder, "compare.jpg") : null;
    return file && fs.existsSync(file) ? file : null;
  }

  /** Start plan, fix, marks or draw; it goes on after this returns. alive() says whether it may still start. */
  async begin(request, alive = () => true) {
    const hands = HAND_ACTIONS.includes(request.action);
    const folder = hands ? this.folder : this._folderFor(request);
    const args = hands ? paintArgs(request) : pictureArgs(request, folder);
    const python = await this.findPython();
    if (this.proc) throw new Error(`${this.hands ? "A drawing" : "Planning"} is already under way. Ask for action status.`);
    if (!alive()) throw new Error("Desktop was stopped, so the drawing didn't start.");
    const proc = this._spawn(python, ["-u", hands ? this.script : this.planner, ...args], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: environment() });
    proc.stdin.on("error", () => {});         // it ended first
    this.proc = proc;
    this.hands = hands;
    this.folder = folder;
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

  _folderFor({ action, folder }) {
    // A plan always gets a new folder of its own, so it can't overwrite anything.
    if (action === "fix" && folder && !path.isAbsolute(String(folder))) throw new Error("folder is a full path.");
    return action === "fix" ? (folder ? String(folder) : this.folder) : path.join(this.workDir, new Date().toISOString().replace(/\D/g, "").slice(0, 17));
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
    if (!this.hands) {
      if (this.proc) return "STILL PLANNING. It takes 10 to 60 seconds. Call status again.";
      const now = this.lines.find((l) => l.startsWith("The drawing in Paint now:"));
      return [this.result, ...(now ? [now] : []), ...(/^DONE/.test(this.result) ? [`Folder: ${this.folder}`] : [])].join("\n");
    }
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
    if (!this.hands) { try { proc.kill(); } catch (e) { /* already gone */ } return true; }
    proc.stdin.end();
    const timer = setTimeout(() => { try { proc.kill(); } catch (e) { /* already gone */ } }, LET_GO_MS);
    proc.once("close", () => clearTimeout(timer));
    return true;
  }
}

module.exports = { Painter, paintArgs, pictureArgs, SCRIPT, PLANNER };
