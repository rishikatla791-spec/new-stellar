"""The brand kit (2026-11-28): Stellar builds projects in Rishi's identity, with many soft families.

Rishi: his own projects always wear his identity; other people are asked once; a brand the user names wins.
"Not always soft violet, we have a lot more other soft colors."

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

KIT = ROOT / "brand_kit"
NINE = ["#020921", "#080D23", "#0B1020", "#040515", "#01011A", "#02024A", "#04037A", "#26141D", "#0C0C0C"]
spec = importlib.util.spec_from_file_location("make_themes", KIT / "tools" / "make_themes.py")
MT = importlib.util.module_from_spec(spec)
spec.loader.exec_module(MT)


class KitTests(unittest.TestCase):
    def test_his_nine_colours_are_exact_in_the_kit(self):
        tokens = (KIT / "tokens.css").read_text(encoding="utf-8")
        for hex_ in NINE:
            self.assertIn(hex_, tokens)
        palette = (KIT / "palette.css").read_text(encoding="utf-8")
        for name, hex_ in zip(("night", "dusk", "ink", "abyss", "void", "indigo", "ultra", "plum", "carbon"), NINE):
            self.assertIn(f"--{name}-950: {hex_}", palette, "his colour is step 950 of its ramp")

    def test_every_soft_family_passes_contrast(self):
        ramps = MT.ramps()
        themes = (KIT / "themes.css").read_text(encoding="utf-8")
        for name in MT.FAMILIES:
            block = re.search(rf':root\[data-soft="{name}"\] \{{(.*?)\n\}}', themes, re.S)
            self.assertIsNotNone(block, f"{name} is in themes.css")
            step = lambda role: re.search(rf"--{role}: var\(--{name}-(\d+)\)", block.group(1)).group(1)
            r = ramps[name]
            self.assertGreaterEqual(MT.contrast(r[step("brand")], "#ffffff"), 4.5, f"{name} button label")
            self.assertGreaterEqual(MT.contrast(r[step("brand-text")], r["50"]), 7, f"{name} text on its ground")
            self.assertGreaterEqual(MT.contrast(r[step("line-loud")], "#ffffff"), 3, f"{name} input border")
            self.assertNotIn("--ln-", block.group(1).split("--g-key")[0], "the nine inks are never re-pointed")

    def test_the_themes_file_is_what_the_generator_makes(self):
        before = (KIT / "themes.css").read_text(encoding="utf-8")
        with tempfile.TemporaryDirectory() as tmp, patch.object(MT, "KIT", Path(tmp)):
            (Path(tmp) / "palette.css").write_text((KIT / "palette.css").read_text(encoding="utf-8"), encoding="utf-8")
            MT.main()
            self.assertEqual((Path(tmp) / "themes.css").read_text(encoding="utf-8"), before, "regenerate after edits")

    def test_fonts_load_from_the_project_itself(self):
        fonts = (KIT / "fonts.css").read_text(encoding="utf-8")
        for name in re.findall(r'url\("([^"]+)"\)', fonts):
            self.assertTrue((KIT / name).exists(), name)
        self.assertNotIn("googleapis", (KIT / "start.html").read_text(encoding="utf-8"))


class InstallTests(unittest.TestCase):
    def test_install_copies_the_kit_and_never_overwrites(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = Path(tmp)
            written, kept = A.install_brand_kit(project)
            self.assertIn("BRAND.md", written)
            self.assertIn("themes.css", written)
            self.assertIn("fonts/plus-jakarta-sans-var.woff2", written)
            self.assertFalse(any(w.startswith("tools/") for w in written), "the generator stays with Stellar")
            self.assertEqual(kept, [])
            (project / "brand" / "tokens.css").write_text("/* edited for this product */")
            written, kept = A.install_brand_kit(project)
            self.assertEqual(written, [])
            self.assertIn("tokens.css", kept)
            self.assertEqual((project / "brand" / "tokens.css").read_text(), "/* edited for this product */")

    def test_repo_control_brand_kit_puts_it_in_the_project(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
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
                with patch.object(A, "_project_touch"):
                    out = A.repo_control(action="brand_kit", status="Adding the identity", app_id="cafe")
            self.assertIn("Brand kit is in /app/brand/", out)
            self.assertTrue((root / "deploy" / "u1_p1" / "brand" / "BRAND.md").exists())


class BriefTests(unittest.TestCase):
    def test_the_owner_is_never_asked_and_everyone_else_is_asked_once(self):
        owner = A.brand_identity_prompt(True)
        other = A.brand_identity_prompt(False)
        self.assertIn("without asking", owner)
        self.assertIn("FIRST reply is one short question", other)
        self.assertIn("Never run brand_kit for them unless they chose", other)
        for text in (owner, other):
            self.assertIn("always win", text, "a brand the user names wins")
            self.assertIn("not only violet", text)
            self.assertIn("repo_control(action='brand_kit')", text)

    def test_the_rule_comes_with_the_project_tool_only(self):
        self.assertIn("DESIGN IDENTITY", A.stellar_identity_prompt(A.turn_tool_names("develop"), owner=True))
        self.assertNotIn("DESIGN IDENTITY", A.stellar_identity_prompt({"web_search"}, owner=True))

    def test_the_skill_is_known(self):
        self.assertIn("Design in the identity", [s["name"] for s in A.load_skills()])


if __name__ == "__main__":
    unittest.main()
