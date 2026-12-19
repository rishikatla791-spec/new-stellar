/* Which Infinity Stone shows what Helios is doing (bar.html).

     space    Ready        switched on, waiting for the user
     mind     Thinking     answering, between steps
     soul     Acting       doing a step on the screen
     power    Paused       the user took the mouse (or a step waits for their OK)
     time     Completed    just finished
     reality  Terminated   just stopped

   The stones are drawn live, in 3D (gem.js). assets/helios/stones says which state each
   stands for, and has a picture sheet of each (9 to a row, 8 rows): its first picture is
   shown on a PC whose graphics can't draw them.
   Pure functions only: easy to test. */
"use strict";

const FILES = Object.freeze(require("./assets/helios/stones/states.json"));
const FLASH_MS = 6000;               // how long Completed and Terminated stay before Ready

const LABELS = Object.freeze({
  ready: "Ready", thinking: "Thinking", acting: "Acting", paused: "Paused", completed: "Completed", terminated: "Terminated",
});

/**
 * @param {{ enabled: boolean, halted: boolean, paused: string|null, waiting: string|null, acting: string|null,
 *   thinking: boolean, flash: { state: string, until: number }|null }} s
 * @param {number} now
 * @returns {"off"|"ready"|"thinking"|"acting"|"paused"|"completed"|"terminated"}
 */
function stoneState(s, now) {
  if (!s.enabled) return "off";
  const flash = s.flash && now < s.flash.until ? s.flash.state : null;
  if (flash === "terminated" || (s.halted && s.thinking)) return "terminated";
  if (s.paused || s.waiting) return "paused";
  if (s.acting) return "acting";
  if (s.thinking) return "thinking";
  return flash || "ready";
}

module.exports = { FILES, LABELS, FLASH_MS, stoneState };
