/* For the stone (stone.html) and the bar that opens under it (bar.html): receive what
   Helios is doing, and send back what the user asks and the few buttons. Nothing else. */
"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("vxBar", {
  onState: (fn) => { ipcRenderer.on("bar:state", (_e, s) => fn(s)); },
  // The stone
  hover: (on) => ipcRenderer.send("bar:hover", on === true),
  press: () => ipcRenderer.send("bar:press"),
  // The bar
  onOpen: (fn) => { ipcRenderer.on("bar:open", (_e, open) => fn(open === true)); },
  onFocus: (fn) => { ipcRenderer.on("bar:focus", () => fn()); },
  writing: (on) => ipcRenderer.send("bar:writing", on === true),
  ask: (text) => ipcRenderer.send("bar:ask", String(text)),
  halt: () => ipcRenderer.send("bar:halt"),
  resume: () => ipcRenderer.send("bar:resume"),
  close: () => ipcRenderer.send("bar:close"),
  openApp: () => ipcRenderer.send("bar:open-app"),
  leave: () => ipcRenderer.send("bar:leave"),
});
