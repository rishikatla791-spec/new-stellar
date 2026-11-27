# Rishi's brand identity

Created 2026-11-27 with Rishi and updated the same day. This is his own brand. In his words: "in future if i want to
create a frontend or landingpage or any design, i have to get these brand identity and get reference over it." Read
this file before any design for his own work, down to a single button.

Skill folder: `C:\Users\Rishi\.claude\skills\site-craft\` (below: `<skill>`). The identity files live in
`<skill>/assets/identity/rishi/`. `tokens.css` is the source of truth; if this guide and the code disagree, the code
wins and this guide gets fixed.

## 1. What it is and when to use it

**The idea:** a soft violet page (`#F6F6FF`), his own nine dark colours as the ink, a small 3D pearl as the mark, and
one warm glow. Quiet, soft, precise, and alive in its motion.

- **His own brand work: always.** His portfolio, his landing pages, his own products and anything signed with his
  name start from this identity. Do not offer other worlds unless he asks.
- **Stellar's app uses this identity** (2026-11-27). Shown both, he picked this over Stellar's crimson night world
  ("my idenity"). The rules below hold there too: `#F6F6FF` page, dark only as small cards (code, the nav pill).
- **Client or project work with its own brand** (CMRCET, a client's logo colours): the project keeps its
  colours and type. His hand shows in spacing, shape, motion and polish, using the timing, springs and transitions
  in this file. Use the older dusk/rk system and `palette.py` for that project's palette (`references/identity.md`).
- **A new product with no brand yet:** ask him. This is his personal brand, not a default for everyone.

### The rules he set (2026-11-27), which never bend

1. **Light pages use `#F6F6FF`** (`--soft-50`, read through `--bg`), with alternate sections in `#EDECFF`
   (`--soft-100`, `--bg-2`). **Dark pages are on-brand too:** his nine darks can be page and section backgrounds.
   The one place that must stay light is the identity showcase page, because there a dark background drowned the
   other colours: "i said in this session just not to use that dark blue as the [showcase] main bg color cuz that
   color dominates the other color like i cant even recognize other color palettes" (2026-11-27). On any dark page,
   every other colour must stay easy to recognise.
2. **His nine colours are exact.** "dont try to change those colors". `#020921 #080D23 #0B1020 #040515 #01011A
   #02024A #04037A #26141D #0C0C0C`. Same hex, every time. On a light page they are the ink (text, the dark
   button, links, small cards); on a dark page they are the grounds.
3. **Each of his colours has its own palette, and his colour is marked.** "those are exact colors but i want it
   respective palette colors also and mark where is our color". Each one is step 950 of its own 11-step ramp
   (section 4).
4. **No star or spark shapes anywhere.** "remove the star like structure where ever it is". The mark is a small 3D
   pearl. `#FF7A45` stays as a warm accent colour only (dots, glows), never a star shape.
5. **Use the word "lavender" sparingly.** It is allowed, just not repeated everywhere: "the word lavender is used
   mostly that the reason i say dont use frequently cuz our aim is to create a high leevvel brand identity". The
   identity is Rishi's brand identity; the soft colours are the `--soft-*` scale.

## 2. Where everything is

He asked "where the file is". Serve `<skill>/assets` (`python -m http.server 5240`) and open the pages below over
http, for example `http://127.0.0.1:5240/identity/rishi/index.html`. Icons and the library need http, not `file://`.

| What | Where |
|---|---|
| Tokens: his nine colours, the soft scale, text, lines, roles, type, motion | `assets/identity/rishi/tokens.css` |
| Full palettes: 11-step ramps for all nine colours and the accents | `assets/identity/rishi/palette.css` (CSS variables), `palette.js` (`window.RK_PALETTE`, for pages that draw swatches) |
| Palette generator | `scripts/brand_palette.py` |
| Components, reveals, page transitions, scroll scenes (prefix `ln-`) | `assets/identity/rishi/brand.css` |
| Motion by attribute, toast, curtain, loading words | `assets/identity/rishi/brand.js` |
| The 3D orb and the tiny CSS pearl | `assets/identity/rishi/orb.css`, `orb.js` |
| Thirteen extra effects (`data-fx`) and art plates | `assets/identity/rishi/motion-plus.css`, `motion-plus.js` |
| 68 icons, ids `i-<name>` | `assets/identity/rishi/icons.svg` |
| The live showcase | `assets/identity/rishi/index.html` |
| Orb demo: sizes, night variant, pearls, fallback | `assets/identity/rishi/orb-demo.html` |
| Motion gallery: all thirteen effects in full | `assets/identity/rishi/motion-gallery.html` |
| Bridge that dresses the whole library in this identity | `assets/identity/rishi/library-bridge.css` |
| The full component library and its index | `C:\Users\Rishi\.claude\skills\site-craft\assets\library\`, index `library/index.html` |
| Terminal, code blocks, file tree | `library/data/dev.html` (`code.css`, `code.js`) |
| AI chat thread | `library/data/chat.html` |
| Tables, KPIs, charts | `library/data/demo.html` |
| Kanban, calendar, feed | `library/data/board.html` |
| Empty states | `library/data/states.html` |
| Forms, navigation, overlays, sections, motion, page templates | `library/forms/`, `navigation/`, `overlays/`, `sections/`, `motion/`, `pages/` |

## 3. Start a page

Copy the files you need from `assets/identity/rishi/` into the project, side by side, then:

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="light">
  <meta name="theme-color" content="#F6F6FF">
  <style>html{background:#F6F6FF;color:#2A2C42;color-scheme:light}</style>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400..700&family=Plus+Jakarta+Sans:wght@400..700&family=Geist+Mono:wght@400..600&display=swap">
  <link rel="stylesheet" href="tokens.css">
  <link rel="stylesheet" href="palette.css">        <!-- optional: the full ramps -->
  <!-- optional: library-bridge.css here, then library CSS -->
  <link rel="stylesheet" href="brand.css">
  <link rel="stylesheet" href="orb.css">            <!-- the pearl mark and the 3D orb -->
  <link rel="stylesheet" href="motion-plus.css">    <!-- optional: data-fx effects -->
  <script src="brand.js" defer></script>
  <script src="orb.js" defer></script>
  <script src="motion-plus.js" defer></script>      <!-- optional, always after brand.js -->
</head>
<body class="ln-grain">
  <div class="ln-bloom" aria-hidden="true"></div>
  <a class="ln-skip" href="#main">Skip to content</a>
  <header class="ln-nav">
    <a class="ln-brand" href="/"><span class="ln-mark ln-orb-css" aria-hidden="true"></span>Rishi</a>
    …
  </header>
  <main id="main">…</main>
</body>
</html>
```

Why each line matters:
- The inline `html` background paints `#F6F6FF` before any CSS loads, so there is never a white or dark flash.
- `theme-color` tints the phone's browser bar `#F6F6FF`.
- `color-scheme: light` stops the browser painting dark form controls and scrollbars. There is no dark page mode.
  Dark only ever appears as a small card.
- `brand.js` adds the `ln-motion` class to `<html>`. Without JS (or with reduced motion) every piece shows its
  finished state.
- Load `brand.js` before `motion-plus.js`: `brand.js` creates `window.LN` and `motion-plus.js` adds to it.
- `ln-grain` on `<body>` adds a fixed 5% grain so big soft fields never look flat.
- `orb.css` defines `--g-pearl`, which the brand mark and the eyebrow dot use. Without it they fall back to the
  flatter `--g-orb` gradient.

Layout helpers: `.ln-wrap` (max 1200px, 20px gutters), `.ln-section` (section padding `clamp(88px, 13svh, 168px)`),
`.ln-section.is-soft` (the `#EDECFF` alternate ground), `.ln-sr` (screen-reader only).

## 4. Colour

Two kinds of colour live here. Keep them apart.
1. **His colours** (`--ln-*`): written as hex, exactly. Never re-expressed as `oklch()`, never `color-mix()`ed into a
   fill, never "improved". If a design needs another shade, take it from that colour's ramp or derive a new token.
2. **Derived colours**: the soft scale, lines, text steps and the lighter ramp steps. Computed in OKLCH (hue 288 for
   the soft scale, 280 for text), checked with WCAG 2 and APCA, then frozen as hex.

### His nine colours (exact, never change)

| Token | Hex | Ramp | Job in this identity |
|---|---|---|---|
| `--ln-night` | `#020921` | `--night-*` | main ink: headings, primary text, the dark button, the nav pill, toasts |
| `--ln-dusk` | `#080D23` | `--dusk-*` | ink on white cards, dark chips |
| `--ln-ink` | `#0B1020` | `--ink-*` | code blocks, terminal, dark tooltips |
| `--ln-abyss` | `#040515` | `--abyss-*` | the night card (a small dark panel, never a page ground) |
| `--ln-void` | `#01011A` | `--void-*` | deepest shadow tint, wells inside a night card |
| `--ln-indigo` | `#02024A` | `--indigo-*` | deep end of gradients, the pressed dark button |
| `--ln-ultra` | `#04037A` | `--ultra-*` | links on hover, the key-word gradient, the dark button's hover |
| `--ln-plum` | `#26141D` | `--plum-*` | the one warm panel: a quote or testimonial card |
| `--ln-carbon` | `#0C0C0C` | `--carbon-*` | frames behind photos and video only |

### Full palettes (`palette.css`)

Each of his nine colours is **step 950** of its own 11-step ramp: `--night-50` … `--night-950`, and the same for
`--dusk-*`, `--ink-*`, `--abyss-*`, `--void-*`, `--indigo-*`, `--ultra-*`, `--plum-*` and `--carbon-*`. Step 950 is
his exact hex, written verbatim. Steps 50 to 900 are new colours in the same hue, so every dark colour has its own
family (for example `--night-500` is `#7394d7`, `--plum-300` is `#ddc2ce`). Steps are 50, 100, 200 … 900, 950.

The accent ramps pin the accent at the step nearest its own lightness:

| Ramp | Pinned step | Hex |
|---|---|---|
| `--spark-*` | `--spark-400` | `#FF7A45` |
| `--ice-*` | `--ice-300` | `#A8CFF7` |
| `--rose-*` | `--rose-300` | `#F7A8D8` |

The soft scale (below) is the tenth ramp. Its tokens live in `tokens.css`, and `palette.js` carries it too, with
`#F6F6FF` (step 50) marked as the page background.

**Regenerate** after changing a colour in the script: `python scripts/brand_palette.py` (run from `<skill>`). It
writes `palette.css` and `palette.js` into `assets/identity/rishi/`, asserts that every pinned step is the exact hex,
and prints each ramp. Free and local. Never edit `palette.css` or `palette.js` by hand.

**On the showcase** (`index.html`, section 01) every ramp is a row of chips. A chip shows only the colour and its code
("just code of color"). His exact colour is the ringed chip with a dot before its code, and `#F6F6FF` is marked in
the soft row. Click a chip to copy its code. Hovering or focusing a chip pops a big preview of the colour out of it
("it should pop on the screen its clear color in a smooth transition"): the preview springs up from the chip on
`--spring-pop`, glides between chips as the pointer moves, and sinks back on leave. That code is inline in
`index.html` (`.chip`, `.chip-pop`), not in `brand.css`.

### The soft colours: the main colour

| Token | Hex | Job |
|---|---|---|
| `--soft-50` | `#F6F6FF` | **the page background** (html, body, theme-color, `--bg`) |
| `--soft-100` | `#EDECFF` | alternate sections, wells (`--bg-2`) |
| `--soft-200` | `#DFDDFE` | hero field, chips, footer |
| `--soft-300` | `#CECAFD` | glow, illustration, selected fills, icons on dark chips |
| `--soft-400` | `#BAB4FB` | the soft colour itself: orbs, big shapes, the button on a night card (`--soft`) |
| `--soft-500` | `#A79DF8` | glow core, illustration |
| `--soft-600` | `#8F7FED` | input borders (3.3:1 on white), icons |
| `--soft-700` | `#7359DB` | **the main button**, white label (5.02:1) |
| `--soft-800` | `#5639B1` | soft-colour text and links (7.5:1 on the ground), button hover, focus ring |
| `--soft-900` | `#361F77` | button press, the shadow tint |
| `--soft-950` | `#1B0E41` | deepest soft |

### Text on the ground (measured on `#F6F6FF`)

| Token | Hex | Use | Contrast |
|---|---|---|---|
| `--text-1` | `#020921` | headings, primary labels | 18.4:1 |
| `--text-2` | `#2A2C42` | body copy | 12.7:1 |
| `--text-3` | `#434560` | secondary, meta | 8.7:1 |
| `--text-4` | `#585B7A` | captions, placeholders | 6.1:1 |
| `--soft-800` | `#5639B1` | soft-colour text and links | 7.5:1 |
| `--ln-ultra` | `#04037A` | links, key words | 15.0:1 |

Components read role tokens, not raw ones: `--ink` (text-1), `--ink-body` (text-2), `--ink-soft` (text-3),
`--ink-faint` (text-4), `--brand-text` (soft-800).

### Surfaces and lines

| Token | Hex | Job |
|---|---|---|
| `--bg` | `#F6F6FF` | page |
| `--bg-2` | `#EDECFF` | alternate sections |
| `--surface-2`, `--well` | `#F6F6FF` | raised rows, wells inside white cards |
| `--surface` | `#FFFFFF` | cards, fields, the search bar |
| `--line` | `#D5D3F7` | hairlines, dividers, card edges |
| `--line-strong` | `#B4AFEE` | chip and control outlines |
| `--line-loud` | `#8F7FED` | input borders (needs 3:1 against white) |

### Accents and states

| Token | Hex | Rule |
|---|---|---|
| `--spark` | `#FF7A45` | the warm accent: small dots and glows only. Never text (2.4:1 on `#F6F6FF`), never a star shape. |
| `--spark-text` | `#B23A00` | when the warm colour must be read as text (5.6:1) |
| `--ice` | `#A8CFF7` | a cool glint in illustration only |
| `--rose` | `#F7A8D8` | illustration only |
| `--ok` / `--ok-soft` | `#006D54` / `#D8F7EB` | state: done |
| `--warn` / `--warn-soft` | `#8B4800` / `#FFEAD9` | state: careful |
| `--bad` / `--bad-soft` | `#A91240` / `#FFE8EA` | state: error |

States mean state only. Never use them for decoration.

### Card palettes he liked

**The night card** (`.ln-card.ln-night`):

| Part | Hex |
|---|---|
| ground | `#040515` |
| well | `#01011A` |
| raised dark steps | `#0E0F1E`, `#1A1A31`, `#3B3C48` |
| text | `#F2F3FC` (headings), `#D7D9EC` (body), `#B9BCD1` (secondary) |
| button | `#BAB4FB` with a `#020921` label |

**The plum card** (`.ln-card.ln-night.is-plum`):

| Part | Hex |
|---|---|
| ground | `#26141D` |
| glow | `#442223` |
| quote text | `#FBF1EC` |
| citation | `#D9C3C9` |
| ember dot | `#FF7A45`, a small dot with a soft glow of the same colour |

The three raised dark steps, `#442223`, `#FBF1EC` and `#D9C3C9` are not tokens yet: they appear only in the
showcase. Write them as hex. `.ln-night` itself sets the text and button values above, and lines `#252D42`,
`#2F374D`, `#3E475E`.

### Light, glass and shade

- `--glow` (`143 127 237`, soft-600) and `--shade` (`54 31 119`, soft-900) are triplets for `rgb(var(--glow) / a)`.
  Every shadow is soft-tinted, never grey or black: `--lift-1`, `--lift-2`, `--lift-3`.
- `--glass` is white at 66% with `--glass-line` and a bright `--hairline-top`.
- Signature gradients (always name the space, `in oklab`): `--g-field` (hero field), `--g-horizon` (glow on the hero
  floor), `--g-key` (`#7359DB` to `#04037A`, for one key word), `--g-orb` (the flat 2.5D sphere), and from `orb.css`
  `--g-pearl` and `--g-pearl-night` (the tiny pearl).

### The night card rule

A night card is a **small** dark panel inside the `#F6F6FF` page: a code block, one feature card, a quote. It is never
a page or section background. Put `.ln-night` on the card itself and every piece inside flips: light text, a
`#BAB4FB` button with a night label, dark glass.

```html
<article class="ln-card ln-night">…</article>                 <!-- #040515 -->
<article class="ln-card ln-night is-plum">…quote…</article>   <!-- #26141D, one per page -->
```

### Do and don't

| Do | Don't |
|---|---|
| `#F6F6FF` light pages with `#EDECFF` sections, or a dark page built on his darks | A dark background on the identity showcase page, or a dark page where the other colours can't be told apart |
| Write his nine as exact hex, or use their ramp tokens | Round them into `oklch()`, mix them, or "improve" them |
| `#020921` for headings and the dark button | Pure black `#000` text |
| `#7359DB` main button with a white label | `#BAB4FB` or `#A79DF8` fills behind white text (they fail) |
| `#5639B1` for soft-colour text and links | `#8F7FED` or lighter as text |
| `#FF7A45` as a small dot or glow | Warm text on the page, a large warm fill, or any star shape |
| Soft-tinted shadows (`--lift-*`) | Grey or black shadows |
| One night card or plum card where contrast helps | Stacks of dark cards that turn the page dark |
| `#0C0C0C` only as a frame behind photos or video | Carbon as a panel or text colour |

## 5. Type, shape and space

**Type** (all OFL, from Google Fonts):

| Role | Class | Setting |
|---|---|---|
| Hero | `.ln-display` | Bricolage Grotesque 600, `clamp(48px, 8.4vw, 124px)`, line-height .92, −0.045em |
| H1 | `.ln-h1` | 600, `clamp(40px, 5.6vw, 80px)`, lh .96, −0.04em |
| H2 | `.ln-h2` | 600, `clamp(32px, 4vw, 56px)`, lh 1.02, −0.035em |
| H3 | `.ln-h3` | 600, `clamp(22px, 2.2vw, 28px)`, lh 1.15, −0.02em |
| Lede | `.ln-lede` | Plus Jakarta Sans 400, `clamp(17px, 1.4vw, 20px)`, lh 1.55, max 56ch, text-3 |
| Body | `body` | Plus Jakarta Sans 400, 16px, lh 1.62, `#2A2C42` |
| Label | `.ln-eyebrow` | Geist Mono 500, 12px, caps, +0.08em, soft-800, with an 8px pearl dot before it |
| Key word | `.ln-key` | one word per headline in the `--g-key` gradient |
| Numbers | `.ln-num`, `.ln-mono` | tabular figures; mono at 13px |

Sentence case everywhere. Caps only on tiny mono labels. Keep lines under 70 characters.

**Shape:** `--r-sm` 10px, `--r-md` 14px (fields), `--r-lg` 20px (cards), `--r-xl` 28px (panels), `--r-pill` for
buttons, chips, the search bar and the nav. Nested radius is the outer radius minus the padding.

**Space:** 4px grid. Sections `--space-section` = `clamp(88px, 13svh, 168px)`. Content width `--wrap` =
`min(100% - 40px, 1200px)`. One idea and one primary action per view.

**Focus:** `--ring` (2px ground gap, then 2px soft-800). Every interactive piece shows it on keyboard focus.

## 6. The pearl and the 3D orb

"make that orb looks like some 3d". The brand has one shape: a glossy sphere lit from the top left. It comes in two
forms, both in `orb.css` and `orb.js`.

### The pearl: the brand mark and the eyebrow dot

```html
<a class="ln-brand" href="/"><span class="ln-mark ln-orb-css" aria-hidden="true"></span>Rishi</a>
<span class="ln-orb-css"></span>            <!-- 18px soft pearl -->
<span class="ln-orb-css is-night"></span>   <!-- the dark pearl -->
```

`.ln-orb-css` is pure CSS (`--g-pearl`): a crisp highlight, bounce light and a body lit from the top left. Default
18px; set `width` for other sizes (the demo shows 8, 12, 18 and 28px). The eyebrow marker (`.ln-eyebrow::before`) is
an 8px pearl dot, and the curtain shows the pearl mark while the page changes. This replaces the old spark mark.

### The 3D orb: heroes and big moments

```html
<div class="ln-orb3d" data-orb></div>                  <!-- soft (default) -->
<div class="ln-orb3d" data-orb="night"></div>          <!-- his darks, rim lit by the soft colours -->
<div class="ln-orb3d" data-orb data-orb-still></div>   <!-- one static frame -->
<div class="no-webgl"><div class="ln-orb3d" data-orb></div></div>   <!-- CSS sphere only -->
```

- **Size** comes from the element's width (aspect 1, default 160px). The shadow and glow spill about 20% outside the
  box, never into layout.
- **What it draws:** one WebGL fragment shader per orb: an analytic sphere with a wrapped key light, a crisp
  specular, a fresnel rim in the soft colours, a faint ice-and-rose sheen near the rim, occlusion at the bottom, a
  contact shadow, and a slow 3D noise flow turning inside. The highlight and inner flow lean toward the cursor
  (fine pointers only).
- **Night variant:** core `#04037A` and `#02024A`, deep `#01011A`, rim `#BAB4FB`.
- **Fallback:** before JS, without WebGL, on a lost context, or inside `.no-webgl`, the element draws a CSS sphere
  from layered gradients (`::before` is the contact shadow, `::after` the sphere). `orb.js` adds `.is-gl` once its
  first WebGL frame is on screen and the CSS sphere cross-fades away; `.is-fallback` marks an orb that stays CSS.
- **Script API:** `window.LnOrb.mount(el)`, `LnOrb.unmount(el)` and `LnOrb.scan(root)`. It scans `[data-orb]` on load
  by itself; call `LnOrb.scan(container)` after adding orbs later, and `unmount` before removing one.
- **Reduced motion** (or `data-orb-still`): one still frame, no loop.

**Performance:**
- Each orb runs its own `requestAnimationFrame` loop only while it is on screen (80px margin) and the tab is visible.
  Still orbs draw once.
- The canvas is capped at 2x device pixel ratio and asks for a low-power context with no antialias, depth or stencil
  buffer. Premultiplied alpha, so there is no dark fringe on the light page.
- Each orb is its own WebGL context, and browsers cap live contexts. Keep it to a handful per page: one large and two
  small in a hero, and the odd one in a card.
- A lost GPU context shows the CSS sphere until it is restored; `unmount` releases the context.

The flat CSS sphere `.ln-orb` (from `brand.css`, `--g-orb`) still exists for tiny decorative use inside art plates and
mock windows, where a live shader would be wasteful.

## 7. Icons

68 original icons on a 24px grid: 1.6px round strokes, no fill, colour from `currentColor`. The `i-spark` and
`i-sparkles` icons were deleted on 2026-11-27 (no star or spark shapes).

```html
<svg class="ln-i" aria-hidden="true"><use href="icons.svg#i-search"/></svg>
```

Sizes: `.ln-i` 20px, `.ln-i.is-sm` 16px, `.ln-i.is-lg` 24px. Icon-only buttons need an `aria-label`. The sprite is
an external file, so the page must be served over http, from the same origin.

| Group | Names |
|---|---|
| Making | wand, bolt, rocket, palette, cube, layers, cursor |
| Actions | search, plus, minus, check, close, copy, edit, trash, download, upload, share, send, refresh, filter, more, link, external, logout |
| Navigation | menu, home, arrow-right, arrow-left, arrow-up-right, chevron-down, chevron-right, grid, list, command |
| People and messages | user, users, mail, chat, bell, heart, star, bookmark, phone |
| Objects and media | image, file, folder, play, pause, code, terminal, chart, calendar, clock, globe, pin, cart, card |
| Status and settings | info, alert, help, lock, unlock, eye, eye-off, settings, sun, moon |

`i-star` is still in the sprite (a five-point outline for ratings). Under his rule, do not use it on his own pages:
use `i-heart` or `i-bookmark` for favourites.

## 8. Components

Every piece reads role tokens, so it is right on the `#F6F6FF` page and inside a night card with no extra rules.
Every piece works without JS; `brand.js` adds the motion.

### Buttons

```html
<a class="ln-btn" href="/start">Start building <svg class="ln-i is-sm" aria-hidden="true"><use href="icons.svg#i-arrow-right"/></svg></a>
<button class="ln-btn is-night">Book a call</button>
<button class="ln-btn is-ghost">See how</button>
<button class="ln-btn is-quiet">Learn more</button>
<button class="ln-btn is-spark"><svg class="ln-i is-sm" aria-hidden="true"><use href="icons.svg#i-rocket"/></svg>Go live</button>
<button class="ln-btn is-icon is-sm" aria-label="Add"><svg class="ln-i" aria-hidden="true"><use href="icons.svg#i-plus"/></svg></button>
```

| Variant | Look |
|---|---|
| (none) | `#7359DB`, white label; hover `#5639B1`; press `#361F77` |
| `.is-night` | `#020921`; hover `#04037A`; press `#02024A` |
| `.is-ghost` | half-white with a `#B4AFEE` outline; white on hover |
| `.is-quiet` | text only in `#5639B1`, a soft wash on hover |
| `.is-spark` | warm `#FF7A45` fill, night label. Rare: one per page at most, never with a star icon |
| `.is-icon` | square; pair with a size |
| `.is-sm` / `.is-lg` | 40px / 56px tall (default 48px; `.is-sm` becomes 44px on touch) |
| `.is-shine` | the shine crosses once on load as well as on hover |

All buttons press to scale .97 in 120ms, nudge a trailing icon 3px on hover, show a ripple at the pointer and a soft
shine band on hover. Busy state: set `aria-busy="true"` and append a spinner; the label hides and the spinner shows.

```html
<button class="ln-btn" aria-busy="true">Save <span class="ln-spin" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span></button>
```

### Search bar

```html
<label class="ln-search">
  <svg class="ln-i" aria-hidden="true"><use href="icons.svg#i-search"/></svg>
  <input type="search" placeholder="Search anything" aria-label="Search anything">
  <kbd>Ctrl K</kbd>
</label>
```

A white pill with a `#B4AFEE` outline. On focus it gains a `#7359DB` edge, a soft ring and glow, and the icon gives a
small spring "peek".

### Field

```html
<div class="ln-field">
  <label for="email">Email</label>
  <input class="ln-input" id="email" type="email" placeholder="you@example.com">
</div>
<div class="ln-field">
  <label for="name">Project name</label>
  <input class="ln-input" id="name" aria-invalid="true" aria-describedby="name-h">
  <span class="ln-hint is-bad" id="name-h">Use letters, numbers and dashes.</span>
</div>
```

16px text (no zoom on phones), 48px tall, `#8F7FED` border, `#7359DB` edge and soft ring on focus, `--bad` border
when invalid.

### Switch, chips, badges

```html
<label class="ln-switch"><input type="checkbox" checked><i></i>Smooth motion</label>

<span class="ln-chip is-on"><svg class="ln-i is-sm" aria-hidden="true"><use href="icons.svg#i-check"/></svg>Landing</span>
<span class="ln-chip">Dashboard</span>

<span class="ln-badge"><span class="ln-dot is-live"></span>Building</span>
<span class="ln-badge is-ok"><span class="ln-dot"></span>Live</span>
<span class="ln-badge is-spark">New</span>
```

The switch thumb slides on the pop spring. A selected chip turns `#020921` with a `#CECAFD` icon. `.ln-badge.is-spark`
uses `--spark-text` on a light warm wash. `.ln-dot.is-live` breathes every 2.4s.

### Nav with the sliding pill

```html
<header class="ln-nav">
  <a class="ln-brand" href="/"><span class="ln-mark ln-orb-css" aria-hidden="true"></span>Rishi</a>
  <nav class="ln-pills" aria-label="Main">
    <a href="#work">Work</a><a href="#about">About</a><a href="#contact">Contact</a>
  </nav>
  <div class="ln-nav-end"><a class="ln-btn is-night is-sm" href="#contact">Say hello</a></div>
</header>
```

A `#020921` pill slides under the hovered or focused link on the pop spring, and that link turns white. The nav turns
frosted `#F6F6FF` after 120px, hides when scrolling down past 400px and returns on scroll up. Below 860px the pills
hide: add a mobile menu from the library (`assets/library/navigation/`).

### Cards

```html
<article class="ln-card"><h3>Title</h3><p>Text.</p></article>              <!-- white, --lift-2 -->
<article class="ln-card is-glass">…</article>                               <!-- white glass at 66% -->
<article class="ln-card ln-spot">…</article>                                <!-- spotlight -->
<article class="ln-card ln-beam">…</article>                                <!-- beam border -->
```

- **Glass:** white at 66%, 20px blur, bright top edge, soft-tinted shadow. Use where something floats over the field.
- **Spotlight** (`.ln-spot`): soft light follows the cursor inside the card and along its edge.
- **Beam** (`.ln-beam`): a slow soft comet travels the border every 6s. One per view at most.

### 2.5D tilt card

```html
<div class="ln-tilt-host">
  <article class="ln-card ln-tilt" data-tilt="7">
    <div class="ln-glare" aria-hidden="true"></div>
    <div style="--z:30px;position:relative">…title…</div>
    <div class="ln-orb3d" data-orb style="--z:90px;width:120px" aria-hidden="true"></div>
    <div style="--z:60px">…product UI…</div>
  </article>
</div>
```

`data-tilt` is the maximum angle in degrees (default 7). Children with `--z` sit at that depth, so they part as the
card tilts. The glare follows the light. The motion is spring-damped and stops when settled. Fine pointers only.

### Floating things

`.ln-float` drifts an element up and back. Tune with `--fdur` (default 7s), `--fy` (default −16px), `--frot`
(a small turn) and `--fdelay` (negative, to desync). Use for orbs and colour chips. Paused off screen.

```html
<div class="ln-orb3d ln-float" data-orb style="width:160px;--fdur:9s;--fy:-22px" aria-hidden="true"></div>
```

### Notification stack

```html
<div class="ln-notes" role="group" aria-label="Sample notifications">
  <div class="ln-note"><span class="ln-note-ic"><svg class="ln-i is-sm" aria-hidden="true"><use href="icons.svg#i-rocket"/></svg></span><span><b>Your page is live.</b>Sample notification</span></div>
  <div class="ln-note">…</div>
  <div class="ln-note">…</div>
</div>
```

White glass notes stacked three deep. Every 4.2s a new one drops in on top and the oldest falls away, on the pop
spring. Needs at least two notes; four reads best. Label sample content as sample.

### Spinner and loading words

```html
<span class="ln-verb" data-verbs>
  <span class="ln-spin" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>
  <span class="ln-verb-word">Gathering the light…</span>
</span>
```

Eight dots stepping round, and a word from the brand's list that changes every 2.2s with a soft blur. Never write
"Loading…". The lists are in section 11.

### Toast

```js
LN.say('Your page is live.');
```

A `#020921` pill rises from the bottom on the pop spring with a `#CECAFD` check, and leaves after 2.2s. It has
`role="status"`. `data-copy` uses it to confirm.

## 9. Motion

Transitions matter most in this identity. They were learned from his friend's 8x sites
(`references/case-studies/night-cobalt-8x-social.md`) and refined: springs sampled into CSS `linear()`, a three-speed
hero exit, a floating notification stack, a curtain page change, view transitions, a sliding nav pill, ripple and
shine on buttons, 2.5D tilt and parallax depth, floating orbs and chips. Animate only `transform`, `opacity`,
`clip-path` and `filter`.

### Tokens

| Token | Value | Use |
|---|---|---|
| `--ease-out` | `cubic-bezier(.16, 1, .3, 1)` | arrivals, reveals, panels |
| `--ease-ui` | `cubic-bezier(.22, 1, .36, 1)` | hover, focus, colour |
| `--ease-quick` | `cubic-bezier(.2, .7, .2, 1)` | press, ripple, shine |
| `--ease-inout` | `cubic-bezier(.65, 0, .35, 1)` | loops, curtain |
| `--ease-scrub` | `cubic-bezier(.45, 0, .2, 1)` | scroll-linked motion |
| `--spring-calm` + `--spring-calm-ms` | spring(180, 26) as `linear()`, 622ms | headline words, cards landing. No overshoot. |
| `--spring-pop` + `--spring-pop-ms` | spring(300, 30) as `linear()`, 503ms | pill, switch, toast, notifications, the colour pop. Tiny overshoot to 1.004. |
| `--t-press` / `--t-ui` / `--t-panel` / `--t-reveal` | 120 / 220 / 360 / 860ms | press, hover, panels, reveals |

Use a spring like this: `transition: translate var(--spring-pop-ms) var(--spring-pop);`

### Attribute API (from `brand.js`)

| Hook | What it does |
|---|---|
| `data-ln="rise"` (or `blur`, `fade`, `scale`, `clip`) | reveals the element when it enters view. Rise is 28px over 860ms. Delay with `style="--d:250ms"`. |
| `data-ln-stagger` (on a parent) | numbers the children so their reveals follow 80ms apart (`--i`) |
| `data-ln-split` | splits a headline into words that rise from a mask on the calm spring, 70ms apart. Keeps a screen-reader copy. |
| `data-tilt="7"` | 2.5D tilt card (see section 8) |
| `data-depth-scene="26"` + `data-depth="0.4"` | pointer parallax: the scene sets the shift in px, each layer moves by its depth (negative moves the other way) |
| `data-magnetic=".25"` | the element leans toward the cursor by that share |
| `data-count="1240"` | counts up over 1.3s when 60% visible; decimals are kept (`4.9`) |
| `data-copy="#020921"` | click copies the value; a toast confirms, or explains if the browser blocks it |
| `data-curtain` | on a link: plays the curtain, then navigates |
| `data-verbs` | on a `.ln-verb`: rotates the loading words |
| `.ln-notes` | the notification stack cycles every 4.2s while visible |
| `.ln-nav` | hide on scroll down, return on scroll up, solid after 120px |
| `.ln-pills` | the sliding pill |
| `.ln-spot` | spotlight follows the cursor |
| `.ln-btn` | ripple at the pointer on press |
| `data-hold` | marks an element for the off-screen freeze (every `section` gets it automatically) |

From script: `LN.say(text)` shows a toast, `LN.curtain(fn)` plays the curtain and runs `fn` under it, and `LN.VERBS`
and `LN.DONE` hold the words. A failsafe reveals anything still hidden in view after 2.6s.

### Scroll-driven classes (CSS only, no JS per frame)

These run only where `animation-timeline` is supported, at 900px and wider, with motion allowed. Elsewhere the page
is simply static.

| Class | Effect |
|---|---|
| `.ln-exit-plate` | the hero field falls 40svh and fades to .3 over the first screen of scroll |
| `.ln-exit-mid` | the hero centrepiece falls 18svh |
| (no class) | everything else scrolls at normal speed: the third speed |
| `.ln-land` | product UI tilts flat (from 18° and 80px down) as it enters view. Works on touch too. |

The hero pattern:

```html
<section class="hero" data-depth-scene="30">
  <div class="hero-plate ln-exit-plate" data-depth="-0.25" aria-hidden="true">
    <div class="ln-field-bg"></div><div class="ln-horizon"></div>
  </div>
  <div class="ln-exit-mid" data-depth="0.12">…eyebrow, display headline, lede, buttons…</div>
  …3D orbs, chips and the note stack at higher depths…
</section>
```

### Off-screen freeze

`brand.js` sets `data-held` on every `section` (and every `[data-hold]`) while it is more than 120px off screen, and
`brand.css` pauses all CSS animations inside it. Scroll-driven pieces are exempt and keep running, because a paused
scroll timeline would freeze them mid-way: `.ln-exit-plate`, `.ln-exit-mid`, `.ln-land`, and in `motion-plus.css` the
ink words, stack cards, iris window, pinned gallery track and bar, story rail and scroll-scrubbed shine.

### Page transitions

1. **Curtain** (`data-curtain` or `LN.curtain()`): a soft sheet (`#BAB4FB` to `#7359DB`) with a bright top edge wipes
   up in .62s, the pearl mark holds a beat, the page changes, and the sheet lifts away in .7s.
2. **View transitions:** `brand.css` turns on cross-document view transitions for every same-origin page that links
   it, as a typed transition: `@view-transition { navigation: auto; types: ln-page; }`. The slide is keyed on
   `:active-view-transition-type(ln-page)`: the old page drifts left and fades in .32s, the new one arrives from the
   right in .56s. Because it is typed, same-page transitions (the card morph in motion plus) never slide.
3. **Soft bloom** (`.ln-bloom` as the first child of `<body>`): on load, soft light opens from the floor of the page
   over 1.15s, then the headline words rise (give the headline `--d:250ms`).

### Reduced motion

`brand.js` does not add `ln-motion`, so reveals, floats, the spinner and loops never start. No tilt, parallax,
magnetic or ripple listeners are attached. The stack shows its first note, the verb shows one word, counts show the
final number, the curtain navigates at once, and the 3D orb draws one still frame. `brand.css` also cuts every
animation and transition to near zero, hides the bloom, turns off view transitions, and forces every reveal to its
finished state.

### Timing table

| Moment | Duration | Easing | Use |
|---|---|---|---|
| Press | 120ms | `--ease-quick` | scale .97 on every button |
| Hover, focus | 220ms | `--ease-ui` | colour, glow, icon nudge 3px |
| Pill, switch, toast, notification, colour pop | 503ms | `--spring-pop` | things that pop in with a tiny overshoot |
| Headline words, cards landing | 622ms | `--spring-calm` | no overshoot, long settle |
| Panels, dialogs | 360ms | `--ease-out` | open from where they were called |
| Reveals | 860ms | `--ease-out` | rise 28px, 80ms stagger |
| Ripple / shine | 620ms / 1.1s | `--ease-quick` | press and hover on buttons |
| Curtain | .62s cover, .7s lift | `--ease-inout` | page change |
| Page slide | .32s out, .56s in | ease-in / `--ease-quick` | cross-document view transition |
| Bloom | 1.15s | `--ease-out` | page load |
| Notification cycle | every 4.2s | `--spring-pop` | the stack |
| Loading word | every 2.2s | `--ease-out` | spinner verbs |
| Scroll scenes | scroll | linear | hero exit at three speeds, product landing |
| Floating things | 6 to 9s | `--ease-inout` | −16px and a small turn, paused off screen |

## 10. Motion plus

Thirteen curated effects in `motion-plus.css` and `motion-plus.js`, each one attribute: `data-fx="name"`. Several can
share an element (`data-fx="shine scramble"`). Load `motion-plus.css` after `tokens.css`, `palette.css` and
`brand.css`, and `motion-plus.js` after `brand.js`. Scroll-driven ones use `animation-timeline` where supported and a
timed or static fallback elsewhere. Without JS, or with reduced motion, each shows its finished state. See them all
in `motion-gallery.html`; markup for each is in the comment above it in `motion-plus.css`.

| Effect | Attribute | When to use it |
|---|---|---|
| Scramble | `data-fx="scramble"` | labels, eyebrows and status lines that decode into place. `data-fx-hover` replays on hover; `data-fx-speed="32"` ms per letter. |
| Slot roll | `data-fx="roll"` + `data-words="a\|b\|c"` | the one changing word in a hero line. Rests on the first word after `data-fx-loops` rounds (default 3); `data-fx-every="2600"`. |
| Shine | `data-fx="shine"` | one band of light across the single key heading on a page. `data-fx-loop` (every 7s), `data-fx-hover`, `data-fx-scroll` (scrubbed). |
| Odometer | `data-fx="odometer"` | prices that change with a toggle, stats, live counters. `LN.odometer(el, "19,200")`, or buttons with `data-fx-set="#id=19"` inside a `[data-fx-group]`. |
| Ink | `data-fx="ink"` | a manifesto or one big promise that inks in word by word as you scroll |
| Marquee | `data-fx="marquee"` (wraps a `ul`) | an endless row of clients or services with soft edges that speeds up with scroll; has a pause button. `data-fx-dir="rev"`, `data-fx-velocity="off"`, `--marquee-s`, `--marquee-gap`. |
| Iris | `data-fx="iris"` + child `[data-fx-media]` | a product shot whose window opens as it scrolls in. `--iris-x`, `--iris-y`. |
| Stack | `data-fx="stack"` | process steps as cards that pin and pile up. `--stack-top`, `--stack-step`. |
| Pinned gallery | `data-fx="hscroll"` | a row of work that moves sideways while you scroll down; native swipe on phones. Needs `.ln-hs-stage`, `.ln-hs-track`, `.ln-hs-bar`. |
| Sticky story | `data-fx="story"` on `.ln-story` | a picture that holds and changes while steps scroll past and a rail fills |
| Morph | `data-fx="morph"` | a grid of `.ln-morph-card` buttons that grow into a detail dialog (View Transitions); text from `data-fx-detail` |
| Peek | `data-fx="peek"` | a list of `.ln-peek-row` links where hovering floats the row's picture at the cursor (`data-fx-peek="is-dusk"`); thumbnails on touch |
| Split | `data-fx="split"` on `.ln-split` | two offers sharing one stage: pointing widens one, a click opens it; stacked cards on phones |

Art plates for visuals without photos, also in `motion-plus.css`: `<div class="ln-plate is-dawn">` with `is-dawn`,
`is-dusk`, `is-mist`, `is-ember`, `is-ice`, `is-rose`, or `is-night` (small cards only). Mock product windows:
`.ln-mock` with `.ln-mock-bar`, `.ln-mock-body` and `.ln-mock-line`.

## 11. Words

Fewer words, clearer meaning. Confident, plain, warm. No em dashes in copy written for him. No invented claims.
Sample data is labelled as sample.

| Do | Don't |
|---|---|
| Your project is live. | Execution successful. |
| It plans, builds and ships. You review. | All-in-one powerful AI ecosystem. |
| We're setting up your workspace. | Initializing system resources. |
| Build something you're proud of. | Revolutionize your workflow. |

**Loading words** (`LN.VERBS` in `brand.js`, shown with a trailing ellipsis). Use these, never "Loading…":
Gathering the light, Steeping the colours, Tuning the dusk, Charting the seven sages, Folding moonlight, Warming the
glow, Brushing the horizon, Lining up the pixels, Softening the edges, Sketching in violet, Catching the glow, Waking
the colours, Threading the details, Stirring the gradient, Pressing petals, Easing the curves, Weaving the light,
Settling the springs, Tilting the planes, Buffing the glass, Lighting the lamps, Arranging the quiet, Inking the
outlines, Nudging by a pixel, Hand-setting the type, Dimming the noise, Breathing in the calm, Polishing the night,
Counting the sages, Drawing the curtain.

**Finishing lines** (`LN.DONE`): Done, and glowing. · Ready when you are. · Your page is live. · All set. Take a look.

New words should keep the same world: light, calm, soft colours, the seven sages of his name, craft by hand. No stars.

## 12. Imagery

People photos belong in the frontend designs, not on the identity showcase page ("why that girl here???";
"people photo is for when we start a frontend design there is no use in brand identity"). The showcase's pictures are
the 3D orb, the field, the horizon glow, art plates, mock windows and floating colour chips. He also wants a stored
photo collection for future designs ("collecting some photos and storing in our brandidenity is very useful for
future"): it lives in `assets/identity/rishi/photos/` with its own index page.

When a project needs images, make them in **ChatGPT in the browser pane with his own login**. No paid image APIs
without his explicit OK (his Gemini key is live on this PC). Ask for soft window light, a plain soft `#F6F6FF`
background for an easy cut-out, and `#BAB4FB` as the one accent colour in the frame. The showcase has a copy button
with the full prompt (section 09). Frame photos and video with `#0C0C0C` only when they need a dark frame. See
`references/graphics.md` for the pane workflow.

## 13. Using the full library

The full library lives in `C:\Users\Rishi\.claude\skills\site-craft\assets\library\` (see section 2 for the map).
`library-bridge.css` dresses all of it in this identity without editing a single library file. Library pages link the
older dusk token set (`../identity/rk-tokens.css`); replace that one link with these two, after `world.css` /
`components.css` and before the library CSS:

```html
<link rel="stylesheet" href="…/identity/rishi/tokens.css">
<link rel="stylesheet" href="…/identity/rishi/library-bridge.css">
<link rel="stylesheet" href="…library css…">
```

What it does:
- Maps every custom property the library and the kit read (grounds, surfaces, ink, lines, brand, focus, the four
  states with `on-`, `-soft` and `-text`, the kit aliases `--ground`, `--accent`, `--shade`, `--glow`, lifts, ring,
  radii, control heights, timing, easing and fonts) onto `tokens.css`. His nine colours are only referenced through
  `--ln-*`.
- Currently forces the library's dark theme (`data-theme="dark"`, and the no-attribute dark-scheme case) to the same
  light values. This came from a misunderstanding: dark pages are on-brand (rule 1). A real dark mode built on his
  darks is planned, but the identity files change only when Rishi says so.
- Loads the three fonts from Google Fonts and wins over pages that redeclare `--font-*`.

The bridge's light ground is `#F6F6FF` (`--bg`, `--ground`) with `#EDECFF` for `--bg-2`.

## 14. Pre-ship checklist

Run `references/quality.md` too. Then check these:

- [ ] Light pages: ground `#F6F6FF`, sections `#EDECFF`, hero field `#DFDDFE`. Dark pages: built on his darks,
      with every other colour still easy to recognise. The identity showcase page itself stays light.
- [ ] The `<head>` has `color-scheme` light, `theme-color` `#F6F6FF` and the inline `html` background `#F6F6FF`.
      No flash on load.
- [ ] His nine colours appear as exact hex, only in their jobs. Search the CSS for any `oklch()` or `color-mix()` that
      touches them. Lighter shades come from their ramps in `palette.css`.
- [ ] Night cards are small panels. At most one plum card per page.
- [ ] Main buttons are `#7359DB` with white labels; soft-colour text is `#5639B1` or darker; no warm text on the page.
- [ ] Shadows are `--lift-*` or soft-tinted. No grey or black shadows.
- [ ] No star or spark shapes anywhere: not in icons, marks, eyebrows, bullets or illustrations. `#FF7A45` appears
      only as small dots or glows.
- [ ] The brand mark is the pearl (`.ln-mark.ln-orb-css`) and `orb.css` is linked.
- [ ] 3D orbs: a handful per page at most, and the page still looks right with `.no-webgl`.
- [ ] The word "lavender" is used sparingly, not on every label.
- [ ] Headlines use Bricolage Grotesque, tight; one key word at most in `.ln-key`.
- [ ] Icons come from `icons.svg` and render over http. Icon-only buttons have labels.
- [ ] No "Loading…": every wait uses the loading words.
- [ ] Transitions: springs on pills, toasts and notes; reveals stagger; the hero exits at three speeds on desktop; the
      page change uses the curtain or the typed view transition.
- [ ] Reduced motion: every scene shows its finished state, nothing hidden, nothing moving.
- [ ] Phone (320 to 430px): no sideways scroll, a working mobile menu (the pills hide below 860px), 16px inputs, 44px
      targets, floating hero extras hidden where they crowd.
- [ ] Keyboard: the focus ring shows on every control; the nav does not hide while it holds focus.
- [ ] People photos come from the photo collection or are made for the design; none on the identity showcase page. Sample data is labelled.
- [ ] Copy has no em dashes and no invented claims.
