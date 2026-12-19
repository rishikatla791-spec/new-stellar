/* What desktop_office may build: checks Helios's request and turns it into a plan for desk-office.ps1.
   Pure functions, no files and no Office here. Words that Helios read somewhere may end up in these
   files, so a cell can calculate but never fetch, run or link to anything. */
"use strict";

const MAX_SLIDES = 40;
const MAX_SHEETS = 12;
const MAX_BLOCKS = 300;
const MAX_ROWS = 2000;
const MAX_COLS = 40;
const MAX_TEXT = 4000;
const MAX_BULLETS = 8;
const CHARTS = ["bar", "column", "line", "pie", "doughnut", "area"];
const BLOCKS = ["title", "heading", "subheading", "text", "bullet", "table"];
const KINDS = { slides: { ext: "pptx", app: "PowerPoint" }, workbook: { ext: "xlsx", app: "Excel" }, document: { ext: "docx", app: "Word" } };
// For a PDF the file opens without Office's Protected View, so only the kinds that hold no macros or live links.
const APPS = { pptx: "PowerPoint", xlsx: "Excel", docx: "Word" };
// The designed layouts (desk-deck.ps1): how many items each holds, and the letters that fit at their size.
const LAYOUTS = {
  cover: { title: 40, text: 0 }, statement: { title: 160, text: 100 }, number: { title: 40, text: 160 }, graph: { title: 30, text: 150 },
  steps: { title: 46, items: 4, name: 14, line: 85 }, gallery: { title: 30, items: 6, name: 11, line: 40 },
  points: { title: 45, items: 5, name: 26, line: 80 }, words: { title: 60, text: 150, items: 24, name: 24, line: 0 },
  flow: { title: 46, items: 5, name: 11, line: 60 }, close: { title: 28, text: 60 },
};
const MAX_WALL = 170;                                            // letters on a words slide, counting the gaps
const WALL_GAP = 3;
const MAX_NUMBER = 4;
const MAX_RING = 8;
const MAX_MOMENTS = 8;
const DEFAULT_ACCENT = "B9A5FF";
// Only these functions may run in a cell: none of them reaches outside the workbook.
const FORMULA_FUNCTIONS = new Set(("SUM SUMIF SUMIFS SUMPRODUCT AVERAGE AVERAGEIF AVERAGEIFS MEDIAN MIN MAX COUNT COUNTA COUNTIF COUNTIFS IF IFS IFERROR AND OR NOT "
  + "ROUND ROUNDUP ROUNDDOWN INT ABS MOD POWER SQRT RANK LARGE SMALL STDEV VAR INDEX MATCH VLOOKUP HLOOKUP XLOOKUP TODAY NOW DATE YEAR MONTH DAY WEEKDAY EDATE DATEDIF "
  + "CONCAT CONCATENATE TEXTJOIN TEXT LEFT RIGHT MID LEN TRIM UPPER LOWER PROPER PMT FV PV NPV IRR RATE ROW COLUMN ROWS COLUMNS UNIQUE SORT FILTER").split(" "));

const list = (v, what, max) => {
  if (!Array.isArray(v) || !v.length) throw new Error(`Give ${what}: a list with at least one item.`);
  if (v.length > max) throw new Error(`At most ${max} ${what}.`);
  return v;
};
const words = (v, max = MAX_TEXT) => String(v == null ? "" : v).replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/g, "").slice(0, max);

/** A formula made only of cells, numbers, text and the functions above. */
function safeFormula(s) {
  if (!s.startsWith("=")) return false;
  // Read quotes the way Excel does, left to right: "text" and 'sheet names' can each hold the other's mark.
  const bare = s.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'/g, (q) => (q[0] === '"' ? "" : /^'[^"[\]\\|{}@()]+'$/.test(q) ? "S" : "|"));
  if (/["']/.test(bare)) return false;                          // a quote that never closes
  if (/[|[\]\\{}@]/.test(bare)) return false;                   // other programs, other workbooks
  return (bare.match(/[\w.]+(?=\s*\()/g) || []).every((f) => FORMULA_FUNCTIONS.has(f.toUpperCase()));
}

/** A cell: a number stays a number, a safe formula stays a formula, anything else is plain text. */
function cell(v, { sheet = false } = {}) {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "boolean") return v;
  const s = words(v);
  if (/^-?(0|[1-9]\d{0,14})(\.\d{1,10})?$/.test(s)) return Number(s);
  if (!sheet || !/^[=+\-@'\t]/.test(s.trimStart()) || safeFormula(s)) return s;
  return `'${s}`;                                               // Excel's own way to say "this is text"
}

function rows(v, what, { maxRows = MAX_ROWS, maxCols = MAX_COLS, sheet = false } = {}) {
  return list(v, what, maxRows).map((r) => {
    if (!Array.isArray(r) || !r.length) throw new Error(`Each of ${what} is a list of cells, like ["Month", "Sales"].`);
    if (r.length > maxCols) throw new Error(`At most ${maxCols} columns in ${what}.`);
    return { cells: r.map((c) => cell(c, { sheet })) };
  });
}

/** {kind, labels, values, name} or {kind, labels, series: [{name, values}]} -> the chart's data sheet. */
function chart(c) {
  if (!c) return null;
  const labels = list(c.labels, "chart labels", 40);
  const series = Array.isArray(c.series) && c.series.length ? c.series.slice(0, 6) : [{ name: c.name, values: c.values }];
  for (const s of series) {
    if (!Array.isArray(s.values) || s.values.length !== labels.length) throw new Error("A chart needs one value for each label.");
    if (s.values.some((v) => v === null || v === "" || !Number.isFinite(Number(v)))) throw new Error("Chart values must be numbers.");
  }
  const text = (v) => cell(words(v, 60), { sheet: true });
  return { kind: CHARTS.includes(c.kind) ? c.kind : "column",
    rows: [{ cells: ["", ...series.map((s, i) => String(text(s.name) || `Series ${i + 1}`))] },
      ...labels.map((l, i) => ({ cells: [`'${words(l, 60)}`, ...series.map((s) => Number(s.values[i]))] }))] };
}

/** A designed slide. Too much for one slide is refused, never shrunk until nobody can read it. */
function designed(s, image) {
  const layout = String(s.layout);
  if (!Object.hasOwn(LAYOUTS, layout)) throw new Error(`layout is one of ${Object.keys(LAYOUTS).join(", ")}.`);
  const room = LAYOUTS[layout];
  const fit = (v, max, what) => {
    const text = words(v).trim();
    if (text.length > max) throw new Error(`"${text.slice(0, 40)}" is too long: ${what} on a ${layout} slide holds ${max} letters. Say it shorter, or split it.`);
    return text;
  };
  const items = room.items ? list(s.items, `items on a ${layout} slide`, room.items).map((i) => ({
    name: fit(typeof i === "string" ? i : i.name, room.name, "an item's name"), text: fit(i.text, room.line, "an item's text"), image: i.image ? image(i.image) : null, lit: i.lit !== false })) : [];
  const wall = items.reduce((sum, i) => sum + i.name.length + WALL_GAP, 0);
  if (layout === "words" && wall > MAX_WALL) throw new Error("Too many words for one slide: leave some out, or split it.");
  const moments = s.moments ? list(s.moments, "moments", MAX_MOMENTS).map((m) => ({ name: fit(m.name, 28, "a moment's name"), at: Number(m.at == null ? NaN : m.at) })) : null;
  if (moments && moments.some((m, i) => !(m.at >= 0) || !Number.isFinite(m.at) || (i && m.at < moments[i - 1].at))) throw new Error("Each moment needs at: its seconds, in order.");
  if (!words(s.title).trim()) throw new Error("Every slide needs a title.");
  if (layout === "number" && !s.number) throw new Error("A number slide needs number.");
  if (layout === "graph" && !s.chart) throw new Error("A graph slide needs chart.");
  return { layout, title: fit(s.title, room.title, "the title"), subtitle: fit(s.subtitle, 60, "the subtitle"), text: fit(s.text, room.text || 0, "text"), number: fit(s.number, MAX_NUMBER, "the number"), notes: words(s.notes),
    alt: words(s.alt, 160), bleed: s.bleed === true, lit: Number.isInteger(s.lit) ? s.lit : -1, items, moments, chart: chart(s.chart),
    image: s.image ? image(s.image) : null, images: [].concat(s.images || []).slice(0, MAX_RING).map((p) => image(p)) };
}

function slides(a, image) {
  const accent = String(a.accent || "").replace("#", "").toUpperCase();
  return { theme: a.theme === "light" ? "light" : "dark", accent: /^[0-9A-F]{6}$/.test(accent) ? accent : DEFAULT_ACCENT,
    slides: list(a.slides, "slides", MAX_SLIDES).map((s) => {
      if (s.layout) return designed(s, image);
      const bullets = [].concat(s.bullets || []);
      if (bullets.length > MAX_BULLETS) throw new Error(`At most ${MAX_BULLETS} bullets on a slide: split it into two.`);
      return { title: words(s.title, 160), subtitle: words(s.subtitle, 240), bullets: bullets.map((b) => words(b, 400).replace(/\s+/g, " ")), notes: words(s.notes),
        chart: chart(s.chart), table: s.table ? rows(s.table, "table rows", { maxRows: 14, maxCols: 8 }) : null, image: s.image ? image(s.image) : null };
    }) };
}

function workbook(a) {
  const used = new Set();
  return { sheets: list(a.sheets, "sheets", MAX_SHEETS).map((s, i) => {
    const name = words(s.name, 31).replace(/[\\/?*[\]:"']/g, " ").trim() || `Sheet ${i + 1}`;
    if (used.has(name.toLowerCase())) throw new Error(`Two sheets are called ${name}.`);
    used.add(name.toLowerCase());
    return { name, rows: rows(s.rows, "rows", { sheet: true }), chart: CHARTS.includes(s.chart) ? s.chart : null };
  }) };
}

function documentPlan(a) {
  return { blocks: list(a.blocks, "blocks", MAX_BLOCKS).map((b) => {
    const kind = BLOCKS.includes(b.kind) ? b.kind : "text";
    return kind === "table" ? { kind, rows: rows(b.rows, "table rows", { maxRows: 200, maxCols: 12 }) } : { kind, text: words(b.text) };
  }) };
}

/** image(path) gives the full path of a picture Helios may use, or throws. */
function plan(kind, a, image) {
  if (kind === "slides") return slides(a, image);
  if (kind === "workbook") return workbook(a);
  if (kind === "document") return documentPlan(a);
  throw new Error("action is slides, workbook, document or pdf.");
}

const appFor = (file) => APPS[String((/\.(\w+)$/.exec(file) || [])[1]).toLowerCase()];

module.exports = { plan, cell, chart, safeFormula, appFor, KINDS };
