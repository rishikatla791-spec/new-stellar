/* Questions with one right answer, worked out here: sums, units, dates. No model and no network.
   Each function answers null when it isn't sure what was asked. */
"use strict";

const MAX_SUM = 1e15;                  // beyond this a double stops being exact
const DAY_MS = 86400000;

/* --- sums --- */
const WORDS = [[/\bmultiplied by\b|\btimes\b/g, "*"], [/\bdivided by\b/g, "/"], [/\bplus\b/g, "+"], [/\bminus\b/g, "-"], [/\bto the power (?:of )?/g, "^"],
  [/\bsquare root of\b|\bsqrt(?: of)?\b|\u221a/g, "r"], [/\bsquared\b/g, "^2"], [/\bcubed\b/g, "^3"], [/[\u00d7]/g, "*"], [/(\d|\)) ?x ?(?=\d|\()/g, "$1*"], [/\u00f7/g, "/"], [/\*\*/g, "^"], [/\bpercent\b/g, "%"], [/[\u2212\u2013]/g, "-"]];
const NUMBER = /^(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?|^\.\d+/;

/** "25 * 48", "15% of 240", "10% off 500", "square root of 144" -> a number, or null. */
function sum(said) {
  let s = ` ${String(said).toLowerCase().trim().replace(/\s*=\s*\??$/, "")} `;
  // 5-3-2026, 5/3/26 and 24/7 are said about days, not sums.
  if (/\d{1,4}[-/]\d{1,2}[-/]\d{2,4}|\b24\/7\b/.test(s)) return null;
  for (const [re, to] of WORDS) s = s.replace(re, to);
  s = s.replace(/([\d.]+) ?% of\b/g, "($1/100)*").replace(/([\d.]+) ?% off/g, "(1-$1/100)*");
  const tokens = [];
  for (s = s.trim(); s; s = s.trim()) {
    const n = NUMBER.exec(s);
    if (n) { tokens.push(Number(n[0].replace(/,/g, ""))); s = s.slice(n[0].length); } else if (/^[-+*/^()r]/.test(s)) { tokens.push(s[0]); s = s.slice(1); } else return null;
  }
  if (!tokens.some((t) => typeof t === "string" && /[-+*/^r]/.test(t)) || tokens.filter((t) => typeof t === "number").length < (tokens.includes("r") ? 1 : 2) || tokens.length > 60) return null;
  let i = 0;
  const bad = () => { throw new Error("not a sum"); };
  const atom = () => {
    const t = tokens[i++];
    if (typeof t === "number") return t;
    if (t === "(") { const v = add(); if (tokens[i++] !== ")") bad(); return v; }
    if (t === "r") return Math.sqrt(atom());
    return bad();
  };
  const power = () => { const v = atom(); if (tokens[i] !== "^") return v; i += 1; return v ** sign(); };
  const sign = () => { if (tokens[i] === "-") { i += 1; return -sign(); } return power(); };
  const multiply = () => { let v = sign(); while (tokens[i] === "*" || tokens[i] === "/") v = tokens[i++] === "*" ? v * sign() : v / sign(); return v; };
  function add() { let v = multiply(); while (tokens[i] === "+" || tokens[i] === "-") v = tokens[i++] === "+" ? v + multiply() : v - multiply(); return v; }
  try {
    const v = add();
    return i === tokens.length && Number.isFinite(v) && Math.abs(v) < MAX_SUM ? Number(v.toPrecision(13)) : null;
  } catch (err) { return null; }
}

const number = (n, places = 10) => n.toLocaleString("en-US", { maximumFractionDigits: places });
/** Four or more meaningful figures, for something measured. */
const measured = (n) => number(n, n !== 0 && Math.abs(n) < 1 ? 6 : 2);

/* --- units --- */
const UNITS = [                        // [one of the unit in the base, name, what people write]
  ["length", [0.001, "mm", "millimet(?:er|re)s?|mm"], [0.01, "cm", "centimet(?:er|re)s?|cms?"], [1, "m", "met(?:er|re)s?|m"], [1000, "km", "kilomet(?:er|re)s?|kms?"],
    [0.0254, "inches", "inch(?:es)?|in"], [0.3048, "feet", "feet|foot|ft"], [0.9144, "yards", "yards?|yd"], [1609.344, "miles", "miles?|mi"]],
  ["weight", [0.001, "mg", "milligrams?|mg"], [1, "g", "grams?|gms?|g"], [1000, "kg", "kilograms?|kilos?|kgs?"], [453.59237, "lb", "pounds?|lbs?"], [28.349523125, "oz", "ounces?|oz"], [1e6, "tonnes", "tonnes?"]],
  ["volume", [0.001, "ml", "millilit(?:er|re)s?|ml"], [1, "litres", "lit(?:er|re)s?|l"], [3.785411784, "US gallons", "(?:us )?gallons?"]],
  ["speed", [1, "km/h", "km ?/ ?h|kmph|kph|kilomet(?:er|re)s? per hour"], [1.609344, "mph", "mph|miles? per hour"], [3.6, "m/s", "m ?/ ?s|met(?:er|re)s? per second"]],
  ["time", [1, "seconds", "seconds?|secs?"], [60, "minutes", "minutes?|mins?"], [3600, "hours", "hours?|hrs?"], [86400, "days", "days?"], [604800, "weeks", "weeks?"]],
  ["area", [1, "square metres", "square met(?:er|re)s?|sq ?m"], [0.09290304, "square feet", "square f(?:ee|oo)t|sq ?ft"], [4046.8564224, "acres", "acres?"], [10000, "hectares", "hectares?"]],
].flatMap(([kind, ...units]) => units.map(([size, name, words]) => ({ kind, size, name, re: new RegExp(`^(?:${words})$`) })));
const ONE = { feet: "foot", inches: "inch", "m/s": "m/s", "square feet": "square foot" };
const HEAT = { c: /^(?:\u00b0 ?c|degrees? c(?:elsius)?|celsius|centigrade|c)$/, f: /^(?:\u00b0 ?f|degrees? f(?:ahrenheit)?|fahrenheit|f)$/ };
const CURRENCIES = { USD: /^(?:usd|us dollars?|dollars?|\$)$/, INR: /^(?:inr|indian rupees?|rupees?|rs\.?|\u20b9)$/, EUR: /^(?:eur|euros?|\u20ac)$/, GBP: /^(?:gbp|british pounds?|pounds?|\u00a3)$/, JPY: /^(?:jpy|yen|japanese yen)$/,
  AUD: /^(?:aud|australian dollars?)$/, CAD: /^(?:cad|canadian dollars?)$/, SGD: /^(?:sgd|singapore dollars?)$/, CNY: /^(?:cny|yuan|chinese yuan)$/, CHF: /^(?:chf|swiss francs?)$/ };

/** "10 km in miles", "how many feet are in a mile", "convert 100 usd to inr" -> { reply } or { money }, or null. */
function convert(said) {
  const s = String(said).toLowerCase().trim().replace(/^(?:(?:please )?convert|what(?:'s| is)|how much is) /, "");
  const many = /^how many (.+?) (?:are )?(?:there )?in (an?|[\d.,]+) (.+)$/.exec(s), money = /^([$\u20b9\u20ac\u00a3]) ?([\d.,]+) (?:in|into|to) (.+)$/.exec(s);
  const m = /^(-?[\d.,]+) ?(\D.*?) (?:in|into|to) (?:an? )?(.+)$/.exec(s);
  const [amount, from, to] = many ? [many[2], many[3], many[1]] : money ? [money[2], money[1], money[3]] : m ? m.slice(1) : [];
  if (!amount) return null;
  const n = /^an?$/.test(amount) ? 1 : /^-?(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d+)?$/.test(amount) ? Number(amount.replace(/,/g, "")) : NaN;
  if (!Number.isFinite(n)) return null;
  const hot = (w) => Object.keys(HEAT).find((k) => HEAT[k].test(w));
  if (hot(from) && hot(to) && hot(from) !== hot(to)) {
    const v = hot(from) === "c" ? n * 1.8 + 32 : (n - 32) / 1.8;
    return { reply: `${number(n)}\u00b0${hot(from).toUpperCase()} is ${number(v, 1)}\u00b0${hot(to).toUpperCase()}.` };
  }
  if (n < 0) return null;
  const a = UNITS.find((u) => u.re.test(from)), b = a && UNITS.find((u) => u.kind === a.kind && u.re.test(to));
  if (b) return a === b ? null : { reply: `${number(n)} ${n === 1 ? ONE[a.name] || a.name.replace(/s$/, "") : a.name} = ${measured((n * a.size) / b.size)} ${b.name}.` };
  const coin = (w) => Object.keys(CURRENCIES).find((k) => CURRENCIES[k].test(w));
  return coin(from) && coin(to) && coin(from) !== coin(to) ? { money: { amount: n, from: coin(from), to: coin(to) } } : null;
}

/* --- days --- */
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const FEASTS = { christmas: [25, 11], "christmas day": [25, 11], "new year": [1, 0], "new years": [1, 0], "new year's": [1, 0], "new year's day": [1, 0], "valentine's day": [14, 1], halloween: [31, 9] };

/** "25 december", "Dec 25th 2027", "christmas" -> { date, dated }: the next one when no year is said. */
function day(said, now = new Date()) {
  const s = String(said).toLowerCase().trim().replace(/^the /, "").replace(/,/g, "");
  const a = /^(\d{1,2})(?:st|nd|rd|th)?(?: of)? ([a-z]{3,9})(?: (\d{4}))?$/.exec(s), b = /^([a-z]{3,9}) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(s);
  const [d, word, year] = a ? a.slice(1) : b ? [b[2], b[1], b[3]] : [];
  const month = Object.hasOwn(FEASTS, s) ? FEASTS[s][1] : word ? MONTHS.findIndex((m) => word.startsWith(m) && ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december", "sept", m].includes(word)) : -1;
  const date = Object.hasOwn(FEASTS, s) ? FEASTS[s][0] : Number(d);
  if (month < 0 || !date) return null;
  const on = (y) => new Date(y, month, date), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const at = year ? on(Number(year)) : on(now.getFullYear()) < today ? on(now.getFullYear() + 1) : on(now.getFullYear());
  return at.getMonth() === month ? { date: at, dated: !!year } : null;      // 31 February is no day
}
/** Whole days from today; a clock change in between makes one 23 or 25 hours long. */
const daysTo = (date, now = new Date()) => Math.round((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / DAY_MS);

module.exports = { sum, number, measured, convert, day, daysTo };
