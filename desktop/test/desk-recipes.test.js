/* node --test desktop/test */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { asked, Recipes } = require("../desk-recipes");
const { pc } = require("./pretend-pc");

const STORE = { handle: 7, app: "store.exe", appName: "Store", title: "Store" };
/** A shop window with a search box: what is typed there is what it shows. */
function shop() {
  const shown = { q: "" }, acts = [];
  const p = pc({ windows: [STORE], on: {
    ui_read: () => ({ window: STORE, total: 2, elements: [{ id: 1, role: "edit", name: "Search", value: shown.q, bounds: [0, 0, 90, 20] }, { id: 2, role: "text", name: shown.broken ? "Offline" : `Results for ${shown.q}`, bounds: [0, 40, 90, 20] }] }),
    ui_act: (a) => { acts.push(a.text); shown.q = a.text; return {}; } } });
  return { ...p, shown, acts };
}
const STEPS = [{ do: "open_app", name: "Store" }, { do: "fill", name: "search", text: "chess", submit: true }, { do: "expect", text: "Results for chess" }];

test("what is said about routines", () => {
  assert.deepEqual(asked('when I say "movie time", set volume to 60 and mute'), { do: "make", name: "movie time", say: "set volume to 60 and mute" });
  assert.deepEqual(asked("whenever i say good night, lock my pc"), { do: "make", name: "good night", say: "lock my pc" });
  assert.equal(asked("show my routines").do, "list");
  assert.deepEqual(asked("forget movie time"), { do: "forget", name: "movie time" });
  for (const said of ["when i say go", "open notepad", "what have you done", "when is the match"]) assert.equal(asked(said), null, said);
});

test("a routine is made, done in one go, kept over a restart, and forgotten", async () => {
  const p = pc({ sys: { volume: (a) => ({ volume: a.level }), theme: (a) => ({ theme: a.theme }) } });
  assert.match((await p.instant.handle("When I say \u201cmovie time\u201d, set volume to 60 and turn on dark mode.")).reply, /^Saved\. "movie time" now means/);
  assert.equal((await p.instant.handle("Movie time!")).reply, "The volume is now 60%. Windows is in the dark theme.");
  assert.equal(new Recipes({ file: p.recipes.file }).routine("movie time").say.startsWith("set volume to 60"), true);
  assert.match((await p.instant.handle("show my routines")).reply, /"movie time": set volume/);
  assert.equal((await p.instant.handle("forget movie time")).reply, 'Forgot "movie time".');
  assert.deepEqual(await p.instant.handle("movie time"), { handled: false });
  assert.deepEqual(await p.instant.handle("forget my ex"), { handled: false });
});

test("a routine with a part only Helios can do is told to Helios; Helios can't make one", async () => {
  const p = pc();
  await p.instant.handle('when I say "standup", write a summary of yesterday\'s commits');
  assert.match((await p.instant.handle("standup")).note, /It means: write a summary/);
  assert.equal((await p.instant.handle('when I say "hello", shut down my pc', { from: "helios" })).handled, false);
  assert.equal(p.recipes.routine("hello"), null);
});

test("a task is learned from its steps, then done again with other words and no model", async () => {
  const p = shop();
  assert.deepEqual(await p.instant.handle("look up chess in the store"), { handled: false });
  p.recipes.learn(STEPS, ["chess"]);
  const r = await p.instant.handle("Look up Believer Remix in the store please");
  assert.equal(r.reply, 'Done. It shows "Results for Believer Remix".');
  assert.deepEqual(p.acts, ["Believer Remix"]);
  for (const said of ["look up chess in the shop", "look up it in the store", "look up a nice game for mom in the store", "look up chess in the store and buy it"]) assert.equal((await p.instant.handle(said)).handled, false, said);
});

test("when it stops working Helios gets it, and after twice it is forgotten", async () => {
  const p = shop();
  await p.instant.handle("look up chess in the store");
  p.recipes.learn([...STEPS.slice(0, 2), { ...STEPS[2], wait: 0 }]);
  p.shown.broken = true;
  assert.match((await p.instant.handle("look up chess in the store")).note, /stopped.*didn't appear.*Already done/s);
  assert.equal(p.recipes.list().length, 1);
  await p.instant.handle("look up chess in the store");
  assert.equal(p.recipes.list().length, 0);
});

test("only what is safe and the same each time is learned", () => {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "vx-rec-"));
  const keeps = (request, steps, blanks) => { const r = new Recipes({ file: () => path.join(dir, "r.json") }); r.begin(request); return () => r.learn(steps, blanks); };
  const end = { do: "expect", text: "Done" }, open = { do: "open_app", name: "Store" };
  const no = [
    [null, STEPS, /whole of one request/], ["look up that in the store", STEPS, /this moment/], ["open the latest mail", [open, end], /this moment/],
    ["look up chess", [open, { do: "click", x: 1, y: 2 }, end], /can't be repeated/], ["look up chess", [open, { do: "press", element_id: 4, name: "x" }, end], /by its number/],
    ["look up chess", STEPS.slice(0, 2), /expect/], ["look up chess", STEPS.slice(1), /open or name its app/],
    ["greet the team", [open, { do: "fill", name: "Title", text: "Hello everyone" }, end], /isn't in the request/],
    ["say hi to sam", [open, { do: "press", name: "Send" }, end], /never done without you/], ["say hi to sam", [open, { do: "fill", name: "Type a message", text: "hi", submit: true }, end], /never sent/],
    ["say hi to sam", [{ do: "open_app", name: "WhatsApp" }, { do: "type", text: "hi" }, { do: "key", keys: "enter" }, end], /never sent/],
    ["sign in with hunter2", [open, { do: "fill", name: "Password", text: "hunter2" }, end], /never kept/],
    ["look up chess chess", [...STEPS], /exactly once/, ["chess"]], ["find chess", STEPS, /too little/, ["chess"]],
  ];
  for (const [request, steps, why, blanks] of no) assert.throws(keeps(request, steps, blanks), why, String(request));
  assert.ok(keeps("look up chess in the store", STEPS, ["chess"])().steps[1].text.includes("\u0001"));
});

test("a half-done request, and one Helios made itself, are not there to be learned", async () => {
  const p = shop();
  await p.instant.handle("look up chess in the store", { from: "helios" });
  assert.equal(p.recipes.request, null);
  await p.instant.handle("look up chess in the store");
  assert.equal(p.recipes.request, "look up chess in the store");
  await p.instant.handle("what time is it");
  assert.equal(p.recipes.request, null);
});
