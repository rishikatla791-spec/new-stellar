/* node --test desktop/test/ */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { touches } = require("../desk-bar");

const WIDTH = 620;

test("closed, only the stone takes the mouse", () => {
  assert.equal(touches({ x: 310, y: 34 }, false, WIDTH), true);
  assert.equal(touches({ x: 310, y: 57 }, false, WIDTH), true);
  assert.equal(touches({ x: 340, y: 34 }, false, WIDTH), false);
  assert.equal(touches({ x: 60, y: 66 }, false, WIDTH), false);
});

test("open, the whole bar does, and the clear space round it does not", () => {
  assert.equal(touches({ x: 60, y: 66 }, true, WIDTH), true);
  assert.equal(touches({ x: 600, y: 66 }, true, WIDTH), true);
  assert.equal(touches({ x: 310, y: 30 }, true, WIDTH), false);
  assert.equal(touches({ x: 310, y: 100 }, true, WIDTH), false);
});

test("a margin keeps the bar open a little past its edge", () => {
  assert.equal(touches({ x: 310, y: 95 }, true, WIDTH, 10), true);
  assert.equal(touches({ x: 310, y: 101 }, true, WIDTH, 10), false);
});
