/* node --test desktop/test/ */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { FILES, LABELS, stoneState } = require("../desk-stone");

const idle = { enabled: true, halted: false, paused: null, waiting: null, acting: null, thinking: false, flash: null };
const at = (over, now = 100) => stoneState({ ...idle, ...over }, now);

test("each state shows its own stone, and every picture is there", () => {
  assert.deepEqual({ ...FILES }, { ready: "space.webp", thinking: "mind.webp", acting: "soul.webp", paused: "power.webp",
    completed: "time.webp", terminated: "reality.webp", off: null });
  for (const state of Object.keys(LABELS)) {
    assert.ok(fs.existsSync(path.join(__dirname, "..", "assets", "helios", "stones", FILES[state])), state);
  }
});

test("a turn goes ready, thinking, acting, thinking, completed, ready", () => {
  assert.equal(at({}), "ready");
  assert.equal(at({ thinking: true }), "thinking");
  assert.equal(at({ thinking: true, acting: "Open Notepad" }), "acting");
  const flash = { state: "completed", until: 200 };
  assert.equal(at({ flash }, 100), "completed");
  assert.equal(at({ flash }, 200), "ready");
});

test("a new turn replaces Completed at once", () => {
  assert.equal(at({ thinking: true, flash: { state: "completed", until: 200 } }), "thinking");
});

test("pausing wins over acting, and stopping wins over everything", () => {
  assert.equal(at({ paused: "you moved the mouse", acting: "Click", thinking: true }), "paused");
  assert.equal(at({ halted: true, thinking: true, paused: "x" }), "terminated");
  assert.equal(at({ flash: { state: "terminated", until: 200 }, thinking: true }), "terminated");
});

test("switched off has no stone", () => { assert.equal(at({ enabled: false, thinking: true }), "off"); });
