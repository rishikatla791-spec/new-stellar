/* Instant's functions for notes, folders and files, with `this` the Instant. Nothing is ever overwritten or
   deleted here: a name that is taken is an error, and sorting a folder can be undone. */
"use strict";

const path = require("node:path").win32;
const { plain } = require("./desk-match");

const TAR = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
const ARCHIVE_MS = 120000;
const TOP = 6;
const LAST_NOTES = 10;
const MAX_TIDY = 500;
const NOTES = "Documents\\Vormir notes.txt";
const KINDS = { Pictures: "png jpg jpeg gif webp bmp svg heic tif tiff", Videos: "mp4 mkv mov avi webm wmv", Music: "mp3 wav flac m4a ogg aac", Documents: "pdf doc docx odt rtf txt md xls xlsx csv ods ppt pptx odp epub",
  Archives: "zip 7z rar tar gz", Installers: "exe msi msix apk iso" };
const KIND_OF = new Map(Object.entries(KINDS).flatMap(([folder, all]) => all.split(" ").map((ext) => [ext, folder])));
const PART = /\.(?:crdownload|part|tmp|ini|download)$/i;      // still arriving, or Windows' own

const size = (n) => (n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const many = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const two = (n) => String(n).padStart(2, "0");
const fail = (message) => { throw new Error(message); };

/** The one file or folder with exactly this name, or an error that says what there is.
    folder: true a folder, false a file, null either. */
async function named(self, name, { folder = false, place = null } = {}) {
  const { files } = self.quick;
  return self.quick._step("files", `Find ${name}`, async () => {
    if (place) {
      const all = await files.list(place);
      const kind = all.items.filter((f) => folder === null || f.folder === folder), whole = kind.filter((f) => plain(f.name) === plain(name));
      // "report" is the folder called that, before report.pdf.
      const hit = whole.length ? whole : kind.filter((f) => !f.folder && plain(path.parse(f.name).name) === plain(name));
      if (hit.length !== 1) fail(hit.length ? `${hit.length} things in ${place} are called ${name}.` : `There is nothing called ${name} in ${place}.`);
      return { path: `${all.path}\\${hit[0].name}`, folder: hit[0].folder };
    }
    if (folder !== false) {
      const dirs = await files.foldersNamed(name);
      if (dirs.length === 1) return { path: dirs[0], folder: true };
      if (dirs.length || folder) fail(dirs.length ? `${dirs.length} folders are called ${name}: ${dirs.slice(0, 4).join(", ")}.` : `No folder called ${name} was found.`);
    }
    const hit = (await files.find({ name, limit: 50 })).files.filter((f) => path.basename(f.path).toLowerCase() === name.toLowerCase());
    if (hit.length !== 1) fail(hit.length ? `${hit.length} files are called ${name}: ${hit.slice(0, 4).map((f) => f.path).join(", ")}.` : `No file called ${name} was found.`);
    return { path: hit[0].path, folder: false };
  });
}

const FILING = {
  async note({ text }) {
    const at = this.now();
    const stamp = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
    await this.quick.filesTool({ action: "write", path: NOTES, text: `${stamp}  ${text}\r\n`, append: true });
    return `Noted: ${text}`;
  },
  async notes() {
    const { text } = await this.quick._step("files", "Read your notes", () => this.quick.files.read(NOTES)).catch((err) => { if (err.code === "ENOENT") return { text: "" }; throw err; });
    const all = text.trim().split(/\r?\n/).filter(Boolean);
    return all.length ? `${all.length > LAST_NOTES ? `Your last ${LAST_NOTES} of ${all.length} notes:\n` : ""}${all.slice(-LAST_NOTES).join("\n")}` : "There are no notes yet.";
  },
  async folder({ about, path: where }) {
    const all = await this.quick._step("files", `Look in ${where}`, () => this.quick.files.list(where));
    const files = all.items.filter((f) => !f.folder && !/^desktop\.ini$/i.test(f.name)), cut = all.total > all.items.length;
    if (about !== "recent" && cut) throw new Error(`${where} has too much in it to look at all of it here.`);
    if (about === "count") return `${where} has ${many(files.length, "file")} and ${many(all.items.filter((f) => f.folder).length, "folder")}.`;
    const today = new Date(this.now()).setHours(0, 0, 0, 0);
    const picked = about === "biggest" ? [...files].sort((a, b) => b.size - a.size) : about === "today" ? files.filter((f) => f.modified >= today) : files;
    if (!picked.length) return about === "today" ? "Nothing was downloaded today." : `There are no files in ${where}.`;
    return picked.slice(0, TOP).map((f) => `${f.name} (${size(f.size)})`).join("\n") + (picked.length > TOP ? `\nand ${picked.length - TOP} more` : "");
  },
  async tidy({ path: where }) {
    const { files } = this.quick, moved = [];
    const left = await this.quick._step("files", `Sort ${where} into folders by type`, async () => {
      const all = await files.list(where);
      const mine = all.items.filter((f) => !f.folder && !PART.test(f.name)).map((f) => [f.name, KIND_OF.get(path.extname(f.name).slice(1).toLowerCase())]).filter(([, kind]) => kind).slice(0, MAX_TIDY);
      let skipped = 0;
      for (const kind of new Set(mine.map(([, k]) => k))) await files.makeFolder(`${where}\\${kind}`);
      for (const [name, kind] of mine) {
        this.desktop._alive(this.desktop.stepEpoch);
        // One that is in use, or already there under that name, stays where it is.
        try { moved.push([(await files.move(`${where}\\${name}`, `${where}\\${kind}\\${name}`)).path, `${all.path}\\${name}`]); } catch (err) { skipped += 1; }
        this.tidied = [...moved];
      }
      return skipped;
    }, { change: true, risk: "This moves your files into folders." });
    if (!moved.length) return left ? `None of the ${many(left, "file")} could be moved.` : `${where} has nothing to sort.`;
    const into = [...new Set(moved.map(([to]) => path.basename(path.dirname(to))))].join(", ");
    return `Sorted ${many(moved.length, "file")} in ${where} into ${into}${left ? `; ${left} stayed, being in use or already there` : ""}. Say "undo the tidy" to put them back.`;
  },
  async untidy() {
    const back = this.tidied || [];
    if (!back.length) return "There is nothing to undo: files are only remembered until Vormir restarts.";
    let done = 0;
    await this.quick._step("files", "Put the sorted files back", async () => {
      for (const [from, to] of back) {
        this.desktop._alive(this.desktop.stepEpoch);
        try { await this.quick.files.move(from, to); done += 1; } catch (err) { /* moved or renamed since: counted below */ }
      }
    }, { change: true });
    this.tidied = null;
    return `Put ${many(done, "file")} back${done < back.length ? `; ${back.length - done} had been moved or renamed since` : ""}.`;
  },
  async new_file({ path: where }) {
    const r = await this.quick._step("files", `Create ${path.basename(where)}`, () => this.quick.files.write(where, ""), { change: true });
    return `Created ${r.path}.`;
  },
  async open_named({ name, folder }) { return this.quick.openFile({ path: (await named(this, name, { folder: !!folder })).path }); },
  async open_code({ name }) {
    const { path: at } = await named(this, name, { folder: null });
    await this._open(`Open ${name} in VS Code`, `vscode://file/${encodeURI(at.replace(/\\/g, "/")).replace(/[?#]/g, encodeURIComponent)}`);
    return `Opening ${at} in VS Code.`;
  },
  async zip({ name, place }) {
    const { files } = this.quick, from = await named(this, name, { folder: null, place });
    return this.quick._step("files", `Zip ${name}`, async () => {
      const to = files.resolve(path.join(path.dirname(from.path), `${path.parse(from.path)[from.folder ? "base" : "name"]}.zip`), { write: true });
      if (await files.info(to).then(() => true, () => false)) fail(`There is already a ${path.basename(to)} there.`);
      await this.run(TAR, ["-a", "-c", "-f", to, "-C", path.dirname(from.path), `./${path.basename(from.path)}`], { timeout: ARCHIVE_MS });
      return `Zipped ${path.basename(from.path)} as ${to} (${size((await files.info(to)).size)}).`;
    }, { change: true });
  },
  async unzip({ name, place }) {
    const { files } = this.quick;
    let from;
    if (name) from = (await named(this, name, { place })).path;
    else {
      const all = await files.list("Downloads"), last = all.items.find((f) => !f.folder && !PART.test(f.name));
      from = last && /\.zip$/i.test(last.name) ? `${all.path}\\${last.name}` : fail("The latest download isn't a zip file.");
    }
    return this.quick._step("files", `Unzip ${path.basename(from)}`, async () => {
      const to = files.resolve(path.join(path.dirname(from), path.parse(from).name), { write: true });
      if (await files.info(to).then(() => true, () => false)) fail(`There is already something called ${path.basename(to)} there.`);
      await files.makeFolder(to);
      // Windows' tar refuses paths that climb out of the folder.
      await this.run(TAR, ["-x", "-f", from, "-C", to], { timeout: ARCHIVE_MS });
      return `Unzipped ${path.basename(from)} into ${to}.`;
    }, { change: true });
  },
};

module.exports = { FILING };
