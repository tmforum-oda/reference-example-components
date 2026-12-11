"""Offline tests of the planner and the spec-folder starter (T16).

    cd skills/add-dual-version-api && python -m unittest discover tests

The dry runs against the real charts are in tasks.md (they need helm and the network).
"""
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import plan as P  # noqa: E402
import start as S  # noqa: E402


def svc(name, app):
    return {"kind": "Service", "metadata": {"name": name}, "spec": {"selector": {"app": app}}}


def dep(name, app, env=None):
    return {"kind": "Deployment", "metadata": {"name": name},
            "spec": {"template": {"metadata": {"labels": {"app": app}}, "spec": {"containers": [{"env": env or []}]}}}}


def job(name, env=None):
    return {"kind": "Job", "metadata": {"name": name}, "spec": {"template": {"spec": {"containers": [{"env": env or []}]}}}}


ENTRY = {"name": "party", "specification": [{"url": "https://x/TMF632-Party-v4.0.0.swagger.json"}], "implementation": "r1-partyapi"}


class RenameCheck(unittest.TestCase):
    def setUp(self):
        self.src = Path(tempfile.mkdtemp(prefix="plan-"))
        init = self.src / "partyInitializationMicroservice" / "implementation"
        init.mkdir(parents=True)
        (init / "initialization.js").write_text("const url = 'http://' + releaseName + '-partyapi:8080/x/hub';\n", encoding="utf-8")
        hub = self.src / "partyMicroservice" / "implementation" / "utils"
        hub.mkdir(parents=True)
        (hub / "notificationUtils.js").write_text("function register() { insert(); }\n", encoding="utf-8")

    def tearDown(self):
        shutil.rmtree(self.src, ignore_errors=True)

    def test_a_retrofit_needs_the_rename_release(self):
        docs = [svc("r1-partyapi", "p"), dep("r1-partyapi", "p"), job("r1-partyinitialization"), job("r1-roleinitialization")]
        r = P.rename_check(docs, ENTRY, self.src, "TMF632")
        self.assertTrue(r["needed"])
        text = "\n".join(r["changes"])
        self.assertIn("rename the v4 service r1-partyapi -> r1-partyapiv4", text)
        self.assertIn("rename the v4 deployment r1-partyapi -> r1-partyapiv4", text)
        self.assertIn("TMF632_V4_API_URL", text)
        self.assertIn("rename the Job r1-partyinitialization", text)
        self.assertNotIn("r1-roleinitialization", text)
        self.assertIn("idempotent", text)
        self.assertTrue(any("partyV4Microservice" in n for n in r["notes"]))

    def test_names_that_follow_rule_7_need_nothing(self):
        (self.src / "partyInitializationMicroservice" / "implementation" / "initialization.js").write_text(
            "const url = process.env.TMF632_V4_API_URL;\n", encoding="utf-8")
        (self.src / "partyMicroservice" / "implementation" / "utils" / "notificationUtils.js").write_text(
            "// idempotency: return the existing listener\n", encoding="utf-8")
        entry = dict(ENTRY, implementation="r1-partyapiv4")
        docs = [svc("r1-partyapiv4", "p"), dep("r1-partyapiv4", "p"),
                job("r1-partyinit", [{"name": "TMF632_V4_API_URL", "value": "http://r1-partyapiv4:8080/x"}])]
        r = P.rename_check(docs, entry, self.src, "TMF632")
        self.assertFalse(r["needed"], r["changes"])

    def test_a_job_naming_the_old_service_in_its_env_is_renamed(self):
        docs = [svc("r1-partyapi", "p"), dep("r1-partyapi", "p"),
                job("r1-partyinit", [{"name": "API_URL", "value": "http://r1-partyapi:8080/x"}])]
        r = P.rename_check(docs, ENTRY, None, "TMF632")
        self.assertTrue(any("Job r1-partyinit names the v4 service" in c and "rename the Job" in c for c in r["changes"]), r["changes"])


class Helpers(unittest.TestCase):
    def test_spec_versions_and_exposed_entries(self):
        comp = {"spec": {"coreFunction": {"exposedAPIs": [ENTRY, {"name": "other", "specification": [{"url": "https://x/TMF671-v4.1.0.json"}]}]}}}
        self.assertEqual([e["name"] for e in P.exposed_entries(comp, "TMF632")], ["party"])
        self.assertEqual(P.spec_versions(ENTRY), ["4.0.0"])
        self.assertEqual(P.spec_versions({"specification": [{"url": "a/TMF620-ProductCatalog-v5.0.0.oas.yaml"}, {"url": "b/v4.1.0.json"}]}), ["5.0.0", "4.1.0"])


class Start(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="start-"))
        chart = self.tmp / "charts" / "PartyManagement"
        chart.mkdir(parents=True)
        (chart / "Chart.yaml").write_text("name: x\nversion: 1.0.3\n", encoding="utf-8")
        self.plan = {"chart": str(chart), "apis": [
            {"api": "TMF632", "v4": ["4.0.0"], "v5": ["5.0.0"], "status": "candidate", "defaults": {"v4": "4.0.0", "v5": "5.0.0"},
             "rename": {"needed": True, "service": "r1-partymanagementapi", "deployment": "r1-partymanagementapi",
                        "changes": ["rename the v4 deployment"], "notes": []}},
            {"api": "TMF672", "v4": ["4.0.0"], "v5": ["5.1.0"], "status": "no", "why": "the Canvas requires v5"}]}

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_writes_spec_and_tasks_with_the_rename_task_first(self):
        out = self.tmp / "specs"
        written = S.start(self.plan, "TMF632", "00-partymanagement-tmf632-v4-v5", out, issue="#92")
        self.assertEqual(len(written), 2)
        tasks = (out / "00-partymanagement-tmf632-v4-v5" / "tasks.md").read_text(encoding="utf-8")
        spec = (out / "00-partymanagement-tmf632-v4-v5" / "spec.md").read_text(encoding="utf-8")
        self.assertIn("# Tasks: TMF632 v4 + v5 side by side (#92)", tasks)
        self.assertLess(tasks.index("### R1. Rename release"), tasks.index("### T1. Compatibility matrix"))
        self.assertIn("Chart `PartyManagement` 1.0.3", spec)
        self.assertIn("component.tmf632v5.enabled", spec)
        self.assertNotIn("@@", spec + tasks)
        self.assertEqual(S.start(self.plan, "TMF632", "00-partymanagement-tmf632-v4-v5", out), [], "existing files are kept")

    def test_refuses_what_is_not_a_candidate_or_not_published(self):
        with self.assertRaises(SystemExit):
            S.start(self.plan, "TMF672", "x", self.tmp / "specs")
        with self.assertRaises(SystemExit):
            S.start(self.plan, "TMF632", "x", self.tmp / "specs", v5="5.1.0")


if __name__ == "__main__":
    unittest.main()
