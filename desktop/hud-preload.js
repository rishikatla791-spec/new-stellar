/* For Vormir's on-screen layers (overlay.html over each display, approval.html for
   asking the user): receive what Helios is doing, and send back an approval decision. */
"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("vxHud", {
  onEvent: (fn) => { ipcRenderer.on("hud:event", (_e, ev) => fn(ev)); },
  stop: () => ipcRenderer.send("hud:stop"),
  decide: (allow) => ipcRenderer.send("hud:decide", allow === true),
});
