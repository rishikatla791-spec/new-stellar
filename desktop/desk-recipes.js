/* Tasks that are done once and then known.

   Routines: the user's own words for several requests. "When I say 'movie time', set volume to 60 and turn
   on dark mode." Only the user makes them, in Vormir's bar or chat, never Helios.

   Learned tasks: what Helios worked out, done again without a model. Helios marks a desktop_run with learn
   when its steps alone did the whole request. They are kept only when they would do the same next time:
   every part found by name, every word typed taken from the request, words on screen at the end that prove
   it worked, and nothing sent, bought or posted. One that fails twice is forgotten, and Helios learns it anew.

   Kept in a file beside the reminders. */
"use strict";

const fs = require("node:fs");

const MAX = 200;
const MAX_TEXT = 300;
const MAX_STEPS = 30;
const MAX_BLANKS = 3;
const FAILS = 2;
const HOLE = "\u0001";                 // where a blank goes in a learned step

// The steps that mean the same whenever they are done, and the fields each may have.
const FIELDS = { open_app: ["name"], press: ["name", "role", "app", "action"], fill: ["name", "text", "app", "submit"], check: ["name", "on", "app"], expect: ["text", "app", "gone", "wait"],
  key: ["keys", "repeat"], type: ["text"], window: ["app", "action"], wait: ["ms"], system: ["action", "value"], media: ["action", "app"], open_file: ["path"] };
const STARTS = new Set(["open_app", "open_file", "system", "media"]);
// About this moment or this conversation: the same words mean something else the next time.
const NOW = /\b(?:it|its|this|that|these|those|here|there|them|him|her|same|again|continue|other|another|instead|too|also|previous|last|latest|newest|recent|current|first|next|above|below|attached|today|tonight|tomorrow|yesterday|now|unread|new)\b/i;
const SENDS = /\b(?:send|post|submit|pay|buy|order|publish|transfer|reply|share|tweet|checkout|confirm|delete|remove|call)\b/i;
const TALK = /message|reply|comment|mail|chat|compose|tweet|status/i;
const PRIVATE = /password|passcode|\bpin\b|\botp\b|card|cvv|security code|secret/i;

const key = (s) => String(s).toLowerCase().replace(/["'.!?]/g, "").replace(/\s+/g, " ").trim();
const words = (s) => key(s).split(" ").filter(Boolean);
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const quoted = (s) => { const m = /^"([^"]+)"$/.exec(s.trim()); return m ? m[1] : s.trim(); };

/** What the user says about routines themselves, or null. s: the request, cleaned of "please" and curly quotes. */
function asked(s) {
  const make = /^(?:when(?:ever)? i (?:say|type)|if i say) (?:"([^"]+)"|'([^']+)')[, ]+(?:then )?(.+)$/i.exec(s) || /^(?:when(?:ever)? i (?:say|type)|if i say) ()()([^,"]+, ?.+)$/i.exec(s);
  if (make) {
    const [, a, b, rest] = make, loose = a || b ? null : /^([^,]+), ?(?:then )?(.+)$/.exec(rest);
    return { do: "make", name: (a || b || loose[1]).trim(), say: loose ? loose[2] : rest };
  }
  if (/^(?:show|list|what are)(?: me)?(?: all)? (?:my|the) (?:routines|learned tasks)$|^what have you learn(?:ed|t)$/i.test(s)) return { do: "list" };
  if (/^forget (?:everything you(?:'ve| have)? learn(?:ed|t)|all (?:my |the )?(?:routines|learned tasks))$/i.test(s)) return { do: "forget_all" };
  const forget = /^(?:forget|delete|remove) (?:(?:my|the) )?(?:routine )?(.+?)(?: routine)?$/i.exec(s);
  return forget ? { do: "forget", name: quoted(forget[1]) } : null;
}

/** A step with only the fields it may have, or an error that says why it can't be learned. */
function step(raw, request) {
  const s = raw && typeof raw === "object" ? raw : {};
  if (!Object.hasOwn(FIELDS, s.do)) throw new Error(`${s.do || "a step"} can't be repeated later; use press, fill, check and the other steps by name`);
  const kept = { do: s.do };
  for (const f of FIELDS[s.do]) if (["string", "number", "boolean"].includes(typeof s[f])) kept[f] = typeof s[f] === "string" ? s[f].slice(0, MAX_TEXT) : s[f];
  if ((s.do === "window" || s.do === "press") && (s.window_handle || s.element_id)) throw new Error("a window or part was given by its number, which changes");
  if (s.do === "press" && SENDS.test(s.name)) throw new Error(`pressing "${s.name}" is never done without you`);
  if (s.do === "fill" && PRIVATE.test(s.name || "")) throw new Error("a password or card is never kept");
  // Words Helios thought of itself would be another answer next time.
  if ((s.do === "fill" || s.do === "type") && !key(request).includes(key(s.text || ""))) throw new Error(`"${String(s.text).slice(0, 40)}" isn't in the request`);
  return kept;
}

/** Enter in a chat sends what is in the box. */
function talks(steps) {
  let box = null;
  for (const s of steps) {
    if (s.do === "fill") box = s;
    if (s.do === "type") box = box || s;
    if (box && TALK.test(box.name || "") && (box.submit || (s.do === "key" && /enter/i.test(s.keys || "")))) return true;
  }
  return steps.some((s) => s.do === "open_app" && /whatsapp|telegram|messenger|slack|teams|discord|signal|outlook|mail/i.test(s.name || "")) && steps.some((s) => s.submit || (s.do === "key" && /enter/i.test(s.keys || "")));
}

class Recipes {
  /** file(): where they are kept. */
  constructor({ file }) { this.file = file; this.kept = null; this.request = null; }

  _all() {
    if (this.kept) return this.kept;
    let saved = null;
    try { saved = JSON.parse(fs.readFileSync(this.file(), "utf8")); } catch (err) { if (err.code !== "ENOENT") console.error(`Routines couldn't be read: ${err.message}`); }
    const good = (list, ok) => (Array.isArray(list) ? list : []).filter((r) => r && typeof r.request === "string" && ok(r)).slice(-MAX);
    this.kept = { routines: good(saved && saved.routines, (r) => typeof r.say === "string"), learned: good(saved && saved.learned, (r) => Array.isArray(r.steps) && Array.isArray(r.blanks)) };
    return this.kept;
  }
  _keep(next) {
    const all = { ...this._all(), ...next }, file = this.file();
    // Beside it first: a crash half way must not lose them all.
    try { fs.writeFileSync(`${file}.new`, JSON.stringify(all)); fs.renameSync(`${file}.new`, file); } catch (err) { throw new Error(`That couldn't be saved: ${err.message}`); }
    this.kept = all;
  }

  /* --- the user's own --- */
  routine(said) { return this._all().routines.find((r) => key(r.request) === key(said)) || null; }
  make(name, say) {
    const n = words(name).length;
    if (!n || n > 8 || name.length > 60) throw new Error("Give the routine a short name, up to 8 words.");
    this._keep({ routines: [...this._all().routines.filter((r) => key(r.request) !== key(name)), { request: name, say: say.slice(0, MAX_TEXT) }].slice(-MAX) });
  }
  list() {
    const { routines, learned } = this._all();
    return [...routines.map((r) => `"${r.request}": ${r.say}`), ...learned.map((r) => `Learned: ${r.request}`)];
  }
  /** -> true when there was one. */
  forget(name) {
    const { routines, learned } = this._all(), other = (r) => key(r.request) !== key(name);
    const next = { routines: routines.filter(other), learned: learned.filter(other) };
    if (next.routines.length + next.learned.length === routines.length + learned.length) return false;
    this._keep(next);
    return true;
  }
  forgetAll() { const n = this.list().length; this._keep({ routines: [], learned: [] }); return n; }

  /* --- what Helios worked out --- */
  /** The request Helios was just given, whole, with nothing of it done yet; null when there is none. */
  begin(request) { this.request = request; }

  /** Keep the steps that just did the request. blanks: the words of it that may be different next time. */
  learn(steps, blanks = []) {
    const request = this.request;
    if (!request) throw new Error("it isn't the whole of one request from the user");
    if (words(request).length < 2 || NOW.test(request)) throw new Error("the request is about this moment, not the same each time");
    if (!Array.isArray(steps) || !steps.length || steps.length > MAX_STEPS) throw new Error("there are no steps to keep");
    const kept = steps.map((s) => step(s, request)), end = kept[kept.length - 1];
    if (end.do !== "expect" || !end.text) throw new Error("the last step has to be an expect, so that next time it can be seen to have worked");
    if (!STARTS.has(kept[0].do) && !kept[0].app) throw new Error("the first step has to open or name its app");
    if (talks(kept)) throw new Error("a message is never sent without you");
    const recipe = this._blank({ request, steps: kept, blanks: [], fails: 0 }, blanks);
    this._keep({ learned: [...this._all().learned.filter((r) => key(r.request) !== key(recipe.request)), recipe].slice(-MAX) });
    return recipe;
  }

  _blank(recipe, blanks) {
    const all = [...new Set((Array.isArray(blanks) ? blanks : []).map((b) => String(b).trim()).filter(Boolean))].slice(0, MAX_BLANKS);
    let { request, steps } = recipe;
    for (const [i, b] of all.entries()) {
      const at = new RegExp(`(?<![\\p{L}\\p{N}])${escape(b)}(?![\\p{L}\\p{N}])`, "giu");
      if ((request.match(at) || []).length !== 1) throw new Error(`the blank "${b}" has to be in the request exactly once`);
      const hole = `${HOLE}${i}${HOLE}`, before = JSON.stringify(steps);
      request = request.replace(at, hole);
      steps = steps.map((s) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, ["text", "name"].includes(k) && s.do !== "open_app" && typeof v === "string" ? v.replace(at, hole) : v])));
      if (!steps.some((s) => ["fill", "type"].includes(s.do) && String(s.text).includes(hole)) || JSON.stringify(steps) === before) throw new Error(`the blank "${b}" isn't what was typed`);
    }
    if (all.length && words(request.replace(/\u0001\d\u0001/g, " ")).length < 2) throw new Error("too little of the request would be left to know it by");
    return { ...recipe, request, steps, blanks: all };
  }

  /** The steps learned for this request, with its own words in the blanks: { recipe, steps } or null. */
  find(said, allowed = () => true) {
    const { learned } = this._all();
    const same = learned.find((r) => !r.blanks.length && key(r.request) === key(said));
    if (same) return { recipe: same, steps: same.steps };
    const hits = learned.filter((r) => r.blanks.length).map((recipe) => {
      const order = [...recipe.request.matchAll(/\u0001(\d)\u0001/g)].map((m) => Number(m[1]));
      const parts = recipe.request.split(/\u0001\d\u0001/).map(escape);
      const m = new RegExp(`^${parts.join("(.{1,80}?)")}$`, "i").exec(said);
      const values = m && order.map((n, i) => [n, quoted(m[i + 1])]);
      if (!values || values.some(([, v]) => !v || v !== v.trim() || NOW.test(v) || !allowed(v))) return null;
      const put = (v) => values.reduce((t, [n, value]) => t.replaceAll(`${HOLE}${n}${HOLE}`, value), v);
      const steps = recipe.steps.map((s) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, typeof v === "string" ? put(v) : v])));
      return steps.some((s) => s.do === "press" && SENDS.test(s.name)) ? null : { recipe, steps };
    }).filter(Boolean);
    return hits.length === 1 ? hits[0] : null;
  }

  /** How doing it again went. Twice wrong in a row, and it is forgotten. */
  went(recipe, ok) {
    if (ok && !recipe.fails) return;
    const fails = ok ? 0 : recipe.fails + 1;
    this._keep({ learned: this._all().learned.flatMap((r) => (r !== recipe ? [r] : fails >= FAILS ? [] : [{ ...r, fails }])) });
  }
}

module.exports = { Recipes, asked };
