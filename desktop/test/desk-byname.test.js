/* node --test desktop/test */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const { DesktopConnector } = require("../desk-connector");
const { pressable, field, choice, shows, fit } = require("../desk-match");
const policy = require("../desk-policy");

let next = 0;
const part = (role, name, x = 0, y = 0, more = {}) => ({ id: ++next, role, name, bounds: [x, y, 80, 20], ...more });

test("a name fits with its shortcut, its dots and its case set aside", () => {
  assert.equal(fit("Save", "save"), 3);
  assert.equal(fit("Save (Ctrl+S)", "save"), 2);
  assert.equal(fit("Close Tab Ctrl+W", "close tab"), 2);
  assert.equal(fit("Save As...", "save as"), 3);
  assert.equal(fit("Saved items", "save"), 0);
  assert.equal(fit("Search or start a new chat", "search"), 1);
});

test("the exact name wins; two that fit equally are never guessed between", () => {
  const parts = [part("button", "Save as", 0, 0), part("button", "Save", 100, 0), part("button", "Don't Save", 200, 0)];
  assert.equal(pressable(parts, { name: "save" }).name, "Save");
  assert.throws(() => pressable([part("button", "Delete", 0, 0), part("button", "Delete", 0, 50)], { name: "delete" }), /2 parts fit "delete"/);
  assert.throws(() => pressable([part("button", "Save copy", 0, 0), part("button", "Save draft", 0, 50)], { name: "save" }), /Save copy.*Save draft/);
  assert.equal(pressable([part("button", "Home", 0, 0), part("tabitem", "Home", 0, 50)], { name: "home", role: "tab" }).role, "tabitem");
});

test("one thing listed twice counts once, and the inner one is used", () => {
  const item = { ...part("listitem", "Downloads"), bounds: [0, 0, 200, 40] }, button = part("button", "Downloads", 10, 10);
  assert.equal(pressable([item, button], { name: "downloads" }), button);
  assert.equal(pressable([part("text", "Next", 0, 0), part("button", "Next", 300, 0)], { name: "next" }).role, "button");
});

test("greyed out and missing say so", () => {
  assert.throws(() => pressable([part("button", "Install", 0, 0, { disabled: true })], { name: "install" }), (e) => e.disabled && /greyed out/.test(e.message));
  assert.throws(() => pressable([part("button", "Cancel")], { name: "ok go" }), (e) => e.missing && /It has "Cancel"/.test(e.message));
});

test("a box by its name, by the label beside or above it, or the only one", () => {
  const to = part("edit", "", 100, 0), about = part("edit", "", 20, 60);
  const parts = [part("text", "To", 10, 0), to, part("text", "Subject", 20, 35), about];
  assert.equal(field(parts, { name: "to" }), to);
  assert.equal(field(parts, { name: "subject" }), about);
  assert.throws(() => field(parts, {}), /Which box/);
  assert.equal(field([to], {}), to);
  assert.equal(field([to, { ...about, focused: true }], {}).id, about.id);
  assert.throws(() => field([part("document", "A web page")], {}), /no box/);
});

test("switches and words on screen", () => {
  const dark = part("button", "Dark mode", 0, 0, { checked: false });
  assert.equal(choice([dark, part("text", "Dark mode", 90, 0)], { name: "dark mode" }), dark);
  assert.ok(shows([part("text", "File saved.")], "saved"));
  assert.ok(!shows([part("text", "Unsaved")], "saved"));
});

/* --- through the connector, on a pretend window that answers --- */
const WIN = { handle: 5, app: "app.exe", appName: "App", title: "App", bounds: [0, 0, 500, 500] };
function pc(parts, { act, windows = [WIN] } = {}) {
  const state = { parts, acts: [], keys: [], reads: 0, did: [] };
  const helper = { start: async () => {}, kill() {}, call: async (op, a = {}) => {
    if (op === "ui_read") { state.reads += 1; const now = typeof state.parts === "function" ? state.parts(state.reads) : state.parts; state.shown = now.map((p, i) => ({ ...p, id: i + 1 })); return { window: WIN, elements: state.shown, total: now.length }; }
    if (op === "ui_act") { const el = state.shown[a.element - 1]; state.acts.push([a.action, el.name, a.text]); if (act) act(a, el, state); return { done: a.action, via: "invoke" }; }
    if (op === "key") state.keys.push(a.keys);
    return { foreground: windows[0], windows }[op] || {};
  } };
  const hud = { state() {}, effect() {}, ask: async () => true, cancelAsk() {}, hide() {}, show() {}, handles: () => new Set(), clearPath() {} };
  const desk = new DesktopConnector({ helper, hud, send() {}, selfPids: () => new Set([1]), dataDir: () => path.join(os.tmpdir(), `vx-none-${process.pid}`) });
  desk.rules = policy.withFullAccess(policy.cleanRules({}));
  desk.enabled = true;
  desk.did = (s) => state.did.push(s);
  return { desk, state };
}

test("a whole task in one call, each part found when it appears", async () => {
  const { desk, state } = pc((n) => (n < 3 ? [part("button", "Loading")] : state.saved ? [part("text", "Saved")] : [part("edit", "Title", 0, 0, { value: state.title }), part("button", "Save", 0, 50)]),
    { act: (a, el, s) => { if (a.action === "set_value") s.title = a.text; else s.saved = true; } });
  const r = await desk.run({ steps: [{ do: "fill", name: "title", text: "Plan" }, { do: "press", name: "Save" }, { do: "expect", text: "saved" }], read_after: false });
  assert.equal(r.failed, null);
  assert.deepEqual(state.acts, [["set_value", "Title", "Plan"], ["click", "Save", ""]]);
  assert.deepEqual(state.did, [{ do: "fill", name: "Title", app: "App", text: "Plan" }, { do: "press", name: "Save", app: "App", role: "button" }]);
});

test("a box that didn't take the text is not called filled", async () => {
  const { desk } = pc([part("edit", "Title", 0, 0, { value: "old" })]);
  await assert.rejects(desk.byName.fill({ name: "title", text: "new" }), /doesn't show the text/);
});

test("enter only after the text is seen in the box", async () => {
  const { desk, state } = pc(() => [part("edit", "Search", 0, 0, { value: state.v })], { act: (a, el, s) => { s.v = a.text; } });
  const r = await desk.byName.fill({ name: "search", text: "cats", submit: true });
  assert.equal(r.submitted, true);
  assert.deepEqual(state.keys, ["enter"]);
});

test("a switch that is already right is left alone, and one that won't change is said so", async () => {
  const { desk, state } = pc([part("checkbox", "Wrap", 0, 0, { checked: true })]);
  assert.equal((await desk.byName.check({ name: "wrap", on: "on" })).already, true);
  assert.equal(state.acts.length, 0);
  await assert.rejects(desk.byName.check({ name: "wrap", on: false }), /doesn't say it is off/);
});

test("the same press by id can be repeated by name; a click on a point can't", async () => {
  const { desk, state } = pc([part("button", "Send later"), part("button", "", 50, 50)]);
  await desk.read({});
  await desk.act({ element_id: 1 });
  await desk.act({ element_id: 2 });
  assert.deepEqual(state.did, [{ do: "press", name: "Send later", app: "App", role: "button" }, { do: "click" }]);
});

test("words that never appear, and a step that keeps failing, are said plainly", async () => {
  const { desk } = pc([part("button", "Broken")], { act: () => { throw new Error("It didn't answer."); } });
  await assert.rejects(desk.byName.expect({ text: "done", wait: 0 }), /didn't appear/);
  for (let i = 0; i < 2; i += 1) await assert.rejects(desk.byName.press({ name: "broken" }), (e) => !/failed \d times/.test(e.message));
  await assert.rejects(desk.byName.press({ name: "broken" }), /failed 3 times: don't repeat it/);
});

test("an app that isn't open, and one the user hid", async () => {
  const { desk } = pc([part("button", "Ok go")]);
  await assert.rejects(desk.byName.press({ name: "ok go", app: "Word", wait: 0 }), /Word isn't open/);
  desk.rules = policy.withAppLevel(desk.rules, "app.exe", "hidden");
  await assert.rejects(desk.byName.press({ name: "ok go", wait: 0 }), /hid App/);
});
