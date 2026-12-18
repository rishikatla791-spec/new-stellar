/* Every model gets one unique word (Rishi, 2026-11-28): the menu, the tag under
   a reply and Settings all show this name, never the raw API id. The id stays
   one hover away (title), so it is never hidden from someone who wants it.

   The names are Stellar's own (cosmic, one word each), chosen so the word hints
   at the model: fast lite models are quick things (Comet, Meteor, Flare), the
   Flash line climbs (Halo, Nova, Orbit, Quasar, Pulsar, Zenith), the open Gemma
   models are Nebula, Cosmos and Vega, and the image models are Prism, Lumen
   and Iris. A model with no name here gets one from the spare list, picked by
   its id, so it is stable across reloads. Loaded before main.js and look.js. */
(function () {
  "use strict";

  const NAMES = {
    "gemini-3.5-flash-lite": "Comet",
    "gemini-3.1-flash-lite": "Meteor",
    "gemini-flash-lite-latest": "Flare",
    "gemini-2.5-flash": "Aurora",
    "gemini-3-flash": "Halo",
    "gemini-3-flash-preview": "Nova",
    "gemini-3.5-flash": "Orbit",
    "gemini-3.6-flash": "Quasar",
    "gemini-3.7-flash": "Pulsar",
    "gemini-3.8-flash": "Zenith",
    "gemma-4-31b-it": "Nebula",
    "gemma-4-31b": "Cosmos",
    "gemma-4-26b-a4b-it": "Vega",
    "gemini-3.1-flash-image": "Prism",
    "gemini-3-pro-image": "Lumen",
    "gemini-2.5-flash-image": "Iris",
    // The agentic backend's Gemini 4 Hydrogen models, by reasoning effort.
    "gemini-4-hydrogen-low": "Lyra",
    "gemini-4-hydrogen-medium": "Corona",
    "gemini-4-hydrogen-high": "Vesper",
    "gemini-4-hydrogen-xhigh": "Orion",
  };
  const SPARE = ["Atlas", "Eclipse", "Equinox", "Horizon", "Meridian", "Parallax", "Solstice", "Corona",
    "Polaris", "Sirius", "Lyra", "Orion", "Rigel", "Altair", "Vesper", "Umbra"];

  function clean(id) { return String(id || "").trim().replace(/^models\//, ""); }

  /* "gemini-3.6-flash" -> "Quasar"; an unknown id -> a stable spare word. */
  function modelName(id) {
    const key = clean(id);
    if (!key) return "";
    if (NAMES[key]) return NAMES[key];
    let h = 0;
    for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return SPARE[h % SPARE.length];
  }

  /* --- AGY (AntiGravity CLI) model family helpers ---------------------- */
  const AGY_EFFORTS = ["low", "medium", "high", "xhigh"];
  const EFFORT_LABELS = { low: "Low", medium: "Medium", high: "High", xhigh: "xHigh" };

  /* "gemini-4-hydrogen-high" → "gemini-4-hydrogen"; "gemini-helium" stays. */
  function agyFamily(id) {
    const s = clean(id);
    const tail = s.split("-").pop();
    return AGY_EFFORTS.includes(tail) ? s.slice(0, -(tail.length + 1)) : s;
  }

  /* "gemini-4-hydrogen-high" → "high"; "gemini-helium" → null. */
  function agyEffort(id) {
    const tail = clean(id).split("-").pop();
    return AGY_EFFORTS.includes(tail) ? tail : null;
  }

  /* Combine family + effort: "gemini-4-hydrogen" + "xhigh" → "gemini-4-hydrogen-xhigh". */
  function agyCompose(family, effort) { return family + "-" + effort; }

  /* A display name for a family, falling back to a cleaned-up id. */
  function agyFamilyName(family) {
    const f = clean(family);
    const words = f.split("-").filter(Boolean)
      .map((w) => (/^\d/.test(w) ? w : w[0].toUpperCase() + w.slice(1)));
    return words.join(" ") || f;
  }

  window.stellarModelName = modelName;
  window.stellarModelId = clean;
  window.stellarAgyFamily = agyFamily;
  window.stellarAgyEffort = agyEffort;
  window.stellarAgyCompose = agyCompose;
  window.stellarAgyFamilyName = agyFamilyName;
  window.stellarAgyEfforts = AGY_EFFORTS;
  window.stellarAgyEffortLabel = (e) => EFFORT_LABELS[e] || e;
})();
