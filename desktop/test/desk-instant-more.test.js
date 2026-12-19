/* node --test desktop/test */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { parse } = require("../desk-phrases");
const { sum, convert, day, daysTo } = require("../desk-answers");
const { table } = require("../desk-instant-more");
const { Files } = require("../desk-files");
const { pc } = require("./pretend-pc");

const onWindows = { skip: process.platform !== "win32" };
const now = new Date(2026, 11, 20, 10, 0);
const apps = ["Notepad", "WhatsApp", "Visual Studio Code", "Google Chrome", "Paint", "VLC media player"];
const windows = [{ handle: 1, app: "chrome.exe", appName: "Google Chrome", front: true, pid: 41 }, { handle: 3, app: "whatsapp.root.exe", appName: "WhatsApp", pid: 43 }];
const bar = { apps, windows, region: "IN", front: true, now }, chat = { ...bar, front: false };
const read = (said, ctx = bar) => parse(said, ctx);

/* --- what is understood --- */
test("sums, worked out right or not at all", () => {
  const right = { "25*48": 1200, "25 x 48": 1200, "15% of 240": 36, "10% off 1,500": 1350, "square root of 144": 12, "2^10": 1024, "-2^2": -4, "(2+3)*4": 20, "2+3*4": 14, "12 divided by 5": 2.4,
    "0.1+0.2": 0.3, "7 times 8 plus 1": 57, "1,00,000 + 1": 100001, "5 squared": 25, "10-4-3": 3, "3 - -2": 5 };
  for (const [said, want] of Object.entries(right)) assert.equal(sum(said), want, said);
  for (const said of ["24/7", "5/3/2026", "12-12-2026", "5", "5+", "two plus two", "1/0", "(2+3", "2 3", "5 apples + 3", "", "1e999*2", "9/11/2001"]) assert.equal(sum(said), null, said);
});

test("units and money", () => {
  const says = { "10 km in miles": "10 km = 6.21 miles.", "how many feet are in a mile": "1 mile = 5,280 feet.", "5 pounds in kg": "5 lb = 2.27 kg.", "convert 98.6 f to c": "98.6\u00b0F is 37\u00b0C.", "90 minutes in hours": "90 minutes = 1.5 hours.", "-40 c in f": "-40\u00b0C is -40\u00b0F." };
  for (const [said, want] of Object.entries(says)) assert.equal(convert(said).reply, want, said);
  assert.deepEqual(convert("$20 in rupees").money, { amount: 20, from: "USD", to: "INR" });
  assert.deepEqual(convert("5 pounds in rupees").money, { amount: 5, from: "GBP", to: "INR" });
  for (const said of ["10 km in kg", "5 apples in kg", "10 km in km", "convert this to pdf", "3 files to desktop", "1,2 km in miles"]) assert.equal(convert(said), null, said);
});

test("days", () => {
  assert.equal(daysTo(day("christmas", now).date, now), 5);
  assert.equal(daysTo(day("1 january", now).date, now), 12);
  assert.equal(day("30 february", now), null);
  assert.equal(day("the meeting", now), null);
});

test("buttons and boxes: in the window in front from the bar, or in the app that is named", () => {
  assert.deepEqual(read("click save"), [{ do: "press", name: "save", front: true }]);
  assert.deepEqual(read("press the send button"), [{ do: "press", name: "send", role: "button", front: true }]);
  assert.deepEqual(read("click settings in whatsapp", chat), [{ do: "press", name: "settings", app: "WhatsApp" }]);
  assert.deepEqual(read("type hello in the search box and press enter"), [{ do: "fill", name: "search", text: "hello", front: true, submit: true }]);
  assert.deepEqual(read("untick wrap lines"), [{ do: "check", name: "wrap lines", on: false, front: true }]);
  assert.deepEqual(read("open whatsapp and click settings", chat).map((s) => s.do), ["open_app", "press"]);
  for (const said of ["click save", "type hello in the search box", "tick wrap lines"]) assert.equal(read(said, chat), null, said);
  for (const said of ["click the first result", "click it", "click on the blue one", "click save if it is there", "click save twice", "check my email", "click save and type hello", "click send when he replies", "type a poem in the search box", "press anything"]) assert.equal(read(said), null, said);
});

test("this PC, apps, files and notes", () => {
  const one = (said, ctx) => { const s = read(said, ctx); assert.ok(s, said); return s[0]; };
  assert.deepEqual(one("shut down my pc"), { do: "power", action: "shut down", at: null });
  assert.equal(one("restart the laptop in 10 minutes").at, now.getTime() + 600000);
  assert.equal(one("cancel the shutdown").action, "cancel");
  assert.equal(one("extend the display").to, "extend");
  assert.deepEqual(one("force close chrome").pids, [41]);
  assert.equal(one("install vlc").name, "vlc");
  assert.equal(one("is whatsapp open").do, "is_open");
  assert.deepEqual(one("note: buy milk and call mom, if open"), { do: "note", text: "buy milk and call mom, if open" });
  assert.deepEqual(one("tidy my downloads"), { do: "tidy", path: "Downloads" });
  assert.equal(one("open resume.pdf").do, "open_named");
  assert.equal(one("new google doc").url, "https://docs.new");
  assert.equal(one("schedule a meeting with sam tomorrow at 5 pm").text, "Meeting with sam");
  for (const said of ["install the dependencies", "install react with npm", "shut down my pc when the download finishes", "shut down the server", "kill the process on port 3000", "restart the server", "sort my documents by importance", "zip it", "take a note of this", "write a note about rain", "open my laptop and shut down my pc at night",
    "update the readme", "install it", "weather tomorrow and friday in delhi", "what is the meaning of life in philosophy", "delete resume.pdf", "time in 5 minutes"]) assert.equal(read(said), null, said);
});

/* --- what is done --- */
const reply = async (p, said, from = "bar") => { const r = await p.instant.handle(said, { from }); assert.equal(r.handled, true, `${said}: ${r.note}`); return r.reply; };
const part = (role, name, more = {}) => ({ id: 1, role, name, bounds: [0, 0, 50, 20], ...more });
const showing = (elements, act = () => ({})) => ({ ui_read: (a, s) => ({ window: s.front, elements, total: elements.length }), ui_act: act });

test("a button pressed by name, and one that isn't there goes to Helios", async () => {
  const p = pc({ on: showing([part("button", "Save (Ctrl+S)")]) });
  assert.equal(await reply(p, "click save"), 'Pressed "Save (Ctrl+S)" in Notepad.');
  const r = await p.instant.handle("click export");
  assert.equal(r.handled, false);
  assert.match(r.note, /press/);
});

test("a Send that may have gone is never handed on to be pressed again", async () => {
  const p = pc({ on: showing([part("button", "Send")], () => { throw new Error("It took too long to answer."); }) });
  assert.match(await reply(p, "click send"), /was pressed, but the app didn't answer/);
  const q = pc({ on: showing([part("button", "Send")]) });
  assert.match(await reply(q, "click send and click nothing here"), /Pressed "Send".*nothing here/s);
});

test("the PC goes off the ordinary way, after a wait, and can be stopped", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const ran = [], p = pc({ run: async (file, args) => { ran.push([path.win32.basename(file), ...args]); } });
  assert.match(await reply(p, "shut down my pc"), /in 30 seconds/);
  assert.match(await reply(p, "cancel shutdown"), /won't shut down/);
  t.mock.timers.tick(60000);
  assert.deepEqual(ran, []);
  await reply(p, "restart my pc");
  t.mock.timers.tick(31000);
  assert.deepEqual(ran, [["shutdown.exe", "/r", "/t", "0"]]);      // never /f, which would lose unsaved work
  assert.match(await reply(p, "cancel restart"), /Nothing was going/);
});

const VLC = "\r   - \r\nName             Id           Version\r\n-------------------------------------\r\nVLC media player VideoLAN.VLC 3.0.24\r\n";
test("winget's table, and only an app with exactly that name is installed", async () => {
  assert.deepEqual(table(VLC), [["VLC media player", "VideoLAN.VLC", "3.0.24"]]);
  assert.deepEqual(table("No package found matching input criteria."), []);
  const ran = [], told = [];
  const run = async (file, args) => { ran.push(args); if (args[0] === "search") { if (args[1] === "--name") throw Object.assign(new Error("exit 1"), { stdout: "No package found" }); return VLC; } return ""; };
  const p = pc({ run, notify: (s) => told.push(s) });
  assert.match(await reply(p, "install vlc"), /Installing VLC media player \(VideoLAN\.VLC\)/);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(ran[2].slice(0, 6), ["install", "--id", "VideoLAN.VLC", "--exact", "--source", "winget"]);
  assert.deepEqual(told, ["VLC media player installed."]);
  const two = pc({ run: async () => `${VLC}VLC other        Some.Other   1.0\r\n` });
  assert.match((await two.instant.handle("install vlc")).note, /2 apps are called vlc/);
  const none = pc({ run: async () => { throw Object.assign(new Error("spawn winget ENOENT"), { code: "ENOENT" }); } });
  assert.match((await none.instant.handle("install vlc")).note, /isn't on this PC/);
});

test("questions answered from the web, with what was said there", async () => {
  const pages = { "api.frankfurter.dev": { date: "2026-12-18", rates: { INR: 92.31 } }, "geocoding-api.open-meteo.com": { results: [{ name: "Tokyo", country: "Japan", timezone: "Asia/Tokyo", latitude: 1, longitude: 2 }] },
    "api.open-meteo.com": { daily: { temperature_2m_max: [10, 12], temperature_2m_min: [2, 4], weather_code: [0, 61], precipitation_probability_max: [0, 80] } } };
  const p = pc({ web: async (url) => ({ ok: true, json: async () => pages[new URL(url).host] }) });
  assert.equal(await reply(p, "100 usd in inr"), "100 USD = 9,231 INR, at the European Central Bank's rate of 2026-12-18.");
  assert.match(await reply(p, "time in tokyo"), /in Tokyo, Japan\.$/);
  assert.equal(await reply(p, "will it rain in tokyo tomorrow"), "Tokyo, Japan: a 80% chance of rain tomorrow, 4 to 12\u00b0C.");
  const off = await pc().instant.handle("100 usd in inr");
  assert.equal(off.handled, false);
});

test("a password is put on the clipboard and never said", async () => {
  let copied = "";
  const p = pc({ on: { clipboard: (a) => { copied = a.text; return {}; }, clipboard_set: (a) => { copied = a.text; return {}; } } });
  const said = await reply(p, "generate a strong password");
  assert.ok(!copied || !said.includes(copied));
  assert.match(said, /16-character/);
});

/* --- files, in a folder of their own --- */
function folders(t) {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), ".vormir-test-")));   // AppData, with its temp folder, is off limits
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const places = { home, ...Object.fromEntries(["Desktop", "Documents", "Downloads", "Pictures", "Music", "Videos"].map((n) => [n.toLowerCase(), path.join(home, n)])) };
  for (const p of Object.values(places)) fs.mkdirSync(p, { recursive: true });
  const files = new Files({ places, trash: async () => { throw new Error("nothing may be deleted"); } });
  const run = (file, args) => new Promise((ok, no) => execFile(file, args, (e, out) => (e ? no(e) : ok(out))));
  const opened = [], p = pc({ files, run, open: async (f) => { opened.push(f); return ""; } });
  const put = (rel, text = "x") => { const f = path.join(home, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
  return { ...p, home, put, opened, has: (rel) => fs.existsSync(path.join(home, rel)) };
}

test("a folder is sorted by type and put back, with nothing overwritten", onWindows, async (t) => {
  const f = folders(t);
  f.put("Downloads\\a.pdf"); f.put("Downloads\\b.PNG"); f.put("Downloads\\same.pdf", "new"); f.put("Downloads\\Documents\\same.pdf", "old"); f.put("Downloads\\half.crdownload"); f.put("Downloads\\odd.xyz");
  assert.match(await reply(f, "tidy my downloads"), /^Sorted 2 files in Downloads into .*; 1 stayed/);
  assert.ok(f.has("Downloads\\Documents\\a.pdf") && f.has("Downloads\\Pictures\\b.PNG") && f.has("Downloads\\half.crdownload") && f.has("Downloads\\odd.xyz"));
  assert.equal(fs.readFileSync(path.join(f.home, "Downloads\\Documents\\same.pdf"), "utf8"), "old");
  assert.equal(await reply(f, "undo the tidy"), "Put 2 files back.");
  assert.ok(f.has("Downloads\\a.pdf") && f.has("Downloads\\b.PNG"));
});

test("notes, counts and new files", onWindows, async (t) => {
  const f = folders(t);
  assert.equal(await reply(f, "show my notes"), "There are no notes yet.");
  assert.equal(await reply(f, "note: buy milk"), "Noted: buy milk");
  assert.match(await reply(f, "show my notes"), /^20\d\d-\d\d-\d\d \d\d:\d\d {2}buy milk$/);
  f.put("Downloads\\big.zip", "x".repeat(5000)); f.put("Downloads\\small.txt");
  assert.match(await reply(f, "biggest files in downloads"), /^big\.zip \(5 KB\)\nsmall\.txt/);
  assert.equal(await reply(f, "how many files are in downloads"), "Downloads has 2 files and 0 folders.");
  await reply(f, "create a file called plan on desktop");
  assert.ok(f.has("Desktop\\plan.txt"));
  assert.equal((await f.instant.handle("create a file called plan on desktop")).handled, false);
});

test("one file or folder by its name, opened, zipped and unzipped", onWindows, async (t) => {
  const f = folders(t);
  const resume = f.put("Documents\\work\\resume.pdf"); f.put("Desktop\\report\\a.txt", "hello");
  await reply(f, "open resume.pdf"); await reply(f, "open report folder");
  assert.deepEqual(f.opened, [resume, path.join(f.home, "Desktop\\report")]);
  assert.match(await reply(f, "zip the report folder on desktop"), /^Zipped report as .*report\.zip/);
  assert.match((await f.instant.handle("zip the report folder on desktop")).note, /already a report\.zip/);
  assert.match((await f.instant.handle("unzip report.zip")).note, /already something called report/);
  fs.renameSync(path.join(f.home, "Desktop\\report.zip"), path.join(f.home, "Downloads\\other.zip"));
  await reply(f, "unzip the latest download");
  assert.equal(fs.readFileSync(path.join(f.home, "Downloads\\other\\report\\a.txt"), "utf8"), "hello");
  f.put("Pictures\\resume.pdf");
  assert.match((await f.instant.handle("open resume.pdf")).note, /2 files are called resume\.pdf/);
});
