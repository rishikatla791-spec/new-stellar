/* For Vormir's on-screen layers (overlay.html over each display, approval.html for
   asking the user): receive what Helios is doing, and send back only Stop, Resume,
   an approval decision, and whether the pointer is over the HUD. */
"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("vxHud", {
  onEvent: (fn) => { ipcRenderer.on("hud:event", (_e, ev) => fn(ev)); },
  setInteractive: (on) => ipcRenderer.send("hud:interactive", on === true),
  stop: () => ipcRenderer.send("hud:stop"),
  resume: () => ipcRenderer.send("hud:resume"),
  decide: (allow) => ipcRenderer.send("hud:decide", allow === true),
});
