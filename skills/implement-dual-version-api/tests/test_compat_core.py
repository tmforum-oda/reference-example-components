"""Golden test: the compat-core template with the TMF620 config and rules passes the
tests of the hand-written #87 library (tests/tmf620/test, copied from
source/ProductCatalog/shared/tmf620-compat/test on the #87 branch).

    cd skills/implement-dual-version-api && python -m unittest discover -s tests -p "test_*.py"

Needs node (18+) and npm. The two TMF620 specifications the #87 services run come from
TMF620_V4 / TMF620_V5 (files) or, failing that, the #87 branch in git. TMF620_MATRIX_MD
(or the branch) supplies the matrix the error codes must be documented in, and
TMF620_SHAPES (or the branch) the shapes.json #87 generated, which the template's
generator must reproduce exactly, and TMF620_MCP_PAYLOADS (or the branch) the MCP
server's example payloads.
"""
import json
import re
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
SKILL = HERE.parent
REPO = SKILL.parent.parent
sys.path.insert(0, str(SKILL / "scripts"))
from instantiate import instantiate  # noqa: E402

BRANCH = "feature/87-productcatalog-tmf620-v4-v5"
PC = "source/ProductCatalog"
FILES = {
    "TMF620_V4": f"{PC}/productCatalogV4Microservice/implementation/api/swagger.yaml",
    "TMF620_V5": f"{PC}/productCatalogV5Microservice/implementation/api/TMF620-Product_Catalog_Management-v5.0.0.oas.yaml",
    "TMF620_MATRIX_MD": "specs/87-productcatalog-tmf620-v4-v5/compatibility-matrix.md",
    "TMF620_SHAPES": f"{PC}/shared/tmf620-compat/generated/shapes.json",
}
PAYLOADS = ["catalog", "category", "productOffering", "productOfferingPrice", "productSpecification"]


def source(var: str, tmp: Path) -> Path | None:
    """A local file for one input: the env var, else the file on the #87 branch."""
    if os.environ.get(var):
        return Path(os.environ[var])
    for ref in (BRANCH, f"origin/{BRANCH}", "HEAD"):
        r = subprocess.run(["git", "show", f"{ref}:{FILES[var]}"], cwd=REPO, capture_output=True)
        if r.returncode == 0:
            out = tmp / Path(FILES[var]).name
            out.write_bytes(r.stdout)
            return out
    return None


def run(cmd, cwd, env=None):
    shell = os.name == "nt"   # npm is npm.cmd on Windows
    return subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, text=True, shell=shell)


class Golden:
    """Builds a TMF620 compat package and runs the #87 tests on it. Subclasses say where
    compat.config.json and rules/ come from."""
    EXPECTED_PASS = 54

    @classmethod
    def config_and_rules(cls, inputs):
        raise NotImplementedError

    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="compat-core-"))
        inputs = cls.tmp / "inputs"
        inputs.mkdir()
        cls.src = {v: source(v, inputs) for v in FILES}
        if not (cls.src["TMF620_V4"] and cls.src["TMF620_V5"]):
            raise unittest.SkipTest("TMF620 specs not found: set TMF620_V4 and TMF620_V5")
        config, rules, extra_tests, matrix_md = cls.config_and_rules(inputs)
        cls.pkg = instantiate(config, rules, cls.tmp / "tmf620-compat", HERE / "tmf620" / "test")
        for f in extra_tests:
            shutil.copy2(f, cls.pkg / "test" / f.name)
        if matrix_md:
            cls.src["TMF620_MATRIX_MD"] = matrix_md
        cls.env = dict(os.environ, COMPAT_V4_SPEC=str(cls.src["TMF620_V4"]), COMPAT_V5_SPEC=str(cls.src["TMF620_V5"]))
        payloads = cls.mcp_payloads(inputs / "example_payloads")
        if payloads:
            cls.env["MCP_PAYLOADS"] = str(payloads)
        if cls.src["TMF620_MATRIX_MD"]:
            cls.env["MATRIX_MD"] = str(cls.src["TMF620_MATRIX_MD"])
        r = run(["npm", "install", "--no-audit", "--no-fund", "--loglevel=error"], cls.pkg)
        if r.returncode:
            raise unittest.SkipTest(f"npm install failed: {r.stderr[-500:]}")
        r = run(["node", "scripts/generate-shapes.js"], cls.pkg, cls.env)
        if r.returncode:
            raise AssertionError(r.stdout + r.stderr)

    @staticmethod
    def mcp_payloads(out: Path) -> Path | None:
        """The #87 MCP server's example payloads: TMF620_MCP_PAYLOADS, else the #87 branch."""
        if os.environ.get("TMF620_MCP_PAYLOADS"):
            return Path(os.environ["TMF620_MCP_PAYLOADS"])
        out.mkdir()
        for name in PAYLOADS:
            r = subprocess.run(["git", "show", f"{BRANCH}:{PC}/MCPServerMicroservice/example_payloads/{name}.json"], cwd=REPO, capture_output=True)
            if r.returncode:
                return None
            (out / f"{name}.json").write_bytes(r.stdout)
        return out

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_shapes_match_87(self):
        if not self.src["TMF620_SHAPES"]:
            self.skipTest("#87 shapes.json not found")
        mine = json.loads((self.pkg / "generated" / "shapes.json").read_text(encoding="utf-8"))
        theirs = json.loads(self.src["TMF620_SHAPES"].read_text(encoding="utf-8"))
        self.assertEqual(mine, theirs)

    def test_87_unit_tests_pass(self):
        files = sorted(str(f.relative_to(self.pkg)) for f in (self.pkg / "test").glob("*.test.js"))
        r = run(["node", "--test", *files], self.pkg, self.env)
        out = r.stdout + r.stderr
        failed = re.findall(r"^not ok .*?(?=^(?:ok|not ok) |\Z)", out, re.M | re.S)
        tail = "\n".join(failed)[:8000] or out[-6000:]
        self.assertEqual(r.returncode, 0, tail)
        self.assertIn("# fail 0", r.stdout, tail)
        passed = int(re.search(r"# pass (\d+)", r.stdout).group(1))
        self.assertGreaterEqual(passed, self.EXPECTED_PASS, tail)
        if all(self.src.values()) and "MCP_PAYLOADS" in self.env:
            self.assertIn("# skipped 0", r.stdout, tail)

    def test_check_examples(self):
        # #87's MCP examples are clean; put back the v4-only constraint T8 took out and it is refused
        if "MCP_PAYLOADS" not in self.env:
            self.skipTest("#87 MCP example payloads not found")
        r = run(["node", "scripts/check-examples.js", self.env["MCP_PAYLOADS"]], self.pkg, self.env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn(f"{len(PAYLOADS)} example(s) checked, 0 refused", r.stdout)
        bad = self.tmp / "bad-examples"
        bad.mkdir(exist_ok=True)
        pop = json.loads((Path(self.env["MCP_PAYLOADS"]) / "productOfferingPrice.json").read_text(encoding="utf-8"))
        pop["constraint"] = [{"id": "525", "name": "PriceRuleNo1"}]
        (bad / "productOfferingPrice.json").write_text(json.dumps(pop), encoding="utf-8")
        (bad / "notes.json").write_text("{}", encoding="utf-8")
        r = run(["node", "scripts/check-examples.js", str(bad)], self.pkg, self.env)
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertIn("constraint: TMF620-COMPAT-422-V4ONLY-ATTR", r.stdout)
        self.assertIn("skipped", r.stdout, "a file not named after a resource is not checked")


@unittest.skipUnless(shutil.which("node") and shutil.which("npm"), "node and npm are needed")
class TMF620Template(Golden, unittest.TestCase):
    """T5: the template with the hand-written TMF620 config and rules (tests/tmf620)."""

    @classmethod
    def config_and_rules(cls, inputs):
        return HERE / "tmf620" / "compat.config.json", HERE / "tmf620" / "rules", [], None


@unittest.skipUnless(shutil.which("node") and shutil.which("npm"), "node and npm are needed")
class TMF620Generated(Golden, unittest.TestCase):
    """T6: config, rules and per-row tests generated from the reviewed TMF620 matrix
    (tests/tmf620/matrix.json, the draft plus #87's review decisions). The codes must be
    documented in the matrix rendered from it."""

    @classmethod
    def config_and_rules(cls, inputs):
        from generate_rules import generate
        sys.path.insert(0, str(SKILL.parent / "build-tmf-compatibility-matrix" / "scripts"))
        from render_matrix import render
        out = inputs / "generated"
        g = generate(HERE / "tmf620" / "matrix.json", out, cls.src["TMF620_V4"], cls.src["TMF620_V5"],
                     component_name="r1-productcatalogmanagement",
                     matrix_url="https://github.com/tmforum-oda/reference-example-components/blob/master/specs/87-productcatalog-tmf620-v4-v5/compatibility-matrix.md")
        assert not g.stubs, g.stubs
        md = inputs / "compatibility-matrix.md"
        md.write_text(render(json.loads((HERE / "tmf620" / "matrix.json").read_text(encoding="utf-8"))), encoding="utf-8")
        return out / "compat.config.json", out / "rules", [out / "test" / "matrix-rows.test.js"], md


if __name__ == "__main__":
    unittest.main()
