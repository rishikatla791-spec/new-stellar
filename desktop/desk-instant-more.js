/* What the requests of desk-phrases-more.js do: added to Instant's own (desk-instant.js), with `this` the Instant.
   Each answers one short, true sentence, or throws with why not. Files are in desk-instant-files.js. */
"use strict";

const os = require("node:os");
const path = require("node:path").win32;
const crypto = require("node:crypto");
const { number, measured, daysTo } = require("./desk-answers");
const { plain } = require("./desk-match");
const { FILING } = require("./desk-instant-files");

const SYSTEM = path.join(process.env.SystemRoot || "C:\\Windows", "System32");
const OPENED_WAIT_MS = 4000;           // for a part of an app that was only just opened
const HERE_WAIT_MS = 700;              // for one of a window that was open already
const POWER_MS = 30000;                // time to say "cancel" before the PC goes off
const SOON_MS = 1200;                  // so the answer is on screen before the screen is off
const WINGET_MS = 30000;
const INSTALL_MS = 20 * 60000;
// A button that can't be pressed twice without harm.
const SENDS = /\b(?:send|post|submit|pay|buy|order|publish|transfer|reply|share|tweet|checkout|confirm)\b/i;
const WET = new Set([51, 53, 55, 61, 63, 65, 71, 73, 75, 80, 81, 82, 95, 96, 99]);
const PASSWORD_LETTERS = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%&*-_=+?";
const PACKAGE = /^[\w.+-]+$/;

const date = (d) => d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const many = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const fail = (message) => { throw new Error(message); };

/** winget's table as rows of cells: the columns start where the words of its first line do. */
function table(said) {
  const lines = String(said).split("\n").map((l) => l.replace(/\r+$/, "").split("\r").pop());
  const at = lines.findIndex((l) => /^-{20,}\s*$/.test(l));
  if (at < 1) return [];
  const starts = [...lines[at - 1].matchAll(/\S+/g)].map((m) => m.index);
  const rows = [];
  for (const line of lines.slice(at + 1)) {
    if (!line.trim() || line.length <= starts[1] || /^\d+ upgrades? /.test(line)) break;
    rows.push(starts.map((s, i) => line.slice(s, starts[i + 1]).trim()));
  }
  return rows;
}

async function winget(self, args, timeout = WINGET_MS) {
  try { return await self.run("winget", [...args, "--disable-interactivity"], { timeout }); } catch (err) {
    if (err.code === "ENOENT") throw new Error("Windows' app installer (winget) isn't on this PC.");
    throw err;
  }
}
const updates = async (self) => table(await winget(self, ["upgrade", "--source", "winget", "--accept-source-agreements"]));

/** Installing takes minutes: it goes on by itself, and a notification says how it ended. */
function inBackground(self, name, args, done) {
  winget(self, [...args, "--exact", "--source", "winget", "--silent", "--accept-source-agreements", "--accept-package-agreements"], INSTALL_MS)
    .then(() => self.notify(`${name} ${done}.`), (err) => self.notify(`${name} couldn't be ${done}: ${String(err.stdout || err.message).trim().split("\n").pop().slice(0, 160)}`));
}

async function findPlace(self, place) {
  const found = (await self._json(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(place)}`)).results;
  return found && found.length ? found[0] : fail(`No place called ${place} was found.`);
}

const DO = {
  /* --- by the names on screen --- */
  async press({ name, role, action, app }, { before }) {
    if (!app) await this._ready(before);
    let r;
    try { r = await this.desktop.byName.press({ name, role, action, app, wait: before ? OPENED_WAIT_MS : HERE_WAIT_MS }); } catch (err) {
      // It was pressed, or may have been: pressing Send again could send it twice.
      if (err.acted && SENDS.test(name)) throw Object.assign(new Error(`"${name}" was pressed, but the app didn't answer. Look there before pressing it again: ${err.message}`), { sent: true });
      throw err;
    }
    return `Pressed "${r.pressed}" in ${r.app}.`;
  },
  async fill({ name, text, app, submit }, { before }) {
    if (!app) await this._ready(before);
    const r = await this.desktop.byName.fill({ name, text, app, submit, wait: before ? OPENED_WAIT_MS : HERE_WAIT_MS });
    return `Wrote "${text}" in ${r.filled === "the box" ? "the box" : `"${r.filled}"`} in ${r.app}${submit ? " and pressed Enter" : ""}.`;
  },
  async check({ name, on, app }, { before }) {
    if (!app) await this._ready(before);
    const r = await this.desktop.byName.check({ name, on, app, wait: before ? OPENED_WAIT_MS : HERE_WAIT_MS });
    return `"${r.name}" ${r.already ? "was already" : "is now"} ${on ? "on" : "off"} in ${r.app}.`;
  },

  /* --- answers --- */
  async answer({ sum, reply }) { return reply || number(sum); },
  async currency({ amount, from, to }) {
    const r = await this._json(`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=${to}`);
    const rate = r.rates && r.rates[to];
    if (!Number.isFinite(rate)) throw new Error(`No rate from ${from} to ${to} was found.`);
    return `${number(amount, 2)} ${from} = ${measured(amount * rate)} ${to}, at the European Central Bank's rate of ${r.date}.`;
  },
  async time_in({ place }) {
    const p = await findPlace(this, place);
    const now = this.now(), show = (o) => now.toLocaleString([], { timeZone: p.timezone, ...o });
    return `It's ${show({ hour: "numeric", minute: "2-digit" })} on ${show({ weekday: "long", day: "numeric", month: "long" })} in ${p.name}, ${p.country || p.timezone}.`;
  },
  async forecast({ place, day, rain }) {
    const p = await findPlace(this, place);
    const { daily: d } = await this._json(`https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max&forecast_days=2&timezone=auto`);
    if (!d || !Number.isFinite(d.temperature_2m_max[day])) throw new Error("The forecast has no numbers for that day.");
    const chance = d.precipitation_probability_max[day], when = day ? "tomorrow" : "today";
    const temps = `${Math.round(d.temperature_2m_min[day])} to ${Math.round(d.temperature_2m_max[day])}\u00b0C`;
    const likely = Number.isFinite(chance) ? `a ${chance}% chance of rain` : WET.has(d.weather_code[day]) ? "rain expected" : "no rain expected";
    return rain ? `${p.name}, ${p.country}: ${likely} ${when}, ${temps}.` : `${p.name}, ${p.country} ${when}: ${temps}, ${likely}.`;
  },
  async days_until({ date: at }) {
    const d = new Date(at), n = daysTo(d, this.now());
    return n < 0 ? `${date(d)} was ${many(-n, "day")} ago.` : n === 0 ? `${date(d)} is today.` : `${many(n, "day")} until ${date(d)}.`;
  },
  async weekday({ date: at }) { return `${date(new Date(at))}.`; },
  async define({ word }) {
    const r = await this._json(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
    const means = (r[0] && r[0].meanings) || [];
    return means.length ? means.slice(0, 3).map((m) => `${word} (${m.partOfSpeech}): ${m.definitions[0].definition}`).join("\n") : fail(`The dictionary has no ${word}.`);
  },
  async chance({ of, from = 1, to = 6 }) { return of === "coin" ? `${crypto.randomInt(2) ? "Heads" : "Tails"}.` : `${crypto.randomInt(from, to + 1)}.`; },
  async password({ length }) {
    const text = Array.from({ length }, () => PASSWORD_LETTERS[crypto.randomInt(PASSWORD_LETTERS.length)]).join("");
    await this.desktop.clipboard({ action: "write", text });
    return `A new ${length}-character password is on your clipboard. It isn't shown or kept here, so paste it where you need it.`;
  },
  async help() { return HELP; },

  /* --- this PC --- */
  async ip() {
    const all = Object.entries(os.networkInterfaces()).flatMap(([name, list]) => list.filter((a) => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")).map((a) => `${a.address} (${name})`));
    return all.length ? `On your own network this PC is ${all.join(", ")}.` : "This PC isn't on a network.";
  },
  async uptime() {
    const h = Math.floor(os.uptime() / 3600), m = Math.floor((os.uptime() % 3600) / 60);
    return `This PC has been on for ${h >= 24 ? `${many(Math.floor(h / 24), "day")} and ` : ""}${many(h % 24, "hour")}${h < 24 ? ` and ${many(m, "minute")}` : ""}.`;
  },
  /* Windows' own countdown closes every app by force, unsaved work and all. So the waiting is done here, and
     then Windows is asked to shut down the ordinary way, which an app with unsaved work can hold up. */
  async power({ action, at }) {
    if (action === "cancel") {
      if (!this.going) return "Nothing was going to shut down.";
      clearTimeout(this.going.timer);
      const was = this.going.action;
      this.going = null;
      return `Cancelled. This PC won't ${was}.`;
    }
    const when = at || this.now().getTime() + POWER_MS;
    return this.quick._step("system", `${action === "restart" ? "Restart" : "Shut down"} this PC at ${clock(when)}`, async () => {
      if (this.going) clearTimeout(this.going.timer);
      const timer = setTimeout(() => {
        this.going = null;
        this.run(path.join(SYSTEM, "shutdown.exe"), [action === "restart" ? "/r" : "/s", "/t", "0"]).catch((err) => this.notify(`This PC couldn't ${action}: ${err.message}`));
      }, Math.max(0, when - this.now().getTime()));
      this.going = { action, timer };
      return `This PC will ${action} ${at ? `at ${clock(when)}` : "in 30 seconds"}. Say "cancel ${action === "restart" ? "restart" : "shutdown"}" to stop it. Apps with unsaved work will ask first.`;
    }, { change: true });
  },
  sleep() { return this.quick._step("system", "Put this PC to sleep", async () => { setTimeout(() => this.quick.system.call("sleep").catch(() => {}), SOON_MS); return "Going to sleep."; }, { change: true }); },
  screen_off() { return this.quick._step("system", "Turn the screen off", async () => { setTimeout(() => this.quick.system.call("screen_off").catch(() => {}), SOON_MS); return "Turning the screen off. Move the mouse to bring it back."; }, { change: true }); },
  project({ to }) {
    const said = { extend: "Extending the desktop to the other screen.", clone: "Showing the same on every screen.", internal: "Using only this PC's screen.", external: "Using only the other screen." };
    return this.quick._step("system", said[to].replace(/\.$/, ""), async () => { await this.run(path.join(SYSTEM, "DisplaySwitch.exe"), [`/${to}`]); return said[to]; }, { change: true });
  },
  async open_windows() {
    const open = (await this.desktop.windows()).filter((w) => w.level !== "self"), names = [...new Set(open.map((w) => w.appName))];
    return names.length ? `${many(open.length, "window")} open: ${names.map((n) => { const k = open.filter((w) => w.appName === n).length; return k > 1 ? `${n} (${k})` : n; }).join(", ")}.` : "No windows are open.";
  },
  async is_open({ name }) {
    const open = (await this.desktop.windows()).filter((w) => plain(w.appName) === plain(name) || plain(w.title).includes(plain(name)));
    return open.length ? `Yes, ${name} has ${many(open.length, "window")} open.` : `No, ${name} has no window open.`;
  },
  async is_installed({ name, found }) { return found ? `Yes, ${found} is installed.` : `No app called ${name} is in the Start menu.`; },
  async force_close({ name, app, pids }) {
    if (/^explorer\.exe$/i.test(app) || !pids.length) throw new Error(`${name} is part of Windows, so it isn't closed by force.`);
    await this.quick._step("window", `Close ${name} by force`, () => this.run(path.join(SYSTEM, "taskkill.exe"), ["/F", ...pids.flatMap((p) => ["/PID", String(p)])]), { change: true, risk: "Unsaved work in it is lost.", target: async () => ({ win: { app, appName: name } }) });
    const gone = await this._until(async () => !(await this.desktop.windows()).some((w) => pids.includes(w.pid)), 1500);
    return gone ? `Closed ${name} by force.` : fail(`${name} is still open.`);
  },

  /* --- apps, through Windows' own package manager --- */
  async app_updates() {
    const rows = await this.quick._step("system", "Look for app updates", () => updates(this));
    return rows.length ? `${many(rows.length, "app")} can be updated: ${rows.slice(0, 12).map((r) => r[0]).join(", ")}${rows.length > 12 ? " and more" : ""}. Say "update" and a name to update one.` : "Every app winget knows is up to date.";
  },
  async install({ name, here }) {
    if (here) return `${here} is already installed.`;
    // Finding nothing is an error to winget; not being there at all is one to us.
    const find = async (by) => table(await winget(this, ["search", by, name, "--exact", "--source", "winget", "--accept-source-agreements"]).catch((err) => (err.stdout === undefined ? Promise.reject(err) : "")));
    // Only an app whose whole name, or the short name its maker gave it, is exactly this.
    const byName = await find("--name"), rows = byName.length ? byName : await find("--moniker");
    if (rows.length !== 1) throw new Error(rows.length ? `${rows.length} apps are called ${name}: ${rows.slice(0, 4).map((r) => r[1]).join(", ")}. Ask which one.` : `winget knows no app called exactly ${name}.`);
    const [title, id] = rows[0];
    if (!PACKAGE.test(id)) throw new Error("winget's answer couldn't be read.");
    return this.quick._step("launch", `Install ${title}`, async () => {
      inBackground(this, title, ["install", "--id", id], "installed");
      return `Installing ${title} (${id}). Windows may ask you to allow it, and a notification says when it's done.`;
    }, { change: true, risk: "This installs a program." });
  },
  async update_app({ name }) {
    const rows = (await updates(this)).filter((r) => ` ${plain(r[0])} `.includes(` ${plain(name)} `));
    if (!rows.length) return `There is no update for ${name} in winget.`;
    if (rows.length > 1 || !PACKAGE.test(rows[0][1])) throw new Error(`More than one app fits ${name}: ${rows.map((r) => r[0]).join(", ")}.`);
    return this.quick._step("launch", `Update ${rows[0][0]}`, async () => {
      inBackground(this, rows[0][0], ["upgrade", "--id", rows[0][1]], "updated");
      return `Updating ${rows[0][0]}. A notification says when it's done.`;
    }, { change: true, risk: "This installs a program." });
  },

  async event({ at, text }) {
    const two = (n) => String(n).padStart(2, "0");
    const stamp = (t) => { const d = new Date(t); return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}T${two(d.getHours())}${two(d.getMinutes())}00`; };
    await this._open(`Start a calendar event: ${text}`, `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(text)}&dates=${stamp(at)}/${stamp(at + 3600000)}`);
    return `"${text}", ${date(new Date(at))} at ${clock(at)}, is ready in Google Calendar. Press Save there to keep it.`;
  },
  ...FILING,
};

const HELP = `These run in about a second, without the AI. Several can be joined with "and".
Apps: open notepad, close chrome, install vlc, app updates, what apps are open
Buttons: click save, click settings in whatsapp, type hello in the search box, tick wrap lines
Windows: put chrome on the left, maximize this, show desktop, extend the display
Sound and screen: volume 30, mute, brightness 60, dark mode, turn off the screen
Music: play believer, pause, next song, what is playing
Web: open gmail, search github for flask, new google doc, directions to charminar
Files: open resume.pdf, open stellar folder, biggest files in downloads, tidy my downloads, zip the report folder
Answers: 15% of 240, 10 km in miles, 100 usd in inr, time in tokyo, will it rain in delhi tomorrow, days until christmas
Time: remind me in 10 minutes to drink water, timer for 5 minutes, schedule a meeting with sam tomorrow at 5 pm
Notes: note: buy milk, show my notes
This PC: battery, disk space, my ip, lock my pc, shut down my pc, take a screenshot
Your own: when I say "movie time", set volume to 60 and turn on dark mode`;

module.exports = { MORE: DO, table, SENDS };
