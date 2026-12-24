"""Golden test for T9: apply_chart.py on Product Catalog chart 1.4.6 (commit 8a523a3, #89)
gives what #88 built by hand for chart 1.5.0 (commit a6be39ab):

- the rendered chart is the same, with v5 on and off, apart from image tags and comments;
- dockerbuild-config.yaml is the same, apart from the MCP image (bumped by PR 90, not here);
- the metrics microservice's compatibility counter passes its tests;
- applying it again changes nothing;
- on chart 1.4.5 (v4 not yet called ...v4) it refuses and asks for the rename release;
- diagram.mjs draws TMF620 once per version.

    cd skills/implement-dual-version-api && python -m unittest tests.test_chart

Needs git, node and npm; helm 3 for the render comparison and the diagram plugin
(tm-forum-oda-consumer) for the diagram check, each skipped when missing.
"""
import io
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

import yaml

HERE = Path(__file__).resolve().parent
SKILL = HERE.parent
REPO = SKILL.parent.parent
sys.path.insert(0, str(SKILL / "scripts"))
sys.path.insert(0, str(HERE))
from apply_chart import apply, rename_check, RenameReleaseNeeded  # noqa: E402
from test_v5_service import compat_package, NPM  # noqa: E402
from test_compat_core import run, source  # noqa: E402

BASE = "8a523a3"        # chart 1.4.6
TARGET = "a6be39ab"     # chart 1.5.0, built by hand in #88
BEFORE_RENAME = "be11fd0"   # chart 1.4.5
PATHS = ["charts/ProductCatalog", "source/ProductCatalog/openMetricsMicroservice", "dockerbuild-config.yaml"]
V5_URL = "https://raw.githubusercontent.com/tmforum-apis/TMF620_ProductCatalog/main/TMF620-Product_Catalog_Management-v5.0.0.oas.yaml"
RENAMES = {"productCatalogMicroservice": "productCatalogV4Microservice", "prodcat-dockerfile": "prodcat-v4-dockerfile"}


def export(ref, dest):
    r = subprocess.run(["git", "archive", ref, *PATHS], cwd=REPO, capture_output=True)
    if r.returncode:
        raise unittest.SkipTest(f"commit {ref} not in this clone: {r.stderr.decode()[-200:]}")
    tarfile.open(fileobj=io.BytesIO(r.stdout)).extractall(dest, filter="data")
    return dest


def rendered(chart, *sets):
    args = ["helm", "template", "r1", str(chart)] + [x for s in sets for x in ("--set", s)]
    out = subprocess.run(args, capture_output=True, text=True, check=True).stdout
    docs = {}
    for d in yaml.safe_load_all(out):
        if not d:
            continue
        s = yaml.safe_dump(d, sort_keys=True)
        s = re.sub(r"(image: \S+?):\d+\.\d+\.\d+", r"\1:X", s)
        s = re.sub(r"(version: \S+?)-\d+\.\d+\.\d+", r"\1-X", s)
        s = re.sub(r"helm.sh/chart: \S+", "helm.sh/chart: X", s)
        docs[f"{d['kind']}/{d['metadata']['name']}"] = s
    return docs


def text(p):
    return Path(p).read_text(encoding="utf-8").replace("\r\n", "\n")


class ProductCatalogChart(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not (shutil.which("node") and shutil.which("npm")):
            raise unittest.SkipTest("node and npm are needed")
        cls.tmp = Path(tempfile.mkdtemp(prefix="chart-"))
        (cls.tmp / "inputs").mkdir()
        v4, v5 = source("TMF620_V4", cls.tmp / "inputs"), source("TMF620_V5", cls.tmp / "inputs")
        if not (v4 and v5):
            raise unittest.SkipTest("TMF620 specs not found: set TMF620_V4 and TMF620_V5")
        cls.work = export(BASE, cls.tmp / "work")
        cls.target = export(TARGET, cls.tmp / "target")
        cls.compat = compat_package(cls.work / "source" / "ProductCatalog" / "shared" / "tmf620-compat",
                                    HERE / "tmf620" / "compat.config.json", HERE / "tmf620" / "rules", None, v4, v5)
        cls.args = dict(metrics=cls.work / "source" / "ProductCatalog" / "openMetricsMicroservice",
                        dockerbuild=cls.work / "dockerbuild-config.yaml", v5_service_dir="productCatalogV5Microservice",
                        v5_dockerfile="prodcat-v5-dockerfile", v4_renames=RENAMES,
                        changelog="TMF620 v5 alongside v4 on one v5-format store, with v4 data migrated on startup (issue 87)")
        cls.changed = apply(cls.work / "charts" / "ProductCatalog", cls.compat, V5_URL, **cls.args)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_files_changed(self):
        names = {Path(c).name for c in self.changed}
        self.assertEqual(names, {"Chart.yaml", "README.md", "component-productcatalog.yaml", "deployment-productcatalogapiv4.yaml",
                                 "deployment-productcatalogapiv5.yaml", "service-productcatalogapiv5.yaml", "values.yaml",
                                 "dockerbuild-config.yaml", "compatibility.js", "compatibility.test.js", "index.js", "package.json"})

    def test_applying_again_changes_nothing(self):
        self.assertEqual(apply(self.work / "charts" / "ProductCatalog", self.compat, V5_URL, dry_run=True, **self.args), [])

    @unittest.skipUnless(shutil.which("helm"), "helm is needed")
    def test_rendered_chart_matches_1_5_0(self):
        for sets in ([], ["component.tmf620v5.enabled=false"]):
            a = rendered(self.work / "charts" / "ProductCatalog", *sets)
            b = rendered(self.target / "charts" / "ProductCatalog", *sets)
            self.assertEqual(sorted(a), sorted(b), sets)
            for k in a:
                self.assertEqual(a[k], b[k], f"{k} {sets}")

    def test_chart_version_and_values(self):
        self.assertIn("version: 1.5.0\n", text(self.work / "charts" / "ProductCatalog" / "Chart.yaml"))
        vals = yaml.safe_load(text(self.work / "charts" / "ProductCatalog" / "values.yaml"))
        want = yaml.safe_load(text(self.target / "charts" / "ProductCatalog" / "values.yaml"))
        for key in ("api", "apiv5", "metrics"):
            self.assertEqual(vals[key], want[key], key)
        self.assertEqual(vals["component"]["tmf620v5"], {"enabled": True})

    def test_dockerbuild_matches_except_mcp(self):
        def images(p):
            return {i["name"]: i for i in yaml.safe_load(text(p))["images"]}
        a, b = images(self.work / "dockerbuild-config.yaml"), images(self.target / "dockerbuild-config.yaml")
        a.pop("productcatalogmcp"), b.pop("productcatalogmcp")
        self.assertEqual(a, b)

    def test_metrics_counter(self):
        metrics = self.work / "source" / "ProductCatalog" / "openMetricsMicroservice"
        js = text(metrics / "compatibility.js")
        for code in ("TMF620-COMPAT-422-V4ONLY-ATTR", "TMF620-COMPAT-409-UNMATCHED", "W-EMBEDDED-POP", "W-PARTYROLE", "W-V4ONLY-QUARANTINED"):
            self.assertIn(f"'{code}'", js)
        self.assertIn("'_tmf620_compatibility_total'", js)
        self.assertIn("server.post('/compatibility'", text(metrics / "index.js"))
        r = run(NPM, metrics)
        if r.returncode:
            self.skipTest(f"npm install failed in the metrics microservice: {r.stderr[-300:]}")
        r = run(["node", "--test", "compatibility.test.js"], metrics)
        self.assertEqual(r.returncode, 0, r.stdout[-3000:] + r.stderr[-1000:])

    def test_greenfield_keeps_every_version(self):
        # create-oda-component (T19): a new chart stays at its first version, as do its images
        green = export(BASE, self.tmp / "green")
        chart = green / "charts" / "ProductCatalog"
        before_chart, before_vals = text(chart / "Chart.yaml"), yaml.safe_load(text(chart / "values.yaml"))
        before_build = {i["name"]: i["version"] for i in yaml.safe_load(text(green / "dockerbuild-config.yaml"))["images"]}
        args = dict(self.args, metrics=green / "source" / "ProductCatalog" / "openMetricsMicroservice",
                    dockerbuild=green / "dockerbuild-config.yaml", greenfield=True)
        changed = {Path(c).name for c in apply(chart, self.compat, V5_URL, **args)}
        self.assertNotIn("Chart.yaml", changed)
        self.assertEqual(text(chart / "Chart.yaml"), before_chart)
        vals = yaml.safe_load(text(chart / "values.yaml"))
        self.assertEqual((vals["api"], vals["metrics"]), (before_vals["api"], before_vals["metrics"]))
        self.assertTrue(vals["apiv5"]["image"].endswith("v5:1.0.0"), vals["apiv5"])
        after_build = {i["name"]: i["version"] for i in yaml.safe_load(text(green / "dockerbuild-config.yaml"))["images"]}
        self.assertEqual({k: v for k, v in after_build.items() if k in before_build}, before_build)
        self.assertEqual(after_build[vals["apiv5"]["image"].split("/")[-1].split(":")[0]], "1.0.0")
        readme = text(chart / "README.md")
        self.assertIn("### TMF620 v4 and v5", readme)
        self.assertNotIn("Existing v4 data", readme, "a new component has no v4 data to migrate")
        self.assertNotIn("When upgrading from an earlier chart", readme)

    def test_rename_release_needed_on_1_4_5(self):
        old = export(BEFORE_RENAME, self.tmp / "old")
        with self.assertRaises(RenameReleaseNeeded):
            apply(old / "charts" / "ProductCatalog", self.compat, V5_URL, dry_run=True)

    def test_rename_check_needs_only_the_chart(self):
        # Step 2 runs before the compat package exists, so it can't go through apply()
        old = export(BEFORE_RENAME, self.tmp / "old-check")
        with self.assertRaises(RenameReleaseNeeded):
            rename_check(old / "charts" / "ProductCatalog", "TMF620")
        self.assertTrue(rename_check(self.work / "charts" / "ProductCatalog", "tmf620").endswith("v4"))

    @unittest.skipUnless(shutil.which("helm"), "helm is needed")
    def test_diagram_has_a_row_per_version(self):
        out = self.tmp / "diagram.svg"
        r = run(["node", str(SKILL / "scripts" / "diagram.mjs"), "--chart", str(self.work / "charts" / "ProductCatalog"), "--out", str(out)], self.work)
        if r.returncode and "not found" in r.stderr:
            self.skipTest(r.stderr.strip())
        self.assertEqual(r.returncode, 0, r.stderr)
        svg = text(out)
        self.assertIn("TMF620 Product Catalog Management v4", svg)
        self.assertIn("TMF620 Product Catalog Management v5", svg)
        self.assertIn("prodcatapiv5 implements productcatalogmanagement-v5", svg)


if __name__ == "__main__":
    unittest.main()


class SpecificationEntries(unittest.TestCase):
    """edit_component on its own, for charts that differ from Product Catalog's."""

    COMPONENT = """apiVersion: oda.tmforum.org/v1
kind: Component
spec:
  coreFunction:
    exposedAPIs:
    - name: party-management
      specification:
      - url: "https://example.test/TMF632-v4.json"
        version: v4.0.0
      implementation: {{.Release.Name}}-partymanagementapiv4
      apiType: openapi
      path: /{{.Release.Name}}-{{.Values.component.name}}/tmf-api/party/v4
      developerUI: /{{.Release.Name}}-{{.Values.component.name}}/tmf-api/party/v4/docs
      port: 8080
      id: TMF632
"""

    def test_v5_path_uses_the_v5_base_path(self):
        # TMF632 names the API differently in v5: /tmf-api/party/v4 and /tmf-api/partyManagement/v5
        from apply_chart import edit_component
        text, _ = edit_component(self.COMPONENT, "TMF632", "tmf632v5", "4.0.0", "5.0.0", "https://example.test/v5.yaml",
                                 {"v4": "/tmf-api/party/v4", "v5": "/tmf-api/partyManagement/v5"})
        self.assertIn("path: /{{.Release.Name}}-{{.Values.component.name}}/tmf-api/partyManagement/v5\n", text)
        self.assertIn("developerUI: /{{.Release.Name}}-{{.Values.component.name}}/tmf-api/partyManagement/v5/docs", text)
        self.assertIn("path: /{{.Release.Name}}-{{.Values.component.name}}/tmf-api/party/v4\n", text)
