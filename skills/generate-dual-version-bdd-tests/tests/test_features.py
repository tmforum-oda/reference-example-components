"""Golden tests of the feature generator (T12).

The TMF620 suite (the reviewed config, #87's test data, the reviewed TMF620 matrix):

- every lossy matrix row has a Rule, and the rows the generator can't write are the
  known skeletons;
- the dry run has no undefined steps, and the unit tests pass (support, the test data,
  and every create body in the features against its version's create schema);
- with BDD_LIVE=1, the suite runs against the docker-compose stack (start #88's with
  `docker compose up -d --build --wait` in its tests/bdd folder): every scenario that
  isn't @SkipTest passes.

A v5-only TMF632 suite is generated with drafted test data, and its unit tests pass
(needs TMF632_V5).

    cd skills/generate-dual-version-bdd-tests && python -m unittest tests.test_features
"""
import json
import os
import re
import shutil
import tempfile
import unittest
from pathlib import Path

from test_support_layer import HERE, IMPL, NODE, component, source, node_tests, make_config, instantiate, run_node  # noqa: F401
from generate_features import generate  # noqa: E402

KNOWN_88_DEFECTS = {"O8", "P6"}
SKELETONS_620 = {"G8", "G9", "RP1", "AT1", "CV1", "C1", "O6", "O7"}


def cucumber(suite, *args, env=None):
    cli = suite / "node_modules" / "@cucumber" / "cucumber" / "bin" / "cucumber-js"
    return run_node(["node", str(cli), *args], suite, env)


@unittest.skipUnless(NODE, "node and npm are needed")
class TMF620Features(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="bdd-features-"))
        (cls.tmp / "inputs").mkdir()
        v4, v5 = source("TMF620_V4", cls.tmp / "inputs"), source("TMF620_V5", cls.tmp / "inputs")
        if not (v4 and v5):
            raise unittest.SkipTest("TMF620 specs not found: set TMF620_V4 and TMF620_V5")
        comp, service, compat = component(cls.tmp, v4, v5)
        cls.suite = comp / "tests" / "bdd"
        instantiate(HERE / "tmf620" / "bdd.config.json", cls.suite, "prodcat-v4-dockerfile", "prodcat-v5-dockerfile",
                    "openMetricsMicroservice-dockerfile", project="prodcat-tmf620", package="productcatalog-tmf620-bdd")
        shutil.copytree(HERE / "tmf620" / "testData", cls.suite / "testData")
        shutil.copytree(HERE / "tmf620" / "test", cls.suite / "test", dirs_exist_ok=True)
        cls.matrix = json.loads((IMPL / "tests" / "tmf620" / "matrix.json").read_text(encoding="utf-8"))
        cls.written, cls.coverage = generate(cls.suite, IMPL / "tests" / "tmf620" / "matrix.json", compat)
        cls.unit = node_tests(cls.suite)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_features_written(self):
        names = sorted(Path(w).name for w in self.written)
        self.assertEqual(len(names), 9, names)
        self.assertIn("TMF620-F000-Connectivity.feature", names)
        self.assertIn("TMF620-F007-Compatibility-Boundaries.feature", names)

    def test_every_lossy_row_has_a_rule(self):
        lossy = [r["id"] for r in self.matrix["rows"] if r.get("code") or r.get("warning") or r.get("kind") in ("rename", "id-to-ref")]
        self.assertEqual([c[0] for c in self.coverage], lossy)
        text = (self.suite / "features" / "TMF620-F007-Compatibility-Boundaries.feature").read_text(encoding="utf-8")
        for rid in lossy:
            self.assertRegex(text, rf"\n  Rule: {re.escape(rid)} - ", rid)
        self.assertEqual({rid for rid, skel, _ in self.coverage if skel}, SKELETONS_620)
        self.assertTrue(all(n > 0 for rid, skel, n in self.coverage if not skel))

    def test_unit_tests_pass(self):
        code, passed, detail = self.unit
        self.assertEqual(code, 0, detail)
        self.assertGreaterEqual(passed, 22 + 10 + 1, detail)

    def test_dry_run_has_no_undefined_steps(self):
        r = cucumber(self.suite, "--profile", "all", "--dry-run")
        out = r.stdout + r.stderr
        self.assertEqual(r.returncode, 0, out[-3000:])
        self.assertNotIn("undefined", out)
        n = int(re.search(r"(\d+) scenarios", out).group(1))
        self.assertGreater(n, 200, out[-500:])

    @unittest.skipUnless(os.environ.get("BDD_LIVE") == "1", "set BDD_LIVE=1 with the compose stack running")
    def test_live_against_compose(self):
        env = dict(os.environ)
        cfg = json.loads((HERE / "tmf620" / "bdd.config.json").read_text(encoding="utf-8"))
        comp = f"r1-{cfg['componentName']}"
        env.setdefault("TMF620_V4_BASE_URL", f"http://localhost:18084/{comp}{cfg['basePaths']['v4']}")
        env.setdefault("TMF620_V5_BASE_URL", f"http://localhost:18085/{comp}{cfg['basePaths']['v5']}")
        env.setdefault("PRODCAT_METRICS_URL", f"http://localhost:14000/{comp}/metrics")
        report = self.tmp / "live.json"
        r = cucumber(self.suite, "--profile", "all", "--format", "summary", "--format", f"json:{report}", env=env)
        out = r.stdout + r.stderr
        failed = {e["name"].split(" - ")[0] for f in json.loads(report.read_text(encoding="utf-8")) for e in f["elements"]
                  if any(s["result"]["status"] == "failed" for s in e["steps"])}
        # #88 lets a v4 duration.amount that is not an integer through (the skills' compat
        # package refuses it: 422-TYPE). Every other scenario must pass.
        self.assertTrue(failed <= KNOWN_88_DEFECTS, out[-8000:])
        self.assertIn(" passed)", out)


@unittest.skipUnless(NODE, "node and npm are needed")
class TMF632V5OnlyFeatures(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not os.environ.get("TMF632_V5"):
            raise unittest.SkipTest("set TMF632_V5 to the TMF632 v5 OAS")
        cls.tmp = Path(tempfile.mkdtemp(prefix="bdd-features-632-"))
        comp, service, _ = component(cls.tmp, None, Path(os.environ["TMF632_V5"]), api="TMF632")
        cls.suite = comp / "tests" / "bdd"
        cfg = make_config(service, cls.suite)
        cfg.pop("review", None)
        p = cls.tmp / "bdd.config.json"
        p.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
        instantiate(p, cls.suite, v5_dockerfile="party-v5-dockerfile")
        cls.written, cls.coverage = generate(cls.suite)
        cls.unit = node_tests(cls.suite)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_v5_only_features(self):
        names = sorted(Path(w).name for w in self.written if w.startswith("features/"))
        self.assertEqual(names, ["TMF632-F000-Connectivity.feature", "TMF632-F001-Individual-CRUD.feature",
                                 "TMF632-F002-Organization-CRUD.feature", "TMF632-F003-End-to-End.feature"])
        self.assertEqual(self.coverage, [])
        self.assertTrue((self.suite / "testData" / "test-data.yaml").exists())

    def test_unit_tests_pass(self):
        code, passed, detail = self.unit
        self.assertEqual(code, 0, detail)

    def test_dry_run_has_no_undefined_steps(self):
        # the end-to-end steps say "in v5" / "through v5" here, not "in v4 and v5" (T20 bdd eval 2)
        r = cucumber(self.suite, "--profile", "all", "--dry-run")
        out = r.stdout + r.stderr
        self.assertEqual(r.returncode, 0, out[-3000:])
        self.assertNotIn("undefined", out)


@unittest.skipUnless(NODE, "node and npm are needed")
class TMF632DualFeatures(unittest.TestCase):
    """T13: the TMF632 suite for today's Party Management (its own v4 swagger.yaml), from
    the draft TMF632 matrix, the reviewed config and the Example Telco party data
    (tests/tmf632). Offline: the unit tests pass, the dry run has no undefined steps and
    every lossy row has a Rule. Run against the v4-only service (see SKILL.md), the v4
    scenarios pass and every v5 and compatibility scenario fails."""

    @classmethod
    def setUpClass(cls):
        if not os.environ.get("TMF632_V5"):
            raise unittest.SkipTest("set TMF632_V5 to the TMF632 v5 OAS")
        import sys
        sys.path.insert(0, str(IMPL / "scripts"))
        from generate_rules import generate as generate_rules
        from instantiate import instantiate as instantiate_compat
        from make_v5 import make
        repo = IMPL.parent.parent
        cls.tmp = Path(tempfile.mkdtemp(prefix="bdd-features-632d-"))
        comp = cls.tmp / "source" / "PartyManagement"
        api = comp / "partyManagementMicroservice" / "implementation" / "api"
        api.mkdir(parents=True)
        shutil.copy2(repo / "source" / "PartyManagement" / "partyManagementMicroservice" / "implementation" / "api" / "swagger.yaml", api)
        v5 = cls.tmp / "TMF632-Party_Management-v5.0.0.oas.yaml"
        shutil.copy2(os.environ["TMF632_V5"], v5)
        cls.matrix = IMPL / "tests" / "tmf632" / "matrix.json"   # the generated TMF632 matrix
        generate_rules(cls.matrix, cls.tmp / "gen", api / "swagger.yaml", v5, component_name="r1-partymanagement",
                       spec_paths={"v4": "../../partyManagementMicroservice/implementation/api/swagger.yaml",
                                   "v5": f"../../partyManagementV5Microservice/implementation/api/{v5.name}"})
        compat = instantiate_compat(cls.tmp / "gen" / "compat.config.json", cls.tmp / "gen" / "rules", comp / "shared" / "tmf632-compat")
        service = comp / "partyManagementV5Microservice" / "implementation"
        make(v5, service, compat)
        cls.suite = comp / "tests" / "bdd"
        cls.comp, cls.service = comp, service
        cls.draft = make_config(service, cls.suite, compat)
        instantiate(HERE / "tmf632" / "bdd.config.json", cls.suite, "partymanagement-dockerfile", "partymanagement-v5-dockerfile",
                    "openMetricsMicroservice-dockerfile")
        shutil.copytree(HERE / "tmf632" / "testData", cls.suite / "testData")
        cls.written, cls.coverage = generate(cls.suite, cls.matrix, compat)
        cls.unit = node_tests(cls.suite)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_reviewed_config_matches_the_draft_apart_from_the_review(self):
        reviewed = json.loads((HERE / "tmf632" / "bdd.config.json").read_text(encoding="utf-8"))
        draft = json.loads(json.dumps(self.draft))
        self.assertEqual(len(draft.pop("review")), 5)
        for k in ("individual", "organization"):
            draft["resources"][k]["v5"]["defaults"] = reviewed["resources"][k]["v5"]["defaults"]
            draft["resources"][k]["v4"]["defaults"] = reviewed["resources"][k]["v4"]["defaults"]
        self.assertEqual(draft, reviewed)

    def test_config_for_a_hand_written_service_and_compat_package(self):
        # #87's v5 service and compat package were written by hand: no service.config.json, no
        # compat.config.json. The OAS stands in for the first; generate_rules.py writes the second.
        sc = self.service / "service.config.json"
        v5_spec = self.service / json.loads(sc.read_text(encoding="utf-8"))["specFile"]
        gen = self.comp / "shared" / "generated"   # at the package's depth, so its relative spec paths still resolve
        shutil.copytree(self.tmp / "gen", gen)
        hidden = sc.with_name("service.config.json.hidden")
        sc.rename(hidden)
        try:
            with self.assertRaises(SystemExit):
                make_config(self.service, self.suite, gen)
            cfg = make_config(self.service, self.suite, gen, v5_spec=v5_spec)
        finally:
            hidden.rename(sc)
        self.assertEqual(cfg, self.draft)

    def test_every_lossy_row_has_a_rule(self):
        self.assertEqual(len(self.coverage), 25)
        self.assertEqual({rid for rid, skel, _ in self.coverage if skel}, {"RP1", "CM1", "AT1", "CV1", "I1", "O1"})

    def test_unit_tests_and_dry_run(self):
        code, passed, detail = self.unit
        self.assertEqual(code, 0, detail)
        self.assertGreaterEqual(passed, 14, detail)
        r = cucumber(self.suite, "--profile", "all", "--dry-run")
        out = r.stdout + r.stderr
        self.assertEqual(r.returncode, 0, out[-3000:])
        self.assertNotIn("undefined", out)


class EnumChange(unittest.TestCase):
    """enum-change rows (found in T19, TMF639 administrativeState shutdown -> shuttingDown)."""

    def test_scenarios_for_mapped_and_unmapped_values(self):
        from types import SimpleNamespace
        from generate_features import Compat
        s = SimpleNamespace(api="TMF999", cc={}, matrix={"rows": []}, cfg={"resources": {"thing": {}}}, name_attr=lambda r: "name")
        row = {"id": "T4", "kind": "enum-change", "resource": "thing", "v4Path": "state", "v5Path": "state",
               "v4": "locked, retired, shutdown", "v5": "archived, locked, shuttingDown",
               "valueMap": {"shutdown": "shuttingDown"}, "code": "TMF999-COMPAT-422-ENUM"}
        text = "\n".join(Compat(s).enum_change(row))
        self.assertIn("a v4 state 'shutdown' is stored as the v5 'shuttingDown'", text)
        self.assertIn("| state | shutdown |", text, "the v4 filter uses the v4 value")
        self.assertIn("a v5 state 'shuttingDown' is read through v4 as 'shutdown'", text)
        self.assertIn("a v4 state 'retired' has no v5 value", text)
        self.assertIn("'TMF999-COMPAT-422-ENUM'", text)
        self.assertIn("a v5 state 'archived' has no v4 value", text)
        self.assertIn("'W-ENUM' for 'state'", text)
        self.assertNotIn("'locked'", text, "a value both versions allow needs no scenario")
