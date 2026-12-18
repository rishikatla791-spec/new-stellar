/* The "vormir" MCP server in Helios's (AGY's) settings: a stdio bridge to the
   Vormir desktop app's connectors.

   AGY reads MCP servers only from its own settings, so the app registers this
   bridge there once (with the user's OK, from the app). AGY starts it with each
   session; it forwards every request to the running app's connector server
   (desktop/connectors.js), found through ~/.vormir/connector.json, which the app
   writes on launch and removes on quit (or, for the app that started this turn,
   through VORMIR_MCP_URL in the environment). With the app closed it answers with no
   tools, so AGY sessions outside Vormir never wait on a server that isn't there.

   Run by Electron as Node: ELECTRON_RUN_AS_NODE=1 electron mcp-bridge.js */
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const readline = require("node:readline");

const CONNECTION = path.join(os.homedir(), ".vormir", "connector.json");
const TIMEOUT_MS = 120000;

const VALID_URL = /^http:\/\/127\.0\.0\.1:\d+\/mcp$/;

// The app that started this Helios turn passes its own server down (VORMIR_MCP_URL and
// VORMIR_MCP_TOKEN, through app.py and AGY); otherwise the running app's file says where it is.
function connection() {
  const url = process.env.VORMIR_MCP_URL || "", token = process.env.VORMIR_MCP_TOKEN || "";
  if (VALID_URL.test(url) && /^[0-9a-f]{32,128}$/.test(token)) return { url, token };
  try {
    const c = JSON.parse(fs.readFileSync(CONNECTION, "utf8"));
    return c && typeof c.url === "string" && VALID_URL.test(c.url) && typeof c.token === "string" ? c : null;
  } catch (e) {
    return null;
  }
}

function forward(conn, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(conn.url);
    const req = http.request({
      host: u.hostname, port: u.port, path: u.pathname, method: "POST", timeout: TIMEOUT_MS,
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${conn.token}`, "Content-Length": Buffer.byteLength(body) },
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("timeout", () => req.destroy(new Error("The Vormir app took too long to answer.")));
    req.on("error", reject);
    req.end(body);
  });
}

// What the bridge says by itself when the app is not running.
function offline(msg) {
  if (msg.id === undefined || msg.id === null) return null;
  switch (msg.method) {
    case "initialize":
      return { jsonrpc: "2.0", id: msg.id, result: {
        protocolVersion: (msg.params && msg.params.protocolVersion) || "2025-06-18",
        capabilities: { tools: {} }, serverInfo: { name: "vormir", version: "0.1.0" } } };
    case "ping": return { jsonrpc: "2.0", id: msg.id, result: {} };
    case "tools/list": return { jsonrpc: "2.0", id: msg.id, result: { tools: [] } };
    case "tools/call": return { jsonrpc: "2.0", id: msg.id, result: {
      content: [{ type: "text", text: "The Vormir desktop app is not running, so its connectors are not available." }], isError: true } };
    default: return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `No method ${msg.method}` } };
  }
}

function write(obj) { if (obj) process.stdout.write(JSON.stringify(obj) + "\n"); }

async function handle(line) {
  let msg;
  try { msg = JSON.parse(line); } catch (e) { write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); return; }
  const conn = connection();
  if (!conn) { (Array.isArray(msg) ? msg : [msg]).map(offline).forEach(write); return; }
  try {
    const res = await forward(conn, JSON.stringify(msg));
    if (res.status === 202 || !res.text.trim()) return;
    if (res.status !== 200) throw new Error(`The Vormir app answered ${res.status}.`);
    const out = JSON.parse(res.text);
    (Array.isArray(out) ? out : [out]).forEach(write);
  } catch (err) {
    // The app closed or restarted: answer as if it were not running.
    (Array.isArray(msg) ? msg : [msg]).map(offline).forEach(write);
  }
}

const rl = readline.createInterface({ input: process.stdin });
let queue = Promise.resolve();
rl.on("line", (line) => { if (line.trim()) queue = queue.then(() => handle(line)); });
rl.on("close", () => queue.then(() => process.exit(0)));
