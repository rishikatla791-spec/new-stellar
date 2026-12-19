/* For the stone and the bar it opens (bar.html): receive what Helios is doing, and send
   back what the user asks and the few buttons. Nothing else. */
"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("vxBar", {
  onState: (fn) => { ipcRenderer.on("bar:state", (_e, s) => fn(s)); },
  onOpen: (fn) => { ipcRenderer.on("bar:open", (_e, open) => fn(open === true)); },
  onShown: (fn) => { ipcRenderer.on("bar:shown", (_e, on) => fn(on === true)); },
  onNear: (fn) => { ipcRenderer.on("bar:near", (_e, on) => fn(on === true)); },
  press: () => ipcRenderer.send("bar:press"),
  writing: (on) => ipcRenderer.send("bar:writing", on === true),
  ask: (text) => ipcRenderer.send("bar:ask", String(text)),
  halt: () => ipcRenderer.send("bar:halt"),
  resume: () => ipcRenderer.send("bar:resume"),
  close: () => ipcRenderer.send("bar:close"),
  openApp: () => ipcRenderer.send("bar:open-app"),
  leave: () => ipcRenderer.send("bar:leave"),
});
