/* Folders in the sidebar (desktop app only, 2026-12-18): folders on this PC that
   chats work in, like the folders of Claude's desktop app.

   - "Open folder" picks a folder (desktop/main.js keeps the list).
   - Each folder lists its chats and opens or closes with a click; + starts a
     new chat in it, and Helios then works inside that folder (app.py checks it).
   - Recents lists the chats that are in no folder (main.js).
   - The title bar's crumb names the open chat's folder. */
(function () {
  "use strict";
  const desk = window.vormirDesktop;
  const chats = window.vormirChats;
  if (!desk || !desk.folders || !chats) return;

  const $ = (sel, root = document) => root.querySelector(sel);
  const OPEN_KEY = "vx-folders-open";
  const nav = $(".sidebar .chat-nav");
  const recents = $(".sidebar .rail-chat > .rail-label");
  const newChatBtn = $("#new-chat");
  if (!nav || !recents || !newChatBtn) return;

  const icon = (d, w = 15) => `<svg viewBox="0 0 16 16" width="${w}" height="${w}" aria-hidden="true">${d}</svg>`;
  const ICON = {
    folder: icon('<path d="M1.75 4.25c0-.69.56-1.25 1.25-1.25h3.1l1.4 1.5H13c.69 0 1.25.56 1.25 1.25v6.25c0 .69-.56 1.25-1.25 1.25H3c-.69 0-1.25-.56-1.25-1.25Z" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/>'),
    folderOpen: icon('<path d="M1.75 11.5V4.25c0-.69.56-1.25 1.25-1.25h3.1l1.4 1.5H12c.69 0 1.25.56 1.25 1.25V7" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/><path d="M1.9 12.25 3.6 7.6c.15-.4.53-.6.94-.6h9.2c.55 0 .93.53.76 1.05l-1.4 4.2c-.14.4-.52.7-.95.7H2.75" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/>'),
    folderPlus: icon('<path d="M1.75 4.25c0-.69.56-1.25 1.25-1.25h3.1l1.4 1.5H13c.69 0 1.25.56 1.25 1.25v6.25c0 .69-.56 1.25-1.25 1.25H3c-.69 0-1.25-.56-1.25-1.25Z" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/><path d="M8 7v4M6 9h4" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"/>'),
    chevron: icon('<path d="m6 4 4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>', 12),
    compose: icon('<path d="M13.25 8.5v3.75c0 .83-.67 1.5-1.5 1.5h-8c-.83 0-1.5-.67-1.5-1.5v-8c0-.83.67-1.5 1.5-1.5H7.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="m11.6 2.4 2 2-5.4 5.4-2.6.6.6-2.6Z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>', 13),
    plus: icon('<path d="M8 3.5v9M3.5 8h9" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>', 13),
  };

  const baseName = (p) => String(p).replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;
  const store = {
    get() { try { return new Set(JSON.parse(localStorage.getItem(OPEN_KEY) || "[]")); } catch (e) { return new Set(); } },
    set(v) { try { localStorage.setItem(OPEN_KEY, JSON.stringify([...v])); } catch (e) { /* private mode */ } },
  };
  const say = (text, kind) => { if (typeof window.toast === "function") window.toast(text, kind ? { kind } : undefined); };

  /* --- the sidebar's new parts ------------------------------------------- */
  const openBtn = document.createElement("button");
  openBtn.type = "button";
  openBtn.className = "vx-new vx-open-folder";
  openBtn.innerHTML = `<span class="vx-new-dot" aria-hidden="true">${ICON.folderPlus}</span><span>Open folder</span>`;
  newChatBtn.after(openBtn);

  const section = document.createElement("section");
  section.className = "vx-folders";
  section.setAttribute("aria-label", "Folders");
  section.innerHTML = `<div class="vx-folders-head"><p class="rail-label">Folders</p>
    <button type="button" class="vx-mini" data-act="add" aria-label="Open a folder" title="Open a folder">${ICON.plus}</button></div>
    <div class="vx-folders-list"></div>`;
  const list = $(".vx-folders-list", section);
  // Folders, then Recents, scroll together.
  nav.prepend(section);
  section.after(recents);

  let saved = [];
  let opened = store.get();
  let last = { chats: [], current: null };

  function folders() {
    const fromChats = last.chats.filter((c) => c.folder).map((c) => c.folder);
    return [...new Set([...saved, ...fromChats])];
  }

  function render() {
    const all = folders();
    section.classList.toggle("is-empty", !all.length);
    const current = last.chats.find((c) => c.id === last.current);
    const frag = document.createDocumentFragment();
    for (const folder of all) {
      const inside = last.chats.filter((c) => c.folder === folder);
      const isOpen = opened.has(folder);
      const group = document.createElement("div");
      group.className = "vx-folder" + (isOpen ? " is-open" : "");
      group.dataset.folder = folder;

      const row = document.createElement("div");
      row.className = "vx-folder-row";
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "vx-folder-open";
      toggle.title = folder;
      toggle.setAttribute("aria-expanded", String(isOpen));
      toggle.innerHTML = `<span class="vx-folder-chev">${ICON.chevron}</span><span class="vx-folder-ico">${isOpen ? ICON.folderOpen : ICON.folder}</span><span class="vx-folder-name"></span><span class="vx-folder-count"></span>`;
      $(".vx-folder-name", toggle).textContent = baseName(folder);
      $(".vx-folder-count", toggle).textContent = inside.length ? String(inside.length) : "";
      // Opens and closes in place, so the list slides rather than jumps.
      toggle.addEventListener("click", () => {
        const nowOpen = !group.classList.contains("is-open");
        group.classList.toggle("is-open", nowOpen);
        toggle.setAttribute("aria-expanded", String(nowOpen));
        $(".vx-folder-ico", toggle).innerHTML = nowOpen ? ICON.folderOpen : ICON.folder;
        if (nowOpen) opened.add(folder); else opened.delete(folder);
        store.set(opened);
      });

      const add = document.createElement("button");
      add.type = "button";
      add.className = "vx-mini";
      add.title = `New chat in ${baseName(folder)}`;
      add.setAttribute("aria-label", add.title);
      add.innerHTML = ICON.compose;
      add.addEventListener("click", () => { opened.add(folder); store.set(opened); chats.create({ folder }); });

      const more = document.createElement("button");
      more.type = "button";
      more.className = "vx-mini";
      more.textContent = "⋯";
      more.setAttribute("aria-label", `Options for ${baseName(folder)}`);
      more.setAttribute("aria-haspopup", "menu");
      const menu = document.createElement("div");
      menu.className = "menu chat-menu";
      menu.setAttribute("role", "menu");
      menu.hidden = true;
      menu.append(menuItem("Open in File Explorer", () => desk.folders.reveal(folder)));
      if (!inside.length) {
        menu.append(menuItem("Remove from Vormir", async () => { saved = await desk.folders.remove(folder); render(); }));
      }
      more.addEventListener("click", (e) => { e.stopPropagation(); showMenu(menu, more); });
      row.append(toggle, add, more, menu);

      const body = document.createElement("div");
      body.className = "vx-folder-body";
      const ul = document.createElement("ul");
      ul.className = "chat-list";
      if (inside.length) inside.forEach((c) => ul.appendChild(chats.item(c)));
      else {
        const empty = document.createElement("li");
        empty.className = "vx-folder-empty";
        empty.textContent = "No chats yet. Start one with the pencil.";
        ul.appendChild(empty);
      }
      body.appendChild(ul);
      group.append(row, body);
      frag.appendChild(group);
    }
    list.replaceChildren(frag);
    crumb(current);
  }

  /* --- the title bar crumb ---------------------------------------------- */
  const crumbBox = $("#vx-crumb-folder");
  const crumbName = $("#vx-crumb-folder-name");
  function crumb(current) {
    if (!crumbBox || !crumbName) return;
    const folder = current && current.folder;
    crumbBox.hidden = !folder;
    crumbName.textContent = folder ? baseName(folder) : "";
    crumbBox.title = folder || "";
  }

  async function pick() {
    try {
      const res = await desk.folders.pick();
      if (!res) return;
      saved = res.folders;
      opened.add(res.folder);
      store.set(opened);
      render();
      chats.create({ folder: res.folder });
    } catch (err) {
      say(String(err && err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""), "error");
    }
  }
  openBtn.addEventListener("click", pick);
  $('[data-act="add"]', section).addEventListener("click", pick);

  document.addEventListener("stellar:chats", (e) => { last = e.detail || last; render(); });
  // Opening a chat opens its folder, so the chat can be seen in the list.
  document.addEventListener("stellar:chat", (e) => {
    const chat = chats.all().find((c) => c.id === (e.detail && e.detail.id));
    if (chat && chat.folder && !opened.has(chat.folder)) { opened.add(chat.folder); store.set(opened); }
  });
  desk.folders.list().then((l) => { saved = Array.isArray(l) ? l : []; last = { chats: chats.all(), current: chats.current() }; render(); });
})();
