/* node --test desktop/test */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const p = require("../desk-policy");

test("rules start with password managers hidden and ask for risky steps", () => {
  const r = p.cleanRules(null);
  assert.equal(r.mode, "risky");
  assert.equal(r.apps["keepass.exe"], "hidden");
  assert.ok(Object.isFrozen(r) && Object.isFrozen(r.apps));
});

test("bad stored rules are cleaned, good ones kept", () => {
  const r = p.cleanRules({ mode: "yolo", apps: { "Notepad.EXE": "view", "evil": "full", "x.exe": "admin", "../a.exe": "full" } });
  assert.equal(r.mode, "risky");
  assert.equal(r.apps["notepad.exe"], "view");
  for (const bad of ["evil", "x.exe", "../a.exe"]) assert.equal(r.apps[bad], undefined);
  assert.equal(r.apps["keepass.exe"], "hidden");          // defaults stay under stored rules
});

test("changing a level or the mode returns new rules and keeps the old ones", () => {
  const a = p.cleanRules({});
  const b = p.withAppLevel(a, "Excel.exe", "view");
  assert.equal(b.apps["excel.exe"], "view");
  assert.equal(a.apps["excel.exe"], undefined);
  assert.equal(p.withMode(b, "every").mode, "every");
  assert.throws(() => p.withAppLevel(a, "C:\\x\\a.exe", "full"));
  assert.throws(() => p.withAppLevel(a, "a.exe", "root"));
  assert.throws(() => p.withMode(a, "sometimes"));
  assert.equal(p.withMode(a, "never").mode, "never");
});

test("Vormir's own windows are never usable, whatever the rules say", () => {
  const r = p.withAppLevel(p.cleanRules({}), "electron.exe", "full");
  const self = new Set([42]);
  assert.equal(p.levelFor(r, { app: "electron.exe", pid: 42 }, self), "self");
  assert.equal(p.canUse("self"), false);
  assert.equal(p.canSee("self"), true);
  assert.equal(p.levelFor(r, { app: "electron.exe", pid: 7 }, self), "full");
  assert.equal(p.levelFor(r, { app: "keepass.exe", pid: 7 }, self), "hidden");
  assert.equal(p.canSee("hidden"), false);
});

test("risky steps need approval, ordinary ones don't", () => {
  const r = p.cleanRules({});
  assert.ok(p.approvalReason(r, { kind: "click", label: "Send" }));
  assert.ok(p.approvalReason(r, { kind: "act", label: "Delete conversation" }));
  assert.ok(p.approvalReason(r, { kind: "key", keys: "Alt + F4" }));
  assert.ok(p.approvalReason(r, { kind: "window", action: "close" }));
  assert.equal(p.approvalReason(r, { kind: "click", label: "Sender settings" }), null);
  assert.ok(p.approvalReason(r, { kind: "click", label: "Save" }));       // may overwrite a file
  assert.equal(p.approvalReason(r, { kind: "type", text: "hello" }), null);
  assert.equal(p.approvalReason(r, { kind: "read" }), null);
  const every = p.withMode(r, "every");
  assert.ok(p.approvalReason(every, { kind: "type", text: "hello" }));
  assert.equal(p.approvalReason(every, { kind: "read" }), null);
});

test("steps read as short sentences", () => {
  assert.equal(p.describe({ kind: "click", label: "Save", appName: "Notepad" }), "Click \u201cSave\u201d in Notepad");
  assert.equal(p.describe({ kind: "click", count: 2 }), "Double-click the screen");
  assert.equal(p.describe({ kind: "key", keys: "ctrl+s" }), "Press Ctrl + S");
  assert.equal(p.describe({ kind: "act", action: "set_value", label: "Search" }), "Fill in \u201cSearch\u201d");
  assert.equal(p.describe({ kind: "launch", label: "Excel" }), "Open Excel");
});

test("screenshot pixels map to screen pixels and stay inside the shot", () => {
  const shot = { width: 1280, height: 720, scale: 2 / 3, origin: [0, 0] };
  assert.deepEqual(p.toScreen(shot, 640, 360), { x: 960, y: 540 });
  assert.deepEqual(p.toScreen({ ...shot, origin: [1920, 0], scale: 1 }, 10, 10), { x: 1930, y: 10 });
  assert.throws(() => p.toScreen(null, 1, 1), /screenshot first/);
  assert.throws(() => p.toScreen(shot, 2000, 10), /outside/);
  assert.throws(() => p.toScreen(shot, "a", 10), /numbers/);
});

test("moving the mouse during a run counts as taking over; later it doesn't", () => {
  const last = { x: 100, y: 100, t: 1000 };
  assert.equal(p.userTookOver(last, { x: 105, y: 102 }, 2000), false);
  assert.equal(p.userTookOver(last, { x: 400, y: 100 }, 2000), true);
  assert.equal(p.userTookOver(last, { x: 400, y: 100 }, 60000), false);
  assert.equal(p.userTookOver(null, { x: 1, y: 1 }, 1), false);
});

test("key names are normalised", () => {
  assert.equal(p.normaliseKeys(" Control + Shift + Del "), "ctrl+shift+delete");
});

test("shells and system tools start view only; the user's own choice wins", () => {
  const r = p.cleanRules({ apps: { "powershell.exe": "full" } });
  assert.equal(r.apps["cmd.exe"], "view");
  assert.equal(r.apps["windowsterminal.exe"], "view");
  assert.equal(r.apps["regedit.exe"], "view");
  assert.equal(r.apps["powershell.exe"], "full");
});

test("opening apps, new lines, Enter and Windows-key shortcuts always ask", () => {
  const r = p.cleanRules({});
  assert.ok(p.approvalReason(r, { kind: "launch", label: "cmd" }));
  assert.ok(p.approvalReason(r, { kind: "type", text: "dir\n" }));
  assert.ok(p.approvalReason(r, { kind: "type", text: "a".repeat(60), newline: true }));   // the line break past the shown text
  assert.ok(p.approvalReason(r, { kind: "act", action: "set_value", text: "hi\r\nthere" }));
  assert.ok(p.approvalReason(r, { kind: "key", keys: "Enter" }));
  assert.ok(p.approvalReason(r, { kind: "key", keys: "return" }));
  assert.ok(p.approvalReason(r, { kind: "key", keys: "win+r" }));
  assert.ok(p.approvalReason(r, { kind: "key", keys: "R + Windows" }));
  assert.equal(p.approvalReason(r, { kind: "key", keys: "ctrl+c" }), null);
  assert.equal(p.approvalReason(r, { kind: "act", action: "set_value", text: "hello" }), null);
});

test("shortcuts are caught whatever order the keys come in", () => {
  assert.equal(p.normaliseKeys("Shift + Control + Delete"), "ctrl+shift+delete");
  assert.equal(p.normaliseKeys("f4+alt"), "alt+f4");
  const r = p.cleanRules({});
  assert.ok(p.approvalReason(r, { kind: "key", keys: "F4 + Alt" }));
  assert.ok(p.approvalReason(r, { kind: "key", keys: "delete+shift+ctrl" }));
});

test("dialog answers and unnamed things ask; plain navigation doesn't", () => {
  const r = p.cleanRules({});
  for (const label of ["Yes", "OK", "Run", "Allow", "Continue", "Apply"]) assert.ok(p.approvalReason(r, { kind: "click", label }), label);
  assert.ok(p.approvalReason(r, { kind: "click", label: "" }));
  assert.ok(p.approvalReason(r, { kind: "drag", label: "" }));
  assert.equal(p.approvalReason(r, { kind: "click", label: "Bookmarks" }), null);
  assert.equal(p.approvalReason(r, { kind: "act", action: "focus", label: "Send" }), null);   // focusing doesn't press it
});

test("a second copy of Vormir counts as Vormir", () => {
  const r = p.cleanRules({});
  const self = new Set([42, "electron.exe"]);
  assert.equal(p.levelFor(r, { app: "Electron.exe", pid: 7 }, self), "self");
  assert.equal(p.levelFor(r, { app: "code.exe", pid: 8 }, self), "full");
});

test("'never' mode asks for nothing, but view-only and hidden apps still hold", () => {
  const r = p.cleanRules({ mode: "never", apps: { "notepad.exe": "view" } });
  assert.equal(r.mode, "never");
  for (const step of [{ kind: "launch", label: "cmd" }, { kind: "key", keys: "enter" }, { kind: "click", label: "Send" }, { kind: "type", text: "a\nb" }]) {
    assert.equal(p.approvalReason(r, step), null);
  }
  assert.equal(p.levelFor(r, { app: "notepad.exe", pid: 5 }, new Set()), "view");
  assert.equal(p.levelFor(r, { app: "keepass.exe", pid: 6 }, new Set()), "hidden");
});

test("full access never asks and opens every app the user didn't hide", () => {
  const before = p.cleanRules({ apps: { "word.exe": "view", "secrets.exe": "hidden" } });
  const full = p.withFullAccess(before);
  assert.equal(full.mode, "never");
  for (const app of ["cmd.exe", "powershell.exe", "windowsterminal.exe", "word.exe"]) assert.equal(full.apps[app], "full");
  for (const app of ["secrets.exe", "keepass.exe"]) assert.equal(full.apps[app], "hidden");
  assert.equal(p.approvalReason(full, { kind: "click", label: "Send" }), null);
  assert.equal(p.levelFor(full, { app: "electron.exe", pid: 42 }, new Set([42])), "self");
  assert.equal(before.apps["word.exe"], "view");           // the kept rules are not changed
});
