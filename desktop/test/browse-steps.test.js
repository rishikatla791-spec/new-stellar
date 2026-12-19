/* node --test desktop/test: the web steps on a real page, in an Electron window that is never shown. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFile } = require("node:child_process");

let electron = null;
try { electron = require("electron"); } catch (err) { /* not installed here, as in CI: skipped */ }
const ready = typeof electron === "string";

test("web tasks: found by name, waited for, checked, and stopped at the first doubt", { skip: !ready && "Electron isn't installed" }, async () => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const said = await new Promise((ok) => execFile(electron, [path.join(__dirname, "browse-steps.page.js")], { env, timeout: 90000, windowsHide: true, maxBuffer: 4e6 }, (err, stdout, stderr) => ok(`${stdout}\n${err ? `${err.message}\n${stderr}` : ""}`)));
  const line = /^RESULT (.+)$/m.exec(said);
  assert.ok(line, said.slice(-2000));
  const did = JSON.parse(line[1]);
  assert.equal(did.error, undefined);
  for (const name of ["search", "same", "form"]) assert.equal(did[name].failed, null, name);
  assert.match(did.same.done[2], /Costs 20 euro/);
  assert.ok(did.same.ms < 3000, `a page is used before its slow picture has loaded (${did.same.ms} ms)`);
  assert.match(did.form.done[2], /already on/);
  assert.match(did.form.done[3], /Chose "Large" in "Size/);
  assert.match(did.rewrites.failed, /doesn't show the text/);          // SAVE5 is not save5: said, not assumed
  assert.match(did.two.failed, /2 parts fit "delete"/);
  assert.ok(did.two.ms < 3000, "two that fit are not waited for");
  assert.match(did.grey.failed, /greyed out/);
  assert.match(did.hidden.failed, /hidden thing/);
  assert.match(did.option.failed, /No option fits "huge".*Small, Medium, Large/);
  assert.match(did.stopped.failed, /stopped/);
  assert.equal(did.stopped.done.length, 1);
  assert.ok(did.stopped.ms < 3000);
});
