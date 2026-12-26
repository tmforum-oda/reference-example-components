"""Golden tests of the BDD support layer (T11).

- TMF620, dual running: make_bdd_config.py drafts the config of #87's suite (the two
  values it can't know are listed for review), and instantiate_bdd.py with the reviewed
  config (tests/tmf620/bdd.config.json) writes a support layer that passes #87's 22
  support unit tests (tests/tmf620/test, with #87's testData) and the generic ones.
- TMF632, v5 only: the drafted config, instantiated, passes the generic tests
  (needs TMF632_V5, the TMF632 v5 OAS; skipped without it).

    cd skills/generate-dual-version-bdd-tests && python -m unittest discover -s tests -p "test_*.py"

Needs node 18+ and npm. The TMF620 specs come from TMF620_V4 / TMF620_V5 or git, as in
implement-dual-version-api's tests.
"""
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
SKILL = HERE.parent
IMPL = SKILL.parent / "implement-dual-version-api"
sys.path.insert(0, str(SKILL / "scripts"))
sys.path.insert(0, str(IMPL / "scripts"))
sys.path.insert(0, str(IMPL / "tests"))
from make_bdd_config import make_config  # noqa: E402
from instantiate_bdd import instantiate, NotReviewed  # noqa: E402
from make_v5 import make  # noqa: E402
from test_compat_core import source, run as run_node  # noqa: E402,F401
from test_v5_service import NPM, node_tests  # noqa: E402

NODE = shutil.which("node") and shutil.which("npm")


def component(tmp: Path, v4: Path | None, v5: Path, api=None):
    """A component source folder with the compat config (dual) and the v5 service."""
    comp = tmp / "source" / "C"
    compat = None
    if v4:
        compat = comp / "shared" / "tmf620-compat"
        compat.mkdir(parents=True)
        shutil.copy2(IMPL / "tests" / "tmf620" / "compat.config.json", compat / "compat.config.json")
        (compat / "package.json").write_text(json.dumps({"name": "tmf620-compat"}), encoding="utf-8")
        cc = json.loads((compat / "compat.config.json").read_text(encoding="utf-8"))
        dest = (compat / cc["specs"]["v4"]).resolve()
        dest.parent.mkdir(parents=True)
        shutil.copy2(v4, dest)
        v5_name = Path(cc["specs"]["v5"]).name
        v5_copy = tmp / v5_name
        shutil.copy2(v5, v5_copy)
        v5 = v5_copy
        service = comp / "productCatalogV5Microservice" / "implementation"
    else:
        service = comp / "v5Microservice" / "implementation"
    make(v5, service, compat, api=api)
    return comp, service, compat


@unittest.skipUnless(NODE, "node and npm are needed")
class TMF620(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="bdd-support-"))
        (cls.tmp / "inputs").mkdir()
        v4, v5 = source("TMF620_V4", cls.tmp / "inputs"), source("TMF620_V5", cls.tmp / "inputs")
        if not (v4 and v5):
            raise unittest.SkipTest("TMF620 specs not found: set TMF620_V4 and TMF620_V5")
        cls.comp, service, compat = component(cls.tmp, v4, v5)
        cls.suite = cls.comp / "tests" / "bdd"
        cls.draft = make_config(service, cls.suite, compat, metrics_env="PRODCAT_METRICS_URL")
        cls.reviewed = json.loads((HERE / "tmf620" / "bdd.config.json").read_text(encoding="utf-8"))
        instantiate(HERE / "tmf620" / "bdd.config.json", cls.suite, "prodcat-v4-dockerfile", "prodcat-v5-dockerfile",
                    "openMetricsMicroservice-dockerfile", project="prodcat-tmf620", package="productcatalog-tmf620-bdd")
        shutil.copytree(HERE / "tmf620" / "test", cls.suite / "test", dirs_exist_ok=True)
        shutil.copytree(HERE / "tmf620" / "testData", cls.suite / "testData")
        cls.result = node_tests(cls.suite)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_draft_needs_only_the_two_reviewed_values(self):
        draft = json.loads(json.dumps(self.draft))
        review = draft.pop("review")
        self.assertEqual(len(review), 2, review)
        self.assertTrue(review[0].startswith("resources.productOfferingPrice.v5.defaults.priceType"), review)
        self.assertTrue(review[1].startswith("cleanupOrder"), review)
        draft["resources"]["productOfferingPrice"]["v5"]["defaults"]["priceType"] = "recurring"
        draft["cleanupOrder"] = self.reviewed["cleanupOrder"]
        self.assertEqual(draft, self.reviewed)

    def test_unreviewed_config_is_refused(self):
        p = self.tmp / "draft.json"
        p.write_text(json.dumps(self.draft), encoding="utf-8")
        with self.assertRaises(NotReviewed):
            instantiate(p, self.tmp / "other", "a", "b")

    def test_87_support_unit_tests_pass(self):
        code, passed, detail = self.result
        self.assertEqual(code, 0, detail)
        self.assertGreaterEqual(passed, 22 + 10, detail)

    def test_files_have_87_names_and_no_placeholders(self):
        for f in ("clients/Tmf620Client.js", "clients/Tmf620V4Client.js", "clients/Tmf620V5Client.js", "clients/schemas.js",
                  "support/config.js", "support/world.js", "support/telco.js", "support/metrics.js", "support/cleanup.js",
                  "features/step-definition/Hooks.js", "cucumber.js", "docker-compose.yaml", "scripts/run-local.js"):
            text = (self.suite / f).read_text(encoding="utf-8")
            self.assertNotIn("@@", text, f)
        compose = (self.suite / "docker-compose.yaml").read_text(encoding="utf-8")
        for s in ("name: prodcat-tmf620", "dockerfile: prodcat-v4-dockerfile", "dockerfile: openMetricsMicroservice-dockerfile",
                  '"18084:8080"', '"18085:8080"', '"14000:4000"', '"27087:27017"', "COMPONENT_NAME: r1-productcatalogmanagement"):
            self.assertIn(s, compose)


@unittest.skipUnless(NODE, "node and npm are needed")
class TMF632V5Only(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not os.environ.get("TMF632_V5"):
            raise unittest.SkipTest("set TMF632_V5 to the TMF632 v5 OAS")
        cls.tmp = Path(tempfile.mkdtemp(prefix="bdd-support-632-"))
        comp, service, _ = component(cls.tmp, None, Path(os.environ["TMF632_V5"]), api="TMF632")
        cls.suite = comp / "tests" / "bdd"
        cls.cfg = make_config(service, cls.suite)
        cls.cfg.pop("review", None)    # the placeholders are enough for the generic tests
        p = cls.tmp / "bdd.config.json"
        p.write_text(json.dumps(cls.cfg, indent=2), encoding="utf-8")
        instantiate(p, cls.suite, v5_dockerfile="party-v5-dockerfile")
        cls.result = node_tests(cls.suite)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_v5_only_config(self):
        self.assertEqual(self.cfg["versions"], ["v5"])
        self.assertEqual(sorted(self.cfg["resources"]), ["individual", "organization"])
        self.assertEqual(self.cfg["resources"]["individual"]["v5"]["type"], "Individual")

    def test_compose_has_no_v4_or_metrics_service(self):
        compose = (self.suite / "docker-compose.yaml").read_text(encoding="utf-8")
        self.assertNotIn("api-v4", compose)
        self.assertNotIn("\n  metrics:\n", compose)
        self.assertIn("dockerfile: party-v5-dockerfile", compose)

    def test_generic_tests_pass(self):
        code, passed, detail = self.result
        self.assertEqual(code, 0, detail)
        self.assertGreaterEqual(passed, 8, detail)


if __name__ == "__main__":
    unittest.main()
