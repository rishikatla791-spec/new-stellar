/* Keeps the Desktops helper (desk-helper.ps1 + desk-native.cs) running and talks to it.

   One request at a time goes out as a JSON line; the answer with the same id comes
   back. A request that takes too long kills the helper (Windows may be stuck on an
   app that stopped responding); the next request starts a fresh one. */
"use strict";

const { spawn } = require("node:child_process");
const path = require("node:path");

const START_TIMEOUT_MS = 60000;       // the first start compiles the helper
const DEFAULT_TIMEOUT_MS = 20000;
const MAX_LINE = 64 * 1024 * 1024;

class DeskHelper {
  constructor({ script = path.join(__dirname, "desk-helper.ps1") } = {}) {
    this.script = script;
    this.proc = null;
    this.ready = null;
    this.pending = new Map();
    this.nextId = 1;
    this.buffer = "";
    this.stderr = "";
  }

  start() {
    if (this.ready) return this.ready;
    const proc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", this.script],
      { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    this.proc = proc;
    this.buffer = "";
    this.stderr = "";
    this.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.proc === proc) this.kill();
        reject(new Error("The Desktops helper did not start."));
      }, START_TIMEOUT_MS);
      this._onReady = (msg) => {
        clearTimeout(timer);
        this._failStart = null;
        if (msg.ready) resolve(msg); else { this.kill(); reject(new Error(msg.error || "The Desktops helper did not start.")); }
      };
      // Exiting (or failing to spawn) before it says it is ready fails the start at once.
      this._failStart = (err) => { clearTimeout(timer); reject(err); };
    });
    // Only this helper's own events count: an old one exiting late must not touch a newer one.
    proc.on("error", (err) => { if (this.proc === proc) this._gone(err); });
    proc.stdin.on("error", (err) => { if (this.proc === proc) this._gone(new Error(`The Desktops helper stopped (${err.code || err.message}).`)); });
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk) => this._read(chunk));
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (chunk) => { this.stderr = (this.stderr + chunk).slice(-2000); });
    proc.on("exit", () => { if (this.proc === proc) this._gone(new Error(this.stderr.trim().split("\n").pop() || "The Desktops helper stopped.")); });
    // A failed start must not stick: the next call tries again.
    this.ready.catch(() => { if (this.proc === proc) this.ready = null; });
    return this.ready;
  }

  _read(chunk) {
    this.buffer += chunk;
    if (this.buffer.length > MAX_LINE) { this.kill(); return; }
    let nl;
    while ((nl = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch (e) { continue; }
      if (this._onReady) { const f = this._onReady; this._onReady = null; f(msg); continue; }
      const waiter = this.pending.get(msg.id);
      if (!waiter) continue;
      this.pending.delete(msg.id);
      clearTimeout(waiter.timer);
      if (msg.error) waiter.reject(new Error(msg.error)); else waiter.resolve(msg.result);
    }
  }

  _gone(err) {
    this.proc = null;
    this.ready = null;
    this._onReady = null;
    if (this._failStart) { const fail = this._failStart; this._failStart = null; fail(err); }
    for (const w of this.pending.values()) { clearTimeout(w.timer); w.reject(err); }
    this.pending.clear();
  }

  /** Ask the helper to do one thing; resolves with its result. */
  async call(op, args = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
    await this.start();
    const proc = this.proc;
    if (!proc) throw new Error("The Desktops helper stopped.");
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("Windows did not answer in time (an app may have stopped responding)."));
        this.kill();
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try { proc.stdin.write(JSON.stringify({ ...args, op, id }) + "\n"); }
      catch (err) { this.pending.delete(id); clearTimeout(timer); reject(err); }
    });
  }

  kill() {
    const proc = this.proc;
    if (!proc) return;
    this._gone(new Error("Stopped."));
    try { proc.kill(); } catch (e) { /* already gone */ }
  }
}

module.exports = { DeskHelper };
