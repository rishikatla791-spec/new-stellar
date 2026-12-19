/* node --test desktop/test/ : no Paint and no mouse; the drawing process is a stand-in. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { Painter, paintArgs, pictureArgs, SCRIPT, PLANNER } = require("../desk-paint");
const { DesktopConnector } = require("../desk-connector");

const PLAN = path.resolve(os.tmpdir(), "plan.json");
const paintWin = { handle: 42, app: "mspaint.exe", appName: "Paint", title: "Untitled - Paint", pid: 5, bounds: [0, 0, 100, 100] };
const notepad = { handle: 7, app: "notepad.exe", appName: "Notepad", title: "x", pid: 6, bounds: [0, 0, 100, 100] };

function fakeProc() {
  const stream = () => Object.assign(new EventEmitter(), { setEncoding() {} });
  const proc = Object.assign(new EventEmitter(), { stdout: stream(), stderr: stream(), stdin: new EventEmitter(), ended: 0, killed: 0 });
  proc.stdin.end = () => { proc.ended += 1; setImmediate(() => proc.emit("close")); };
  proc.kill = () => { proc.killed += 1; proc.emit("close"); };
  proc.say = (text) => proc.stdout.emit("data", text);
  return proc;
}

function setup(t, answers = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vx-paint-"));
  fs.writeFileSync(path.join(dir, "plan.json"), "[]");
  const calls = [], started = [], looked = [];
  const helper = { start: async () => {}, kill: () => calls.push("kill"),
    call: async (op, args) => { calls.push(op); const a = { windows: [paintWin, notepad], ...answers }[op]; return typeof a === "function" ? a(args) : a || {}; } };
  const hud = { show() {}, hide() {}, cancelAsk() {}, clearPath() {}, effect() {}, handles: () => new Set(), state() {}, ask: async () => false };
  const painter = new Painter({
    workDir: path.join(dir, "work"),
    start: (file, args) => { const proc = fakeProc(); started.push({ file, args, proc }); return proc; },
    look: async (file, args) => { looked.push(args); return args.includes("-c") ? "C:\\py\\python.exe" : "42  Untitled - Paint"; },
  });
  const desk = new DesktopConnector({ helper, painter, hud, dataDir: () => dir, selfPids: () => new Set([1]), send: () => {} });
  t.after(() => { desk.setEnabled(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });
  desk.setEnabled(true);
  return { desk, calls, started, looked, painter, plan: path.join(dir, "plan.json") };
}
const until = async (ok) => { for (let i = 0; i < 200 && !ok(); i += 1) await new Promise((r) => setTimeout(r, 5)); assert.ok(ok(), "it never happened"); };
/** Start a drawing and leave it under way. */
async function drawing(s, extra = {}) {
  const reply = s.desk.paint({ action: "draw", hwnd: "42", plan: s.plan, ...extra });
  await until(() => s.started.length === 1);
  return { proc: s.started[0].proc, args: s.started[0].args, reply };
}

test("the skill's scripts are where the painter looks for them", () => assert.ok(fs.existsSync(SCRIPT) && fs.existsSync(PLANNER)));

test("a draw request becomes paint.py's arguments, handing back a moved mouse", () => {
  assert.deepEqual(paintArgs({ action: "draw", hwnd: "42", plan: PLAN, at: "3, 34", from: 6, to: 9, verify: false }, () => true),
    ["draw", PLAN, "--hwnd", "42", "--at", "3,34", "--from", "6", "--to", "9", "--no-verify", "--hand-back"]);
  assert.deepEqual(paintArgs({ action: "windows" }), ["windows"]);
  assert.ok(!paintArgs({ action: "check", hwnd: 42, plan: PLAN }, () => true).includes("--hand-back"));
});

test("a request that can't work is refused with what to give instead", () => {
  const no = (request, why, exists = () => true) => assert.throws(() => paintArgs(request, exists), why);
  no({ action: "erase" }, /action is one of/);
  no({ action: "draw", plan: PLAN }, /Give hwnd/);
  no({ action: "draw", hwnd: "42 --x", plan: PLAN }, /whole number/);
  no({ action: "draw", hwnd: 42, plan: "plan.json" }, /full path/);
  no({ action: "draw", hwnd: 42, plan: path.resolve("notes.txt") }, /full path of a plan/);
  no({ action: "draw", hwnd: 42, plan: PLAN }, /no plan at/, () => false);
  no({ action: "draw", hwnd: 42, plan: PLAN, at: "--hwnd" }, /at looks like/);
  no({ action: "draw", hwnd: 42, plan: PLAN, pace: 9 }, /pace/);
});

test("a drawing brings Paint forward, goes on by itself, and shows on the stone", async (t) => {
  const s = setup(t);
  const { proc, args, reply } = await drawing(s);
  assert.ok(s.calls.includes("window"));
  assert.ok(args.includes("--hand-back"));
  proc.say("3 groups, 30 strokes, about 9 s, picture corner at (0, 0) on the canvas\nsize 9 -> 9\n0 shade 0 12");
  proc.say("9 8s\n");                                          // a line in two pieces
  assert.equal(s.desk.snapshot().state, "acting");
  assert.equal(s.desk.snapshot().acting, "Draw in Paint: shade");
  assert.match(s.painter.report(), /^STILL DRAWING/);
  proc.say("DONE 30 strokes in 9s\n");
  proc.emit("close");
  assert.match(await reply, /^DONE 30 strokes in 9s\n3 groups/);
  assert.notEqual(s.desk.snapshot().state, "acting");
});

test("while it draws Helios may look, but not take the mouse", async (t) => {
  const s = setup(t, { foreground: notepad, screenshot: { width: 10, height: 10, scale: 1, origin: [0, 0] } });
  const { proc, reply } = await drawing(s);
  await s.desk.screenshot({});
  await assert.rejects(s.desk.type({ text: "x" }), /drawing is under way/);
  await assert.rejects(s.desk.paint({ action: "draw", hwnd: 42, plan: s.plan }), /drawing is under way/);
  proc.say("DONE 1 strokes in 1s\n"); proc.emit("close");
  await reply;
  await s.desk.type({ text: "x" });
});

for (const [how, stop] of [["Stop", (d) => d.halt()], ["switching Desktop off", (d) => d.setEnabled(false)], ["the panic key", (d) => d.stop("panic")],
  ["a pause", (d) => d.pause("x")], ["the stop action", (d) => d.paint({ action: "stop" })], ["a reply that is stopped", (d) => d.turn("idle")]]) {
  test(`${how} kills a drawing and lets go of the mouse button`, async (t) => {
    const s = setup(t);
    s.desk.asked();
    const { proc, reply } = await drawing(s);
    s.calls.length = 0;
    await stop(s.desk);
    assert.equal(proc.ended, 1);
    assert.equal(s.painter.busy, false);
    await until(() => s.calls.includes("release"));
    assert.match(await reply, /^STOPPED/);
  });
}

test("a finished reply leaves the drawing going", async (t) => {
  const s = setup(t);
  s.desk.asked();
  const { proc, reply } = await drawing(s);
  s.desk.turn("done", "It is being drawn.");
  assert.equal(proc.ended, 0);
  proc.say("DONE 1 strokes in 1s\n"); proc.emit("close");
  await reply;
});

test("when the user moves the mouse, Desktop pauses and the report says where to carry on", async (t) => {
  const s = setup(t);
  const { proc, reply } = await drawing(s);
  proc.say("STOPPED in group 5: the user moved the mouse. Carry on with --from 5\n");
  proc.emit("close");
  assert.match(await reply, /--from 5/);
  assert.equal(s.desk.snapshot().paused, "you moved the mouse");
  await assert.rejects(s.desk.paint({ action: "draw", hwnd: 42, plan: s.plan, from: 5 }), /paused/);
});

test("the drawing's own mouse moves aren't taken for the user's", async (t) => {
  const s = setup(t, { foreground: notepad, cursor: { x: 900, y: 900 } });
  const { proc, reply } = await drawing(s);
  s.desk.lastPointer = { x: 1, y: 1, t: Date.now() };
  proc.say("DONE 1 strokes in 1s\n"); proc.emit("close");
  await reply;
  await s.desk.type({ text: "x" });
  assert.equal(s.desk.snapshot().paused, null);
});

test("a drawing that doesn't end when told to is killed", async (t) => {
  const s = setup(t);
  const { proc, reply } = await drawing(s);
  proc.stdin.end = () => {};
  s.desk.halt();
  await reply;
  await new Promise((r) => setTimeout(r, 1700));
  assert.equal(proc.killed, 1);
});

test("it only ever draws in a Paint window", async (t) => {
  const s = setup(t);
  await assert.rejects(s.desk.paint({ action: "draw", hwnd: 7, plan: s.plan }), /isn't Paint/);
  assert.equal(s.started.length, 0);
});

test("windows says which Python to plan with; a script that breaks says why", async (t) => {
  const s = setup(t);
  assert.match(await s.desk.paint({ action: "windows" }), /Plan with this Python: C:\\py\\python\.exe/);
  const { proc, reply } = await drawing(s);
  proc.stderr.emit("data", "STOPPED: zoom is 50.0 %: set it to 100 %\n");
  proc.emit("close");
  assert.match(await reply, /^STOPPED: zoom is 50/);
});

test("a plan request becomes picture.py's arguments", () => {
  const yes = () => true, img = path.resolve("cat.png");
  assert.deepEqual(pictureArgs({ action: "plan", image: img, hwnd: "42", minutes: 8, focus: [[10, 20, 30.4, 40], [-5, 0, 9, 9]], crop: [0, 0, 5, 5], paper: true }, "W", yes),
    ["plan", img, "W", "--hwnd", "42", "--minutes", "8", "--focus=10,20,30,40", "--focus=-5,0,9,9", "--crop=0,0,5,5", "--paper"]);
  assert.deepEqual(pictureArgs({ action: "fix", hwnd: 42, focus: [1, 2, 3, 4] }, "W", yes), ["fix", "W", "--hwnd", "42", "--focus=1,2,3,4"]);
  const no = (request, why, exists = yes, folder = "W") => assert.throws(() => pictureArgs(request, folder, exists), why);
  no({ action: "plan", image: "cat.png", hwnd: 42 }, /full path/);
  no({ action: "plan", image: img, hwnd: 42 }, /no picture at/, () => false);
  no({ action: "plan", image: img }, /Give hwnd/);
  no({ action: "plan", image: img, hwnd: 42, minutes: 500 }, /minutes/);
  no({ action: "plan", image: img, hwnd: 42, focus: [[5, 5, 1, 1]] }, /Each focus box/);
  no({ action: "plan", image: img, hwnd: 42, focus: "face" }, /focus is a list/);
  no({ action: "fix", hwnd: 42 }, /Give folder/, yes, null);
});

test("a plan never goes into a folder that was asked for, so it overwrites nothing", async (t) => {
  const s = setup(t);
  const img = path.join(path.dirname(s.plan), "cat.png");
  fs.writeFileSync(img, "x");
  await s.painter.begin({ action: "plan", hwnd: 42, image: img, folder: path.dirname(s.plan) });
  assert.equal(path.basename(path.dirname(s.started[0].args[4])), "work");
});

test("planning leaves the mouse free, shows its picture when done, and fix uses its folder", async (t) => {
  const s = setup(t, { foreground: notepad });
  const img = path.join(path.dirname(s.plan), "cat.png");
  fs.writeFileSync(img, "x");
  const reply = s.desk.paint({ action: "plan", hwnd: 42, image: img });
  await until(() => s.started.length === 1);
  const { proc, args } = s.started[0], folder = args[4];
  assert.equal(args[1], PLANNER);
  assert.ok(!args.includes("--hand-back"));
  assert.ok(!s.calls.includes("window"));                    // Paint isn't brought forward for it
  assert.match(s.painter.report(), /^STILL PLANNING/);
  await s.desk.type({ text: "x" });                          // not refused
  await assert.rejects(s.desk.paint({ action: "draw", hwnd: 42, plan: s.plan }), /Planning is already under way/);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "compare.jpg"), "j");
  fs.writeFileSync(path.join(folder, "target.json"), "{}");
  proc.say("coat 16 px: 20 s\nDONE plan.json: 100 groups\n"); proc.emit("close");
  const r = await reply;
  assert.match(r.text, /^DONE plan\.json/);
  assert.ok(r.text.includes(`Folder: ${folder}`));
  assert.equal(r.picture, path.join(folder, "compare.jpg"));
  const fix = s.desk.paint({ action: "fix", hwnd: 42 });
  await until(() => s.started.length === 2);
  assert.deepEqual(s.started[1].args.slice(1, 4), [PLANNER, "fix", folder]);
  s.desk.halt();
  assert.equal(s.started[1].proc.killed, 1);
  assert.ok(!s.calls.includes("release"));                   // it never held the mouse
  assert.match(await fix, /^STOPPED/);
});

test("nothing is drawn with Desktop off", async (t) => {
  const s = setup(t);
  s.desk.setEnabled(false);
  await assert.rejects(s.desk.paint({ action: "draw", hwnd: 42, plan: s.plan }), /off/);
});

test("a close-up is a part of the last screenshot, in screen pixels, and clicks on it land right", async (t) => {
  const asked = [];
  const s = setup(t, { screenshot: (a) => { asked.push(a.region); return a.region ? { width: 400, height: 200, scale: 2, origin: [a.region[0], a.region[1]] } : { width: 1600, height: 900, scale: 0.5, origin: [0, 0] }; } });
  await assert.rejects(s.desk.screenshot({ region: [0, 0, 100, 100] }), /screenshot first/);
  await s.desk.screenshot({});
  await s.desk.screenshot({ region: [100, 50, 200, 100] });
  assert.deepEqual(asked, [undefined, [200, 100, 200, 100]]);
  assert.deepEqual(s.desk.lastShot.origin, [200, 100]);
  await assert.rejects(s.desk.screenshot({ region: [50, 50, 40, 60] }), /wrong way round|too small/);
  await assert.rejects(s.desk.screenshot({ region: "x" }), /region is/);
});
