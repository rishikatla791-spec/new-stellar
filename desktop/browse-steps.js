/* A whole web task in one call (browser_run): open a page, press, fill, tick and choose by the names on it, wait
   for words, read what came. Each step waits for its own part, so nothing sleeps "to be safe", and no model looks
   between steps. The same matching as on the desktop (desk-match.js): one clear match, or an error with what there is.
 */
"use strict";

const { pressable, field, choice, fit, plain } = require("./desk-match");

const MAX_STEPS = 30;
const PART_MS = 8000;                  // how long a part may take to appear
const MAX_WAIT_MS = 30000;
const LOAD_MS = 12000;
const POLL_MS = 60;
const ANSWER_MS = 3000;                // a page that is just leaving never answers
const STARTS_MS = 120;                 // a press that opens a page starts doing so within this
const MAX_PARTS = 1500;
const READ_LIMIT = 6000;

// What is on the page, with Windows' names for the kinds, so desk-match.js knows them.
const PARTS = `(() => {
  const roles = { a: "hyperlink", button: "button", summary: "button", select: "combobox", textarea: "edit", option: "listitem" };
  const aria = { button: "button", link: "hyperlink", tab: "tabitem", menuitem: "menuitem", menuitemcheckbox: "menuitem", menuitemradio: "menuitem", checkbox: "checkbox", switch: "checkbox", radio: "radiobutton", option: "listitem", textbox: "edit", searchbox: "edit", combobox: "combobox", treeitem: "treeitem" };
  const inputs = { checkbox: "checkbox", radio: "radiobutton", submit: "button", button: "button", reset: "button", image: "button", file: "button" };
  const tidy = (s) => String(s || "").trim().replace(/\\s+/g, " ").slice(0, 160);
  const elements = [], parts = [], links = new Set(), want = "a[href],button,input,textarea,select,summary,label,[role],[contenteditable=''],[contenteditable=true],h1,h2,h3";
  const named = (el) => {
    const by = (el.getAttribute("aria-labelledby") || "").split(/\\s+/).filter(Boolean).map((id) => { const n = el.getRootNode().getElementById ? el.getRootNode().getElementById(id) : null; return n ? n.textContent : ""; }).join(" ");
    const own = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) ? (el.type === "submit" || el.type === "button" ? el.value : "") : el.isContentEditable ? "" : el.innerText;
    const img = el.querySelector && el.querySelector("img[alt],svg title");
    return tidy(el.getAttribute("aria-label")) || tidy(by) || tidy(el.labels && el.labels[0] && el.labels[0].innerText) || tidy(own) || tidy(el.getAttribute("placeholder")) || tidy(el.getAttribute("title")) || tidy(img && (img.getAttribute("alt") || img.textContent)) || tidy(el.getAttribute("name"));
  };
  const look = (root) => {
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) look(el.shadowRoot);
      if (parts.length >= ${MAX_PARTS} || !el.matches(want)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || !el.checkVisibility({ visibilityProperty: true, opacityProperty: false })) continue;
      const tag = el.tagName.toLowerCase(), role = aria[el.getAttribute("role")] || (tag === "input" ? inputs[el.type] || "edit" : roles[tag]) || (el.isContentEditable ? "edit" : "text");
      const part = { id: elements.push(el) - 1, role, name: named(el), bounds: [r.x, r.y, r.width, r.height].map(Math.round) };
      if (el.disabled || el.getAttribute("aria-disabled") === "true") part.disabled = true;
      const on = el.getAttribute("aria-checked") || el.getAttribute("aria-pressed");
      if (tag === "input" && /^(checkbox|radio)$/.test(el.type)) part.checked = el.checked; else if (on) part.checked = on === "true";
      if (role === "edit" && el.type !== "password") part.value = tidy("value" in el ? el.value : el.innerText);
      if (el === el.getRootNode().activeElement) part.focused = true;
      if (tag === "select") part.options = [...el.options].map((o) => tidy(o.text)).slice(0, 300);
      // A picture and its title, both leading to the same page, are one thing.
      if (el.href) { const link = el.href + " " + part.name; if (links.has(link)) continue; links.add(link); }
      parts.push(part);
    }
  };
  look(document);
  globalThis.vxParts = elements;
  return parts;
})()`;
const part = (id, body) => `(() => { const el = (globalThis.vxParts || [])[${Number(id)}]; if (!el || !el.isConnected) return null; el.scrollIntoView({ block: "center", behavior: "instant" }); ${body} })()`;
// Menus and some buttons listen for the press itself, not the click after it.
const PRESS = `const at = el.getBoundingClientRect(), o = { bubbles: true, cancelable: true, composed: true, button: 0, clientX: at.x + at.width / 2, clientY: at.y + at.height / 2, pointerType: "mouse", isPrimary: true };
  el.dispatchEvent(new PointerEvent("pointerdown", o)); el.dispatchEvent(new MouseEvent("mousedown", o)); if (el.isConnected) el.focus({ preventScroll: true });
  el.dispatchEvent(new PointerEvent("pointerup", o)); el.dispatchEvent(new MouseEvent("mouseup", o)); el.click(); return true;`;
const FOCUS = `el.focus(); if (el.select) el.select(); else { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } return true;`;
const VALUE = `return String("value" in el ? el.value : el.innerText);`;
const SET = (text) => `if (!("value" in el)) return false; Object.getOwnPropertyDescriptor(el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value").set.call(el, ${JSON.stringify(text)});
  el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); return true;`;
const PICK = (i) => `el.selectedIndex = ${i}; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); return el.selectedIndex === ${i};`;
const TEXT = `(() => { const all = []; const add = (root) => { for (const el of root.querySelectorAll("*")) if (el.shadowRoot) { all.push([...el.shadowRoot.children].map((c) => c.innerText || "").join("\\n")); add(el.shadowRoot); } };
  add(document); return { url: location.href, title: document.title, text: ((document.body ? document.body.innerText : "") + "\\n" + all.join("\\n")).slice(0, 200000) }; })()`;

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => String(a).replace(/\s+/g, " ").trim() === String(b).replace(/\s+/g, " ").trim();

class PageSteps {
  /** browser: the BrowserConnector, for its page (ensureView), address rule (address) and history. */
  constructor(browser) { this.browser = browser; }

  get page() { return this.browser.ensureView().webContents; }

  /** Runs in the page. Null when the page was leaving and never answered. (Through the frame: the page's own
      executeJavaScript holds everything back until the last picture has loaded.) */
  async _ask(code) {
    const answer = this.page.mainFrame.executeJavaScript(code, true);
    return Promise.race([answer, pause(ANSWER_MS).then(() => null)]);
  }

  /** look() again until it finds something, at most ms; its last error says what was missing. */
  async _until(look, ms, signal) {
    const end = Date.now() + Math.max(0, Math.min(Number.isFinite(ms) ? ms : PART_MS, MAX_WAIT_MS));
    for (;;) {
      if (signal && signal.aborted) throw new Error("The user stopped this.");
      let why = null;
      try { const found = await look(); if (found) return found; } catch (err) { if (err.many) throw err; why = err; }
      if (Date.now() >= end) throw why || new Error("The page didn't answer.");
      await pause(POLL_MS);
    }
  }

  _find(pick, want, s, signal) {
    return this._until(async () => { const parts = await this._ask(PARTS); return parts && pick(parts, want); }, s.wait, signal);
  }

  /** A press may have opened a page: what is asked next is about that one, not the one that is leaving. */
  async _settle() {
    const wc = this.page;
    await pause(STARTS_MS);
    for (const end = Date.now() + LOAD_MS; wc.isLoadingMainFrame() && !this.ready && Date.now() < end;) await pause(POLL_MS);
  }

  async _act(wc, act) {
    this.ready = false;
    const ready = () => { this.ready = true; };
    wc.once("dom-ready", ready);
    try { const r = await act(); await this._settle(); return r; } finally { wc.removeListener("dom-ready", ready); }
  }

  async open({ url }) {
    const address = this.browser.address(url), wc = this.page;
    if (!this.browser.attached) this.browser.onOpenRequest();
    // Ready to use long before the last picture has loaded.
    let ready;
    const usable = new Promise((ok) => { ready = ok; wc.once("dom-ready", ok); });
    const loaded = wc.loadURL(address).catch((err) => { if (!/ERR_ABORTED/.test(String(err && err.message))) throw err; });
    loaded.catch(() => {});            // told below, or after the page was already usable
    try { await Promise.race([loaded, usable, pause(LOAD_MS).then(() => { throw new Error(`${new URL(address).host} took too long to answer.`); })]); } finally { wc.removeListener("dom-ready", ready); }
    return `Opened ${wc.getURL()}`;
  }

  async click(s, signal) {
    const wc = this.page, it = await this._find(pressable, { name: s.name, role: s.role }, s, signal);
    if (!await this._act(wc, () => this._ask(part(it.id, PRESS)))) throw new Error(`"${it.name}" went away before it could be pressed.`);
    return `Pressed "${it.name}"`;
  }

  async fill(s, signal) {
    const text = String(s.text == null ? "" : s.text), wc = this.page;
    const it = await this._find(field, { name: s.name }, s, signal);
    if (it.options) return this.choose({ ...s, option: text }, signal);
    if (!await this._ask(part(it.id, FOCUS))) throw new Error("The box went away before it could be filled.");
    if (text) await wc.insertText(text); else await this._ask(part(it.id, SET("")));
    const shows = async () => same(await this._ask(part(it.id, VALUE)), text);
    // A box that rewrites keys as they come gets its value whole instead.
    if (!await shows()) { await this._ask(part(it.id, SET(text))); if (!await shows()) throw new Error(`"${it.name || "The box"}" doesn't show the text that was written. Read the page.`); }
    if (s.submit) await this._act(wc, async () => { for (const type of ["keyDown", "char", "keyUp"]) wc.sendInputEvent({ type, keyCode: type === "char" ? "\r" : "Enter" }); });
    return `Wrote "${text.slice(0, 60)}" in "${it.name || "the box"}"${s.submit ? " and pressed Enter" : ""}`;
  }

  async check(s, signal) {
    const on = s.on !== false && !/^(?:off|false|no)$/i.test(String(s.on)), wc = this.page;
    const it = await this._find(choice, { name: s.name }, s, signal);
    if (it.checked === on) return `"${it.name}" was already ${on ? "on" : "off"}`;
    await this._act(wc, () => this._ask(part(it.id, PRESS)));
    const now = await this._find(choice, { name: s.name }, { wait: 1500 }, signal);
    if (now.checked !== on) throw new Error(`"${it.name}" was pressed, but the page doesn't say it is ${on ? "on" : "off"}.`);
    return `"${it.name}" is now ${on ? "on" : "off"}`;
  }

  async choose(s, signal) {
    const lists = (parts) => parts.filter((p) => p.options), wc = this.page;
    const it = await this._find((parts, want) => field(lists(parts), want), { name: s.name }, s, signal);
    const fits = it.options.map((o, i) => [i, fit(o, s.option)]).filter(([, f]) => f), best = Math.max(0, ...fits.map(([, f]) => f)), hits = fits.filter(([, f]) => f === best);
    if (hits.length !== 1) throw new Error(`${hits.length ? `${hits.length} options fit` : "No option fits"} "${s.option}" in "${it.name}". It has: ${it.options.slice(0, 20).join(", ")}.`);
    if (!await this._act(wc, () => this._ask(part(it.id, PICK(hits[0][0]))))) throw new Error(`"${it.name}" didn't take "${it.options[hits[0][0]]}".`);
    return `Chose "${it.options[hits[0][0]]}" in "${it.name}"`;
  }

  async expect(s, signal) {
    if (!s.text && !s.url) throw new Error("Give text or url to wait for.");
    await this._until(async () => {
      const page = await this._ask(TEXT);
      if (!page) return false;
      const there = (!s.text || ` ${plain(`${page.title} ${page.text}`)} `.includes(` ${plain(s.text)} `)) && (!s.url || page.url.toLowerCase().includes(String(s.url).toLowerCase()));
      if (there !== !!s.gone) return true;
      throw new Error(s.gone ? `"${s.text || s.url}" is still there.` : `"${s.text || s.url}" didn't appear. The page is ${page.url}, "${page.title}".`);
    }, s.wait, signal);
    return s.gone ? `"${s.text || s.url}" is gone` : `It shows "${s.text || s.url}"`;
  }

  /** The text around some words, or the top of the page. */
  async read(s, signal) {
    const page = await this._until(() => this._ask(TEXT), s.wait, signal);
    const text = page.text.replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim(), at = s.find ? text.toLowerCase().indexOf(String(s.find).toLowerCase()) : 0;
    if (at < 0) throw new Error(`"${s.find}" isn't on the page.`);
    const from = Math.max(0, at - 200);
    return `${page.title} (${page.url})\n${text.slice(from, from + READ_LIMIT)}`;
  }

  async scroll(s) { await this.browser.scroll(s.direction, s.amount); return `Scrolled ${s.direction === "up" ? "up" : "down"}`; }
  async back() { const wc = this.page; await this._act(wc, async () => { const nav = wc.navigationHistory; if (!nav.canGoBack()) throw new Error("There is no page to go back to."); nav.goBack(); }); return "Went back"; }

  /** steps: [{ do, ... }] in order, stopping at the first that fails. -> { done, failed, read } */
  async run({ steps = [], read_after: readAfter = true } = {}, signal) {
    if (!Array.isArray(steps) || !steps.length) throw new Error('Give steps: a list like [{"do": "open", "url": "github.com"}, {"do": "click", "name": "Sign in"}].');
    if (steps.length > MAX_STEPS) throw new Error(`At most ${MAX_STEPS} steps at a time.`);
    const can = { open: this.open, click: this.click, press: this.click, fill: this.fill, check: this.check, choose: this.choose, expect: this.expect, read: this.read, scroll: this.scroll, back: this.back };
    const done = [];
    let failed = null;
    for (const [i, raw] of steps.entries()) {
      const s = raw && typeof raw === "object" ? raw : {};
      try {
        if (signal && signal.aborted) throw new Error("The user stopped this.");
        if (!Object.hasOwn(can, s.do)) throw new Error(`do is one of ${Object.keys(can).join(", ")}.`);
        done.push(`${i + 1}. ${await can[s.do].call(this, s, signal)}`);
      } catch (err) { failed = `Step ${i + 1} (${s.do || "?"}) failed: ${err.message}`; break; }
    }
    const last = steps[steps.length - 1] || {};
    let read = null;
    if (!(signal && signal.aborted) && (failed || (readAfter && last.do !== "read"))) read = await this.read({ wait: 2000 }, signal).catch((err) => `Couldn't read the page: ${err.message}`);
    return { done, failed, read };
  }
}

module.exports = { PageSteps };
