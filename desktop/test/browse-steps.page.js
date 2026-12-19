/* Run by browse-steps.test.js inside Electron: a real page, in a window that is never shown.
   Prints one line of JSON: what each task did. */
"use strict";
const http = require("node:http");
const { app, BrowserWindow } = require("electron");
const { PageSteps } = require("../browse-steps");

const SHOP = `<!doctype html><title>Shop</title><h1>Shop</h1>
<form action="/results"><label for="q">Search the shop</label><input id="q" name="q"><button>Go</button></form>
<a href="/item">Blue lamp</a> <a href="/item"><b>Blue lamp</b></a> <a href="/a">Delete</a> <a href="/b">Delete</a>
<button disabled>Pay</button><button style="display:none">Hidden thing</button>
<label><input type="checkbox" id="gift"> Gift wrap</label>
<label>Size <select id="size"><option>Small</option><option>Medium</option><option>Large</option></select></label>
<div id="menu"></div><x-box></x-box><p id="late"></p>
<script>
  const menu = document.createElement("button"); menu.textContent = "More"; menu.setAttribute("aria-expanded", "false");
  menu.addEventListener("pointerdown", () => { document.querySelector("#late").textContent = "Menu is open"; }); document.querySelector("#menu").append(menu);
  customElements.define("x-box", class extends HTMLElement { connectedCallback() { const r = this.attachShadow({ mode: "open" }); r.innerHTML = '<input placeholder="Coupon"><span></span>';
    const i = r.querySelector("input"); i.addEventListener("input", () => { i.value = i.value.toUpperCase(); r.querySelector("span").textContent = "Coupon " + i.value + " is in"; }); } });
  setTimeout(() => { const b = document.createElement("button"); b.textContent = "Load reviews"; b.onclick = () => setTimeout(() => { document.querySelector("#late").textContent = "Reviews: great lamp"; }, 200); document.body.append(b); }, 400);
</script>`;
const SLOW_MS = 5000;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/slow.png") { setTimeout(() => res.end(), SLOW_MS); return; }
  res.setHeader("Content-Type", "text/html");
  if (url.pathname === "/results") { const q = url.searchParams.get("q"); setTimeout(() => res.end(`<title>Results</title><h1>Results for ${q.replace(/</g, "")}</h1><a href="/item">First lamp</a>`), 300); return; }
  if (url.pathname === "/item") { res.end('<title>Lamp</title><h1>Blue lamp</h1><p>Costs 20 euro</p><img src="/slow.png" width=9 height=9>'); return; }
  res.end(SHOP);
});

app.disableHardwareAcceleration();
app.whenReady().then(() => new Promise((r) => server.listen(0, "127.0.0.1", r))).then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  const home = `http://127.0.0.1:${server.address().port}/`;
  const browser = { attached: true, ensureView: () => win, address: (u) => (u.startsWith("/") ? home + u.slice(1) : u), onOpenRequest() {}, scroll: async () => {} };
  const steps = new PageSteps(browser), out = {};
  const task = async (name, list, signal) => { const t = Date.now(); out[name] = { ...await steps.run({ steps: [{ do: "open", url: "/" }, ...list] }, signal), ms: Date.now() - t }; };
  await task("search", [{ do: "fill", name: "Search the shop", text: "desk lamp", submit: true }, { do: "expect", text: "Results for desk lamp" }, { do: "click", name: "First lamp" }, { do: "expect", text: "Costs 20 euro", url: "/item" }, { do: "back" }, { do: "expect", text: "Results for desk lamp" }]);
  await task("same", [{ do: "click", name: "Blue lamp" }, { do: "read", find: "Costs" }]);
  await task("form", [{ do: "check", name: "gift wrap" }, { do: "check", name: "gift wrap", on: true }, { do: "choose", name: "size", option: "large" }, { do: "fill", name: "coupon", text: "SAVE5" }, { do: "expect", text: "Coupon SAVE5 is in" }, { do: "click", name: "more" }, { do: "expect", text: "menu is open" }, { do: "click", name: "Load reviews" }, { do: "expect", text: "great lamp" }]);
  await task("rewrites", [{ do: "fill", name: "coupon", text: "save5" }]);
  await task("two", [{ do: "click", name: "delete" }]);
  await task("grey", [{ do: "click", name: "pay", wait: 200 }]);
  await task("hidden", [{ do: "click", name: "hidden thing", wait: 200 }]);
  await task("option", [{ do: "choose", name: "size", option: "huge" }]);
  const stop = new AbortController(); setTimeout(() => stop.abort(), 700);
  await task("stopped", [{ do: "expect", text: "never there" }, { do: "click", name: "more" }], stop.signal);
  process.stdout.write(`\nRESULT ${JSON.stringify(out)}\n`);
  app.exit(0);
}).catch((err) => { process.stdout.write(`\nRESULT ${JSON.stringify({ error: String(err.stack) })}\n`); app.exit(1); });
