/* Does what the user asked at once, without a model, when desk-phrases.js is sure what it means.

   handle(text, { from }) -> { handled: true, reply, ms }            done (or answered)
                          -> { handled: false }                      not one of these: Helios does it
                          -> { handled: false, note }                tried, and it didn't work out: Helios goes on
                                                                     from there, knowing what was already done

   Every action is a step of the Desktops connector, like Helios's own: the switch, Stop, Pause, the per-app
   rules and the log cover it. A reply only claims what was checked. */
"use strict";

const { parse, bare, exactText, findWindows } = require("./desk-phrases");
const { asked } = require("./desk-recipes");
const { SITES } = require("./desk-names");
const { MORE, SENDS } = require("./desk-instant-more");

const PLAN_MS = 2500;
const OPEN_SHOWN_MS = 900;             // how long the last "open" waits to say the window is there
const SETTLE_MS = 200;                 // an app takes the keyboard a moment after its window shows
const CLOSE_WAIT_MS = 1200;
const SEND_WAIT_MS = 2500;
const POLL_MS = 80;
const FETCH_MS = 6000;
const TOP = 5;
const VIDEO = /"videoRenderer":\{"videoId":"([\w-]{11})"/;
// The user stopped it, or the answer is already clear: nothing here for Helios to work out.
const STOPPED = /stopped or paused|pressed Stop|said no to|is paused \(|connector is off|moved the mouse/i;
const PLAIN = /^(?:Nothing (?:from .+ )?is playing|This PC has no|This display|.+ isn't open\.$|.+ has \d+ windows open)/;
const SKY = { 0: "clear", 1: "mostly clear", 2: "partly cloudy", 3: "cloudy", 45: "foggy", 48: "foggy", 51: "light drizzle", 53: "drizzle", 55: "heavy drizzle",
  61: "light rain", 63: "rain", 65: "heavy rain", 71: "light snow", 73: "snow", 75: "heavy snow", 80: "light showers", 81: "showers", 82: "heavy showers", 95: "thunderstorms", 96: "thunderstorms with hail", 99: "thunderstorms with hail" };

const isApp = (win, name) => findWindows(name, [win], [name]).length > 0 || low(win.title).includes(low(name));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const low = (s) => String(s || "").toLowerCase();
const title = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const top = (lines) => { const all = lines.split("\n"); return all.length > TOP ? [...all.slice(0, TOP), `and ${all.length - TOP} more`].join("\n") : lines; };

class Instant {
  /** desktop, quick, reminders, recipes: the connector, its direct tools, desk-reminders.js, desk-recipes.js; region: the PC's country;
      save(shot) keeps a screenshot and answers its path; run(file, args, { timeout }) runs a program
      and answers what it wrote; notify(text) tells the user something later. */
  constructor({ desktop, quick, reminders, recipes, region = "", save, run, notify = () => {}, fetch: get = fetch, now = () => new Date() }) {
    Object.assign(this, { desktop, quick, reminders, recipes, region, save, run, notify, get, now, last: Promise.resolve(), running: 0 });
  }

  /** The steps a request means, or null. Apps and windows are looked up only when it needs them. */
  async plan(text, from) {
    const base = { region: this.region, front: from !== "chat", now: this.now() };
    const simple = parse(text, base);
    if (simple && simple.every((s) => !s.opens && !s.front && !["window", "snap", "search"].includes(s.do))) return simple;
    const [apps, windows, front] = await Promise.all([this.desktop.helper.call("start_apps"), this.desktop.windows(), this.desktop.helper.call("foreground")]);
    const open = windows.filter((w) => w.level !== "self").map((w) => ({ ...w, front: !!front && String(w.handle) === String(front.handle) }));
    return parse(text, { ...base, apps: [].concat(apps || []), windows: open });
  }

  /** from: "bar" or "chat", where the user wrote it, or "helios", using it as one of its tools. */
  async handle(text, { from = "bar" } = {}) {
    const started = performance.now();
    // One at a time: the bar and the chat could both ask.
    const turn = this.last.then(() => this._handle(text, from, started));
    this.last = turn.catch(() => {});
    this.running += 1;
    try {
      const r = await turn;
      // Helios may keep how it does this one, when it gets it whole.
      if (from !== "helios") this.recipes.begin(r.handled || r.note ? null : bare(text));
      return r;
    } finally { this.running -= 1; }
  }

  async _handle(text, from, started) {
    const ms = () => Math.round(performance.now() - started), said = bare(text);
    const mine = from === "helios" || !said ? null : this._own(said);
    if (mine) return { handled: true, reply: mine, ms: ms() };
    const routine = from === "helios" || !said ? null : this.recipes.routine(said);
    let steps = null;
    // If Windows is slow to say what is open, Helios takes it: better than making the user wait twice.
    try { steps = await Promise.race([this.plan(routine ? routine.say : text, from), wait(PLAN_MS)]); } catch (err) { return { handled: false }; }
    if (!steps && routine) return { handled: false, note: `"${routine.request}" is the user's own routine. It means: ${routine.say}` };
    if (!steps) return (said && from !== "helios" && await this._learned(said, ms)) || { handled: false };
    const done = [];
    for (const [i, step] of steps.entries()) {
      try { done.push(await this.DO[step.do].call(this, step, { last: i === steps.length - 1, before: steps.slice(0, i).reverse().find((s) => s.opens) })); } catch (err) {
        const why = String((err && err.message) || err);
        // After something was sent, or may have been, Helios must not get the request: it could send it again.
        const sent = err.sent || steps.slice(0, i).some((s) => (s.do === "whatsapp" && s.text) || (s.do === "press" && SENDS.test(s.name)));
        const ended = STOPPED.test(why) ? "Stopped." : PLAIN.test(why) || sent ? why : null;
        if (!ended) return { handled: false, note: `${done.length ? `Already done: ${done.join(" ")} ` : ""}This part didn't work (${step.do}): ${why}` };
        done.push(ended);
        break;
      }
    }
    return { handled: true, reply: done.join(done.some((d) => d.includes("\n")) ? "\n" : " "), ms: ms() };
  }

  /** The user's own routines: made, listed and forgotten. Answers what was done, or null when it isn't about them. */
  _own(said) {
    const a = asked(said);
    if (!a) return null;
    if (a.do === "list") return this.recipes.list().join("\n") || 'Nothing yet. Make one like this: when I say "movie time", set volume to 60 and turn on dark mode';
    if (a.do === "forget_all") return `Forgot ${this.recipes.forgetAll()}.`;
    if (a.do === "forget") return this.recipes.forget(a.name) ? `Forgot "${a.name}".` : null;
    this.recipes.make(a.name, a.say);
    return `Saved. "${a.name}" now means: ${a.say}`;
  }

  /** Something Helios worked out before: done the same way, and checked the same way. Null when there is nothing. */
  async _learned(said, ms) {
    const found = this.recipes.find(said, (v) => exactText(v) !== null);
    if (!found) return null;
    const { failed, done } = await this.desktop.run({ steps: found.steps, read_after: false });
    if (failed && STOPPED.test(failed)) return { handled: true, reply: "Stopped.", ms: ms() };
    this.recipes.went(found.recipe, !failed);
    const end = found.steps[found.steps.length - 1];
    if (!failed) return { handled: true, reply: `Done. ${end.gone ? `"${end.text}" is gone` : `It shows "${end.text}"`}.`, ms: ms() };
    return { handled: false, note: `The way this was done before stopped. ${failed}${done.length ? ` Already done: ${done.join("; ")}` : ""}` };
  }

  /* --- helpers --- */
  _open(line, url) {
    return this.quick._step("launch", line, async () => { await this.quick.openLink(url); }, { change: true });
  }
  async _json(url) {
    const res = await this.get(url, { signal: AbortSignal.timeout(FETCH_MS) });
    if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}.`);
    return res.json();
  }
  async _until(check, ms) {
    for (const end = Date.now() + ms; ;) {
      const found = await check();
      if (found || Date.now() > end) return found;
      await wait(POLL_MS);
    }
  }
  _front() { return this.desktop.helper.call("foreground"); }

  /** The window this request is about: the one named, or the one in front. */
  async _handles({ front, name, handles, all, action }) {
    if (front) { const w = await this._front(); return { name: w.appName || "the window", handles: [w.handle] }; }
    if (!handles.length) throw new Error(`${name} isn't open.`);
    // Closing one of several could lose the wrong one.
    if (handles.length > 1 && !all && action === "close") throw new Error(`${name} has ${handles.length} windows open. Say "close all ${name} windows" to close them all.`);
    return { name, handles: all ? handles : handles.slice(0, 1) };
  }

  /** The app opened for this has to be the one in front still: the user may have clicked elsewhere meanwhile. */
  async _ready(before) {
    if (!before) return this._front();
    await wait(SETTLE_MS);
    const win = await this._front();
    if (before.do === "open_app" && !isApp(win, before.name)) throw new Error(`${before.name} isn't in front any more, so nothing was done there.`);
    return win;
  }

  async _video(words) {
    const page = `${SITES.youtube[1]}${encodeURIComponent(words)}`;
    let id = null;
    try {
      const res = await this.get(page, { signal: AbortSignal.timeout(FETCH_MS), headers: { "Accept-Language": "en" } });
      id = (VIDEO.exec(await res.text()) || [])[1];
    } catch (err) { /* the results page still opens */ }
    await this._open(`Play "${words}" on YouTube`, id ? `https://www.youtube.com/watch?v=${id}` : page);
    return id ? `Opened the first YouTube result for "${words}".` : `Opened YouTube's results for "${words}".`;
  }
}

/* What each step does; `this` is the Instant. Each answers one short, true sentence. */
const system = (action) => function (s) { return this.quick.systemTool({ action, value: s.value }); };
Instant.prototype.DO = {
  volume: system("volume"), brightness: system("brightness"), mute: system("mute"), wifi: system("wifi"), bluetooth: system("bluetooth"), theme: system("theme"),

  lock() { return this.quick._step("system", "Lock this PC", async () => { await this.run("rundll32.exe", ["user32.dll,LockWorkStation"]); return "Locked."; }, { change: true }); },

  async screenshot() {
    const { lastShot } = this.desktop;
    const shot = await this.desktop.screenshot({}, { max: 8000, quality: 92 });
    this.desktop.lastShot = lastShot;                // Helios's clicks still refer to the one it saw
    return `Screenshot saved: ${await this.save(shot)}`;
  },

  async clock({ date }) {
    const now = this.now();
    return date ? `It's ${now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" })}.` : `It's ${clock(now)}.`;
  },

  info({ about }) {
    return this.quick._step("system", "Check this PC", async () => {
      const all = await this.quick._sys("info", about ? { want: about } : {});
      if (!about) return ["battery", "memory", "disks", "internet", "volume", "brightness"].filter((k) => all[k]).map((k) => `${title(k)}: ${[].concat(all[k]).join("; ")}`).join("\n");
      if (!all[about]) throw new Error(about === "brightness" ? "This display doesn't say its brightness." : `Windows doesn't say the ${about}.`);
      return `${title(about === "disks" ? "disk space" : about)}: ${[].concat(all[about]).join("; ")}.`;
    });
  },
  async processes({ by }) { return top(await this.quick.systemTool({ action: "processes", value: by })); },

  async weather({ place }) {
    const found = (await this._json(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(place)}`)).results;
    if (!found || !found.length) throw new Error(`No place called ${place} was found.`);
    const { latitude, longitude, name, country } = found[0];
    const w = await this._json(`https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&forecast_days=1&timezone=auto`);
    return `${name}, ${country}: ${Math.round(w.current.temperature_2m)}\u00b0C${SKY[w.current.weather_code] ? ` and ${SKY[w.current.weather_code]}` : ""}. Today ${Math.round(w.daily.temperature_2m_min[0])} to ${Math.round(w.daily.temperature_2m_max[0])}\u00b0C.`;
  },

  media({ action }) { return this.quick.media({ action }); },
  async play({ query, on }) {
    if (on === "youtube") return this._video(query);
    try { return await this.quick.service("spotify", { action: "play", query }); } catch (err) {
      if (on === "spotify") throw err;               // asked for by name: Helios can press play in the app
      return this._video(query);
    }
  },

  async search({ query, site }) {
    await this._open(`Search ${site} for "${query}"`, SITES[site][1] + encodeURIComponent(query));
    return `Searched ${title(site)} for "${query}".`;
  },
  async open_url({ url, name }) { await this._open(`Open ${name}`, url); return `Opened ${name}.`; },
  async settings({ page, name }) { await this._open(`Open ${name}`, `ms-settings:${page}`); return `Opened ${name}.`; },

  async open_app({ name }, { last }) {
    const r = await this.desktop.launchApp(last ? { name, waitMs: OPEN_SHOWN_MS } : { name });
    if (!last && !r.shown) throw new Error(`${name} didn't come to the front.`);
    return r.shown ? `Opened ${r.opened}.` : `${r.opened} is opening.`;
  },

  async whatsapp({ phone, text = "" }) {
    const r = await this.quick.whatsapp({ phone, text });
    if (!r.ready || r.extra) throw new Error(`WhatsApp didn't show a fresh chat with +${phone}${r.chat ? `; it shows ${r.chat}` : ""}. Nothing was sent${text ? ", but the message may be filled in" : ""}.`);
    if (!text) return `Opened the WhatsApp chat with ${r.chat || `+${phone}`}.`;
    const send = r.read.elements.find((e) => /button/i.test(e.role) && /^send$/i.test((e.name || "").trim()));
    if (!send) throw new Error("The message is filled in, not sent: WhatsApp's Send button wasn't found.");
    await this.desktop.act({ element_id: send.id, action: "click" });
    // Sent means the message box is empty again, in the same chat.
    const box = (read) => read.elements.find((e) => /edit/i.test(e.role) && /^type a message/i.test(e.name || ""));
    const sent = await this._until(async () => { const b = box(await this.desktop.read({ window_handle: String(r.window.handle) })); return b && b.name === box(r.read).name && !String(b.value || "").includes(text); }, SEND_WAIT_MS);
    if (!sent) throw Object.assign(new Error("Send was pressed, but the message is still in WhatsApp's box. Look there before sending it again: it may have gone."), { sent: true });
    return `Sent "${text}" to ${r.chat || `+${phone}`} on WhatsApp.`;
  },
  async mail_draft({ to, subject, body }) {
    const part = (k, v) => (v ? `&${k}=${encodeURIComponent(v)}` : "");
    await this._open(`Start a mail to ${to}`, `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}${part("su", subject)}${part("body", body)}`);
    return `A mail to ${to} is ready in Gmail. It isn't sent.`;
  },

  async remind({ at, text, timer }) {
    this.reminders.add(at, text);
    return `${timer ? "Timer set" : "I'll remind you"} for ${new Date(at).toDateString() === this.now().toDateString() ? "" : "tomorrow at "}${clock(at)}${timer ? "" : `: ${text}`}. Keep Vormir open.`;
  },
  async reminders({ clear }) {
    if (clear) { const n = this.reminders.clear(); return n ? `Cancelled ${n} reminder${n > 1 ? "s" : ""}.` : "There were no reminders."; }
    const all = this.reminders.list();
    return all.length ? all.map((r) => `${new Date(r.at).toDateString() === this.now().toDateString() ? "" : "Tomorrow "}${clock(r.at)}: ${r.text}`).join("\n") : "There are no reminders.";
  },

  open_folder({ path }) { return this.quick.openFile({ path }); },
  async open_latest({ place }) {
    const file = (await this.quick.files.list(place)).items.filter((f) => !f.folder && !/\.(?:crdownload|part|tmp|ini)$/i.test(f.name)).sort((a, b) => b.modified - a.modified)[0];
    if (!file) throw new Error(`There are no files in ${place}.`);
    return this.quick.openFile({ path: `${place}\\${file.name}` });
  },
  async make_folder({ path }) { return this.quick.filesTool({ action: "make_folder", path }); },
  async find_file({ name, type }) { return this.quick.find({ name, type, limit: 8 }); },
  async docker({ action, container }) {
    const said = await this.quick.docker({ action, container });
    if (action !== "containers") return said;
    const rows = said.split("\n").map((l) => l.split("\t")), up = rows.filter((r) => /^Up\b/.test(r[2] || ""));
    return up.length ? `${up.length} running, ${rows.length - up.length} stopped:\n${top(up.map((r) => r[0]).join("\n"))}` : "No container is running.";
  },

  async show_desktop() { await this.quick._step("window", "Show the desktop", () => this.desktop._h("key", { keys: "win+m", repeat: 1 }), { change: true }); return "Minimised every window."; },
  async window(s, { before }) {
    if (s.front) await this._ready(before);
    const { name, handles } = await this._handles(s);
    for (const handle of handles) await this.desktop.window({ window_handle: String(handle), action: s.action });
    if (s.action !== "close") return `${{ focus: "Switched to", minimize: "Minimised", maximize: "Maximised", restore: "Restored" }[s.action]} ${name}.`;
    const gone = await this._until(async () => { const open = await this.desktop.windows(); return !handles.some((h) => open.some((w) => String(w.handle) === String(h))); }, CLOSE_WAIT_MS);
    return gone ? `Closed ${name}.` : `Asked ${name} to close. It's still open, so it may be asking you to save.`;
  },
  async snap(s, { before }) {
    if (s.front) await this._ready(before);
    const { handles, name } = await this._handles(s.front ? s : { ...s, handles: [s.handle] });
    const { placed } = await this.desktop.window({ window_handle: String(handles[0]), action: s.side });
    if (!placed) throw new Error(`${name} didn't take the ${s.side} half of the screen.`);
    return `Put ${name} on the ${s.side}.`;
  },

  async type({ text }, { before }) {
    const win = await this._ready(before);
    // Notepad comes back with the last note open: write in a new one, not into that.
    if (before && /^notepad$/i.test(before.name || "") && !/^untitled/i.test(win.title || "")) { await this.desktop.key({ keys: "ctrl+n" }); await wait(SETTLE_MS); }
    const { seen } = await this.desktop.type({ text });
    if (seen === false) throw new Error(`"${text}" was typed in ${win.appName}, but the box shows something else. Read it and put it right.`);
    return `Typed "${text}" in ${win.appName || "the window in front"}.`;
  },
  async key({ keys }, { before }) { const win = await this._ready(before); await this.desktop.key({ keys }); return `Pressed ${keys.split("+").map(title).join("+")} in ${win.appName || "the window in front"}.`; },
  async scroll({ direction, amount }, { before }) { await this._ready(before); await this.desktop.scroll({ direction, amount }); return `Scrolled ${direction}.`; },
};
Object.assign(Instant.prototype.DO, MORE);

module.exports = { Instant };
