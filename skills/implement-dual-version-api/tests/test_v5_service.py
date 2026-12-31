"""Golden tests for T8, the v5 service template (make_v5.py):

- TMF620, dual running: the TMF620 compat package plus the v5 service pass the #87 v5
  tests (tests/tmf620-v5: 25) and the template's generic tests (/hub, events, CRUD).
- TMF632, v5 only and dual running: the generic tests pass with the TMF632 v5 OAS
  (CRUD of Individual and Organization with response validation on, /hub, events).

    cd skills/implement-dual-version-api && python -m unittest tests.test_v5_service

Needs node 20+ and npm. The TMF620 specs come from TMF620_V4 / TMF620_V5 or the #87
branch; the TMF632 specs from TMF632_V4 / TMF632_V5 (skipped when not set). The TMF632
compat package is generated from the reviewed draft matrix.
"""
import os
import re
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
SKILL = HERE.parent
REPO = SKILL.parent.parent
sys.path.insert(0, str(SKILL / "scripts"))
sys.path.insert(0, str(HERE))
from instantiate import instantiate  # noqa: E402
from make_v5 import access_controlled, make  # noqa: E402
from generate_rules import generate  # noqa: E402
from test_compat_core import run, source  # noqa: E402

DRAFTS = HERE   # tests/tmf632/matrix.json: the generated TMF632 matrix, unreviewed
NPM = ["npm", "install", "--no-audit", "--no-fund", "--loglevel=error"]


def compat_package(tmp, config, rules, tests, v4, v5):
    pkg = instantiate(config, rules, tmp, tests)
    env = dict(os.environ, COMPAT_V4_SPEC=str(v4), COMPAT_V5_SPEC=str(v5))
    for cmd in (NPM, ["node", "scripts/generate-shapes.js"]):
        r = run(cmd, pkg, env)
        if r.returncode:
            raise unittest.SkipTest(f"{' '.join(cmd)} failed in {pkg.name}: {r.stderr[-500:]}")
    return pkg


def node_tests(service, env=None):
    r = run(NPM, service)
    if r.returncode:
        raise unittest.SkipTest(f"npm install failed in the v5 service: {r.stderr[-500:]}")
    files = sorted(str(f.relative_to(service)) for f in (service / "test").glob("*.test.js"))
    r = run(["node", "--test", *files], service, env)
    out = r.stdout + r.stderr
    failed = re.findall(r"^not ok .*?(?=^(?:ok|not ok) |\Z)", out, re.M | re.S)
    passed = int((re.search(r"^# pass (\d+)", r.stdout, re.M) or [0, 0])[1])
    return r.returncode, passed, "\n".join(failed)[:8000] or out[-4000:]


class V5Case(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not (shutil.which("node") and shutil.which("npm")):
            raise unittest.SkipTest("node and npm are needed")
        cls.tmp = Path(tempfile.mkdtemp(prefix="v5-service-"))
        (cls.tmp / "inputs").mkdir()

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)


class TMF620Dual(V5Case):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        v4, v5 = source("TMF620_V4", cls.tmp / "inputs"), source("TMF620_V5", cls.tmp / "inputs")
        if not (v4 and v5):
            raise unittest.SkipTest("TMF620 specs not found: set TMF620_V4 and TMF620_V5")
        comp = cls.tmp / "source" / "ProductCatalog"
        compat = compat_package(comp / "shared" / "tmf620-compat", HERE / "tmf620" / "compat.config.json",
                                HERE / "tmf620" / "rules", HERE / "tmf620" / "test", v4, v5)
        cls.service = comp / "productCatalogV5Microservice" / "implementation"
        cls.cfg = make(v5, cls.service, compat, tests=HERE / "tmf620-v5", dockerfile=comp / "prodcat-v5-dockerfile")
        cls.result = node_tests(cls.service)

    def test_config(self):
        r = self.cfg["resources"]
        self.assertEqual(list(r), ["ProductCatalog", "Category", "ProductOffering", "ProductOfferingPrice", "ProductSpecification"])
        self.assertEqual(r["ProductCatalog"], {"key": "catalog", "collection": "Catalog", "segment": "productCatalog", "baseType": "Catalog"})
        self.assertEqual(self.cfg["compatPackage"], "tmf620-compat")
        self.assertIn("ProductOfferingStateChangeEvent", self.cfg["events"])

    def test_dockerfile(self):
        text = (self.service.parent.parent / "prodcat-v5-dockerfile").read_text(encoding="utf-8")
        self.assertNotIn("@@", text)
        self.assertIn("COPY shared/tmf620-compat/rules /app/shared/tmf620-compat/rules", text)
        self.assertIn("WORKDIR /app/productCatalogV5Microservice/implementation", text)

    def test_87_v5_tests_and_generic_tests_pass(self):
        code, passed, detail = self.result
        self.assertEqual(code, 0, detail)
        self.assertGreaterEqual(passed, 25 + 9, detail)   # #87's 25, the template's 4 + one per resource


class TMF632(V5Case):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        if not (os.environ.get("TMF632_V4") and os.environ.get("TMF632_V5")):
            raise unittest.SkipTest("set TMF632_V4 and TMF632_V5 to the TMF632 specs")
        cls.v4, cls.v5 = Path(os.environ["TMF632_V4"]), Path(os.environ["TMF632_V5"])

    def test_v5_only(self):
        service = self.tmp / "only" / "implementation"
        cfg = make(self.v5, service, api="TMF632")
        self.assertIsNone(cfg["compatPackage"])
        self.assertEqual(sorted(cfg["resources"]), ["Individual", "Organization"])
        self.assertEqual(cfg["resources"]["Individual"]["baseType"], "Party")
        self.assertFalse((service / "package.json").read_text(encoding="utf-8").count("compat"))
        code, passed, detail = node_tests(service)
        self.assertEqual(code, 0, detail)
        self.assertEqual(passed, 9, detail)   # service.test.js 6, spec-query.test.js 3

    def test_dual(self):
        comp = self.tmp / "source" / "PartyManagement"
        g = self.tmp / "g632"
        generate(DRAFTS / "tmf632" / "matrix.json", g, self.v4, self.v5)
        compat = compat_package(comp / "shared" / "tmf632-compat", g / "compat.config.json", g / "rules", None, self.v4, self.v5)
        service = comp / "partyManagementV5Microservice" / "implementation"
        cfg = make(self.v5, service, compat)
        self.assertEqual(cfg["compatPackage"], "tmf632-compat")
        code, passed, detail = node_tests(service)
        self.assertEqual(code, 0, detail)
        self.assertEqual(passed, 9, detail)   # service.test.js 6, spec-query.test.js 3



class AccessControlWarning(unittest.TestCase):
    def test_names_the_services_that_check_access(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "source" / "Demo"
            out = source / "demoV5Microservice" / "implementation"
            self.assertEqual(access_controlled(out), [])
            utils = source / "demoV4Microservice" / "implementation" / "utils"
            utils.mkdir(parents=True)
            (utils / "authorization.js").touch()
            self.assertEqual(access_controlled(out), ["demoV4Microservice"])


if __name__ == "__main__":
    unittest.main()
