/* The bar (bar.html): shows Helios's state and sends what the user asks. */
(function () {
  "use strict";

  const vx = window.vxBar;
  const $ = (id) => document.getElementById(id);
  const bar = $("bar"), ask = $("ask"), word = $("word");
  const HINT = "Ask Helios to do anything on this PC";
  let state = { state: "ready", busy: false };

  // Send while there is something to send; otherwise Stop or Resume, when they apply.
  function buttons() {
    const typed = !!ask.value.trim();
    $("send").hidden = !typed;
    $("halt").hidden = typed || !state.busy;
    $("resume").hidden = typed || state.state !== "paused";
  }
  function render(s) {
    state = s;
    bar.dataset.state = s.state;
    if (word.textContent !== s.label) word.textContent = s.label;
    const says = s.acting || s.line;
    ask.placeholder = says || (s.busy ? "Working on it. Add anything here." : HINT);
    ask.title = says || "";
    bar.classList.toggle("says", !!says);
    $("close").title = `Switch Desktop off${s.shortcut ? ` (${s.shortcut})` : ""}`;
    buttons();
  }

  vx.onState(render);
  ask.addEventListener("input", buttons);
  bar.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = ask.value.trim();
    if (!text) return;
    ask.value = "";
    buttons();
    vx.ask(text);
  });
  ask.addEventListener("keydown", (e) => {
    // While an input method composes a character, Enter picks it and doesn't send.
    if (e.key === "Enter" && (e.isComposing || e.keyCode === 229)) e.preventDefault();
    if (e.key === "Escape") vx.leave();
  });
  $("halt").addEventListener("click", () => vx.halt());
  $("resume").addEventListener("click", () => vx.resume());
  $("close").addEventListener("click", () => vx.close());
  $("open").addEventListener("click", () => vx.openApp());

  ask.placeholder = HINT;
})();
