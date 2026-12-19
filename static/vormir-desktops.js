/* The title bar's Desktop button (desktop app only), and the chat behind the bar.

   - One click switches Desktop on with full access, no questions; another switches it
     off. While it is on, Helios's stone is at the top of the screen over every app,
     and the bar (desktop/bar.html) opens when the user presses it.
   - A request written on the bar arrives here and is sent as a message in the current chat.
   - What the chat is doing goes back to the bar: thinking, done (with the reply's
     start), failed. The steps on the screen the app knows itself (desktop/desk-connector.js). */
(function () {
  "use strict";

  const desk = window.vormirDesktop;
  if (!desk || !desk.desktop) return;
  const btn = document.querySelector('.vx-conn[data-conn="desktop"]');
  const composer = document.getElementById("composer");
  const input = document.getElementById("input");
  if (!btn || !composer || !input) return;

  const toast = (msg, kind) => { if (window.toast) window.toast(msg, { kind: kind || "info", timeout: 5000 }); };
  const NAMES = { ready: "ready", thinking: "thinking", acting: "working", paused: "paused", completed: "done", terminated: "stopped" };
  let enabled = false;

  /* --- on and off ------------------------------------------------------------- */
  function render(s) {
    if (!s) return;
    enabled = !!s.enabled;
    btn.setAttribute("aria-pressed", String(enabled));
    btn.dataset.state = enabled ? s.state : "off";
    btn.title = enabled ? `Desktop is on: Helios is ${NAMES[s.state] || "ready"}. Click to switch it off.`
      : "Desktop: Helios uses this whole PC for you, with its stone at the top of the screen: click it to ask";
  }
  btn.addEventListener("click", async () => {
    try {
      const on = !enabled;
      render(await desk.desktop.set(on));
      if (on && window.vxDesk) await window.vxDesk.ensureBridge({ ask: false });
    } catch (err) { toast(err.message, "error"); }
  });
  desk.desktop.onState(render);
  desk.desktop.state().then(render).catch(() => {});
  desk.desktop.onStopped((e) => toast(`Desktop is off: ${(e && e.why) || "Helios stopped"}.`));

  /* --- the chat, for the bar ------------------------------------------------------ */
  // The start of a reply as plain words: the bar has one line.
  function plain(text) {
    return String(text || "").slice(0, 2000)
      .replace(/```[\s\S]*?(```|$)/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/^\s*(#{1,6}|[-*+>]|\d+\.)\s+/gm, "").replace(/[*_`~|]+/g, "").replace(/\s+/g, " ").trim().slice(0, 280);
  }
  let watched = null;                  // the turn being answered: { turn, text, error }
  let stopEarly = false;               // Stop was pressed before the reply began: stop it as it does
  // Also with Desktop off: the end of a reply ends what it was still doing in the Browser panel.
  const report = (phase, text) => { desk.desktop.turn(phase, text).catch(() => {}); };

  document.addEventListener("vormir:turn-event", (e) => {
    const { turn, ev } = e.detail;
    if (!watched || watched.turn !== turn) {
      watched = { turn, text: "", error: "" };
      report("thinking");
      if (stopEarly) { stopEarly = false; window.vormirChats.stop(); }
    }
    if (ev.type === "token") watched.text += ev.text || "";
    else if (ev.type === "stream_reset") watched.text = "";
    else if (ev.type === "message" && ev.text) watched.text = ev.text;
    else if (ev.type === "error") watched.error = ev.message || "Something went wrong.";
    else if (ev.type === "interaction") report("thinking", "Helios has a question for you. Click the stone to answer it in Vormir.");
    else if (ev.type === "interaction_closed") report("thinking");
  });
  document.addEventListener("vormir:turn-end", (e) => {
    if (!watched || watched.turn !== e.detail.turn) return;
    const { text, error } = watched;
    watched = null;
    if (error) report("failed", error);
    else if (e.detail.done) report("done", plain(text));
    else report("idle");
  });
  // Another chat was opened: its replies are followed now, not the old chat's.
  document.addEventListener("vormir:chat", () => {
    if (watched && watched.turn.finished) { watched = null; report("idle"); }
  });

  // A message sent from Vormir's own box also ends a stop or a pause, like one from the bar.
  composer.addEventListener("submit", () => {
    const text = input.value.trim();
    if (!text || text.startsWith("/")) return;       // a command (/stop, /plan) asks for nothing new
    stopEarly = false;
    if (enabled) desk.desktop.asked().catch(() => {});
  }, { capture: true });

  desk.desktop.onAsk(async ({ text, note }) => {
    stopEarly = false;
    report("thinking");
    const sent = await window.vormirChats.ask(String(text), String(note || "")).catch(() => false);
    if (!sent) report("failed", "That wasn't sent. Open Vormir and try again.");
  });
  desk.desktop.onHalt(() => {
    if (watched) window.vormirChats.stop(); else stopEarly = true;
  });

  /* --- at once, without Helios (desktop/desk-instant.js) ------------------------------ */
  // Done from the bar: the chat keeps it.
  desk.desktop.onDid((did) => window.vormirChats.did(did));
  // From Vormir's own box (main.js asks before it sends): does the app know how to do this itself?
  window.vormirInstant = (text) => (enabled ? desk.desktop.instant(text).catch(() => ({ handled: false })) : { handled: false });

  /* --- Helios ready before the message ------------------------------------------------ */
  // Starting it takes about 15 seconds: do that while the user reads or types (helios_session.py).
  const WARM_AFTER_MS = 1200, WARM_AGAIN_MS = 5 * 60 * 1000;
  let warmTimer = null, warmed = { chat: null, at: 0 };
  function warm() {
    const chat = window.vormirChats.current();
    if (!chat || (warmed.chat === chat && Date.now() - warmed.at < WARM_AGAIN_MS)) return;
    warmed = { chat, at: Date.now() };
    window.vormirChats.warm(chat);
  }
  document.addEventListener("vormir:chat", () => { clearTimeout(warmTimer); warmTimer = setTimeout(warm, WARM_AFTER_MS); });
  input.addEventListener("input", warm);
  desk.desktop.onWriting(warm);

  report("idle");
})();
