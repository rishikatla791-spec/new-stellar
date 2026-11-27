# The brand kit: Rishi's identity, for a project Stellar builds

Stellar puts this folder at `/app/brand/` when a project wears the identity (`repo_control` action
`brand_kit`). It is a snapshot of [rishikatla791-spec/brandidentity](https://github.com/rishikatla791-spec/brandidentity)
plus the fonts, served from the project itself (nothing loads from another site). The full rules, with markup for
every component, are in `docs/identity-rishi.md`; this page is what you need to build.

## 1. The rules that never bend

- **His nine dark colours are exact**, every time, never re-mixed: `#020921 #080D23 #0B1020 #040515 #01011A
  #02024A #04037A #26141D #0C0C0C` (`--ln-night`, `--ln-dusk`, `--ln-ink`, `--ln-abyss`, `--ln-void`,
  `--ln-indigo`, `--ln-ultra`, `--ln-plum`, `--ln-carbon`). On a light page they are the ink; on a dark page or
  section they are the ground.
- **Soft colours lead.** The page sits on a soft ground (`--bg`), with `--bg-2` for alternate sections.
- **No star or spark shapes anywhere.** The mark is the small 3D pearl (`.ln-mark.ln-orb-css`). `#FF7A45`
  (`--spark`) is a warm accent for dots and glows only.
- **Type:** Bricolage Grotesque for display, Plus Jakarta Sans for text, Geist Mono for labels and numbers.
- **Words:** loaders use the brand's own words (`Gathering the light…`, `brand.js` `LN.VERBS`), never just
  "Loading…". Use the word "lavender" sparingly in copy.
- **Motion:** only transform, opacity, clip-path and filter; everything has a finished state for reduced motion.

## 2. Choose the soft colour for this product

Not every product is violet. The identity has a soft family for every colour, each contrast-checked
(`themes.css`, made by `tools/make_themes.py`). Pick the one that fits the product and put it on `<html>`:

| `data-soft=` | Reads as | Good for |
|---|---|---|
| *(none)* | soft violet, the default | Rishi's own pages, AI and creative tools |
| `ice` | sky blue | health, travel, weather, calm utilities |
| `rose` | pink | beauty, fashion, gifts, community |
| `spark` | peach | food, cafés, warm local businesses, kids |
| `plum` | mauve | wellness, books, events, hospitality |
| `abyss` | lilac | education, journals, portfolios |
| `dusk` | periwinkle | productivity, SaaS dashboards |
| `indigo` | iris | developer tools, analytics |
| `ultra` | cobalt | finance, fintech, trust and security |
| `night` | denim | news, enterprise, documentation |
| `void` | cornflower | startups, launches, tech products |
| `ink` | slate | professional services, legal, B2B |
| `carbon` | stone | photography, architecture, minimal stores |

One soft family leads a page. Other families appear only as small accents (a chip, an illustration, a
category colour) by their ramp tokens, for example `--rose-200` or `--ice-300` (all in `palette.css`).

**Dark where it is needed:** a code block, a feature card, a quote or a whole dark section uses the night card:
`class="ln-night"` (it re-points every role token, so components inside it just work). `class="ln-night is-plum"`
is the one warm dark panel. A full dark page is on-brand too: build it on his nine darks, keep the soft colours
readable on it.

## 3. Start a page

`start.html` in this folder is a working page. The essentials, in this order:

```html
<html lang="en" data-soft="ice">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#f1f8fe">           <!-- the family's step 50 -->
  <link rel="stylesheet" href="brand/fonts.css">
  <link rel="stylesheet" href="brand/tokens.css">
  <link rel="stylesheet" href="brand/palette.css">
  <link rel="stylesheet" href="brand/themes.css">
  <link rel="stylesheet" href="brand/brand.css">
  <link rel="stylesheet" href="brand/orb.css">
  <script src="brand/brand.js" defer></script>
  <script src="brand/orb.js" defer></script>
</head>
<body class="ln-grain">
```

Serve `/app/brand/` with the app's static files (Flask: copy or link it into `static/brand/`; a plain site: keep it
beside `index.html`). Optional: `motion-plus.css` + `motion-plus.js` (after `brand.js`) for 13 extra effects.

## 4. The pieces (prefix `ln-`, markup in `docs/identity-rishi.md`)

- Layout: `.ln-wrap`, `.ln-section`, `.ln-section.is-soft`, `.ln-skip`, `.ln-sr`
- Type: `.ln-display`, `.ln-h1`, `.ln-h2`, `.ln-h3`, `.ln-lede`, `.ln-eyebrow`, `.ln-mono`, `.ln-key` (gradient word)
- Controls: `.ln-btn` (`is-night`, `is-ghost`, `is-quiet`, `is-spark`, `is-sm`, `is-lg`, `is-icon`), `.ln-field`, `.ln-input`, `.ln-search`, `.ln-switch`, `.ln-chip`, `.ln-badge`
- Navigation: `.ln-nav` (hides on scroll down), `.ln-pills` (sliding pill), `.ln-brand` with `.ln-mark.ln-orb-css`
- Surfaces: `.ln-card`, `.ln-night`, `.ln-tilt` (`data-tilt`), `.ln-spot`, `.ln-notes`, `.ln-term` (terminal)
- Atmosphere: `.ln-grain`, `.ln-bloom`, `.ln-field-bg`, `.ln-horizon`, `.ln-orb` (the live 3D orb, `orb.js`)
- Motion by attribute: `data-ln="rise|blur|fade|scale|clip"`, `data-ln-stagger`, `data-ln-split`, `data-count`,
  `data-magnetic`, `data-copy`, `data-verbs` inside `.ln-verb`, `data-curtain`
- Icons: `<svg class="ln-i"><use href="brand/icons.svg#i-search"/></svg>` (68 icons, ids `i-<name>`)
- Roles to read in your own CSS: `--bg --bg-2 --surface --ink --ink-body --ink-soft --brand --brand-hover
  --brand-text --line --focus --lift-1..3 --r-sm..xl --ease-out --spring-calm`

## 5. Before you call it done

- Text and buttons pass contrast on their ground (the theme's tokens already do; check anything custom).
- Loading, empty, error, success, focus and disabled states are designed, in the brand's words.
- Works at phone width, with keyboard, and with reduced motion (finished states, nothing moving).
- No star shapes; his nine colours untouched; one soft family leads.
