/* node --test desktop/test */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DesktopConnector } = require("../desk-connector");
const { chatOpened, QuickTools, QUICK_TOOLS, levelFrom, onOff } = require("../desk-quick");
const policy = require("../desk-policy");
const os = require("node:os");
const path = require("node:path");

function setup({ mode = "never", allow = true, sys = {}, run, fg = { app: "whatsapp.root.exe", appName: "WhatsApp", title: "WhatsApp", handle: 7 }, files = {} } = {}) {
  const log = { asked: [], sys: [], links: [], opened: [] };
  const hud = { state() {}, effect() {}, ask: async (a) => { log.asked.push(a); return allow; }, cancelAsk() {}, hide() {}, show() {}, handles: () => new Set() };
  const helper = { start: async () => ({}), kill() {}, call: async (op) => (op === "foreground" ? fg : op === "windows" ? [fg] : op === "ui_read" ? { window: fg, elements: [{ id: 1, role: "edit", name: "Type a message" }], total: 1 } : {}) };
  const system = { start: async () => ({}), kill() { log.killed = true; }, call: async (op, a) => { log.sys.push([op, a]); return typeof sys[op] === "function" ? sys[op](a) : sys[op]; } };
  const desktop = new DesktopConnector({ helper, system, hud, send() {}, selfPids: () => new Set(), dataDir: () => path.join(os.tmpdir(), "vx-none-" + process.pid) });
  desktop.rules = policy.withMode(policy.cleanRules({}), mode);
  desktop.enabled = true;
  const quick = new QuickTools({ desktop, system, run, files, open: async (p) => { log.opened.push(p); return ""; }, openLink: async (u) => { log.links.push(u); }, service: async (n, a) => `${n}:${a.action}` });
  desktop.quick = quick;
  return { desktop, quick, log };
}

test("levels: exact, relative, kept in range, nonsense refused", () => {
  assert.equal(levelFrom("40", 10), 40);
  assert.equal(levelFrom("+10", 95), 100);
  assert.equal(levelFrom("-30%", 20), 0);
  assert.equal(levelFrom(55, 0), 55);
  for (const bad of ["loud", "", undefined, "1e3", "5000"]) assert.throws(() => levelFrom(bad, 0));
  assert.equal(onOff(true), true);
  assert.throws(() => onOff("maybe"));
});

test("never mode asks nothing; risky asks only for risky changes; every asks for each change but not for looking", async () => {
  const sys = { info: { battery: "90%" }, volume: { volume: 30 }, wifi: { state: "off" } };
  const doAll = async (q) => { await q.systemTool({ action: "info" }); await q.systemTool({ action: "volume", value: "30" }); await q.systemTool({ action: "wifi", value: "off" }); };
  for (const [mode, asks] of [["never", 0], ["risky", 1], ["every", 2]]) {
    const { quick, log } = setup({ mode, sys });
    await doAll(quick);
    assert.equal(log.asked.length, asks, mode);
  }
});

test("a no means nothing happens", async () => {
  const { quick, log } = setup({ mode: "risky", allow: false, files: { remove: () => assert.fail("deleted") } });
  await assert.rejects(quick.filesTool({ action: "delete", path: "Documents\\a.txt" }), /said no/);
  await assert.rejects(quick.systemTool({ action: "wifi", value: "off" }), /said no/);
  assert.equal(log.sys.length, 0);
});

test("switched off or paused, nothing runs; Stop kills the system helper too", async () => {
  const { desktop, quick, log } = setup({ sys: { volume: { volume: 1 } } });
  desktop.paused = "you moved the mouse";
  await assert.rejects(quick.systemTool({ action: "volume", value: "1" }), /paused/);
  desktop.paused = null;
  desktop.stop("test");
  assert.ok(log.killed);
  await assert.rejects(quick.systemTool({ action: "volume", value: "1" }), /off/);
  assert.equal(log.sys.length, 0);
});

test("relative volume reads the level first", async () => {
  const { quick, log } = setup({ sys: { volume: (a) => ({ volume: a && a.level !== undefined ? a.level : 50 }) } });
  assert.equal(await quick.systemTool({ action: "volume", value: "+10" }), "The volume is now 60%.");
  assert.deepEqual(log.sys[1], ["volume", { level: 60 }]);
});

test("docker runs fixed commands, refuses odd names, explains when it is off", async () => {
  const calls = [];
  const { quick } = setup({ run: (cmd, argv, o, done) => { calls.push([cmd, ...argv]); done(null, "web\tnginx\tUp\n", ""); } });
  assert.match(await quick.docker({ action: "containers" }), /web/);
  assert.equal(await quick.docker({ action: "stop", container: "web" }), "web: stop done.");
  assert.deepEqual(calls[1], ["docker", "stop", "web"]);
  for (const bad of ["--help", "a b", "", "$(x)"]) await assert.rejects(quick.docker({ action: "stop", container: bad }), /Give container/);
  await assert.rejects(quick.docker({ action: "rm", container: "web" }), /action is/);
  const off = setup({ run: (c, a, o, done) => done(new Error("x"), "", "failed to connect to the docker API at npipe") });
  await assert.rejects(off.quick.docker({}), /isn't running/);
});

test("whatsapp fills the message in but never sends, and keeps the app's rule", async () => {
  const { desktop, quick, log } = setup();
  const r = await quick.whatsapp({ phone: "+91 98765-43210", text: "Hi & bye" });
  assert.deepEqual(log.links, ["whatsapp://send?phone=919876543210&text=Hi%20%26%20bye"]);
  assert.equal(r.window.handle, 7);
  assert.equal(r.ready, false, "a message box without the text may be another chat's");
  await assert.rejects(quick.whatsapp({ phone: "mum" }), /Give phone/);
  desktop.rules = policy.withAppLevel(desktop.rules, "whatsapp.root.exe", "hidden");
  await assert.rejects(quick.whatsapp({ phone: "919876543210" }), /hid WhatsApp/);
  assert.equal(log.links.length, 1);
});

test("whatsapp: the chat that was already open is never taken for the one asked for", () => {
  const box = (name, value = "") => ({ role: "edit", name: `Type a message to ${name}`, value });
  const notice = { role: "text", name: "Starting chat" };
  const read = (...elements) => ({ elements });
  const c = chatOpened("Hi  there");
  c.before(read(box("Ann")));
  assert.equal(c.now(read(box("Ann"))), false);
  assert.equal(c.now(read(box("Ann"), notice)), false);
  assert.equal(c.now(read(box("Bob", "Hi there"), notice)), false);
  assert.equal(c.now(read(box("Bob", "Hi there"))), true);
  assert.equal(c.chat(), "Bob");
  const plain = chatOpened("");
  plain.before(read(box("Ann")));
  assert.equal(plain.now(read(box("Ann"))), false);
  assert.equal(plain.now(read(box("Bob"))), true);
  const cold = chatOpened("");
  cold.before(null);
  assert.equal(cold.now(read(box("Ann"))), false, "WhatsApp just started: this may be the chat it had open last");
  assert.equal(cold.now(read(box("Ann"), notice)), false);
  assert.equal(cold.now(read(box("Bob"))), true);
  const draft = chatOpened("Hi");
  draft.before(read(box("Ann", "Hi")));
  assert.equal(draft.now(read(box("Ann", "Hi"))), false, "the same words were already there");
  assert.equal(draft.same(), true);
  assert.equal(draft.extra(), false);
  const joined = chatOpened("Hi");
  joined.before(read(box("Ann")));
  assert.equal(joined.now(read(box("Bob", "an old draft Hi"))), true);
  assert.equal(joined.extra(), true, "an earlier draft would be sent too");
});

test("Office crashing once starts over; any other failure is told", async () => {
  const { quick, desktop } = setup();
  const told = [];
  let calls = 0, fail = "The RPC server is unavailable. (Exception from HRESULT: 0x800706BA)";
  quick.office = { kill: () => told.push("kill"), call: async () => { calls += 1; if (calls === 1) throw new Error(fail); return { made: "1 slides" }; } };
  desktop.stepEpoch = desktop.epoch;
  assert.deepEqual(await quick._office("slides", {}), { made: "1 slides" });
  assert.deepEqual(told, ["kill"]);
  calls = 0; fail = "That folder is read only.";
  await assert.rejects(quick._office("slides", {}), /read only/);
  assert.equal(calls, 1);
});

test("desktop_run takes the quick tools as steps", async () => {
  const { desktop } = setup({ sys: { volume: { volume: 20 }, theme: { theme: "dark" } } });
  const r = await desktop.run({ steps: [{ do: "system", action: "volume", value: "20" }, { do: "system", action: "theme", value: "dark" }, { do: "nonsense" }], read_after: false });
  assert.equal(r.done.length, 2);
  assert.match(r.failed, /Step 3/);
});

test("every tool says what it takes, and names are unique", () => {
  assert.equal(new Set(QUICK_TOOLS.map((t) => t.name)).size, QUICK_TOOLS.length);
  for (const t of QUICK_TOOLS) { assert.ok(t.description && t.inputSchema.type === "object"); assert.ok(["desktop", "services"].includes(t.connector)); }
});
