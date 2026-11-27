---
name: Design in the identity
when: building or restyling any website, web app, landing page, dashboard or interface
---
Source: Rishi's brandidentity repository. repo_control(action='brand_kit') fetches its latest into the project's
brand/ folder, with the font files and themes.css added. The repo's README.md and docs/identity-rishi.md (the
rulebook, with markup for every piece) are the authority; read the sections you need before you design.

1. Whose look. A brand, colours, fonts or a site the user names for this project always win. Otherwise Rishi's
   own projects wear his identity. Anyone else is asked first, before any tool: Stellar's identity, or their own
   brand? Remember the answer; never put the kit in their project unless they chose it.
2. Fetch and read. Deploy the project, run brand_kit, then read brand/README.md and the rulebook sections this
   project needs: 4 colour, 5 type and space, 6 pearl and orb, 7 icons, 8 components, 9 motion, 10 motion plus,
   11 words, 14 the pre-ship checklist (always).
3. Take only what fits the project. tokens.css always, and fonts.css instead of Google Fonts. palette.css and
   themes.css when a soft family leads. brand.css + brand.js for components and motion. orb.css for the pearl mark
   (.ln-mark.ln-orb-css); orb.js only for a 3D orb in a hero (a handful per page at most). motion-plus.css + .js
   only for an effect the page really uses (scramble, roll, shine, odometer, ink, marquee, iris, stack, hscroll,
   story, morph, peek, split). icons.svg for icons (never i-star). library-bridge.css only with the site-craft
   library. index.html and the demo pages are references to learn from, never part of the site.
4. Soft colour for this product, not violet by habit: <html data-soft="..."> with ice (sky) for health or travel,
   spark (peach) for food and cafés, rose (pink) for beauty and gifts, plum (mauve) for wellness and events, abyss
   (lilac) for learning, ultra (cobalt) for money and trust, carbon (stone) for photography, dusk or indigo for
   tools; no attribute = the soft violet default. theme-color and the inline html background = that family's 50.
   Other families appear only as small accents through their ramp tokens (--rose-200, --ice-300).
5. Dark where it helps: a code block, one feature card, a quote (.ln-card.ln-night; .is-plum at most once per page),
   or a dark page or section built on his darks with the other colours still easy to tell apart.
6. Never bend: his nine colours exact (#020921 #080D23 #0B1020 #040515 #01011A #02024A #04037A #26141D
   #0C0C0C), never oklch() or color-mix() on them; no star or spark shapes anywhere; #FF7A45 only as small dots or
   glows; soft-tinted shadows (--lift-*), never grey; main button white label on the brand fill.
7. Type and words: Bricolage Grotesque headings (.ln-display, .ln-h1..h3, one .ln-key word per headline), Plus
   Jakarta Sans text, Geist Mono labels (.ln-eyebrow, .ln-mono). Sentence case, plain warm copy, no em dashes, no
   invented claims, sample data labelled. Waits use the loading words (LN.VERBS), never "Loading…".
8. Motion: springs from tokens (--spring-pop for pills, toasts, notes; --spring-calm for headlines and cards),
   reveals with data-ln="rise" and data-ln-stagger, data-ln-split for one headline; only transform, opacity,
   clip-path and filter move; reduced motion shows every finished state.
9. Write the choice in the project's DESIGN.md (family, why, where the darks go, which files are used), then build,
   run the rulebook's checklist, and test on desktop and phone (no sideways scroll, 44px targets, focus rings).
