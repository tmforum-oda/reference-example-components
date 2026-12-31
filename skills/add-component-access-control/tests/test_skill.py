"""Tests of add-component-access-control.

    cd skills/add-component-access-control && python -B -m unittest discover -s tests

- Service Catalog without access control, plus the scripts, passes the bundled access test. Once the
  repository's own Service Catalog has access control, the version before that is used, and it must
  also pass today's authorization.test.js and give today's chart.
- Party Management, plus the scripts and a simple rule, passes the bundled access test.
- The scripts refuse what they cannot do safely, and change nothing on a second run.

Needs git (with its history, once Service Catalog has access control), PyYAML, node 18+, npm and a MongoDB (MONGODB_HOST, MONGODB_PORT) for the API
tests, and helm (or HELM) for the chart tests. Tests whose tools are missing are skipped.
"""
import difflib
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import yaml

HERE = Path(__file__).resolve().parent
SKILL = HERE.parent
REPO = SKILL.parent.parent
sys.path.insert(0, str(SKILL / "scripts"))
import apply_access  # noqa: E402
import apply_chart  # noqa: E402

HELM = os.environ.get("HELM") or shutil.which("helm")
CATALOG = "source/ServiceCatalogManagement"
CATALOG_SERVICES = ("serviceCatalogMicroservice", "serviceQualityManagementMicroservice")


def run(*cmd, cwd=REPO, ok=True):
    r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=300)
    if ok and r.returncode:
        raise AssertionError(f"{cmd} failed\n{r.stdout[-6000:]}\n{r.stderr[-3000:]}")
    return r


def has_mongo():
    try:
        socket.create_connection((os.environ.get("MONGODB_HOST", "127.0.0.1"), int(os.environ.get("MONGODB_PORT", 27017))), 2).close()
        return True
    except OSError:
        return False


def before_access():
    """The last commit in which Service Catalog had no access control, or None if the history lacks it."""
    rules = f"{CATALOG}/{CATALOG_SERVICES[0]}/implementation/utils/organizationScope.js"
    if run("git", "cat-file", "-e", f"HEAD:{rules}", ok=False).returncode:
        return "HEAD"
    added = run("git", "log", "--diff-filter=A", "--format=%H", "--", rules).stdout.split()
    before = f"{added[-1]}^" if added else "none"
    return before if run("git", "cat-file", "-e", f"{before}^{{commit}}", ok=False).returncode == 0 else None


BEFORE = before_access()
HAS_ACCESS = BEFORE != "HEAD"  # Service Catalog itself has access control, so there is something to compare with
NODE = bool(shutil.which("node") and shutil.which("npm") and has_mongo())


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)

    def checkout(self, *paths, commit="HEAD"):
        tar = subprocess.run(["git", "archive", commit, *paths], cwd=REPO, check=True, capture_output=True).stdout
        subprocess.run(["tar", "x", "-C", str(self.tmp)], input=tar, check=True)
        return self.tmp

    def node_test(self, folder, *files):
        r = run("node", "--test", "--test-reporter=tap", *files, cwd=folder)
        self.assertRegex(r.stdout, r"# fail 0")
        self.assertNotRegex(r.stdout, r"# pass 0\n")


class Templates(Base):
    def test_same_client_template_as_a_new_component(self):
        tpl = "templates/_component-client.tpl"
        self.assertEqual((SKILL / "templates/chart/_component-client.tpl").read_text(), (REPO / "skills/create-oda-component/templates/charts" / tpl).read_text())

    @unittest.skipUnless(HAS_ACCESS, "Service Catalog has no access control to compare with")
    def test_same_as_service_catalog(self):
        """The copies follow the worked example. These two are generic here, and specific there."""
        for f in (SKILL / "templates" / "utils").iterdir():
            if f.name in ("organizationScope.js", "rolePermissions.js"):
                continue
            for service in CATALOG_SERVICES:
                self.assertEqual(f.read_text(), (REPO / CATALOG / service / "implementation/utils" / f.name).read_text(), f"{service} {f.name}")


@unittest.skipUnless(BEFORE and NODE, "needs git history, node, npm and MongoDB")
class ServiceCatalog(Base):
    def test_passes_the_component_and_the_bundled_access_tests(self):
        self.checkout(CATALOG, commit=BEFORE)
        for service in CATALOG_SERVICES:
            target = self.tmp / CATALOG / service / "implementation"
            apply_access.apply(target, HERE / "tmf633/ownership.js")
            run("npm", "install", "--no-audit", "--no-fund", cwd=target)
        tests = self.tmp / CATALOG / "tests"
        shutil.copy(SKILL / "templates/tests/access.test.js", tests)
        shutil.copy(HERE / "tmf633/access.test.config.json", tests)
        files = ["access.test.js"]
        if HAS_ACCESS:
            shutil.copy(REPO / CATALOG / "tests/authorization.test.js", tests)
            files.append("authorization.test.js")
        self.node_test(tests, *files)


class PartyManagement(Base):
    SERVICE = "source/PartyManagement/partyManagementMicroservice/implementation"

    def setUp(self):
        super().setUp()
        self.service = self.checkout("source/PartyManagement") / self.SERVICE

    def test_dry_run_and_second_run_change_nothing(self):
        before = {f: f.read_bytes() for f in self.service.rglob("*") if f.is_file()}
        changed, _ = apply_access.apply(self.service, HERE / "tmf632/ownership.js", dry_run=True)
        self.assertIn("index.js", changed)
        self.assertEqual(before, {f: f.read_bytes() for f in self.service.rglob("*") if f.is_file()})
        apply_access.apply(self.service, HERE / "tmf632/ownership.js")
        self.assertEqual(apply_access.apply(self.service, HERE / "tmf632/ownership.js")[0], [])
        self.assertEqual(apply_access.apply(self.service)[0], [], "keeps the ownership.js that is there")

    @unittest.skipUnless(shutil.which("node"), "needs node")
    def test_a_draft_or_contradicting_ownership_stops_the_service(self):
        apply_access.apply(self.service)
        draft = (self.service / "utils/ownership.js").read_text()
        self.assertIn("// Individual: has relatedParty", draft)
        load = lambda: run("node", "-e", "require('./utils/organizationScope')", cwd=self.service, ok=False).stderr
        self.assertIn("ownership.js is not filled in", load())
        for rules, message in (
            ("{ A: {} }", "needs root, owner or parents"),
            ("{ A: { root: true, references: { b: 'B' } } }", "which is not listed"),
            ("{ A: { root: true }, B: { parents: [{ type: 'A', listedIn: 'b' }] } }", "A.references needs b: B"),
        ):
            (self.service / "utils/ownership.js").write_text(f"module.exports = {{ OWNERSHIP: {rules}, OWNER_ROLE: 'Owner' }};")
            self.assertIn(message, load())

    @unittest.skipUnless(NODE, "needs node, npm and MongoDB")
    def test_passes_the_bundled_access_test(self):
        apply_access.apply(self.service, HERE / "tmf632/ownership.js")
        run("npm", "install", "--no-audit", "--no-fund", cwd=self.service)
        tests = self.tmp / "source/PartyManagement/tests"
        shutil.copytree(SKILL / "templates/tests", tests)
        shutil.copy(HERE / "tmf632/access.test.config.json", tests)
        self.node_test(tests, "access.test.js")

    def refused(self, message):
        before = {f: f.read_bytes() for f in self.service.rglob("*") if f.is_file()}
        with self.assertRaisesRegex(apply_access.CannotApply, message):
            apply_access.apply(self.service)
        self.assertEqual(before, {f: f.read_bytes() for f in self.service.rglob("*") if f.is_file()})

    def test_refuses_what_needs_a_person(self):
        index, individual = self.service / "index.js", self.service / "service/IndividualService.js"
        texts = {f: f.read_text() for f in (index, individual)}
        individual.write_text(texts[individual] + "\nexports.updateIndividual = function(req, res, next) {\n  x();\n};\n")
        self.refused("PUT")
        individual.write_text(texts[individual])
        index.write_text(texts[index].replace("app.use(middleware.swaggerMetadata());", ""))
        self.refused("index.js: .*swaggerMetadata")
        index.write_text(texts[index])
        (self.service / "utils/compatStorage.js").write_text("")
        self.refused("merged by hand")
        (self.service / "utils/compatStorage.js").unlink()
        for f in (self.service / "service").glob("*.js"):
            f.write_text(f.read_text().replace("notificationUtils.register(", "other("))
        self.refused("notificationUtils.register")


@unittest.skipUnless(HELM, "needs helm")
class Chart(Base):
    def render(self, chart, mode, *more, ok=True):
        r = run(HELM, "template", "r1", str(chart), "--set", f"security.authorization.mode={mode}", *more, ok=ok)
        return r if not ok else re.sub(r"(?m)^\s*#.*\n", "", r.stdout)

    @unittest.skipUnless(BEFORE and HAS_ACCESS, "needs git history, and a Service Catalog with access control")
    def test_service_catalog_gives_the_chart_of_today(self):
        chart = self.checkout("charts/ServiceCatalogManagement", commit=BEFORE) / "charts/ServiceCatalogManagement"
        apply_chart.apply(chart, ["svcatapi", "svcqualapi"])
        images = lambda s: re.sub(r"(?m)^(\s+(?:image|version): ).*", r"\1x", s)
        for mode in ("off", "log", "enforce"):
            self.assertEqual(images(self.render(chart, mode)), images(self.render(REPO / "charts/ServiceCatalogManagement", mode)), mode)

    def test_party_management(self):
        chart = self.checkout("charts/PartyManagement") / "charts/PartyManagement"
        before = self.render(chart, "off").splitlines()
        self.assertEqual(apply_chart.apply(chart, ["partymanagementapi"], dry_run=True)[0], apply_chart.apply(chart, ["partymanagementapi"])[0])
        self.assertEqual(apply_chart.apply(chart, ["partymanagementapi"])[0], [], "second run")

        after = self.render(chart, "off").splitlines()
        gone, new = [], []
        for change, i, j, k, m in difflib.SequenceMatcher(None, before, after, autojunk=False).get_opcodes():
            if change == "insert":
                new += after[k:m]  # the identity settings, if the chart had none
            elif change != "equal":
                gone += zip(before[i:j], after[k:m], strict=True)
        self.assertEqual([b.strip() for _, b in gone], ["path: /healthz"] * 2, "the probes of the API and of the TMF672 API")
        self.assertEqual(any("name: IDENTITY_DIR" in line for line in new), not any("name: IDENTITY_DIR" in line for line in before))
        self.assertFalse([line for line in new if "AUTHORIZATION" in line])
        for mode in ("off", "log", "enforce"):
            run(HELM, "lint", str(chart), "--set", f"security.authorization.mode={mode}")
        docs = [d for d in yaml.safe_load_all(self.render(chart, "enforce")) if d]
        self.assertFalse([d for d in docs if d["kind"] == "Job"])
        self.assertNotRegex(self.render(chart, "enforce").lower(), "keycloak|realms|resource_access", "knows no product")
        # Kubernetes refuses a variable that ends up under volumeMounts. Helm does not notice it
        containers = [c for d in docs if d["kind"] == "Deployment" for c in d["spec"]["template"]["spec"]["containers"]]
        self.assertEqual({key for c in containers for mount in c.get("volumeMounts", []) for key in mount} - {"name", "mountPath", "readOnly"}, set())
        self.assertTrue(any("AUTHORIZATION_MODE" in [e["name"] for e in c.get("env", [])] and c.get("volumeMounts") for c in containers))
        self.assertEqual({d["spec"]["type"] for d in docs if d["kind"] == "Service"}, {"ClusterIP"})
        roles = next(d for d in docs if d["kind"] == "Component")["spec"]["securityFunction"]["componentRole"]
        self.assertEqual([r["name"] for r in roles], ["canvasRole", "permissionsAdministrator"])

        for more in (["--set", "permissionspec.enabled=false"], ["--set", "security.authorization.mode=on"]):
            self.assertNotEqual(self.render(chart, "enforce", *more, ok=False).returncode, 0, more)

    def test_refuses_a_name_that_is_not_there(self):
        chart = self.checkout("charts/PartyManagement") / "charts/PartyManagement"
        with self.assertRaisesRegex(apply_chart.CannotApply, "found 0 files"):
            apply_chart.apply(chart, ["individualapi"])
        self.assertFalse((chart / "templates/_authorization.tpl").exists())


if __name__ == "__main__":
    unittest.main()
