"""Projects in Rishi's identity (2026-11-28): Stellar fetches his brandidentity repo into a project and picks
what the project needs. His projects always wear it; others are asked first; a brand the user names wins.
"Not always soft violet, we have a lot more other soft colors."

The tests use a stand-in for the repo (no network); tests/fixtures/brand_palette.css is its palette.css.

Run: python -m unittest tests.test_brand_kit
"""
import importlib.util
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import app as A  # noqa: E402

PALETTE = (ROOT / "tests" / "fixtures" / "brand_palette.css").read_text(encoding="utf-8")
NINE = {"night": "#020921", "dusk": "#080D23", "ink": "#0B1020", "abyss": "#040515", "void": "#01011A",
        "indigo": "#02024A", "ultra": "#04037A", "plum": "#26141D", "carbon": "#0C0C0C"}
spec = importlib.util.spec_from_file_location("make_themes", ROOT / "brand_kit" / "tools" / "make_themes.py")
MT = importlib.util.module_from_spec(spec)
spec.loader.exec_module(MT)


def fake_repo(dest: Path) -> str:
    """Stands in for `git clone` of the identity repo."""
    for rel, text in {"README.md": "# Rishi · brand identity", "tokens.css": ":root{--ln-night:#020921}",
                      "palette.css": PALETTE, "brand.css": ".ln-btn{}", "index.html": "<!doctype html>",
                      "docs/identity-rishi.md": "# rules", "tools/brand_palette.py": "print(1)",
                      ".git/config": "[core]", ".gitignore": "x"}.items():
        (dest / rel).parent.mkdir(parents=True, exist_ok=True)
        (dest / rel).write_text(text, encoding="utf-8")
    return "abc1234"


class ThemeTests(unittest.TestCase):
    def test_his_colour_is_step_950_of_its_own_ramp(self):
        ramps = MT.ramps(PALETTE)
        for name, hex_ in NINE.items():
            self.assertEqual(ramps[name]["950"], hex_.lower())

    def test_every_soft_family_passes_contrast(self):
        css, report = MT.themes_css(PALETTE)
        ramps = MT.ramps(PALETTE)
        self.assertTrue(all(": ok" in line for line in report), report)
        for name in MT.FAMILIES:
            block = re.search(rf':root\[data-soft="{name}"\] \{{(.*?)\n\}}', css, re.S).group(1)
            step = lambda role: re.search(rf"--{role}: var\(--{name}-(\d+)\)", block).group(1)
            r = ramps[name]
            self.assertGreaterEqual(MT.contrast(r[step("brand")], "#ffffff"), 4.5, f"{name} button label")
            self.assertGreaterEqual(MT.contrast(r[step("brand-text")], r["50"]), 7, f"{name} text on its ground")
            self.assertGreaterEqual(MT.contrast(r[step("line-loud")], "#ffffff"), 3, f"{name} input border")
            self.assertNotIn("--ln-", block.split("--g-key")[0], "the nine inks are never re-pointed")

    def test_a_family_that_cannot_pass_is_left_out(self):
        washed = re.sub(r"--rose-(\d+): #[0-9a-fA-F]{6}", lambda m: f"--rose-{m.group(1)}: #f0e0e8", PALETTE)
        css, report = MT.themes_css(washed)
        self.assertNotIn(':root[data-soft="rose"] {', css)
        self.assertTrue(any(line.startswith("rose: left out") for line in report))

    def test_fonts_are_files_in_the_kit(self):
        fonts = (ROOT / "brand_kit" / "fonts.css").read_text(encoding="utf-8")
        for name in re.findall(r'url\("([^"]+)"\)', fonts):
            self.assertTrue((ROOT / "brand_kit" / name).exists(), name)


class InstallTests(unittest.TestCase):
    def test_the_repo_arrives_with_fonts_and_themes_and_nothing_extra(self):
        with tempfile.TemporaryDirectory() as tmp:
            written, kept, commit, readme = A.install_brand_kit(Path(tmp), fetch=fake_repo)
            self.assertIn("brand identity", readme)
            self.assertEqual(commit, "abc1234")
            for rel in ("README.md", "docs/identity-rishi.md", "palette.css", "fonts.css",
                        "fonts/plus-jakarta-sans-var.woff2", "themes.css"):
                self.assertIn(rel, written)
            self.assertFalse([w for w in written if w.startswith(("tools/", ".git"))], "scripts and git stay out")
            themes = (Path(tmp) / "brand" / "themes.css").read_text(encoding="utf-8")
            self.assertIn(':root[data-soft="spark"]', themes, "made from the fetched palette")

    def test_the_projects_own_edits_are_never_overwritten(self):
        with tempfile.TemporaryDirectory() as tmp:
            A.install_brand_kit(Path(tmp), fetch=fake_repo)
            (Path(tmp) / "brand" / "tokens.css").write_text("/* edited for this product */")
            written, kept, _, _ = A.install_brand_kit(Path(tmp), fetch=fake_repo)
            self.assertEqual(written, [])
            self.assertIn("tokens.css", kept)
            self.assertEqual((Path(tmp) / "brand" / "tokens.css").read_text(), "/* edited for this product */")

    def run_tool(self, fetch):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        app = A.create_app({"TESTING": True, "BACKGROUND_THREADS": False, "SECRET_KEY": "kit-test",
                            "CSRF_TOKENS": False, "DATABASE": str(root / "db"), "OUTPUTS_DIR": str(root / "o"),
                            "DEPLOYMENTS_DIR": str(root / "deploy"), "SANDBOX_DIR": str(root / "s")})
        with app.app_context():
            A.init_db()
            db = A.get_db()
            db.execute("INSERT INTO users(id,username,password_hash,is_approved) VALUES(1,'u@example.org','',1)")
            db.execute("INSERT INTO repo_history(user_id, project_name, process_id, subdomain, status)"
                       " VALUES(1, 'cafe', 'p1', 'cafe', 'running')")
            db.commit()
            A.g.lab_user_id, A.g.lab_chat_id = 1, 1
            (root / "deploy" / "u1_p1").mkdir(parents=True)        # the project's /app, made on deploy
            with patch.object(A, "_project_touch"), patch.object(A, "fetch_brand_repo", side_effect=fetch):
                out = A.repo_control(action="brand_kit", status="Adding the identity", app_id="cafe")
        return out, root / "deploy" / "u1_p1" / "brand"

    def test_repo_control_brand_kit_fetches_into_the_project(self):
        out, brand = self.run_tool(fake_repo)
        self.assertIn("brandidentity @ abc1234", out)
        self.assertIn("brand/docs/identity-rishi.md", out)
        self.assertIn("copy ONLY the files your pages link", out)
        self.assertIn("The repo's README:", out)
        self.assertTrue((brand / "README.md").exists())

    def test_no_network_is_a_clear_failure(self):
        def offline(dest):
            raise RuntimeError("could not fetch the brand identity repo: network is unreachable")
        out, brand = self.run_tool(offline)
        self.assertIsInstance(out, A.ToolFailure)
        self.assertIn("could not fetch", str(out))
        self.assertFalse(brand.exists())


class BriefTests(unittest.TestCase):
    def test_the_owner_is_never_asked_and_everyone_else_is_asked_first(self):
        owner, other = A.brand_identity_prompt(True), A.brand_identity_prompt(False)
        self.assertIn("without asking", owner)
        self.assertIn("FIRST reply is one short question", other)
        self.assertIn("Never run brand_kit for them unless they chose", other)
        for text in (owner, other):
            self.assertIn("always win", text, "a brand the user names wins")
            self.assertIn("not only violet", text)
            self.assertIn("brandidentity repository", text)

    def test_the_rule_comes_with_the_project_tool_only(self):
        self.assertIn("DESIGN IDENTITY", A.stellar_identity_prompt(A.turn_tool_names("develop"), owner=True))
        self.assertNotIn("DESIGN IDENTITY", A.stellar_identity_prompt({"web_search"}, owner=True))

    def test_the_skill_teaches_the_repo(self):
        skill = next(s for s in A.load_skills() if s["name"] == "Design in the identity")
        for must in ("docs/identity-rishi.md", "Take only what fits", "#020921", "data-soft", "never i-star"):
            self.assertIn(must, skill["body"])


if __name__ == "__main__":
    unittest.main()
