/* Which part of a window a name means: "Save", "the search box", "Dark mode".
   desktop_read gives every button, box and menu its name and place, so most of the time no model has to look.

   pressable(parts, want), field(parts, want), choice(parts, want) -> the one part meant
   They throw when nothing fits, or when two fit equally well: pressing the wrong one is worse than asking.
   Pure functions, nothing here touches the screen. */
"use strict";

const PRESS_ROLES = new Set(["button", "splitbutton", "hyperlink", "menuitem", "tabitem", "listitem", "treeitem", "dataitem", "checkbox", "radiobutton", "combobox"]);
const FIELD_ROLES = new Set(["edit", "document", "combobox", "spinner"]);
// What people call them -> Windows' names.
const ROLE_WORDS = { button: ["button", "splitbutton"], link: ["hyperlink"], menu: ["menuitem"], "menu item": ["menuitem"], tab: ["tabitem"], item: ["listitem", "treeitem", "dataitem"],
  option: ["radiobutton", "listitem", "menuitem"], checkbox: ["checkbox"], "check box": ["checkbox"], switch: ["button", "checkbox"], toggle: ["button", "checkbox"], icon: ["button", "splitbutton", "image"], box: ["edit", "combobox", "document"], field: ["edit", "combobox", "document"] };
const LABEL_GAP = 240;                 // how far right of, or 60 below, its label a box without a name may be
const LABEL_BELOW = 60;
const SHOWN = 6;

const plain = (s) => String(s || "").toLowerCase().replace(/&(?=\w)/g, "").replace(/[^\p{L}\p{N}+#]+/gu, " ").trim();
// "Save (Ctrl+S)", "Close Tab Ctrl+W" and "Save As..." are Save, Close Tab and Save As.
const bare = (s) => plain(String(s || "").replace(/\s*\((?:ctrl|alt|shift|win|f\d)[^)]*\)\s*$/i, "").replace(/\s+(?:(?:ctrl|alt|shift|win)\+)+\S+\s*$/i, ""));
const middle = (b) => [b[0] + b[2] / 2, b[1] + b[3] / 2];
const list = (parts) => parts.slice(0, SHOWN).map((p) => `"${p.name || p.value || "no name"}" (${p.role})`).join(", ");

/** How well a name fits: 3 the same, 2 the same without its shortcut, 1 begins with or holds the words, 0 not. */
function fit(name, want) {
  const n = plain(name), w = plain(want);
  if (!n || !w) return 0;
  if (n === w) return 3;
  if (bare(name) === bare(want)) return 2;
  return w.length > 2 && ` ${n} `.includes(` ${w} `) ? 1 : 0;
}

const same = (a, b) => a.bounds && b.bounds && Math.hypot(middle(a.bounds)[0] - middle(b.bounds)[0], middle(a.bounds)[1] - middle(b.bounds)[1]) < 6;
const holds = (outer, inner) => outer.bounds && inner.bounds && outer.bounds[0] <= inner.bounds[0] + 2 && outer.bounds[1] <= inner.bounds[1] + 2
  && outer.bounds[0] + outer.bounds[2] >= inner.bounds[0] + inner.bounds[2] - 2 && outer.bounds[1] + outer.bounds[3] >= inner.bounds[1] + inner.bounds[3] - 2;

/** The best of the parts that fit, when it is the only one. what: for the messages. */
function only(parts, want, what) {
  const scored = parts.map((p) => [p, fit(p.name, want)]).filter(([, s]) => s);
  const best = Math.max(0, ...scored.map(([, s]) => s));
  // One thing listed twice: an item and the button, or the same box, inside it.
  const top = scored.filter(([, s]) => s === best).map(([p]) => p);
  const distinct = top.filter((p, i) => !top.some((q, j) => j !== i && (j < i ? same(p, q) : false)) && !top.some((q) => q !== p && !same(p, q) && holds(p, q)));
  if (!distinct.length) return null;
  if (distinct.length > 1) throw Object.assign(new Error(`${distinct.length} ${what} fit "${want}": ${list(distinct)}. Say which, by its full name or kind.`), { many: true });
  return distinct[0];
}

function usable(part, want) {
  if (part && part.disabled) throw Object.assign(new Error(`"${part.name || want}" is there but greyed out, so it can't be used now.`), { disabled: true });
  return part;
}
const missing = (want, what, parts) => Object.assign(new Error(`There is no ${what} called "${want}" in this window.${parts.length ? ` It has ${list(parts)}${parts.length > SHOWN ? " and more" : ""}.` : ""}`), { missing: true });

function ofRole(parts, role, otherwise) {
  const said = plain(role), roles = said ? new Set(Object.hasOwn(ROLE_WORDS, said) ? ROLE_WORDS[said] : [said]) : otherwise;
  return parts.filter((p) => roles.has(p.role));
}

/** Something to press. A plain text counts only when no button, link or item fits (a web page's own buttons). */
function pressable(parts, { name, role } = {}) {
  const real = ofRole(parts, role, PRESS_ROLES);
  const found = only(real, name, "parts") || (role ? null : only(parts.filter((p) => p.role === "text" || p.role === "image"), name, "texts"));
  if (!found) throw missing(name, role || "button, link or item", real.filter((p) => p.name));
  return usable(found, name);
}

/** The box a label stands beside or above, for boxes that don't say their own name. */
function labelled(parts, boxes, name) {
  const label = only(parts.filter((p) => p.role === "text"), name, "labels");
  if (!label) return null;
  const [x, y, w, h] = label.bounds;
  const near = boxes.map((b) => {
    const right = b.bounds[0] - (x + w), below = b.bounds[1] - (y + h), level = Math.abs(middle(b.bounds)[1] - (y + h / 2)) < Math.max(h, b.bounds[3]) / 2;
    if (level && right > -4 && right < LABEL_GAP) return [b, right];
    return below > -4 && below < LABEL_BELOW && Math.abs(b.bounds[0] - x) < 40 ? [b, below] : null;
  }).filter(Boolean).sort((p, q) => p[1] - q[1]);
  return near.length ? near[0][0] : null;
}

/** A box to write in: by its name, its label, or, with no name given, the only one (or the one with the cursor). */
function field(parts, { name = "" } = {}) {
  const boxes = parts.filter((p) => FIELD_ROLES.has(p.role) && !(p.role === "document" && !(p.actions || []).includes("set_value")));
  if (!plain(name)) {
    const focused = boxes.filter((b) => b.focused), one = focused.length === 1 ? focused[0] : boxes.length === 1 ? boxes[0] : null;
    if (!one) throw Object.assign(new Error(boxes.length ? `Which box? This window has ${list(boxes)}.` : "This window has no box to write in."), { missing: !boxes.length, many: boxes.length > 1 });
    return usable(one, name);
  }
  // "search" is a box called "Search or start a new chat"; a box whose own name fits better wins over a label.
  const found = only(boxes, name, "boxes") || labelled(parts, boxes, name);
  if (!found) throw missing(name, "box", boxes);
  return usable(found, name);
}

/** A check box, switch or option whose state can be read. */
function choice(parts, { name } = {}) {
  const all = parts.filter((p) => typeof p.checked === "boolean"), found = only(all, name, "switches");
  if (!found) throw missing(name, "check box or switch", all);
  return usable(found, name);
}

/** Are these words on screen, in a name or a box? */
function shows(parts, words) {
  const want = plain(words);
  return !!want && parts.some((p) => ` ${plain(p.name)} `.includes(` ${want} `) || ` ${plain(p.value)} `.includes(` ${want} `));
}

module.exports = { pressable, field, choice, shows, fit, plain };
