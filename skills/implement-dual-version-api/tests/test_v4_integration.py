"""Golden test for T7: the v4 integration applied to a fresh copy of Product Catalog's
generated v4 service (source/ProductCatalog/productCatalogMicroservice, chart 1.4.6)
passes the #87 v4 unit tests (tests/tmf620-v4, from the #87 branch), and applying it
again changes nothing. The anchors are also checked on PartyManagement's v4 service.

    cd skills/implement-dual-version-api && python -m unittest tests.test_v4_integration

Needs node 18+ and npm (it installs the v4 service's dependencies, about a minute the
first time). The TMF620 specifications come from TMF620_V4 / TMF620_V5 or the #87 branch.
"""
import json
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
from apply_v4 import apply  # noqa: E402
from test_compat_core import run, source  # noqa: E402

PC_V4 = REPO / "source" / "ProductCatalog" / "productCatalogMicroservice" / "implementation"
PARTY_V4 = REPO / "source" / "PartyManagement" / "partyManagementMicroservice" / "implementation"
IGNORE = shutil.ignore_patterns("node_modules")


@unittest.skipUnless(shutil.which("node") and shutil.which("npm"), "node and npm are needed")
class ProductCatalogV4(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="v4-integration-"))
        inputs = cls.tmp / "inputs"
        inputs.mkdir()
        v4, v5 = source("TMF620_V4", inputs), source("TMF620_V5", inputs)
        if not (v4 and v5):
            raise unittest.SkipTest("TMF620 specs not found: set TMF620_V4 and TMF620_V5")
        comp = cls.tmp / "source" / "ProductCatalog"
        cls.compat = instantiate(HERE / "tmf620" / "compat.config.json", HERE / "tmf620" / "rules", comp / "shared" / "tmf620-compat")
        env = dict(os.environ, COMPAT_V4_SPEC=str(v4), COMPAT_V5_SPEC=str(v5))
        for cmd in (["npm", "install", "--no-audit", "--no-fund", "--loglevel=error"], ["node", "scripts/generate-shapes.js"]):
            r = run(cmd, cls.compat, env)
            if r.returncode:
                raise unittest.SkipTest(f"{' '.join(cmd)} failed in the compat package: {r.stderr[-500:]}")
        cls.service = comp / "productCatalogV4Microservice" / "implementation"
        shutil.copytree(PC_V4, cls.service, ignore=IGNORE)
        cls.changed = apply(cls.service, cls.compat)
        shutil.copytree(HERE / "tmf620-v4", cls.service / "test", dirs_exist_ok=True)
        r = run(["npm", "install", "--no-audit", "--no-fund", "--loglevel=error"], cls.service)
        if r.returncode:
            raise unittest.SkipTest(f"npm install failed in the v4 service: {r.stderr[-500:]}")

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_files_changed(self):
        # notificationUtils.js is not here: master's Product Catalog already registers /hub
        # listeners idempotently (#90); PartyManagementAnchors checks that edit
        expected = {"index.js", "package.json", "utils/mongoUtils.js",
                    "utils/listResource.js", "utils/retrieveResource.js", "utils/compatStorage.js",
                    "utils/resourceOperations.js", "utils/migration.js", "utils/compatMetrics.js", "utils/compatEvents.js",
                    "test/compatIntegration.test.js"}
        expected |= {f"service/{d}Service.js" for d in ("Catalog", "Category", "ProductOffering", "ProductOfferingPrice", "ProductSpecification")}
        self.assertEqual({c.replace(os.sep, "/") for c in self.changed}, expected)

    def test_applying_again_changes_nothing(self):
        self.assertEqual(apply(self.service, self.compat, dry_run=True), [])

    def test_service_requires(self):
        # every changed module loads (no syntax errors, every require resolves)
        for m in ("./utils/compatStorage", "./utils/resourceOperations", "./utils/migration", "./utils/compatEvents",
                  "./utils/listResource", "./utils/retrieveResource", "./service/CatalogService"):
            r = run(["node", "-e", f"require('{m}')"], self.service)
            self.assertEqual(r.returncode, 0, f"{m}: {r.stderr[-800:]}")

    def test_put_is_a_patch_that_clears_what_the_body_leaves_out(self):
        # TMF639 v4 PUT /logicalResource/{id}: attributes v4 shows and the body omits are removed;
        # the id, href and @type stay; attributes only v5 sees are kept by the patch itself
        js = ("const {replaceAsPatch} = require('./utils/resourceOperations');"
              "const p = replaceAsPatch({id: 'a', href: '/a', '@type': 'Catalog', name: 'old', description: 'd', lifecycleStatus: 'x'},"
              " {name: 'new', id: 'other'});"
              "console.log(JSON.stringify(p));")
        r = run(["node", "-e", js], self.service)
        self.assertEqual(r.returncode, 0, r.stderr[-800:])
        self.assertEqual(json.loads(r.stdout.strip().splitlines()[-1]), {"name": "new", "description": None, "lifecycleStatus": None})

    def test_87_v4_unit_tests_pass(self):
        files = sorted(f"test/{f.name}" for f in (HERE / "tmf620-v4").glob("*.test.js"))
        r = run(["node", "--test", *files], self.service)
        out = r.stdout + r.stderr
        failed = re.findall(r"^not ok .*?(?=^(?:ok|not ok) |\Z)", out, re.M | re.S)
        self.assertEqual(r.returncode, 0, "\n".join(failed)[:8000] or out[-4000:])
        self.assertIn("# pass 16", r.stdout)

    def test_generated_v4_tests_pass(self):
        # apply_v4.py's own tests: every resource through the persistence boundary and the migration
        r = run(["node", "--test", "test/compatIntegration.test.js"], self.service)
        out = r.stdout + r.stderr
        failed = re.findall(r"^not ok .*?(?=^(?:ok|not ok) |\Z)", out, re.M | re.S)
        self.assertEqual(r.returncode, 0, "\n".join(failed)[:8000] or out[-4000:])
        self.assertIn("# pass 13", r.stdout)


class PartyManagementAnchors(unittest.TestCase):
    """The anchored edits find their places in another generated v4 service (no npm)."""

    def test_dry_run(self):
        if not PARTY_V4.exists():
            self.skipTest("PartyManagement service not in this checkout")
        tmp = Path(tempfile.mkdtemp(prefix="v4-party-"))
        try:
            compat = tmp / "tmf632-compat"
            compat.mkdir()
            (compat / "package.json").write_text(json.dumps({"name": "tmf632-compat"}), encoding="utf-8")
            (compat / "compat.config.json").write_text(json.dumps({"api": "TMF632", "resources": {
                "individual": {"v4Def": "Individual"}, "organization": {"v4Def": "Organization"}}}), encoding="utf-8")
            service = tmp / "implementation"
            shutil.copytree(PARTY_V4, service, ignore=IGNORE)
            changed = {c.replace(os.sep, "/") for c in apply(service, compat)}
            self.assertTrue({"utils/mongoUtils.js", "utils/notificationUtils.js", "index.js", "package.json",
                             "service/IndividualService.js", "service/OrganizationService.js", "test/compatIntegration.test.js"} <= changed, changed)
            self.assertIn("deleteResource(req, res, 'deleteIndividual')", (service / "service" / "IndividualService.js").read_text(encoding="utf-8"))
            index = (service / "index.js").read_text(encoding="utf-8")
            self.assertIn("TMF632_MIGRATE_ON_STARTUP", index)
            # Party Management declares mongoUtils in a `const a = ..., mongoUtils = ...` list;
            # a second declaration stops the service at startup (found by the T18 BDD run)
            self.assertEqual(len(re.findall(r"\bmongoUtils\s*=\s*require\(", index)), 1)
            if shutil.which("node"):
                r = run(["node", "--check", str(service / "index.js")], cwd=service)
                self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(apply(service, compat, dry_run=True), [])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
