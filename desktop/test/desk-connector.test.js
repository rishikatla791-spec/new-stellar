/* node --test desktop/test/ */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DesktopConnector } = require("../desk-connector");

function setup(t, answers = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vx-desk-"));
  const calls = [];
  const states = [];
  const helper = {
    start: async () => {}, kill: () => calls.push("kill"),
    call: async (op, args) => { calls.push(op); const a = answers[op]; return typeof a === "function" ? a(args) : a || {}; },
  };
  const hud = {
    show() {}, hide() {}, cancelAsk() {}, clearPath: () => calls.push("clearPath"), effect: (e) => calls.push(`effect:${e.type}`),
    handles: () => new Set(), state: (s) => states.push(s.state), ask: async () => { calls.push("ask"); return false; },
  };
  const desk = new DesktopConnector({ helper, hud, dataDir: () => dir, selfPids: () => new Set([1]), send: () => {} });
  t.after(() => { desk.setEnabled(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });
  return { desk, calls, states, dir };
}
const terminal = { handle: 9, app: "powershell.exe", appName: "PowerShell", title: "PS", pid: 5, bounds: [0, 0, 10, 10] };

test("switching on gives full access at once: a terminal is usable and nothing asks", async (t) => {
  const { desk, calls, dir } = setup(t, { foreground: terminal });
  desk.setEnabled(true);
  await desk.type({ text: "dir\n" });
  assert.ok(calls.includes("type"));
  assert.ok(!calls.includes("ask"));
  assert.ok(!fs.existsSync(path.join(dir, "desktop-rules.json")));
});

test("reading and typing draw nothing on the screen", async (t) => {
  const { desk, calls } = setup(t, { foreground: terminal, ui_read: { window: terminal, elements: [] } });
  desk.setEnabled(true);
  await desk.read({});
  await desk.type({ text: "hi" });
  assert.deepEqual(calls.filter((c) => c.startsWith("effect")), []);
});

test("Stop ends the task but leaves Desktop on; the next request works again", async (t) => {
  const { desk } = setup(t, { foreground: terminal });
  desk.setEnabled(true);
  desk.asked();
  assert.equal(desk.snapshot().state, "thinking");
  desk.halt();
  assert.equal(desk.snapshot().state, "terminated");
  await assert.rejects(desk.type({ text: "x" }), /stopped/i);
  desk.turn("idle");
  assert.equal(desk.snapshot().enabled, true);
  desk.asked();
  await desk.type({ text: "x" });
});

test("a finished turn shows Completed with the reply, and clears a mouse pause", (t) => {
  const { desk } = setup(t);
  desk.setEnabled(true);
  desk.asked();
  desk.pause("you moved the mouse");
  assert.equal(desk.snapshot().state, "paused");
  desk.turn("done", "Opened **Spotify**.");
  const s = desk.snapshot();
  assert.equal(s.state, "completed");
  assert.equal(s.line, "Opened **Spotify**.");
  assert.equal(s.paused, null);
});

test("moving the mouse to write a new request doesn't pause it", async (t) => {
  const { desk } = setup(t, { foreground: terminal, cursor: { x: 900, y: 900 } });
  desk.setEnabled(true);
  desk.lastPointer = { x: 1, y: 1, t: Date.now() };
  desk.asked();
  await desk.type({ text: "x" });
  assert.equal(desk.snapshot().paused, null);
});

test("clicks clear the bar out of the way first", async (t) => {
  const { desk, calls } = setup(t, { at: { ...terminal, element: { name: "Go" } } });
  desk.setEnabled(true);
  desk.lastShot = { width: 100, height: 100, scale: 1, origin: [0, 0], handle: 0 };
  await desk.click({ x: 5, y: 5 });
  assert.ok(calls.indexOf("clearPath") >= 0 && calls.indexOf("clearPath") < calls.indexOf("at"));
});

test("after writing on the bar, the focus goes back to the user's app, not a Vormir layer", async (t) => {
  const vormir = { handle: 1, app: "electron.exe", pid: 1 }, chrome = { handle: 7, app: "chrome.exe", pid: 8 };
  const focused = [];
  const { desk } = setup(t, { windows: [vormir, { handle: 6, app: "old.exe", pid: 9, minimized: true }, chrome, terminal], window: (a) => { focused.push(a.handle); } });
  desk.setEnabled(true);
  await desk.refocus(() => true);
  assert.deepEqual(focused, [7]);
  await desk.refocus(() => false);                        // the user went elsewhere meanwhile
  assert.deepEqual(focused, [7]);
});

test("switching off kills the step in progress, however it is switched off", (t) => {
  const { desk, calls } = setup(t);
  desk.setEnabled(true);
  desk.setEnabled(false);
  assert.ok(calls.includes("kill"));
});

test("a message from Vormir's own box ends a stop without claiming a reply has begun", (t) => {
  const { desk } = setup(t);
  desk.setEnabled(true);
  desk.halt();
  desk.asked({ thinking: false });
  assert.equal(desk.snapshot().state, "ready");
});
