"""Offline tests of the verify scripts (T14). The Canvas run itself is in tasks.md.

    cd skills/verify-dual-version-upgrade && python -m unittest discover tests
"""
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))
import verify  # noqa: E402
from make_seed import make_seed  # noqa: E402
from postrender import render  # noqa: E402

SWAGGER = {
    "swagger": "2.0",
    "definitions": {
        "Thing": {"properties": {"id": {"type": "string"}, "name": {"type": "string"}, "constraint": {"type": "array", "items": {"$ref": "#/definitions/ConstraintRef"}},
                                 "part": {"type": "array", "items": {"$ref": "#/definitions/Part"}}}},
        "Thing_Create": {"required": ["name", "kind"], "properties": {"name": {"type": "string"}, "kind": {"type": "string"}, "status": {"type": "string"},
                                                                      "constraint": {"type": "array", "items": {"$ref": "#/definitions/ConstraintRef"}},
                                                                      "part": {"type": "array", "items": {"$ref": "#/definitions/Part"}}}},
        "ConstraintRef": {"required": ["id"], "properties": {"id": {"type": "string"}, "href": {"type": "string"}}},
        "Part": {"properties": {"valueFrom": {"type": "string"}, "amount": {"type": "number"}, "seq": {"type": "integer"}}},
    },
}
ROWS = [
    {"id": "T1", "kind": "v4-only-attr", "resource": "thing", "v4Path": "constraint", "code": "X-COMPAT-422-V4ONLY-ATTR"},
    {"id": "T2", "kind": "v4-only-attr", "resource": "thing", "v4Path": "part[].seq", "code": "X-COMPAT-422-V4ONLY-ATTR"},
    {"id": "T3", "kind": "v4-only-attr", "resource": "thing", "v4Path": "a description, not a path", "code": "X-COMPAT-422-V4ONLY-ATTR"},
    {"id": "T4", "kind": "type-change", "resource": "thing", "v4Path": "part[].valueFrom", "v4": "string", "v5": "integer", "code": "X-COMPAT-422-RANGE"},
    {"id": "T5", "kind": "type-change", "resource": "thing", "v4Path": "part[].amount", "v4": "number", "v5": "integer", "code": "X-COMPAT-422-TYPE"},
    {"id": "T6", "kind": "rename", "resource": "thing", "v4Path": "name", "v5Path": "name"},
    {"id": "T7", "kind": "v4-only-drop", "resource": "thing", "v4Path": "part[].amount"},
]


class MakeSeed(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="seed-"))
        (self.tmp / "swagger.json").write_text(json.dumps(SWAGGER), encoding="utf-8")
        cfg = {"api": "X", "versions": ["v4", "v5"], "specFiles": {"v4": "swagger.json"},
               "resources": {"thing": {"v4": {"path": "thing", "schema": "Thing", "create": "Thing_Create", "defaults": {"kind": "k"}},
                                       "v5": {"path": "thing", "schema": "Thing", "defaults": {"kind": "k5", "status": "active", "only5": 1}}}}}
        (self.tmp / "bdd.config.json").write_text(json.dumps(cfg), encoding="utf-8")
        (self.tmp / "matrix.json").write_text(json.dumps({"rows": ROWS}), encoding="utf-8")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_one_quarantined_document_per_v4_only_row_and_one_unconvertible(self):
        seed = make_seed(self.tmp, self.tmp / "matrix.json")
        docs = {d["row"]: d for d in seed["documents"]}
        self.assertEqual(sorted(docs), ["T1", "T2", "T4", "T7"])
        self.assertEqual(docs["T1"]["expect"], "quarantined")
        self.assertEqual(docs["T1"]["body"], {"constraint": [{"id": "bdd id"}], "status": "active"},
                         "name and the v4 defaults are left to seed.js; v5 defaults v4 also has are added")
        self.assertEqual(docs["T2"]["quarantined"], ["part[0].seq"])
        self.assertEqual(docs["T4"], {"row": "T4", "resource": "thing", "expect": "unconvertible", "code": "X-COMPAT-422-RANGE",
                                      "path": "part[0].valueFrom", "body": {"part": [{"valueFrom": "Unlimited"}], "status": "active"}})
        self.assertEqual([s[0] for s in seed["skipped"]], ["T3"])
        self.assertEqual({k: docs["T7"][k] for k in ("expect", "dropped")}, {"expect": "dropped", "dropped": ["part[0].amount"]},
                         "a v4-only-drop row gets a document the migration must convert without the value")
        self.assertNotIn("quarantined", docs["T7"])

    def test_rows_keep_only_the_given_rows_and_unknown_rows_fail(self):
        seed = make_seed(self.tmp, self.tmp / "matrix.json", rows=["T2", "T4"])
        self.assertEqual([d["row"] for d in seed["documents"]], ["T2", "T4"])
        with self.assertRaises(SystemExit):
            make_seed(self.tmp, self.tmp / "matrix.json", rows=["T9"])

    def test_no_unconvertible_documents_when_asked(self):
        seed = make_seed(self.tmp, self.tmp / "matrix.json", unconvertible=0)
        self.assertEqual([d["expect"] for d in seed["documents"]], ["quarantined", "quarantined", "dropped"])


class Verify(unittest.TestCase):
    def test_the_migration_line_of_both_formats(self):
        m = verify.MIGRATION.search('TMF620 migration done: 33 converted (2 with quarantined attributes, 0 given lifecycleStatus '
                                    '"In design" because they had none), 1 left unchanged, 0 skipped. catalog 2/0')
        self.assertEqual((m.group(1), m.group(2), m.group(3), m.group(5)), ("TMF620", "33", "2", "1"))
        m = verify.MIGRATION.search("TMF632 migration done: 7 converted (1 with quarantined attributes), 0 left unchanged")
        self.assertEqual((m.group(2), m.group(3), m.group(5)), ("7", "1", "0"))

    def test_attr_at_follows_indexed_paths(self):
        doc = {"a": [{"b": {"c": 1}}, {"b": {"c": 2}}], "d": [{"e": []}]}
        self.assertEqual(verify.attr_at(doc, "a[1].b.c"), [2])
        self.assertEqual(verify.attr_at(doc, "a[0].b"), [{"c": 1}])
        self.assertEqual(verify.attr_at(doc, "a[0].x"), [])
        self.assertEqual(verify.attr_at(doc, "d[0].e[0].f"), [])

    def test_table_marks_pass_fail_and_info(self):
        t = verify.table([("a", True, "x"), ("bb", False, "y"), ("c", None, "z")])
        self.assertEqual(t.splitlines(), ["PASS  a   x", "FAIL  bb  y", "info  c   z"])


class PostRender(unittest.TestCase):
    def test_every_pull_policy_becomes_if_not_present(self):
        text = "a:\n  imagePullPolicy: Always\nb:\n  imagePullPolicy: \"Always\"\nc:\n  imagePullPolicy: Never\n"
        self.assertEqual(render(text), "a:\n  imagePullPolicy: IfNotPresent\nb:\n  imagePullPolicy: IfNotPresent\nc:\n  imagePullPolicy: Never\n")

    def test_runs_as_a_helm_post_renderer(self):
        r = subprocess.run([sys.executable, str(SCRIPTS / "postrender.py")], input="imagePullPolicy: Always\n", capture_output=True, text=True)
        self.assertEqual(r.stdout, "imagePullPolicy: IfNotPresent\n")


class Report(unittest.TestCase):
    def test_table_and_draft_from_the_run_files(self):
        import report
        tmp = Path(tempfile.mkdtemp(prefix="report-"))
        try:
            (tmp / "results.json").write_text(json.dumps({"checks": [{"check": "ExposedAPI UIDs kept", "ok": True, "detail": "4/4 kept"},
                                                                     {"check": "Jobs", "ok": None, "detail": "a | b"},
                                                                     {"check": "read back: converted", "ok": True, "detail": "4/4"},
                                                                     {"check": "read back: dropped", "ok": True, "detail": "1/1"}]}), encoding="utf-8")
            (tmp / "bdd.json").write_text(json.dumps([{"elements": [
                {"type": "background", "name": "bg", "steps": [{"result": {"status": "passed"}}]},
                {"type": "scenario", "name": "S1", "steps": [{"hidden": True, "result": {"status": "passed"}}, {"result": {"status": "passed"}}]},
                {"type": "scenario", "name": "S2", "steps": [{"result": {"status": "failed"}}, {"result": {"status": "skipped"}}]}]}]), encoding="utf-8")
            (tmp / "ctk.json").write_text(json.dumps({"requests": 44, "requestsFailed": 0, "assertions": 10, "assertionsFailed": 0}), encoding="utf-8")
            code = report.main(["--api", "TMF620", "--component", "PC", "--previous", "1.4.6", "--new", "1.5.0", "--results", str(tmp / "results.json"),
                                "--bdd", str(tmp / "bdd.json"), "--ctk", str(tmp / "ctk.json"), "--note", "a finding", "--out", str(tmp / "out")])
            table = (tmp / "out" / "results-table.md").read_text(encoding="utf-8")
            self.assertEqual(code, 1, "a failed scenario fails the report")
            self.assertIn("| ExposedAPI UIDs kept | ✅ | 4/4 kept |", table)
            self.assertIn("| Jobs | – | a \| b |", table)
            self.assertIn("| BDD suite through the Canvas gateway, seed present | ❌ | 1/2 scenarios (3 steps); failed: S2 |", table)
            self.assertIn("| v4 CTK, seed present | ✅ | 44/44 requests, 10/10 assertions |", table)
            self.assertIn("- a finding", table)
            draft = (tmp / "out" / "write-up.md").read_text(encoding="utf-8")
            self.assertIn("1 check(s) failed", draft)
            self.assertIn("Nothing has been posted", draft)
            self.assertIn("(4 test-data documents, 1 document with a v4-only value the migration drops)", draft,
                          "the draft describes the seed that was used")
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class CypressCtk(unittest.TestCase):
    def test_mochawesome_report_is_summarised_per_test(self):
        import ctk
        tmp = Path(tempfile.mkdtemp(prefix="ctk-"))
        try:
            (tmp / "index.json").write_text(json.dumps({"stats": {"tests": 3, "failures": 1, "pending": 0}, "results": [{"tests": [], "suites": [
                {"title": "TMF632 POST", "tests": [{"title": "Individual", "state": "passed"}, {"title": "Organization", "state": "passed"}],
                 "suites": [{"title": "GET", "tests": [{"title": "by id", "state": "failed", "fail": True,
                                                        "err": {"message": "expected 404 to equal 200\nat line 3"}}], "suites": []}]}]}]}), encoding="utf-8")
            s = ctk.summarise_cypress(tmp / "index.json")
            self.assertEqual((s["requests"], s["requestsFailed"], s["kind"]), (3, 1, "cypress"))
            self.assertEqual(s["failures"], ["TMF632 POST / GET / by id: expected 404 to equal 200"])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


@unittest.skipUnless(shutil.which("node"), "node is needed")
class SeedJs(unittest.TestCase):
    def test_usage_error_without_arguments(self):
        r = subprocess.run(["node", str(SCRIPTS / "seed.js")], capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("usage: seed.js", r.stderr)


if __name__ == "__main__":
    unittest.main()
