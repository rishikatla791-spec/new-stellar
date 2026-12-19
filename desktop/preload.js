/* What the Vormir page may ask of the desktop app: its window, the update check and
   the connectors. Nothing else of Electron or Node reaches the page. */
"use strict";

const { contextBridge, ipcRenderer } = require("electron");

const listen = (channel) => (fn) => {
  const handler = (_e, payload) => fn(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld("vormirDesktop", {
  platform: process.platform,
  window: {
    minimize: () => ipcRenderer.invoke("win:minimize"),
    toggleMaximize: () => ipcRenderer.invoke("win:toggle-maximize"),
    close: () => ipcRenderer.invoke("win:close"),
    state: () => ipcRenderer.invoke("win:state"),
    onState: listen("win:state"),
  },
  update: { check: () => ipcRenderer.invoke("update:check") },
  dictate: () => ipcRenderer.invoke("dictate"),
  folders: {
    list: () => ipcRenderer.invoke("folders:list"),
    pick: () => ipcRenderer.invoke("folders:pick"),
    remove: (folder) => ipcRenderer.invoke("folders:remove", String(folder)),
    reveal: (folder) => ipcRenderer.invoke("folders:reveal", String(folder)),
  },
  connectors: {
    state: () => ipcRenderer.invoke("connectors:state"),
    bridge: () => ipcRenderer.invoke("connectors:bridge"),
    register: () => ipcRenderer.invoke("connectors:register"),
  },
  desktop: {
    state: () => ipcRenderer.invoke("desktop:state"),
    set: (on) => ipcRenderer.invoke("desktop:set", on === true),
    turn: (phase, text) => ipcRenderer.invoke("desktop:turn", String(phase), String(text || "")),
    asked: () => ipcRenderer.invoke("desktop:asked"),
    instant: (text) => ipcRenderer.invoke("desktop:instant", String(text)),
    onState: listen("connector:desktop-state"),
    onAsk: listen("desktop:ask"),
    onDid: listen("desktop:did"),
    onWriting: listen("desktop:writing"),
    onHalt: listen("desktop:halt"),
    onStopped: listen("connector:desktop-stopped"),
  },
  browser: {
    show: (bounds) => ipcRenderer.invoke("browser:show", bounds),
    hide: () => ipcRenderer.invoke("browser:hide"),
    navigate: (url) => ipcRenderer.invoke("browser:navigate", String(url)),
    history: (step) => ipcRenderer.invoke("browser:history", step),
    state: () => ipcRenderer.invoke("browser:state"),
    newTab: (url) => ipcRenderer.invoke("browser:new-tab", url),
    switchTab: (idx) => ipcRenderer.invoke("browser:switch-tab", idx),
    closeTab: (idx) => ipcRenderer.invoke("browser:close-tab", idx),
    onState: listen("connector:browser-state"),
    onOpenRequest: listen("connector:open-browser"),
  },
  onServerExit: listen("server:exit"),
});
