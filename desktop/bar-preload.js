/* For the bar over every app (bar.html): receive what Helios is doing, and send back
   what the user asks and the bar's few buttons. Nothing else. */
"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("vxBar", {
  onState: (fn) => { ipcRenderer.on("bar:state", (_e, s) => fn(s)); },
  ask: (text) => ipcRenderer.send("bar:ask", String(text)),
  halt: () => ipcRenderer.send("bar:halt"),
  resume: () => ipcRenderer.send("bar:resume"),
  close: () => ipcRenderer.send("bar:close"),
  openApp: () => ipcRenderer.send("bar:open-app"),
  leave: () => ipcRenderer.send("bar:leave"),
});
