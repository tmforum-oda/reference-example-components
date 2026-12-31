"""Tests of create-ui-component.

    cd skills/create-ui-component && python -B -m unittest discover -s tests

- An inventory interface and a v5 catalog interface are generated in a temporary folder. Their own tests pass, the pages
  build, and their charts render with and without a Canvas.
- The scripts refuse choices that cannot work, and do not write over an interface.
- The files that are meant to be the same as in the Service Catalog UI, if the repository has it, still are.

Needs PyYAML, node 22+ and npm for the generated tests, and helm (or HELM) for the chart tests. Tests whose
tools are missing are skipped.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import yaml

SKILL = Path(__file__).resolve().parent.parent
REPO = SKILL.parent.parent
HELM = os.environ.get("HELM") or shutil.which("helm")
NPM = shutil.which("npm")
EXPOSED_UI = ["--api-versions", "oda.tmforum.org/v1alpha1/ExposedUI"]
COPIES = [
    "server/identityProvider.js", "test/identityProvider.test.js",
    "test/characteristics.test.js", "test/log.test.js", "vite.config.js", "web/public/authentication-diagram.svg", "web/public/icon.svg",
    "web/src/Characteristics.jsx", "web/src/CharacteristicsEditor.jsx", "web/src/characteristics.js", "web/src/log.js", "web/src/router.js",
    "web/src/ui.jsx", "web/src/useSave.js",
]


def run(*cmd, cwd=REPO, ok=True):
    r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=300)
    if ok and r.returncode:
        raise AssertionError(f"{' '.join(map(str, cmd))}\n{r.stdout[-4000:]}\n{r.stderr[-4000:]}")
    return r


def script(name, *args, ok=True):
    return run(sys.executable, "-B", SKILL / "scripts" / name, *args, ok=ok)


class Generated(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.root = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.root, ignore_errors=True)
        cls.modules = None

    def draft(self, name, *uses, folder="draft"):
        config = self.root / folder / name / "ui.config.json"
        script("draft_config.py", "--name", name, "--title", name.removesuffix("UI"), *[a for use in uses for a in ("--use", use)], "--out", config)
        return config

    def written(self, config):
        """The configuration after someone replaced the texts."""
        config.write_text(config.read_text(encoding="utf-8").replace("TODO: ", ""), encoding="utf-8")
        return config

    def repo(self, name):
        repo = self.root / name
        repo.mkdir()
        for file in ("README.md", "dockerbuild-config.yaml"):
            shutil.copy(REPO / file, repo)
        return repo

    def generate(self, repo, config, *args, ok=True):
        return script("generate.py", "--config", config, "--repo", repo, *args, ok=ok)

    def check_source(self, repo, name):
        code = next((repo / "source" / name).glob("*Microservice")) / "implementation"
        if not NPM:
            self.skipTest("npm is missing")
        if not Generated.modules:
            run(NPM, "ci", "--no-audit", "--no-fund", cwd=code)
            Generated.modules = code / "node_modules"  # the same packages for every interface
        else:
            (code / "node_modules").symlink_to(Generated.modules, target_is_directory=True)
        run(NPM, "test", cwd=code)
        run(NPM, "run", "build", cwd=code)

    def rendered(self, repo, name, *args):
        chart = repo / "charts" / name
        run(HELM, "lint", chart)
        return {(d["kind"], d["metadata"]["name"]): d for d in yaml.safe_load_all(run(HELM, "template", "ui", chart, *args).stdout) if d}

    def test_inventory(self):
        repo = self.repo("inventory")
        config = self.draft("StockUI", "ProductInventory=TMF637", "ServiceInventory=TMF638")
        refused = self.generate(repo, config, ok=False)
        self.assertIn("replace this text", refused.stderr)
        self.assertFalse((repo / "source").exists())

        self.generate(repo, self.written(config))
        self.assertIn("[charts/StockUI](charts/StockUI/)", (repo / "README.md").read_text(encoding="utf-8"))
        image = [i for i in yaml.safe_load((repo / "dockerbuild-config.yaml").read_text(encoding="utf-8"))["images"] if i["name"] == "stockui"]
        self.assertEqual(len(image), 1)
        self.assertIn("image: tmforumodacanvas/stockui:1.0.0", (repo / "charts/StockUI/values.yaml").read_text(encoding="utf-8"))
        for path in image[0]["paths"]:
            self.assertTrue((repo / path).exists(), path)

        with self.subTest("a second run"):
            self.assertIn("exists", self.generate(repo, config, ok=False).stderr)
            before = {f: (repo / f).read_text(encoding="utf-8") for f in ("README.md", "dockerbuild-config.yaml")}
            self.generate(repo, config, "--force")
            self.assertEqual(before, {f: (repo / f).read_text(encoding="utf-8") for f in before})
        with self.subTest("chart"):
            if not HELM:
                self.skipTest("helm is missing")
            on_canvas = self.rendered(repo, "StockUI")
            component = on_canvas["Component", "ui-stockui"]["spec"]
            for part, api in (("ProductInventory", "TMF637"), ("ServiceInventory", "TMF638")):
                [use] = [d for d in component["coreFunction"]["dependentAPIs"] if d["id"] == api]
                chart = "".join(f.read_text(encoding="utf-8") for f in (REPO / "charts" / part / "templates").glob("component-*.yaml"))
                self.assertIn(use["specification"][0]["url"], chart)
            self.assertIn(("VirtualService", "ui-stockui"), on_canvas)
            with_exposed_ui = self.rendered(repo, "StockUI", *EXPOSED_UI)
            self.assertIn(("ExposedUI", "ui-stockui-ui"), with_exposed_ui)
            self.assertNotIn(("VirtualService", "ui-stockui"), with_exposed_ui)
            alone = self.rendered(repo, "StockUI", "--set", "component.enabled=false,gateway.enabled=false,components.serviceinventory.releaseName=si")
            self.assertEqual({kind for kind, _ in alone}, {"Deployment", "Service"})
            env = {e["name"]: e.get("value") for e in alone["Deployment", "ui-stockui"]["spec"]["template"]["spec"]["containers"][0]["env"]}
            self.assertEqual(json.loads(env["UPSTREAMS"])["serviceinventory"], {
                "component": "si-serviceinventory",
                "apis": {"tmf638": "http://si-serviceinventoryapi:8080/si-serviceinventory/tmf-api/serviceInventory/v4"}})
        with self.subTest("source"):
            self.check_source(repo, "StockUI")

    def test_v5_and_permission_sets(self):
        repo = self.repo("catalog")
        config = self.written(self.draft("CatalogUI", "ProductCatalog=TMF620:v5,TMF672", "ServiceCatalogManagement=TMF633,TMF657"))
        self.generate(repo, config)
        content = json.loads(config.read_text(encoding="utf-8"))
        types = [r["type"] for c in content["components"] for a in c["apis"] for r in a["resources"]]
        self.assertIn("tmf633-importJob", types)  # both catalogs have import jobs
        with self.subTest("chart"):
            if not HELM:
                self.skipTest("helm is missing")
            component = self.rendered(repo, "CatalogUI")["Component", "ui-catalogui"]["spec"]
            self.assertEqual([d["id"] for d in component["securityFunction"]["dependentAPIs"]], ["TMF672"])
        with self.subTest("source"):
            self.check_source(repo, "CatalogUI")

    def test_refuses_what_the_canvas_cannot_connect(self):
        config = self.written(self.draft("RolesUI", "ProductCatalog=TMF672", "ServiceCatalogManagement=TMF672"))
        result = self.generate(self.repo("roles"), config, ok=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("same specification address", result.stderr)

    def test_refuses_an_unknown_api(self):
        result = script("draft_config.py", "--name", "XUI", "--title", "X", "--use", "ProductInventory=TMF999", "--out", self.root / "x.json", ok=False)
        self.assertIn("Choose from: TMF637", result.stderr)


EXAMPLE = REPO / "source/ServiceCatalogUI/serviceCatalogUIMicroservice/implementation"


@unittest.skipUnless(EXAMPLE.exists(), "there is no Service Catalog UI to compare with")
class Copies(unittest.TestCase):
    def test_same_as_the_service_catalog_ui(self):
        for file in COPIES:
            with self.subTest(file):
                self.assertEqual((SKILL / "templates/implementation" / file).read_text(encoding="utf-8"), (EXAMPLE / file).read_text(encoding="utf-8"),
                                 "change both, or remove the file from COPIES if they should differ")


if __name__ == "__main__":
    unittest.main()
