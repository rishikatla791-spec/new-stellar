/* Using a window by the names of its parts, with no ids and no model in between:

   press  { name, role, app, action }   a button, link, menu item, tab or list item
   fill   { name, text, app, submit }   a box, by its name or its label
   check  { name, on, app }             a check box or switch, only if it isn't so already
   expect { text, app, gone }           wait until words are on screen, or no longer are

   Each waits for its part to appear, then looks again to see that it worked. So Helios can send a
   whole task in one desktop_run, and a task done once can be repeated (desk-recipes.js).
   Every look and action is a step of the DesktopConnector, with its rules, Stop and log. */
"use strict";

const { pressable, field, choice, shows } = require("./desk-match");
const { findWindows } = require("./desk-phrases");

const WAIT_MS = 5000;                  // how long a part may take to appear
const MAX_WAIT_MS = 20000;
const CHECK_MS = 1200;                 // how long a box or switch may take to show its new state
const POLL_MS = 70;
const CLIPPED = 155;                   // a read shows a box's first 160 characters

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const tidy = (s) => String(s || "").replace(/\s+/g, " ").trim();
const limit = (ms, otherwise) => Math.max(0, Math.min(Number.isFinite(Number(ms)) && ms !== null && ms !== "" ? Number(ms) : otherwise, MAX_WAIT_MS));

class ByName {
  constructor(desktop) { this.desktop = desktop; }

  /** The window meant: the app's frontmost one, or the one in front. */
  async _window(app) {
    if (!app) return undefined;
    const found = findWindows(String(app), (await this.desktop.windows()).filter((w) => !w.minimized));
    if (!found.length) throw Object.assign(new Error(`${app} isn't open on the screen.`), { missing: true });
    return String(found[0].handle);
  }

  /** The same for arranging it, where a minimised window counts too. */
  async window(app) {
    const found = findWindows(String(app), await this.desktop.windows());
    if (!found.length) throw new Error(`${app} isn't open.`);
    return String(found[0].handle);
  }

  /** Read until pick(parts) finds its part. What can't change by waiting (two that fit) ends it at once. */
  async _find(app, pick, wait) {
    for (const until = Date.now() + wait; ;) {
      let why;
      try {
        const read = await this.desktop.read({ window_handle: await this._window(app) });
        return { part: pick(read.elements), read };
      } catch (err) {
        if (!err.missing && !err.disabled) throw err;
        why = err;
      }
      if (Date.now() >= until) throw why;
      await pause(POLL_MS);
    }
  }

  async _until(check, ms) {
    for (const until = Date.now() + ms; ;) {
      if (await check()) return true;
      if (Date.now() >= until) return false;
      await pause(POLL_MS);
    }
  }

  async press({ name, role, app, action = "click", wait } = {}) {
    if (!tidy(name)) throw new Error("Give name: what the button, link or item is called.");
    const how = ["click", "double_click", "right_click"].includes(action) ? action : "click";
    const { part, read } = await this._find(app, (parts) => pressable(parts, { name, role }), limit(wait, WAIT_MS));
    // acted: it was found and pressed, so whatever went wrong came after that.
    try { await this.desktop.act({ element_id: part.id, action: how }); } catch (err) { err.acted = true; throw err; }
    return { pressed: part.name, role: part.role, app: read.window.appName };
  }

  async fill({ name = "", text, app, submit = false, wait } = {}) {
    if (typeof text !== "string") throw new Error("Give text: what to write in the box.");
    const pick = (parts) => field(parts, { name });
    const { part, read } = await this._find(app, pick, limit(wait, WAIT_MS));
    await this.desktop.act({ element_id: part.id, action: "set_value", text });
    const handle = String(read.window.handle);
    // A password box doesn't say what it holds, and some boxes change name once they are filled.
    const look = async () => {
      const { elements } = await this.desktop.read({ window_handle: handle });
      const now = elements.find((e) => e.role === part.role && e.bounds && part.bounds && Math.abs(e.bounds[0] - part.bounds[0]) < 4 && Math.abs(e.bounds[1] - part.bounds[1]) < 4);
      return now && tidy(now.value || now.name);
    };
    const want = tidy(text);
    const holds = (value) => value !== undefined && value !== null && (want.length > CLIPPED ? value.startsWith(want.slice(0, CLIPPED)) : value === want);
    const seen = part.password ? null : await this._until(async () => holds(await look()), CHECK_MS);
    if (seen === false) throw new Error(`"${part.name || "The box"}" doesn't show the text that was put in it. Read it before going on.`);
    if (submit) await this.desktop.key({ keys: "enter" });
    return { filled: part.name || "the box", app: read.window.appName, ...(seen === null ? { note: "A password box: what it holds can't be checked." } : {}), ...(submit ? { submitted: true } : {}) };
  }

  async check({ name, on = true, app, wait } = {}) {
    if (!tidy(name)) throw new Error("Give name: what the check box or switch is called.");
    const want = !(on === false || on === "off" || on === "false"), pick = (parts) => choice(parts, { name });
    const { part, read } = await this._find(app, pick, limit(wait, WAIT_MS));
    if (part.checked === want) return { name: part.name, on: want, already: true, app: read.window.appName };
    await this.desktop.act({ element_id: part.id, action: "click" });
    const handle = String(read.window.handle);
    const done = await this._until(async () => {
      try { return pick((await this.desktop.read({ window_handle: handle })).elements).checked === want; } catch (err) {
        if (err.missing || err.disabled) return false;
        throw err;
      }
    }, CHECK_MS);
    if (!done) throw new Error(`"${part.name}" was pressed, but it doesn't say it is ${want ? "on" : "off"}.`);
    return { name: part.name, on: want, app: read.window.appName };
  }

  async expect({ text, app, gone = false, wait } = {}) {
    if (!tidy(text)) throw new Error("Give text: the words to look for.");
    const there = await this._until(async () => {
      let parts = [];
      try { parts = (await this.desktop.read({ window_handle: await this._window(app) })).elements; } catch (err) { if (!err.missing) throw err; }
      return shows(parts, text) !== !!gone;
    }, limit(wait, WAIT_MS));
    if (!there) throw new Error(gone ? `"${text}" is still on the screen.` : `"${text}" didn't appear on the screen, so the step before may not have worked.`);
    return { [gone ? "gone" : "seen"]: text };
  }
}

module.exports = { ByName };
