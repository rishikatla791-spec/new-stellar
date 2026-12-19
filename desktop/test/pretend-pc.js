/* A pretend PC for tests: nothing on the real one is opened, typed in or changed. */
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DesktopConnector } = require("../desk-connector");
const { QuickTools } = require("../desk-quick");
const { Instant } = require("../desk-instant");
const { Reminders } = require("../desk-reminders");
const { Recipes } = require("../desk-recipes");
const policy = require("../desk-policy");

const NOTEPAD = { handle: 5, app: "notepad.exe", appName: "Notepad", title: "Untitled - Notepad" };
const VORMIR = { handle: 9, app: "electron.exe", appName: "Vormir", title: "Vormir", pid: process.pid };

/** A pretend PC. `on` answers a helper call by name; every call is kept in log. */
function pc({ windows = [NOTEPAD], front = windows[0], on = {}, sys = {}, service, web, files = {}, open = async () => "", run = async () => {}, notify = () => {} } = {}) {
  const log = { calls: [], sys: [], links: [], service: [] };
  const state = { windows, front };
  const helper = { start: async () => ({}), kill() {}, call: async (op, a = {}) => {
    log.calls.push(op === "key" ? `key ${a.keys}` : op === "type" ? `type ${a.text}` : op === "window" ? `${a.action} ${a.handle}` : op === "launch" ? `launch ${a.name}` : op === "ui_act" ? `act ${a.element}` : op);
    if (on[op]) return on[op](a, state);
    return { foreground: state.front, windows: state.windows, start_apps: ["Notepad", "WhatsApp"], launch: { opened: a.name }, ui_read: { window: state.front, elements: [], total: 0 } }[op] || {};
  } };
  const hud = { state() {}, effect() {}, ask: async () => true, cancelAsk() {}, hide() {}, show() {}, handles: () => new Set(), clearPath() {} };
  const system = { start: async () => ({}), kill() {}, call: async (op, a) => { log.sys.push([op, a]); return typeof sys[op] === "function" ? sys[op](a) : sys[op] || {}; } };
  const desktop = new DesktopConnector({ helper, system, hud, send() {}, selfPids: () => new Set([process.pid]), dataDir: () => path.join(os.tmpdir(), `vx-none-${process.pid}`) });
  desktop.rules = policy.withFullAccess(policy.cleanRules({}));
  desktop.enabled = true;
  const quick = new QuickTools({ desktop, system, files, open, openLink: async (u) => { log.links.push(u); },
    service: async (n, a) => { log.service.push(a); if (!service) throw new Error("Spotify isn't connected."); return service(a); } });
  desktop.quick = quick;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vx-rem-"));
  const reminders = new Reminders({ file: () => path.join(dir, "r.json"), show() {} });
  const recipes = new Recipes({ file: () => path.join(dir, "recipes.json") });
  const instant = new Instant({ desktop, quick, reminders, recipes, region: "IN", run, notify, save: async () => "x.jpg", fetch: web || (async () => { throw new Error("offline"); }) });
  return { instant, desktop, reminders, recipes, dir, log, state };
}

module.exports = { pc, NOTEPAD, VORMIR };
