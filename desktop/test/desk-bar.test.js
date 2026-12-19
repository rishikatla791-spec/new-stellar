/* node --test desktop/test/ */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { touches } = require("../desk-bar");

const WIDTH = 660;

test("closed, only the stone takes the mouse", () => {
  assert.equal(touches({ x: 330, y: 56 }, false, WIDTH), true);
  assert.equal(touches({ x: 330, y: 92 }, false, WIDTH), true);
  assert.equal(touches({ x: 380, y: 56 }, false, WIDTH), false);
  assert.equal(touches({ x: 60, y: 92 }, false, WIDTH), false);
});

test("open, the whole bar does, and the clear space round it does not", () => {
  assert.equal(touches({ x: 60, y: 92 }, true, WIDTH), true);
  assert.equal(touches({ x: 640, y: 92 }, true, WIDTH), true);
  assert.equal(touches({ x: 330, y: 40 }, true, WIDTH), false);
  assert.equal(touches({ x: 330, y: 130 }, true, WIDTH), false);
});

test("a margin keeps the bar open a little past its edge", () => {
  assert.equal(touches({ x: 330, y: 125 }, true, WIDTH, 10), true);
  assert.equal(touches({ x: 330, y: 131 }, true, WIDTH, 10), false);
});
