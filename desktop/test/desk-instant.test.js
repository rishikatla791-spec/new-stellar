/* node --test desktop/test */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DesktopConnector } = require("../desk-connector");
const { QuickTools } = require("../desk-quick");
const { Instant } = require("../desk-instant");
const { Reminders } = require("../desk-reminders");
const policy = require("../desk-policy");

const NOTEPAD = { handle: 5, app: "notepad.exe", appName: "Notepad", title: "Untitled - Notepad" };
const VORMIR = { handle: 9, app: "electron.exe", appName: "Vormir", title: "Vormir", pid: process.pid };

/** A pretend PC. `on` answers a helper call by name; every call is kept in log. */
function pc({ windows = [NOTEPAD], front = windows[0], on = {}, sys = {}, service, web } = {}) {
  const log = { calls: [], sys: [], links: [], service: [] };
  const state = { windows, front };
  const helper = { start: async () => ({}), kill() {}, call: async (op, a = {}) => {
    log.calls.push(op === "key" ? `key ${a.keys}` : op === "type" ? `type ${a.text}` : op === "window" ? `${a.action} ${a.handle}` : op === "launch" ? `launch ${a.name}` : op === "ui_act" ? `act ${a.element}` : op);
    if (on[op]) return on[op](a, state);
    return { foreground: state.front, windows: state.windows, start_apps: ["Notepad", "WhatsApp"], launch: { opened: a.name }, ui_read: { window: state.front, elements: [], total: 0 } }[op] || {};
  } };
  const hud = { state() {}, effect() {}, ask: async () => true, cancelAsk() {}, hide() {}, show() {}, handles: () => new Set(), clearPath() {} };
  const system = { start: async () => ({}), kill() {}, call: async (op, a) => { log.sys.push([op, a]); return typeof sys[op] === "function" ? sys[op](a) : sys[op] || {}; } };
  const desktop = new DesktopConnector({ helper, system, hud, send() {}, selfPids: () => new Set([process.pid]), dataDir: () => path.join(os.tmpdir(), `vx-none-${process.pid}`) });
  desktop.rules = policy.withFullAccess(policy.cleanRules({}));
  desktop.enabled = true;
  const quick = new QuickTools({ desktop, system, files: {}, open: async () => "", openLink: async (u) => { log.links.push(u); },
    service: async (n, a) => { log.service.push(a); if (!service) throw new Error("Spotify isn't connected."); return service(a); } });
  desktop.quick = quick;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vx-rem-"));
  const reminders = new Reminders({ file: () => path.join(dir, "r.json"), show() {} });
  const instant = new Instant({ desktop, quick, reminders, region: "IN", run: async () => {}, save: async () => "x.jpg", fetch: web || (async () => { throw new Error("offline"); }) });
  return { instant, desktop, reminders, log, state };
}
const steps = (log) => log.calls.filter((c) => !/^(foreground|windows|start_apps|ui_read|cursor|has_text)$/.test(c));

test("done and answered; what isn't known is left alone", async () => {
  const { instant, log } = pc({ sys: { volume: (a) => ({ volume: a.level }) } });
  const r = await instant.handle("volume 30");
  assert.equal(r.handled, true);
  assert.equal(r.reply, "The volume is now 30%.");
  assert.deepEqual(await instant.handle("write me a poem"), { handled: false });
  assert.equal(log.calls.filter((c) => c === "start_apps").length, 1);     // only the second one had to look
});

test("typing waits for the app, and never goes to another window", async () => {
  const good = pc();
  assert.equal((await good.instant.handle("open notepad and type hello")).reply, 'Opened Notepad. Typed "hello" in Notepad.');
  assert.deepEqual(steps(good.log), ["launch Notepad", "type hello"]);
  const other = { handle: 8, app: "winword.exe", appName: "Word", title: "Letter" };
  const bad = pc({ windows: [other] });
  const r = await bad.instant.handle("open notepad and type hello");
  assert.equal(r.handled, false);
  assert.match(r.note, /didn't come to the front/);
  assert.ok(!bad.log.calls.some((c) => c.startsWith("type")));
});

test("text that came out wrong isn't called typed", async () => {
  const r = await pc({ on: { has_text: () => ({ seen: false }) } }).instant.handle("open notepad and type hello");
  assert.equal(r.handled, false);
  assert.match(r.note, /Already done: Opened Notepad\..*the box shows something else/);
});

test("an old note isn't written into", async () => {
  const { instant, log } = pc({ windows: [{ ...NOTEPAD, title: "diary - Notepad" }] });
  await instant.handle("open notepad and type hello");
  assert.deepEqual(steps(log), ["launch Notepad", "key ctrl+n", "type hello"]);
});

test("a part that fails goes to Helios with what was already done", async () => {
  const { instant } = pc({ sys: { volume: { volume: 40 }, wifi: () => { throw new Error("Windows did not allow changing WiFi"); } } });
  const r = await instant.handle("volume 40 and turn on wifi");
  assert.equal(r.handled, false);
  assert.match(r.note, /Already done: The volume is now 40%\..*wifi.*did not allow/);
});

test("Stop ends it, and nothing is handed on", async () => {
  const { instant, desktop, log } = pc({ sys: { volume: () => { desktop.halt(); return { volume: 40 }; } } });
  const r = await instant.handle("volume 40 and open notepad");
  assert.equal(r.handled, true);
  assert.match(r.reply, /Stopped\.$/);
  assert.ok(!log.calls.includes("launch Notepad"));
});

test("closing: one, several, unsaved, not open", async () => {
  const close = { window: (a, s) => { s.windows = s.windows.filter((w) => w.handle !== a.handle); return {}; } };
  assert.equal((await pc({ on: close }).instant.handle("close notepad")).reply, "Closed Notepad.");
  const two = pc({ windows: [NOTEPAD, { ...NOTEPAD, handle: 6 }], on: close });
  assert.match((await two.instant.handle("close notepad")).reply, /2 windows open\. Say "close all Notepad windows"/);
  assert.deepEqual(steps(two.log), []);
  assert.match((await pc().instant.handle("close notepad")).reply, /still open, so it may be asking you to save/);
  assert.equal((await pc({ windows: [VORMIR] }).instant.handle("close notepad")).reply, "Notepad isn't open.");
});

function whatsapp({ chat = "Me", clears = true, send = "Send" } = {}) {
  const win = { handle: 7, app: "whatsapp.root.exe", appName: "WhatsApp", title: "WhatsApp" };
  let opened = false, sent = false, reads = 0;
  const box = () => ({ id: 1, role: "edit", name: `Type a message to ${opened ? chat : "Mom"}`, value: opened && !(sent && clears) ? "hi" : "" });
  const p = pc({ windows: [win], on: { ui_read: () => { reads += 1; opened = reads > 1; return { window: win, elements: [{ ...box(), bounds: [0, 0, 9, 9] }, { id: 2, role: "button", name: send, bounds: [0, 0, 9, 9] }], total: 2 }; }, ui_act: () => { sent = true; return { via: "pattern" }; } } });
  return p;
}

test("WhatsApp: sent only in the chat that opened, and only called sent once the box is empty", async () => {
  const ok = whatsapp();
  assert.equal((await ok.instant.handle("send hi to 7981332213 on whatsapp")).reply, 'Sent "hi" to Me on WhatsApp.');
  assert.deepEqual(ok.log.links, ["whatsapp://send?phone=917981332213&text=hi"]);
  // It may have gone: the user is told, and Helios doesn't get the request, as it could send it again.
  const unsure = await whatsapp({ clears: false }).instant.handle("send hi to 7981332213 on whatsapp");
  assert.equal(unsure.handled, true);
  assert.match(unsure.reply, /it may have gone/);
  const none = whatsapp({ send: "Attach" });
  assert.match((await none.instant.handle("send hi to 7981332213 on whatsapp")).note, /filled in, not sent/);
  assert.ok(!none.log.calls.some((c) => c.startsWith("act")));
});

test("play: Spotify when it is connected, else YouTube's first result, else its results page", async () => {
  assert.equal((await pc({ service: () => 'Playing "Believer".' }).instant.handle("play believer")).reply, 'Playing "Believer".');
  const tube = pc({ web: async () => ({ text: async () => '{"videoRenderer":{"videoId":"abcdefghijk","x":1}}' }) });
  await tube.instant.handle("play believer");
  assert.deepEqual(tube.log.links, ["https://www.youtube.com/watch?v=abcdefghijk"]);
  const off = pc();
  assert.match((await off.instant.handle("play believer")).reply, /^Opened YouTube's results/);
  assert.equal((await pc().instant.handle("play believer on spotify")).handled, false);
});

test("reminders outlive a restart, are shown when missed, and can be cancelled", async () => {
  const { instant, reminders } = pc();
  assert.match((await instant.handle("remind me in 10 minutes to drink water")).reply, /^I'll remind you for .+: drink water\. Keep Vormir open\.$/);
  assert.equal(reminders.list().length, 1);
  const file = reminders.file();
  const again = new Reminders({ file: () => file, show() {} });
  again.start();
  assert.equal(again.list()[0].text, "drink water");
  again.clear();
  assert.match((await instant.handle("cancel my reminders")).reply, /Cancelled 1/);
  fs.writeFileSync(file, JSON.stringify([{ at: Date.now() - 3600000, text: "missed" }, { at: "x" }, null]));
  const missed = await new Promise((resolve) => new Reminders({ file: () => file, show: resolve }).start());
  assert.deepEqual(missed, { text: "missed", late: true });
});

test("after a message is sent, a later failure never hands the request on", async () => {
  const p = whatsapp();
  p.instant.quick.systemTool = async () => { throw new Error("Windows said no"); };
  const r = await p.instant.handle("send hi to 7981332213 on whatsapp and volume 30");
  assert.equal(r.handled, true);
  assert.match(r.reply, /^Sent "hi" to Me on WhatsApp\. Windows said no/);
});

test("two requests at once run one after the other", async () => {
  const order = [];
  const { instant } = pc({ sys: { volume: async (a) => { order.push(`start ${a.level}`); await new Promise((r) => setTimeout(r, 30)); order.push(`end ${a.level}`); return { volume: a.level }; } } });
  await Promise.all([instant.handle("volume 10"), instant.handle("volume 20")]);
  assert.deepEqual(order, ["start 10", "end 10", "start 20", "end 20"]);
  assert.equal(instant.running, 0);
});

test("side by side: only said when the window is really there", async () => {
  const put = (placed) => ({ window: (a) => ({ handle: a.handle, placed }) });
  const ok = pc({ on: put(true) });
  assert.equal((await ok.instant.handle("put notepad on the left")).reply, "Put Notepad on the left.");
  assert.deepEqual(steps(ok.log), ["left 5"]);
  assert.match((await pc({ on: put(false) }).instant.handle("put notepad on the right")).note, /didn't take the right half/);
});

test("a Windows that doesn't answer is not waited for", async () => {
  const { instant } = pc({ on: { windows: () => new Promise((r) => setTimeout(() => r([]), 4000).unref()) } });
  const at = Date.now();
  assert.deepEqual(await instant.handle("close notepad"), { handled: false });
  assert.ok(Date.now() - at < 3500);
});
