"""End-to-end test of implement-dual-version-api (T10; spec §6 golden test, part 1).

Runs the retrofit steps of SKILL.md, in order, on a copy of Product Catalog chart 1.4.6
(commit 8a523a3) with the reviewed TMF620 matrix (tests/tmf620/matrix.json):

  generate_rules -> instantiate (+ npm test) -> V4 folder rename -> apply_v4 -> make_v5
  -> apply_chart

and checks that the result passes every #87 unit test: the compat package (54), the v4
service (16) and the v5 service (25), plus the generated row tests and the generic
service tests. With helm, the rendered chart must also match #88's 1.5.0.

    cd skills/implement-dual-version-api && python -m unittest tests.test_end_to_end

Needs git, node 20+ and npm; helm 3 for the render check.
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
sys.path.insert(0, str(SKILL / "scripts"))
sys.path.insert(0, str(HERE))
from generate_rules import generate  # noqa: E402
from instantiate import instantiate  # noqa: E402
from apply_v4 import apply as apply_v4  # noqa: E402
from make_v5 import make  # noqa: E402
from apply_chart import apply as apply_chart  # noqa: E402
from test_compat_core import run, source  # noqa: E402
from test_v5_service import NPM, node_tests  # noqa: E402
from test_chart import export, rendered, BASE, TARGET, V5_URL  # noqa: E402
import test_chart  # noqa: E402

PC = Path("source") / "ProductCatalog"


class RetrofitProductCatalog(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not (shutil.which("node") and shutil.which("npm")):
            raise unittest.SkipTest("node and npm are needed")
        cls.tmp = Path(tempfile.mkdtemp(prefix="e2e-"))
        (cls.tmp / "inputs").mkdir()
        v5 = source("TMF620_V5", cls.tmp / "inputs")
        if not v5:
            raise unittest.SkipTest("the TMF620 v5 spec was not found: set TMF620_V5")
        test_chart.PATHS = ["charts/ProductCatalog", str(PC).replace(os.sep, "/"), "dockerbuild-config.yaml"]
        cls.repo = export(BASE, cls.tmp / "repo")
        comp = cls.repo / PC
        # rule 7 first: the v4 folder and Dockerfile are ...V4...
        (comp / "productCatalogMicroservice").rename(comp / "productCatalogV4Microservice")
        (comp / "prodcat-dockerfile").rename(comp / "prodcat-v4-dockerfile")
        v4 = comp / "productCatalogV4Microservice" / "implementation" / "api" / "swagger.yaml"

        # 1. rules from the reviewed matrix
        gen = cls.tmp / "gen"
        matrix_url = json.loads((HERE / "tmf620" / "compat.config.json").read_text(encoding="utf-8"))["matrixUrl"]
        g = generate(HERE / "tmf620" / "matrix.json", gen, v4, v5, component_name="r1-productcatalogmanagement", matrix_url=matrix_url,
                     spec_paths={"v4": "../../productCatalogV4Microservice/implementation/api/swagger.yaml",
                                 "v5": f"../../productCatalogV5Microservice/implementation/api/{v5.name}"})
        cls.stubs = list(g.stubs)
        if cls.stubs:
            return
        # 2. the compat package, with the row tests and #87's tests
        cls.compat = instantiate(gen / "compat.config.json", gen / "rules", comp / "shared" / "tmf620-compat", gen / "test")
        shutil.copytree(HERE / "tmf620" / "test", cls.compat / "test", dirs_exist_ok=True)
        env = dict(os.environ, COMPAT_V4_SPEC=str(v4), COMPAT_V5_SPEC=str(v5))
        for cmd in (NPM, ["node", "scripts/generate-shapes.js"]):
            r = run(cmd, cls.compat, env)
            if r.returncode:
                raise unittest.SkipTest(f"{' '.join(cmd)} failed in the compat package: {r.stderr[-500:]}")
        cls.compat_result = node_tests(cls.compat, env)   # the v5 service (and its copy of the OAS) comes later
        # 4. v4 on v5 storage
        cls.v4service = comp / "productCatalogV4Microservice" / "implementation"
        apply_v4(cls.v4service, cls.compat, dockerfile=comp / "prodcat-v4-dockerfile")
        shutil.copytree(HERE / "tmf620-v4", cls.v4service / "test", dirs_exist_ok=True)
        cls.v4_result = node_tests(cls.v4service)
        # 5. the v5 service
        cls.v5service = comp / "productCatalogV5Microservice" / "implementation"
        make(v5, cls.v5service, cls.compat, tests=HERE / "tmf620-v5", dockerfile=comp / "prodcat-v5-dockerfile")
        cls.v5_result = node_tests(cls.v5service)
        # 6. chart, metrics, image builds
        cls.chart_changes = apply_chart(cls.repo / "charts" / "ProductCatalog", cls.compat, V5_URL,
                                        metrics=comp / "openMetricsMicroservice", dockerbuild=cls.repo / "dockerbuild-config.yaml",
                                        v5_service_dir="productCatalogV5Microservice", v5_dockerfile="prodcat-v5-dockerfile",
                                        v4_renames={"productCatalogMicroservice": "productCatalogV4Microservice",
                                                    "prodcat-dockerfile": "prodcat-v4-dockerfile"})

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def setUp(self):
        if self.stubs:
            self.fail(f"the reviewed TMF620 matrix left hand-written stubs: {self.stubs}")

    def check(self, result, at_least, what):
        code, passed, detail = result
        self.assertEqual(code, 0, f"{what}: {detail}")
        self.assertGreaterEqual(passed, at_least, f"{what}: {detail}")

    def test_compat_package_passes_87_and_row_tests(self):
        self.check(self.compat_result, 54 + 4, "compat package")

    def test_v4_service_passes_87_tests(self):
        self.check(self.v4_result, 16, "v4 service")

    def test_v5_service_passes_87_and_generic_tests(self):
        self.check(self.v5_result, 25 + 9, "v5 service")

    def test_dockerfiles_copy_the_compat_package(self):
        for f in ("prodcat-v4-dockerfile", "prodcat-v5-dockerfile"):
            text = (self.repo / PC / f).read_text(encoding="utf-8")
            self.assertIn("COPY shared/tmf620-compat/rules /app/shared/tmf620-compat/rules", text, f)
        self.assertIn("WORKDIR /app/productCatalogV4Microservice/implementation", (self.repo / PC / "prodcat-v4-dockerfile").read_text(encoding="utf-8"))
        # the v4 Dockerfile copies the whole service folder: host node_modules must stay out
        ignore = (self.repo / PC / "prodcat-v4-dockerfile.dockerignore").read_text(encoding="utf-8")
        self.assertIn("**/node_modules", ignore.splitlines())

    @unittest.skipUnless(shutil.which("helm"), "helm is needed")
    def test_chart_renders_as_1_5_0(self):
        target = export(TARGET, self.tmp / "target")
        a = rendered(self.repo / "charts" / "ProductCatalog")
        b = rendered(target / "charts" / "ProductCatalog")
        self.assertEqual(a, b)


if __name__ == "__main__":
    unittest.main()
