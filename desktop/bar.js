/* The bar under the stone (bar.html): shows Helios's state and sends what the user asks. */
(function () {
  "use strict";

  const vx = window.vxBar;
  const $ = (id) => document.getElementById(id);
  const bar = $("bar"), ask = $("ask"), word = $("word");
  const HINT = "Ask Helios to do anything on this PC";
  let state = { state: "ready", busy: false };
  let wanted = false;                // the bar should be open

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
  // Opening starts a frame later: the window has only just come on screen.
  vx.onOpen((open) => {
    if (open) requestAnimationFrame(() => requestAnimationFrame(() => bar.classList.toggle("open", wanted)));
    else bar.classList.remove("open");
    wanted = open;
  });
  vx.onFocus(() => ask.focus());
  ask.addEventListener("input", buttons);
  ask.addEventListener("focus", () => vx.writing(true));
  ask.addEventListener("blur", () => vx.writing(false));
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
