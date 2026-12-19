/* Reminders and timers set from Vormir. Kept in a file, so they outlive a restart of the app;
   one that came due while Vormir was closed is shown as soon as it opens. */
"use strict";

const fs = require("node:fs");

const MAX = 50;
const MAX_TEXT = 300;
const MAX_TIMER_MS = 2 ** 31 - 1;      // the longest setTimeout takes

class Reminders {
  /** file(): where they are kept; show({ text, late }): tells the user. */
  constructor({ file, show }) {
    this.file = file;
    this.show = show;
    this.all = [];
    this.timers = new Map();
  }

  /** Read what was set before, and show what was missed. */
  start() {
    let saved = [];
    try { saved = JSON.parse(fs.readFileSync(this.file(), "utf8")); } catch (e) { /* none yet */ }
    this.all = (Array.isArray(saved) ? saved : []).filter((r) => r && Number.isFinite(r.at) && typeof r.text === "string").slice(0, MAX);
    for (const r of this.all) this._arm(r);
  }

  _save() {
    try { fs.writeFileSync(this.file(), JSON.stringify(this.all)); } catch (err) { throw new Error(`The reminder couldn't be saved: ${err.message}`); }
  }

  _arm(reminder) {
    const late = reminder.at < Date.now() - 60000;
    const timer = setTimeout(() => {
      if (reminder.at - Date.now() > 1000) { this._arm(reminder); return; }      // longer than one timer can wait
      this.timers.delete(reminder);
      this.all = this.all.filter((r) => r !== reminder);
      this.show({ text: reminder.text, late });
      try { this._save(); } catch (err) { console.error(err.message); }        // shown all the same
    }, Math.min(Math.max(0, reminder.at - Date.now()), MAX_TIMER_MS));
    this.timers.set(reminder, timer);
  }

  add(at, text) {
    if (this.all.length >= MAX) throw new Error(`There are already ${MAX} reminders.`);
    const reminder = { at, text: String(text).slice(0, MAX_TEXT) };
    this.all = [...this.all, reminder].sort((a, b) => a.at - b.at);
    this._save();
    this._arm(reminder);
    return reminder;
  }

  list() { return this.all.map((r) => ({ ...r })); }

  clear() {
    const n = this.all.length;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.all = [];
    this._save();
    return n;
  }
}

module.exports = { Reminders };
