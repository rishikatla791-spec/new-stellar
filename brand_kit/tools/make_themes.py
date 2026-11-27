"""themes.css: the identity led by any one of its soft families, every pairing contrast-checked.

Stellar runs this when it puts Rishi's brand identity into a project, on the palette.css it just fetched from
github.com/rishikatla791-spec/brandidentity, so the themes always match the repo as it is today.

    python brand_kit/tools/make_themes.py <palette.css> [<themes.css>]

Rishi (2026-11-28): "not always soft violet, we have a lot more other soft colors". The default stays the soft violet
scale (tokens.css). A project can lead with another family with data-soft="<family>" on <html>. His nine dark colours
stay the ink and never change; only the soft ground, the brand colour and its glow move.

For each family the roles are picked from its 11-step ramp by contrast, not by step number:
  button fill   the lightest of steps 700-900 with a white label at 4.5:1 or more (WCAG AA)
  brand text    the lightest of steps 800-950 at 7:1 or more on the family's page ground (WCAG AAA)
  input border  the lightest of steps 500-800 at 3:1 or more against white (WCAG 1.4.11)
A family that cannot meet all three is left out, and the report says so.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

FAMILIES = {   # data-soft name: what it reads as
    "ice": "sky blue", "rose": "pink", "spark": "peach", "plum": "mauve", "abyss": "lilac", "dusk": "periwinkle",
    "indigo": "iris", "ultra": "cobalt", "night": "denim", "void": "cornflower", "ink": "slate", "carbon": "stone",
}
STEPS = ("50", "100", "200", "300", "400", "500", "600", "700", "800", "900", "950")


def luminance(hex_: str) -> float:
    rgb = [int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def contrast(a: str, b: str) -> float:
    la, lb = sorted((luminance(a), luminance(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def triplet(hex_: str) -> str:
    return " ".join(str(int(hex_[i:i + 2], 16)) for i in (1, 3, 5))


def ramps(palette_css: str) -> dict[str, dict[str, str]]:
    found: dict[str, dict[str, str]] = {}
    for name, step, value in re.findall(r"--([a-z]+)-(\d+):\s*(#[0-9A-Fa-f]{6})", palette_css):
        found.setdefault(name, {})[step] = value.lower()
    return found


def pick(r: dict[str, str]) -> dict[str, str] | None:
    """The steps for button, text and border, or None when the family cannot pass all three."""
    def first(steps, ok):
        return next((s for s in steps if s in r and ok(r[s])), None)
    if not all(s in r for s in STEPS):
        return None
    chosen = {"fill": first(("700", "800", "900"), lambda c: contrast(c, "#ffffff") >= 4.5),
              "text": first(("800", "900", "950"), lambda c: contrast(c, r["50"]) >= 7),
              "border": first(("500", "600", "700", "800"), lambda c: contrast(c, "#ffffff") >= 3)}
    return chosen if all(chosen.values()) else None


def theme(name: str, r: dict[str, str], p: dict[str, str]) -> str:
    fill, text, border = p["fill"], p["text"], p["border"]
    up, press = STEPS[min(STEPS.index(fill) + 1, 10)], STEPS[min(STEPS.index(fill) + 2, 10)]
    v = lambda s: f"var(--{name}-{s})"
    soft = " ".join(f"--soft-{s}: {v(s)};" for s in STEPS)
    return f"""/* {FAMILIES.get(name, name)}: button {r[fill]} on white {contrast(r[fill], '#ffffff'):.1f}:1, text {r[text]} on {r['50']} {contrast(r[text], r['50']):.1f}:1, border {r[border]} {contrast(r[border], '#ffffff'):.1f}:1 */
:root[data-soft="{name}"] {{
  {soft}
  --soft-700: {v(fill)}; --soft-800: {v(text)}; --soft-600: {v(border)};
  --brand: {v(fill)}; --brand-hover: {v(up)}; --brand-press: {v(press)}; --brand-text: {v(text)}; --focus: {v(text)};
  --brand-soft: rgb({triplet(r[fill])} / .1);
  --line: {v('200')}; --line-strong: {v('300')}; --line-loud: {v(border)};
  --glow: {triplet(r['500'])}; --shade: {triplet(r['900'])};
  --glass-line: rgb({triplet(r[fill])} / .16);
  --g-field: radial-gradient(ellipse 80% 70% at 50% 0% in oklab, #FFFFFF, transparent 70%),
             radial-gradient(ellipse 60% 55% at 12% 78% in oklab, rgb({triplet(r['400'])} / .75), transparent 70%),
             radial-gradient(ellipse 55% 60% at 90% 62% in oklab, rgb({triplet(r['300'])} / .9), transparent 70%);
  --g-horizon: radial-gradient(ellipse 70% 46% at 50% 100% in oklab, rgb({triplet(r['500'])} / .7), rgb({triplet(r['300'])} / .5) 42%, transparent 72%);
  --g-key: linear-gradient(100deg in oklab, {v(fill)} 10%, var(--ln-ultra) 95%);
  --g-orb: radial-gradient(circle at 34% 28% in oklab, #FFFFFF, {v('300')} 26%, {v('600')} 62%, {v('800')});
}}
"""


def themes_css(palette_css: str) -> tuple[str, list[str]]:
    """(themes.css text, one report line per family) from the text of palette.css."""
    r = ramps(palette_css)
    blocks, report = [], []
    for name in FAMILIES:
        chosen = pick(r[name]) if name in r else None
        if chosen is None:
            report.append(f"{name}: left out (missing from the palette, or no step passes contrast)")
            continue
        blocks.append(theme(name, r[name], chosen))
        report.append(f"{name}: ok (button {chosen['fill']}, text {chosen['text']}, border {chosen['border']})")
    head = ("/* Soft families: lead a page with any soft colour of the identity. Made by Stellar from this project's\n"
            " * palette.css (brand_kit/tools/make_themes.py); do not edit by hand. Load after tokens.css and\n"
            " * palette.css, then set it on <html>:   <html lang=\"en\" data-soft=\"ice\">\n"
            " * No attribute = the default soft violet. The nine dark inks (--ln-*) never change. */\n")
    return head + "\n".join(blocks), report


def main() -> None:
    source = Path(sys.argv[1])
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else source.with_name("themes.css")
    css, report = themes_css(source.read_text(encoding="utf-8"))
    out.write_text(css, encoding="utf-8", newline="\n")
    print("\n".join(report))


if __name__ == "__main__":
    main()
