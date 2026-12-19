/* node --test desktop/test */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Files } = require("../desk-files");

// A made-up home folder. (The PC's own temp folder is in AppData, which is off limits, so use the user's own.)
function setup(t, search = null) {
  const home = fs.mkdtempSync(path.join(os.homedir(), ".vormir-test-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const places = { home };
  for (const p of ["desktop", "documents", "downloads"]) { places[p] = path.join(home, p); fs.mkdirSync(places[p]); }
  for (const p of ["vormir-data", "program"]) fs.mkdirSync(path.join(home, p));
  const binned = [];
  const files = new Files({ places, noRead: [path.join(home, "vormir-data")], noWrite: [path.join(home, "program")], search,
    trash: async (p) => { binned.push(p); fs.rmSync(p, { recursive: true }); } });
  const put = (rel, text = "x") => { const p = path.join(home, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
  return { home, files, binned, put };
}

test("writes, reads, lists, copies, moves, renames and deletes", async (t) => {
  const { home, files, binned } = setup(t);
  await files.write("Documents\\notes\\a.txt", "hello");
  assert.equal((await files.read("Documents/notes/a.txt")).text, "hello");
  await files.write("Documents\\notes\\a.txt", " world", { append: true });
  assert.equal((await files.read("Documents/notes/a.txt")).text, "hello world");
  await files.copy("Documents\\notes\\a.txt", "Downloads");
  await files.move("Downloads\\a.txt", "Desktop\\b.txt");
  await files.rename("Desktop\\b.txt", "c.txt");
  assert.deepEqual((await files.list("Desktop")).items.map((i) => i.name), ["c.txt"]);
  await files.remove("Desktop\\c.txt");
  assert.equal(fs.existsSync(path.join(home, "desktop", "c.txt")), false);
  assert.equal(binned.length, 1);
});

test("an existing file is only replaced when asked, and the old one goes to the bin", async (t) => {
  const { files, put, binned } = setup(t);
  put("documents/a.txt", "old");
  put("downloads/a.txt", "new");
  await assert.rejects(files.write("Documents\\a.txt", "x"), /already exists/);
  await assert.rejects(files.move("Downloads\\a.txt", "Documents"), /already exists/);
  await files.move("Downloads\\a.txt", "Documents", { overwrite: true });
  assert.equal((await files.read("Documents\\a.txt")).text, "new");
  assert.equal(binned.length, 1);
});

test("keys, sign-ins and app data are never opened, listed or copied", async (t) => {
  const { files, put } = setup(t);
  for (const f of [".ssh/id_rsa", "documents/.env", "documents/keys.env", "documents/server.pem", "AppData/Roaming/x/Cookies", "vormir-data/vormir.db", ".aws/credentials", "documents/repo/.git/config", "documents/a.tfvars", ".pgpass", ".bash_history", "documents/r/.git/modules/m/config", "documents/r/.git/FETCH_HEAD", "documents/token.json", "documents/service-account-x.json", "documents/encryption.key.lock", "documents/secrets.yml"]) {
    put(f, "secret");
    assert.throws(() => files.resolve(f), /never opens/, f);
  }
  put("documents/site/index.html"); put("documents/site/.env", "secret");
  assert.deepEqual((await files.list("Documents\\site")).items.map((i) => i.name), ["index.html"]);
  const copy = await files.copy("Documents\\site", "Downloads\\site2");
  assert.deepEqual(fs.readdirSync(copy.path), ["index.html"]);
});

test("a link to a secret folder is seen through", (t) => {
  const { home, files, put } = setup(t);
  put(".ssh/id_rsa", "secret");
  fs.symlinkSync(path.join(home, ".ssh"), path.join(home, "documents", "innocent"), "junction");
  assert.throws(() => files.resolve("Documents\\innocent\\id_rsa"), /never opens/);
  assert.throws(() => files.resolve("Documents\\innocent"), /never opens/);
});

test("disguised and foreign paths are refused", (t) => {
  const { files } = setup(t);
  for (const bad of ["\\\\server\\share\\a.txt", "//server/share/a.txt", "\\\\?\\C:\\a.txt", "C:\\a.txt:stream", "Documents\\.env.", "Documents\\.env ::$DATA", "C:a.txt", "\\Windows", "", "a\0b", "*.txt"]) {
    assert.throws(() => files.resolve(bad), undefined, bad);
  }
  assert.throws(() => files.resolve("Documents\\..\\.ssh\\id_rsa"), /never opens/);
});

test("Windows, programs, Vormir and the main folders are never changed", async (t) => {
  const { home, files } = setup(t);
  for (const p of ["C:\\Windows\\x.txt", "C:\\Program Files\\a\\b.txt", "C:\\ProgramData\\x", path.join(home, "program", "app.py"),
    "Documents\\WindowsPowerShell\\profile.ps1", "~\\.gitconfig", "~\\.bashrc", "~\\.vscode\\extensions\\x\\a.js", "C:\\Python\\Lib\\site-packages\\a.py", "Documents\\repo\\.git\\hooks\\pre-commit"]) {
    assert.throws(() => files.resolve(p, { write: true }), /never changes/, p);
  }
  for (const p of ["~", "Documents", "C:\\", path.dirname(home)]) assert.throws(() => files.resolve(p, { write: true }), undefined, p);
  await assert.rejects(files.remove("Documents"), /main folders/);
  await assert.rejects(files.move("Downloads", "Documents\\x"), /main folders/);
});

test("no new file that runs when clicked, but an installer can be moved", async (t) => {
  const { files, put } = setup(t);
  put("downloads/setup.exe"); put("downloads/a.txt", "echo");
  await assert.rejects(files.write("Desktop\\a.bat", "x"), /run when opened/);
  for (const ext of ["js", "jar", "msc", "chm", "xll", "settingcontent-ms"]) await assert.rejects(files.write(`Downloads\\a.${ext}`, "x"), /run when opened/, ext);
  await files.write("Documents\\site\\app.js", "code in a project is fine");
  await assert.rejects(files.rename("Downloads\\a.txt", "a.cmd"), /run when opened/);
  await assert.rejects(files.copy("Downloads\\a.txt", "Desktop\\a.ps1"), /run when opened/);
  await files.move("Downloads\\setup.exe", "Desktop");
  assert.deepEqual((await files.list("Desktop")).items.map((i) => i.name), ["setup.exe"]);
});

test("a copy says what it left out, and stops when the user presses Stop", async (t) => {
  const { files, put } = setup(t);
  put("documents/p/a.txt"); put("documents/p/.env");
  assert.match((await files.copy("Documents\\p", "Downloads\\p")).did, /without 1/);
  await assert.rejects(files.copy("Documents\\p", "Downloads\\q", { check: () => { throw new Error("stopped"); } }), /stopped/);
  assert.throws(() => files.resolve("constructor\\x", { write: true }) && assert.fail("resolved"), /resolved/);
});

test("a document written as plain text is marked like a download, and a copy keeps the mark", async (t) => {
  const { files, put } = setup(t);
  const mark = (p) => { try { return fs.readFileSync(`${p}:Zone.Identifier`, "utf8"); } catch { return ""; } };
  const made = await files.write("Documents\\a.csv", "=WEBSERVICE(1)");
  assert.match(mark(made.path), /ZoneId=3/);
  assert.match(mark((await files.copy("Documents\\a.csv", "Downloads")).path), /ZoneId=3/);
  const plain = await files.write("Documents\\b.txt", "x");
  assert.equal(mark(plain.path), "");
  assert.match(mark((await files.rename("Documents\\b.txt", "b.rtf")).path), /ZoneId=3/);
  put("documents/own.csv");
  assert.equal(mark((await files.move("Documents\\own.csv", "Desktop")).path), "", "the user's own file stays as it was");
});

test("a folder can't be moved or copied into itself", async (t) => {
  const { files, put } = setup(t);
  put("documents/a/b.txt");
  await assert.rejects(files.move("Documents\\a", "Documents\\a\\c"), /inside/);
  await assert.rejects(files.copy("Documents\\a", "Documents"), /same/);
});

test("only documents, pictures, media and folders open; binary files aren't read as text", async (t) => {
  const { files, put } = setup(t);
  for (const ok of ["a.pdf", "b.docx", "c.PNG"]) { put(`downloads/${ok}`); assert.ok(files.openable(`Downloads\\${ok}`)); }
  assert.ok(files.openable("Downloads"));
  for (const bad of ["a.exe", "b.bat", "c.ps1", "d.lnk", "e.js", "f.url", "g.docm", "h"]) {
    put(`downloads/${bad}`);
    assert.throws(() => files.openable(`Downloads\\${bad}`), /can run code/, bad);
  }
  put("downloads/z.bin", Buffer.from([1, 0, 2]));
  await assert.rejects(files.read("Downloads\\z.bin"), /text file/);
});

test("search uses the index, drops secrets, and falls back to the folders", async (t) => {
  const asked = [];
  const { home, files, put } = setup(t, async (a) => {
    asked.push(a);
    return { files: a.name === "report" ? [{ path: "C:\\Users\\x\\report.pdf", size: 1, modified: "2026-01-02T00:00:00" }, { path: "C:\\Users\\x\\.ssh\\report", size: 1, modified: "" }] : [] };
  });
  assert.deepEqual((await files.find({ name: "report", type: ".PDF" })).files.map((f) => f.path), ["C:\\Users\\x\\report.pdf"]);
  assert.deepEqual(asked[0].types, ["pdf"]);
  put("documents/deep/Holiday Plan.txt"); put("documents/node_modules/plan.txt"); put("documents/plan.env");
  const r = await files.find({ name: "plan" });
  assert.deepEqual(r.files.map((f) => f.path), [path.join(fs.realpathSync.native(home), "documents", "deep", "Holiday Plan.txt")]);
  await assert.rejects(files.find({}), /Give name/);
});
