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
const APPS = { pptx: "PowerPoint", ppt: "PowerPoint", xlsx: "Excel", xls: "Excel", csv: "Excel", docx: "Word", doc: "Word", rtf: "Word" };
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
  const bare = s.replace(/"[^"]*"/g, '""');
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

function slides(a, image) {
  const accent = String(a.accent || "").replace("#", "").toUpperCase();
  return { theme: a.theme === "light" ? "light" : "dark", accent: /^[0-9A-F]{6}$/.test(accent) ? accent : DEFAULT_ACCENT,
    slides: list(a.slides, "slides", MAX_SLIDES).map((s) => {
      const bullets = [].concat(s.bullets || []);
      if (bullets.length > MAX_BULLETS) throw new Error(`At most ${MAX_BULLETS} bullets on a slide: split it into two.`);
      return { title: words(s.title, 160), subtitle: words(s.subtitle, 240), bullets: bullets.map((b) => words(b, 400).replace(/\s+/g, " ")), notes: words(s.notes),
        chart: chart(s.chart), table: s.table ? rows(s.table, "table rows", { maxRows: 14, maxCols: 8 }) : null, image: s.image ? image(s.image) : null };
    }) };
}

function workbook(a) {
  const used = new Set();
  return { sheets: list(a.sheets, "sheets", MAX_SHEETS).map((s, i) => {
    const name = words(s.name, 31).replace(/[\\/?*[\]:]/g, " ").replace(/^'+|'+$/g, "").trim() || `Sheet ${i + 1}`;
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
