/* Files on this PC for Helios: list, read, write, copy, move, rename, delete, find, open.
   Straight through the file system, so nothing is clicked in File Explorer.

   In "never ask" mode no card stands between a web page that tricks Helios and these files,
   so the limits here are fixed rules, not questions:
     - secrets are never read, copied, changed or listed in a search (keys, .env files, sign-in
       stores, all of AppData, Vormir's own data)
     - Windows, installed programs, Vormir's own program, and the settings that run by themselves
       (PowerShell, shell and git start-up files, Python packages) are never changed, and no new
       file of a kind that runs on a double-click is made
     - nothing is lost for good: a deleted or replaced file goes to the Recycle Bin
     - only documents, pictures and media are opened, never programs or scripts, and a document Helios
       wrote as plain text is marked like a download, so Office opens it in Protected View
     - only this PC's own drives (a network path would send the user's sign-in to its server)
   Every check is made on the real path, after links and short names are resolved. */
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const MAX_READ = 200 * 1024;
const MAX_WRITE = 2 * 1024 * 1024;
const MAX_LIST = 300;
const WALK_MS = 2500;
const WALK_DEPTH = 7;
const FOLDER_DEPTH = 4;
const DEFAULT_FOUND = 25;

const SECRET_DIRS = new Set([".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", ".gemini", ".vormir", ".claude", ".codex", ".config", ".password-store", "appdata"]);
const SECRET_FILE = /^(\.env(\..*)?|.*\.env|id_(rsa|dsa|ecdsa|ed25519).*|.*\.(pem|key|pfx|p12|kdbx?|ppk|jks|keystore|ovpn|rdp)|\.npmrc|\.netrc|_netrc|\.pypirc|\.git-credentials|credentials(\.\w+)?|client_secret.*\.json|\.pgpass|\.my\.cnf|\.dockercfg|\.htpasswd|\.yarnrc\.yml|.*\.(tfvars|p8|token)|ssh_host_.*_key|\.claude\.json|ntuser\.dat.*|\.(bash|python|node_repl|psql|mysql)_history|(token|auth|service[-_]?account.*)\.json|secrets?\.(json|ya?ml|toml|ini|txt|xml|properties)|.*\.(tfstate|gpg|asc)(\.backup)?|wallet\.dat|.*\.(key|pem)\.\w+)$/i;
// Under .git: addresses of remotes, which may hold an access token.
const GIT_SECRET = /\\\.git\\(.*\\)?(config(\.worktree)?|fetch_head)$/i;
// Text Helios writes must not become something that runs when clicked.
const RUNS = new Set(("appref-ms application bat chm cmd com cpl diagcab dll exe gadget hta inf iqy jar jse library-ms lnk msc msi msix pif ps1 ps1xml psd1 psm1 pth "
  + "reg scf scr sct search-ms settingcontent-ms slk theme themepack url vbe vbs vsto wll wsf wsh xla xlam xll xlsb xlsm docm dotm pptm").split(" "));
// Plain text that Office opens as a live document (a CSV's formulas, an RTF's links).
const OFFICE_TEXT = new Set("csv tsv rtf xml doc docx xls xlsx ppt pptx odt ods odp".split(" "));
const DOWNLOADED = "[ZoneTransfer]\r\nZoneId=3\r\n";
const extension = (p) => path.win32.extname(p).slice(1).toLowerCase();
const SKIP_DIRS = new Set(["node_modules", ".git", ".venv", "venv", "__pycache__", "$recycle.bin", "system volume information"]);
const OPENABLE = new Set(("txt md rtf pdf doc docx odt xls xlsx ods csv tsv ppt pptx odp epub json xml yaml yml log ics html htm "
  + "png jpg jpeg gif webp bmp svg heic tif tiff ico mp3 wav flac m4a ogg aac opus mp4 mkv mov avi webm wmv srt zip 7z rar").split(" "));

const inside = (child, parent) => {
  const c = child.toLowerCase(), p = parent.toLowerCase().replace(/\\+$/, "");
  return c === p || c.startsWith(p + "\\");
};

/** The path with links, junctions and 8.3 short names resolved, as far as it exists. */
function realPath(p) {
  const rest = [];
  let at = p;
  for (;;) {
    try { return path.win32.join(fs.realpathSync.native(at), ...rest); } catch (e) {
      if (e.code !== "ENOENT" && e.code !== "ENOTDIR") throw new Error(`Windows won't open ${p} (${e.code}).`);
    }
    const up = path.win32.dirname(at);
    if (up === at) return p;
    rest.unshift(path.win32.basename(at));
    at = up;
  }
}

class Files {
  /** places: { home, desktop, documents, downloads, ... } full paths; noRead / noWrite: folders that are off limits;
      trash(path): to the Recycle Bin; search(args): the Windows index, or null. */
  constructor({ places, noRead = [], noWrite = [], trash, search = null }) {
    this.places = places;
    this.noRead = noRead.map(realPath);
    this.noWrite = noWrite.map(realPath);
    this.trash = trash;
    this.search = search;
  }

  /** A path Helios may use: "Downloads\\a.pdf", "~\\x" or "C:\\..."; throws when it is off limits. */
  resolve(input, { write = false } = {}) {
    const raw = String(input == null ? "" : input).trim().replace(/^"(.*)"$/, "$1").replace(/\//g, "\\");
    if (!raw) throw new Error("Give a path, like Downloads\\report.pdf or C:\\Users\\...");
    if (raw.length > 1000 || /[\0-\x1f*?"<>|]/.test(raw)) throw new Error("That isn't a valid path.");
    if (raw.startsWith("\\\\")) throw new Error("Only this PC's own drives, not network paths.");
    let full = raw;
    if (!/^[a-z]:\\/i.test(raw)) {
      if (raw.includes(":") || raw.startsWith("\\")) throw new Error("Give a full path, like C:\\Users\\...");
      const [first, ...rest] = raw.split("\\");
      const key = first.toLowerCase();
      const place = first === "~" ? this.places.home : Object.hasOwn(this.places, key) ? this.places[key] : null;
      full = place ? path.win32.join(place, ...rest) : path.win32.join(this.places.home, raw);
    }
    full = path.win32.normalize(full);
    const parts = full.slice(3).split("\\").filter(Boolean);
    // Windows drops a trailing dot or space and reads "name:stream" as the same file: refuse both disguises.
    if (parts.some((s) => /[. ]$/.test(s) || s.includes(":"))) throw new Error("That isn't a valid path.");
    const real = realPath(full);
    if (!/^[a-z]:\\/i.test(real)) throw new Error("Only this PC's own drives, not network paths.");
    this._check(real, write);
    return real;
  }

  _secret(real) {
    const parts = real.slice(3).split("\\").filter(Boolean);
    if (GIT_SECRET.test(real)) return true;
    return parts.some((s) => SECRET_DIRS.has(s.toLowerCase())) || SECRET_FILE.test(parts[parts.length - 1] || "")
      || this.noRead.some((d) => inside(real, d));
  }

  _check(real, write) {
    if (this._secret(real)) throw new Error("That holds keys, sign-ins or private app data, so Helios never opens it. Ask the user to do this step.");
    if (!write) return;
    if (/^[a-z]:\\(windows|program files( \(x86\))?|programdata|recovery|boot)(\\|$)/i.test(real)
        || /\\documents\\(windows)?powershell(\\|$)/i.test(real) || /\\(\.git|site-packages)(\\|$)/i.test(real)
        || this._startup(real)
        || [...this.noWrite, ...this.noRead].some((d) => inside(real, d) || inside(d, real))) {
      throw new Error("That belongs to Windows, an installed program or Vormir itself, so Helios never changes it.");
    }
    // A drive, the user's folder, Desktop, Documents...: things inside may change, never the folder itself.
    if (Object.values(this.places).some((p) => inside(realPath(p), real))) throw new Error("That is one of the PC's main folders, so it can't be changed or moved as a whole.");
  }

  // ~\.gitconfig, ~\.bashrc, ~\.vscode\extensions...: settings and add-ons that programs run by themselves.
  _startup(real) {
    const home = realPath(this.places.home), docs = this.places.documents && realPath(this.places.documents);
    return (inside(real, home) && real.slice(home.length).replace(/^\\+/, "").startsWith("."))
      || (!!docs && ["PowerShell", "WindowsPowerShell"].some((d) => inside(real, path.win32.join(docs, d))));
  }

  // from: the file it comes from, when its kind stays the same (moving an installer is fine).
  _notRunnable(target, from = "") {
    const ext = extension(target);
    if (ext === extension(from)) return;
    // A script in a project is code; on the Desktop or in Downloads it waits to be double-clicked.
    const loose = ext === "js" && Object.values(this.places).some((p) => realPath(p).toLowerCase() === path.win32.dirname(target).toLowerCase());
    if (RUNS.has(ext) || loose) throw new Error(`Helios doesn't make .${ext} files${loose ? " here" : ""}, which run when opened. Ask the user to do this step.`);
  }

  /** Windows' own mark for a file from the internet: Office then shows it in Protected View, where nothing in it runs. */
  async _mark(p, from = "") {
    if (!OFFICE_TEXT.has(extension(p)) || extension(p) === extension(from)) return;
    await fs.promises.writeFile(`${p}:Zone.Identifier`, DOWNLOADED).catch((e) => {
      if (!["ENOENT", "EINVAL", "ENOTSUP"].includes(e.code)) throw e;      // a USB stick's file system keeps no marks
    });
  }

  async _free(target, overwrite) {
    if (!fs.existsSync(target)) return false;
    if (!overwrite) throw new Error(`${target} already exists. Pass overwrite: true to replace it (the old one goes to the Recycle Bin), or use another name.`);
    if (fs.statSync(target).isDirectory()) throw new Error(`${target} is a folder; use another name.`);
    await this.trash(target);
    return true;
  }

  async list(input) {
    const dir = this.resolve(input || "~");
    const items = [];
    for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
      const p = path.win32.join(dir, e.name);
      if (this._secret(p)) continue;
      const st = await fs.promises.stat(p).catch(() => null);
      if (st) items.push({ name: e.name, folder: st.isDirectory(), size: st.size, modified: st.mtimeMs });
    }
    items.sort((a, b) => b.modified - a.modified);
    return { path: dir, total: items.length, items: items.slice(0, MAX_LIST) };
  }

  async info(input) {
    const p = this.resolve(input);
    const st = await fs.promises.stat(p);
    return { path: p, folder: st.isDirectory(), size: st.size, modified: st.mtimeMs, created: st.birthtimeMs };
  }

  async read(input) {
    const p = this.resolve(input);
    const st = await fs.promises.stat(p);
    if (st.isDirectory()) throw new Error("That's a folder; use action list.");
    const file = await fs.promises.open(p, "r");
    try {
      const { bytesRead, buffer } = await file.read(Buffer.alloc(Math.min(st.size, MAX_READ)), 0, Math.min(st.size, MAX_READ), 0);
      const data = buffer.subarray(0, bytesRead);
      const utf16 = data.length > 1 && data[0] === 0xff && data[1] === 0xfe;
      if (!utf16 && data.includes(0)) throw new Error("That isn't a text file. Open it with action open, then read its window with desktop_read.");
      return { path: p, text: data.toString(utf16 ? "utf16le" : "utf8").replace(/^\ufeff/, ""), size: st.size, cut: st.size > MAX_READ };
    } finally { await file.close(); }
  }

  async write(input, text, { overwrite = false, append = false } = {}) {
    const p = this.resolve(input, { write: true });
    this._notRunnable(p);
    const value = String(text == null ? "" : text);
    if (Buffer.byteLength(value) > MAX_WRITE) throw new Error("That's more than 2 MB of text.");
    await fs.promises.mkdir(path.win32.dirname(p), { recursive: true });
    if (append) { await fs.promises.appendFile(p, value, "utf8"); await this._mark(p); return { path: p, did: "added to" }; }
    const replaced = await this._free(p, overwrite);
    // wx: never over a file that appeared meanwhile.
    await fs.promises.writeFile(p, value, { encoding: "utf8", flag: "wx" });
    await this._mark(p);
    return { path: p, did: replaced ? "replaced (the old one is in the Recycle Bin)" : "created" };
  }

  /** Ready a checked path for a program that saves there itself. */
  async makeRoom(p, overwrite) {
    await fs.promises.mkdir(path.win32.dirname(p), { recursive: true });
    await this._free(p, overwrite);
  }

  async makeFolder(input) {
    const p = this.resolve(input, { write: true });
    await fs.promises.mkdir(p, { recursive: true });
    return { path: p, did: "created" };
  }

  // "to" may be the new path, or a folder that exists: then the name is kept.
  _target(from, to) {
    let target = this.resolve(to, {});
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) target = path.win32.join(target, path.win32.basename(from));
    target = this.resolve(target, { write: true });
    if (inside(target, from)) throw new Error("The new place is the same as, or inside, the old one.");
    this._notRunnable(target, from);
    return target;
  }

  /** check: called before each file; throws when the user stopped Helios meanwhile. */
  async copy(input, to, { overwrite = false, check = () => {} } = {}) {
    const from = this.resolve(input);
    const target = this._target(from, to);
    await fs.promises.access(from);
    await this._free(target, overwrite);
    let left = 0;
    const filter = (src) => { check(); const secret = this._secret(src); left += secret ? 1 : 0; return !secret; };
    await fs.promises.cp(from, target, { recursive: true, force: false, errorOnExist: true, filter });
    await this._mark(target, from);
    return { path: target, did: `copied here${left ? `, without ${left} file(s) or folder(s) that hold keys or sign-ins` : ""}` };
  }

  async move(input, to, { overwrite = false, check = () => {} } = {}) {
    const from = this.resolve(input, { write: true });
    const target = this._target(from, to);
    await fs.promises.access(from);
    await this._free(target, overwrite);
    await fs.promises.mkdir(path.win32.dirname(target), { recursive: true });
    try { await fs.promises.rename(from, target); } catch (e) {
      if (e.code !== "EXDEV") throw e;
      // Another drive: copy everything, and only then let the old one go (to the Recycle Bin).
      await fs.promises.cp(from, target, { recursive: true, force: false, errorOnExist: true, filter: () => { check(); return true; } });
      await this.trash(from);
    }
    await this._mark(target, from);
    return { path: target, did: "moved here" };
  }

  async rename(input, name) {
    const from = this.resolve(input, { write: true });
    const clean = String(name || "").trim();
    if (!clean || /[\\/:]/.test(clean)) throw new Error("Give just the new name in to, without a folder.");
    const target = this.resolve(path.win32.join(path.win32.dirname(from), clean), { write: true });
    this._notRunnable(target, from);
    if (target.toLowerCase() !== from.toLowerCase()) await this._free(target, false);
    await fs.promises.rename(from, target);
    await this._mark(target, from);
    return { path: target, did: "renamed" };
  }

  async remove(input) {
    const p = this.resolve(input, { write: true });
    await fs.promises.access(p);
    await this.trash(p);
    return { path: p, did: "moved to the Recycle Bin" };
  }

  /** A document, picture, video or folder that is safe to open with its usual app. */
  openable(input) {
    const p = this.resolve(input);
    if (fs.statSync(p).isDirectory()) return p;
    const ext = extension(p);
    if (!OPENABLE.has(ext)) throw new Error(`Helios opens documents, pictures and media, not .${ext || "?"} files (they can run code). Open its program with desktop_open_app instead.`);
    return p;
  }

  /** Find files by words in the name, words inside, type and age: newest first. */
  async find({ name = "", content = "", type = "", folder = "", days = 0, limit = DEFAULT_FOUND } = {}) {
    const types = String(type || "").toLowerCase().split(/[\s,]+/).map((t) => t.replace(/^\*?\./, "")).filter((t) => /^[a-z0-9]{1,10}$/.test(t));
    const q = { name: String(name || "").trim().slice(0, 120), content: String(content || "").trim().slice(0, 120), types,
      days: Math.max(0, Math.min(Number(days) || 0, 3650)), limit: Math.max(1, Math.min(Number(limit) || DEFAULT_FOUND, 100)) };
    if (!q.name && !q.content && !types.length && !q.days) throw new Error("Give name, content, type or days to look for.");
    const root = folder ? this.resolve(folder) : this.places.home;
    const found = new Map();
    let via = "the Windows index";
    if (this.search) {
      const r = await this.search({ ...q, folder: root, limit: q.limit * 3 }).catch((e) => {
        if (q.content) throw new Error(`Windows' search didn't answer, so words inside files can't be looked for now (${e.message}).`);
        return null;                                            // names can still be found by looking ourselves
      });
      for (const f of (r && r.files) || []) if (f.path && !this._secret(f.path)) found.set(f.path.toLowerCase(), { path: f.path, size: f.size, modified: Date.parse(f.modified) || 0 });
    }
    // A folder the index leaves out: look for ourselves, for a moment. (What is inside files only the index knows.)
    if (!found.size && !q.content) {
      via = "a quick look through the folders";
      await this._walk(folder ? [root] : this._userFolders(), q, found);
    }
    return { via, files: [...found.values()].sort((a, b) => b.modified - a.modified).slice(0, q.limit) };
  }

  /** Every folder with exactly this name among the user's own, the nearest ones only: [path]. */
  async foldersNamed(name) {
    const want = String(name).trim().toLowerCase(), until = Date.now() + WALK_MS;
    let level = [this.places.home, ...this._userFolders()];
    const seen = new Set(), hits = [];
    for (let depth = 0; depth < FOLDER_DEPTH && level.length && !hits.length; depth += 1) {
      const next = [];
      for (const dir of level) {
        if (seen.has(dir.toLowerCase())) continue;
        seen.add(dir.toLowerCase());
        if (Date.now() > until) throw new Error("There are too many folders to look through quickly.");
        for (const e of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) {
          const p = path.win32.join(dir, e.name);
          if (!e.isDirectory() || SKIP_DIRS.has(e.name.toLowerCase()) || this._secret(p)) continue;
          if (e.name.toLowerCase() === want) hits.push(p); else next.push(p);
        }
      }
      level = next;
    }
    return [...new Set(hits)];
  }

  _userFolders() {
    const all = ["desktop", "documents", "downloads", "pictures", "music", "videos"].map((k) => this.places[k]).filter(Boolean);
    return [...new Set(all)];
  }

  async _walk(roots, q, found) {
    const until = Date.now() + WALK_MS;
    const words = q.name.toLowerCase().split(/\s+/).filter(Boolean);
    const since = q.days ? Date.now() - q.days * 86400000 : 0;
    const queue = roots.map((d) => [d, 0]);
    while (queue.length && Date.now() < until && found.size < q.limit * 3) {
      const [dir, depth] = queue.shift();
      const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        const p = path.win32.join(dir, e.name);
        if (e.isDirectory()) { if (depth < WALK_DEPTH && !SKIP_DIRS.has(e.name.toLowerCase()) && !this._secret(p)) queue.push([p, depth + 1]); continue; }
        const low = e.name.toLowerCase();
        if (!e.isFile() || !words.every((w) => low.includes(w)) || this._secret(p)) continue;
        if (q.types.length && !q.types.includes(path.win32.extname(low).slice(1))) continue;
        const st = await fs.promises.stat(p).catch(() => null);
        if (st && st.mtimeMs >= since) found.set(p.toLowerCase(), { path: p, size: st.size, modified: st.mtimeMs });
      }
    }
  }
}

module.exports = { Files, realPath, inside };
