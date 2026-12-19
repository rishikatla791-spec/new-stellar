/* Vormir for Windows: the chat app in its own window, with Helios on this PC.

   On launch it starts Vormir's server (desktop/serve.py) on a free local port,
   shows a frameless window whose title bar the page draws (the window controls
   included), and signs the window in with a token made for this launch only.
   The connectors (desktop/connectors.js) live here, as an MCP server Helios uses;
   Desktop (desk-connector.js) has a panic shortcut that switches it off from anywhere.

   Run it with:  npm start   (in this folder), or the Vormir shortcut.

   It runs from the project folder, so it follows the code as it changes (see
   watchSource): a page change reloads the window, a server change restarts the
   server, a change to this shell relaunches the app. VORMIR_LIVE=0 turns it off.
   Environment (optional):
     VORMIR_DATA_DIR  where Vormir keeps its data (default: the app's userData folder)
     VORMIR_PYTHON    the Python to run the server with (default: ../.venv)
     VORMIR_CONNECTOR_FILE  where to say where the connectors are (default: ~/.vormir/connector.json)
     VORMIR_HUD_CAPTURE=1   let screen recordings show Desktop's on-screen effects (for demos) */
"use strict";

const { app, BrowserWindow, ipcMain, shell, Menu, dialog, globalShortcut } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const net = require("node:net");
const http = require("node:http");
const crypto = require("node:crypto");
const { spawn, execFile } = require("node:child_process");
const { createConnectors } = require("./connectors");

const ROOT = path.resolve(__dirname, "..");
const PYTHON = process.env.VORMIR_PYTHON || path.join(ROOT, ".venv", "Scripts", "python.exe");
const AGY = process.env.AGY_BIN || path.join(process.env.LOCALAPPDATA || "", "agy", "bin", "agy.exe");
const BRIDGE = path.join(__dirname, "mcp-bridge.js");
const CONNECTION_FILE = process.env.VORMIR_CONNECTOR_FILE || path.join(require("node:os").homedir(), ".vormir", "connector.json");
const SERVER_START_TIMEOUT_MS = 90000;
const UPDATE_CHECK_TIMEOUT_MS = 20000;
const SERVICE_TIMEOUT_MS = 45000;

let win = null;
let server = null;
let origin = "";
let connectors = null;
let launch = null;       // { dataDir, port, token, mcp } of the running server
let restarting = false;

// A copy run with its own data folder (VORMIR_DATA_DIR, as in testing) has its own
// Electron profile too, so it can run beside the everyday app instead of handing over to it.
if (process.env.VORMIR_DATA_DIR) app.setPath("userData", path.join(path.resolve(process.env.VORMIR_DATA_DIR), "electron"));
if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.setAppUserModelId("space.vormir.desktop");
Menu.setApplicationMenu(null);

function freePort(wanted = 0) {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on("error", reject);
    s.listen(wanted, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

/* The same port every launch where it is free: the page's own settings (sidebar,
   mode, last chat) are kept per address, so a new port each time forgot them. */
async function stablePort(dataDir) {
  const file = path.join(dataDir, "port");
  const last = Number.parseInt((() => { try { return fs.readFileSync(file, "utf8"); } catch (e) { return ""; } })(), 10);
  let port = 0;
  if (last > 1024 && last < 65536) port = await freePort(last).catch(() => 0);
  if (!port) port = await freePort();
  fs.writeFileSync(file, String(port));
  return port;
}

function waitForServer(port, deadline) {
  return new Promise((resolve, reject) => {
    const attempt = () => {
      if (server && server.exitCode !== null) { reject(new Error(`Vormir's server stopped (exit ${server.exitCode}). See server.log.`)); return; }
      const req = http.get({ host: "127.0.0.1", port, path: "/healthz", timeout: 2000 }, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) resolve(); else retry();
      });
      req.on("error", retry);
      req.on("timeout", () => req.destroy());
    };
    const retry = () => (Date.now() > deadline ? reject(new Error("Vormir's server did not start in time. See server.log.")) : setTimeout(attempt, 400));
    attempt();
  });
}

function stopServer() {
  if (!server || server.exitCode !== null) return;
  try { execFile("taskkill", ["/F", "/T", "/PID", String(server.pid)], { windowsHide: true }); }
  catch (e) { server.kill(); }
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

/* Is the code this app runs the latest on its branch? Compared without changing anything. */
function git(args) {
  return new Promise((resolve) => {
    execFile("git", ["-C", ROOT, ...args], { timeout: UPDATE_CHECK_TIMEOUT_MS, windowsHide: true },
      (err, stdout) => resolve(err ? null : String(stdout).trim()));
  });
}
async function updateState() {
  const head = await git(["rev-parse", "HEAD"]);
  const upstream = await git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
  if (!head || !upstream) return { state: "unknown" };
  const [remote, ...branch] = upstream.split("/");
  const line = await git(["ls-remote", remote, `refs/heads/${branch.join("/")}`]);
  if (!line) return { state: "unknown" };
  const remoteSha = line.split(/\s+/)[0];
  if (remoteSha === head) return { state: "current" };
  // The remote commit is already part of this checkout: nothing to pull.
  const contained = await git(["merge-base", "--is-ancestor", remoteSha, head]);
  return contained !== null ? { state: "current" } : { state: "behind", branch: upstream };
}

/* The connectors reach Helios through the "vormir" server in AGY's own MCP settings
   (desktop/mcp-bridge.js). Added once, when the user agrees in the app. */
function agy(args) {
  return new Promise((resolve) => {
    execFile(AGY, args, { timeout: 30000, windowsHide: true },
      (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || ""), err: String(stderr || (err && err.message) || "") }));
  });
}
async function bridgeState() {
  if (!fs.existsSync(AGY)) return { agy: false, registered: false };
  const r = await agy(["mcp", "list"]);
  return { agy: r.ok, registered: r.ok && /^vormir\s/m.test(r.out) };
}
async function registerBridge() {
  const r = await agy(["mcp", "add", "--env", "ELECTRON_RUN_AS_NODE=1", "vormir", process.execPath, BRIDGE]);
  if (!r.ok) throw new Error(`Helios's settings could not be changed: ${r.err.trim().slice(0, 300)}`);
  return bridgeState();
}

/* Where the bridge finds this launch's connector server. Removed on quit.
   A copy run with its own data folder (testing) leaves the shared file alone,
   unless VORMIR_SHARE_CONNECTOR=1; Helios still finds it through VORMIR_MCP_URL,
   which the server passes on to AGY and AGY to the bridge. */
const SHARE_CONNECTION = !process.env.VORMIR_DATA_DIR || !!process.env.VORMIR_CONNECTOR_FILE || process.env.VORMIR_SHARE_CONNECTOR === "1";
function writeConnection(mcp) {
  if (!SHARE_CONNECTION) return;
  fs.mkdirSync(path.dirname(CONNECTION_FILE), { recursive: true });
  fs.writeFileSync(CONNECTION_FILE, JSON.stringify({ url: mcp.url, token: mcp.token, pid: process.pid }), { mode: 0o600 });
}
// If another copy (one that crashed, or was killed) left the file pointing at itself, point it back here.
function healConnection(mcp) {
  if (!SHARE_CONNECTION) return;
  let pid = 0;
  try { pid = Number(JSON.parse(fs.readFileSync(CONNECTION_FILE, "utf8")).pid) || 0; } catch (e) { pid = 0; }
  if (pid === process.pid) return;
  let alive = false;
  if (pid) { try { process.kill(pid, 0); alive = true; } catch (e) { alive = false; } }
  if (!alive) writeConnection(mcp);
}
function removeConnection() {
  if (!SHARE_CONNECTION) return;
  try {
    const c = JSON.parse(fs.readFileSync(CONNECTION_FILE, "utf8"));
    if (c.pid === process.pid) fs.rmSync(CONNECTION_FILE, { force: true });
  } catch (e) { /* already gone */ }
}

/* The folders in the sidebar: folders on this PC that chats work in. The list is
   the user's, kept beside the data; the server checks each folder again. */
const MAX_FOLDERS = 50;
function foldersFile() { return path.join(launch ? launch.dataDir : app.getPath("userData"), "folders.json"); }
function readFolders() {
  try {
    const list = JSON.parse(fs.readFileSync(foldersFile(), "utf8"));
    return Array.isArray(list) ? list.filter((f) => typeof f === "string" && path.isAbsolute(f)).slice(0, MAX_FOLDERS) : [];
  } catch (e) { return []; }
}
function writeFolders(list) {
  const clean = [...new Set(list.filter((f) => typeof f === "string" && path.isAbsolute(f)))].slice(0, MAX_FOLDERS);
  fs.writeFileSync(foldersFile(), JSON.stringify(clean, null, 1));
  return clean;
}
async function pickFolder() {
  const res = await dialog.showOpenDialog(win, { title: "Open a folder in Vormir", properties: ["openDirectory", "createDirectory"] });
  if (res.canceled || !res.filePaths.length) return null;
  const folder = path.resolve(res.filePaths[0]);
  if (folder === ROOT || folder.startsWith(ROOT + path.sep) || ROOT.startsWith(folder + path.sep) || path.parse(folder).root === folder) {
    throw new Error("Pick a folder outside Vormir's own folder, and not a whole drive.");
  }
  return { folder, folders: writeFolders([folder, ...readFolders().filter((f) => f !== folder)]) };
}

/* Desktop on or off. While it is on, a global shortcut stops it from anywhere. */
const STOP_KEYS = [["Control+Alt+Escape", "Ctrl+Alt+Esc"], ["Control+Alt+Pause", "Ctrl+Alt+Pause"], ["Control+Shift+F12", "Ctrl+Shift+F12"]];
let stopKey = null;
function syncStopKey() {
  const on = connectors.desktop.enabled;
  if (on && !stopKey) {
    for (const [accel, label] of STOP_KEYS) {
      let ok = false;
      try { ok = globalShortcut.register(accel, () => stopDesktop(`you pressed ${label}`)); } catch (e) { ok = false; }
      if (ok) { stopKey = accel; connectors.desktop.shortcut = label; break; }
    }
    if (!stopKey) connectors.desktop.note("No stop shortcut was free (another app holds them): use the bar, or the Desktop button in Vormir.");
  } else if (!on && stopKey) {
    globalShortcut.unregister(stopKey);
    stopKey = null;
    connectors.desktop.shortcut = "";
  }
  if (!on) keepAwake(false);
  connectors.desktop.emitState();
}
// Minimised, Vormir's page slows right down, which keeps the computer cool. It runs at
// full speed only while Helios is answering, so the reply still reaches the bar.
function keepAwake(yes) {
  if (win && !win.isDestroyed()) win.webContents.setBackgroundThrottling(!yes);
}
function setDesktop(on) {
  const state = connectors.desktop.setEnabled(on === true);
  syncStopKey();
  return state;
}
function stopDesktop(why) {
  connectors.desktop.stop(why);
  syncStopKey();
  if (win && !win.isDestroyed()) send("connector:desktop-stopped", { why });
}

/* A request written on the bar goes to Vormir's chat page, which sends it like any
   message. If the page doesn't take it (it is reloading, or shows something else), say so. */
const ASK_TIMEOUT_MS = 5000;
const TURN_PHASES = ["thinking", "done", "failed", "idle"];
const LEAVE_WAIT_MS = 1500;
let askTimer = null;
let halts = 0;                       // a request still on its way when Stop is pressed is dropped
// From the bar back to the app the user was in, so Helios types there. Not worth waiting
// long for: the first time, Windows control may still be starting.
function leaveBar() {
  const going = connectors.desktop.refocus(() => connectors.hud.bar.isFocused())
    .catch((err) => connectors.desktop.note(`Couldn't give the focus back: ${err.message}`));
  return Promise.race([going, new Promise((r) => setTimeout(r, LEAVE_WAIT_MS))]);
}
async function askHelios(text) {
  const before = halts;
  const busy = connectors.desktop.thinking && !connectors.instant.running;      // then it belongs to the reply under way
  connectors.desktop.asked();
  clearTimeout(askTimer);
  await leaveBar();
  if (!connectors.desktop.enabled) return;
  // What a ready-made function does (desk-instant.js) is over before Helios would have read it.
  if (busy) connectors.recipes.begin(null);               // its words lean on what is being done
  const quick = busy || halts !== before ? { handled: false } : await connectors.instant.handle(text, { from: "bar" });
  if (halts !== before) { connectors.desktop.turn("idle"); return; }
  if (quick.handled) {
    turnChanged("done", quick.reply);
    send("desktop:did", { text, reply: quick.reply, ms: quick.ms });
    return;
  }
  keepAwake(true);
  askTimer = setTimeout(() => turnChanged("failed", "Vormir's chat isn't ready. Open Vormir and try again."), ASK_TIMEOUT_MS);
  send("desktop:ask", { text, note: quick.note || "" });
}
function turnChanged(phase, text) {
  if (!TURN_PHASES.includes(phase)) return;
  clearTimeout(askTimer);
  if (phase !== "thinking") connectors.endTurn();
  keepAwake(phase === "thinking" && connectors.desktop.enabled);
  connectors.desktop.turn(phase, text);
}
// Stop on the bar: the step at once, then the reply behind it. Desktop stays on.
function haltDesktop() {
  halts += 1;
  clearTimeout(askTimer);
  connectors.endTurn();
  connectors.desktop.halt();
  send("desktop:halt");
}
function openVormir() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.focus();
}

function fromApp(event) {
  const url = event.senderFrame && event.senderFrame.url;
  return !!(win && event.sender === win.webContents && url && origin && url.startsWith(origin + "/"));
}

function wireIpc() {
  const on = (channel, fn) => ipcMain.handle(channel, (event, ...args) => {
    if (!fromApp(event)) throw new Error("not allowed");
    return fn(...args);
  });
  on("win:minimize", () => win.minimize());
  on("win:toggle-maximize", () => (win.isMaximized() ? win.unmaximize() : win.maximize()));
  on("win:close", () => win.close());
  on("win:state", () => ({ maximized: win.isMaximized() }));
  on("update:check", () => updateState());
  on("browser:show", (b) => {
    if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) return;
    const zoom = win.webContents.getZoomFactor();
    connectors.browser.show({ x: b.x * zoom, y: b.y * zoom, width: b.width * zoom, height: b.height * zoom });
  });
  on("browser:hide", () => connectors.browser.hide());
  on("browser:navigate", (url) => connectors.browser.navigate(url).then(() => true, (e) => { throw new Error(e.message); }));
  on("browser:history", (step) => (["back", "forward", "reload"].includes(step) ? connectors.browser.history(step) : null));
  on("browser:state", () => connectors.browser.state());
  // Each answers with the browser's state: a view itself cannot cross to the page.
  on("browser:new-tab", (url) => { connectors.browser.newTab(typeof url === "string" && url ? url : undefined); return connectors.browser.state(); });
  on("browser:switch-tab", (idx) => { if (Number.isInteger(idx)) connectors.browser.switchTab(idx); return connectors.browser.state(); });
  on("browser:close-tab", (idx) => { if (Number.isInteger(idx)) connectors.browser.closeTab(idx); return connectors.browser.state(); });
  on("desktop:set", (onOff) => {
    const was = connectors.desktop.enabled;
    const state = setDesktop(onOff === true);
    // The whole desktop is Helios's now: Vormir steps aside, and the bar stays over everything.
    if (state.enabled && !was) win.minimize();
    return state;
  });
  on("desktop:state", () => connectors.desktop.snapshot());
  on("desktop:instant", (text) => {
    if (connectors.desktop.enabled && (!connectors.desktop.thinking || connectors.instant.running)) return connectors.instant.handle(String(text), { from: "chat" });
    connectors.recipes.begin(null);
    return { handled: false };
  });
  on("desktop:asked", () => connectors.desktop.asked({ thinking: false }));
  on("desktop:turn", (phase, text) => turnChanged(String(phase), String(text || "")));
  on("connectors:state", () => connectors.enabled());
  on("folders:list", () => readFolders());
  on("folders:pick", () => pickFolder());
  on("folders:remove", (folder) => writeFolders(readFolders().filter((f) => f !== folder)));
  on("folders:reveal", (folder) => (readFolders().includes(folder) ? shell.openPath(folder) : ""));
  on("connectors:bridge", () => bridgeState());
  on("connectors:register", () => registerBridge());
  // Windows' own voice typing (Win+H) writes into the focused message box. The user's
  // own click, so it goes straight to the helper, not through Helios's rules.
  on("dictate", () => connectors.helper.call("key", { keys: "win+h" }).then(() => true));
}

function createWindow() {
  const ico = path.join(__dirname, "vormir.ico");
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 880, minHeight: 560, show: false,
    frame: false, backgroundColor: "#000000", title: "Vormir",
    icon: fs.existsSync(ico) ? ico : path.join(ROOT, "static", "vormir", "icon-512.png"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  win.once("ready-to-show", () => win.show());
  for (const ev of ["maximize", "unmaximize", "enter-full-screen", "leave-full-screen"]) {
    win.on(ev, () => send("win:state", { maximized: win.isMaximized() }));
  }
  // Vormir has its own message box: the bar shows only over other apps.
  for (const ev of ["focus", "blur", "minimize"]) win.on(ev, () => connectors.hud.bar.setCovered(win.isFocused() && !win.isMinimized()));
  // The window shows only Vormir. Links elsewhere open in the user's browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !(origin && url.startsWith(origin + "/"))) shell.openExternal(url);
    else if (origin && url.startsWith(origin + "/")) return { action: "allow" };
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (origin && url.startsWith(origin + "/")) return;
    if (url.startsWith("file://")) return;
    e.preventDefault();
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });
  win.on("closed", () => {
    win = null;
    // No window, no Stop button: Desktop goes off with it (and the app can then quit).
    if (connectors && connectors.desktop.enabled) stopDesktop("Vormir's window was closed");
  });
  win.loadFile(path.join(__dirname, "splash.html"));
}

/* A connected service (Spotify, npm), called by the server, which holds the sign-ins. */
async function callService(service, args) {
  if (!launch) throw new Error("Vormir is still starting. Try again in a moment.");
  const res = await fetch(`http://127.0.0.1:${launch.port}/desktop/service`, {
    method: "POST", signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${launch.token}` },
    body: JSON.stringify({ service, args }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Vormir's server answered ${res.status}.`);
  return body.text;
}

function launchServer() {
  const { dataDir, port, token, mcp } = launch;
  const log = fs.openSync(path.join(dataDir, "server.log"), "a");
  const proc = spawn(PYTHON, [path.join(__dirname, "serve.py")], {
    cwd: ROOT, windowsHide: true, stdio: ["ignore", log, log],
    env: { ...process.env, PYTHONUTF8: "1", VORMIR_DATA_DIR: dataDir, PORT: String(port), DESKTOP_TOKEN: token,
      VORMIR_MCP_URL: mcp.url, VORMIR_MCP_TOKEN: mcp.token },
  });
  fs.closeSync(log);
  proc.on("exit", (code) => {
    if (proc === server && win && !app.isQuitting && !restarting) send("server:exit", { code });
  });
  server = proc;
  return waitForServer(port, Date.now() + SERVER_START_TIMEOUT_MS);
}

/* Restart the server on the same port, so the window keeps its sign-in (the
   secret key is kept in the data folder) and its place, then reload the page. */
async function restartServer() {
  if (restarting || !launch) return;
  restarting = true;
  const old = server;
  try {
    if (old && old.exitCode === null) {
      const gone = new Promise((resolve) => old.once("exit", resolve));
      stopServer();
      await Promise.race([gone, new Promise((r) => setTimeout(r, 10000))]);
    }
    await launchServer();
    if (win) win.webContents.reloadIgnoringCache();
  } catch (err) {
    if (win) send("server:exit", { code: -1 });
  } finally {
    restarting = false;
  }
}

/* Follow the code while it changes. Each kind of file needs a different
   amount of restarting; a burst of saves is handled once. */
const LIVE_DEBOUNCE_MS = 400;
const LIVE_EXT = /\.(js|mjs|css|html|py|json|png|svg|webp|jpg|woff2?|cs|ps1)$/i;
function watchSource() {
  const pending = { page: false, server: false, shell: false };
  let timer = null;
  const flush = () => {
    timer = null;
    const { page, server: srv, shell: sh } = pending;
    pending.page = pending.server = pending.shell = false;
    if (sh) { app.relaunch(); app.quit(); return; }
    if (srv) { restartServer(); return; }
    if (page && win && !restarting) win.webContents.reloadIgnoringCache();
  };
  const mark = (kind) => { pending[kind] = true; clearTimeout(timer); timer = setTimeout(flush, LIVE_DEBOUNCE_MS); };
  const watch = (dir, kindOf) => {
    try {
      fs.watch(dir, { recursive: true }, (event, file) => {
        if (!file || !LIVE_EXT.test(file) || /(^|[\\/])(__pycache__|node_modules|data)([\\/]|$)/.test(file)) return;
        const kind = kindOf(file.replace(/\\/g, "/"));
        if (kind) mark(kind);
      });
    } catch (e) { /* a folder that can't be watched just isn't followed */ }
  };
  watch(path.join(ROOT, "static"), () => "page");
  watch(path.join(ROOT, "templates"), () => "page");       // serve.py turns template caching off
  watch(__dirname, (f) => (/^(main|preload|connectors|hud-preload|bar-preload|desk-[a-z]+)\.js$|^desk-native\.cs$|^desk-[a-z]+\.ps1$|^(overlay|approval|bar|bar-stage|gem|gem-skins|gem-view)\.(html|css|js)$/.test(f) ? "shell"
    : f === "serve.py" ? "server" : null));
  fs.watch(ROOT, (event, file) => { if (/^(app|helios_session|service_tools|service_connectors)\.py$/.test(file || "")) mark("server"); });
}

async function start() {
  const dataDir = process.env.VORMIR_DATA_DIR || path.join(app.getPath("userData"), "data");
  fs.mkdirSync(dataDir, { recursive: true });

  connectors = createConnectors({ getWindow: () => win, send, dataDir: () => dataDir, onStop: (why) => stopDesktop(why), service: callService,
    bar: { onAsk: askHelios, onWriting: () => send("desktop:writing"), onHalt: haltDesktop, onClose: () => setDesktop(false), onOpenApp: openVormir,
      onLeave: leaveBar, onResume: () => leaveBar().then(() => connectors.desktop.resume()) } });
  wireIpc();
  createWindow();
  connectors.reminders.start();

  const mcp = await connectors.startServer();
  writeConnection(mcp);
  setInterval(() => healConnection(mcp), 30000).unref();
  const port = await stablePort(dataDir);
  const token = crypto.randomBytes(24).toString("hex");
  origin = `http://127.0.0.1:${port}`;

  launch = { dataDir, port, token, mcp };

  try {
    await launchServer();
    await win.loadURL(`${origin}/desktop/enter?token=${token}`);
    if (process.env.VORMIR_LIVE !== "0") watchSource();
  } catch (err) {
    const page = `data:text/html;charset=utf-8,${encodeURIComponent(
      `<body style="background:#000;color:#ccc;font:14px system-ui;display:grid;place-items:center;height:100vh;margin:0">
       <div style="max-width:520px;text-align:center"><p>Vormir could not start.</p><p style="color:#888">${String(err.message).replace(/[<&]/g, "")}</p>
       <p style="color:#666">${dataDir.replace(/[<&]/g, "")}\\server.log</p></div></body>`)}`;
    if (win) win.loadURL(page);
  }
}

app.setAppUserModelId("space.vormir.desktop");
app.whenReady().then(start);
app.on("before-quit", () => {
  app.isQuitting = true;
  stopServer();
  removeConnection();
  if (connectors) { connectors.desktop.painter.kill(); connectors.helper.kill(); connectors.system.kill(); connectors.office.kill(); connectors.hud.destroy(); }
});
app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("window-all-closed", () => app.quit());
