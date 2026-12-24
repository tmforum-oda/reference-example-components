#!/usr/bin/env python3
"""Turn the run's JSON files into the results table for tasks.md and a draft write-up.

    python report.py --api TMF620 --component ProductCatalog --previous 1.4.6 --new 1.5.0 \
                     --results results.json --overlap overlap.json \
                     [--bdd bdd.json] [--ctk ctk-v4/summary.json] [--ctk-v5 ctk-v5/summary.json] \
                     [--note "..."]... --out <work>/report

Writes results-table.md (paste it under the API's upgrade task in tasks.md) and
write-up.md, a draft issue or PR comment for the user to post. It posts nothing.
"""
import argparse
import json
import re
import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")   # Windows consoles


def bdd_summary(path):
    feats = json.loads(Path(path).read_text(encoding="utf-8"))
    scen = passed = steps = 0
    failed = []
    for f in feats:
        for e in f.get("elements", []):
            if e.get("type") == "background":
                continue
            scen += 1
            st = [s["result"]["status"] for s in e.get("steps", []) if not s.get("hidden")]   # hidden: Before/After hooks
            steps += len(st)
            if all(s in ("passed", "skipped") for s in st) and "passed" in st:
                passed += 1
            elif any(s == "failed" for s in st):
                failed.append(e["name"])
    return {"scenarios": scen, "passed": passed, "steps": steps, "failed": failed}


SEED_KINDS = {"converted": "{n} test-data document{s}",
              "quarantined": "{n} document{s} with a v4-only attribute the migration quarantines",
              "dropped": "{n} document{s} with a v4-only value the migration drops",
              "unconvertible": "{n} document{s} that can't be converted"}


def seed_text(rows):
    """What was seeded, from check's "read back: <kind>  ok/n" rows."""
    parts = []
    for kind, text in SEED_KINDS.items():
        row = next((d for name, _, d in rows if name == f"read back: {kind}"), None)
        m = re.match(r"\d+/(\d+)", str(row or ""))
        if m:
            n = int(m.group(1))
            parts.append(text.format(n=n, s="" if n == 1 else "s"))
    return ", ".join(parts) or "the suite's test data"


def status(ok):
    return "✅" if ok is True else "❌" if ok is False else "–"


def build(a):
    results = json.loads(Path(a.results).read_text(encoding="utf-8"))
    rows = [(c["check"], c["ok"], c["detail"]) for c in results["checks"]]
    if a.overlap:
        rows += [(c["check"], c["ok"], c["detail"]) for c in json.loads(Path(a.overlap).read_text(encoding="utf-8"))["checks"]]
    tests = []
    if a.bdd:
        b = bdd_summary(a.bdd)
        tests.append(("BDD suite through the Canvas gateway, seed present", b["passed"] == b["scenarios"],
                      f"{b['passed']}/{b['scenarios']} scenarios ({b['steps']} steps)" + (f"; failed: {'; '.join(b['failed'][:10])}" if b["failed"] else "")))
    for label, p in (("v4 CTK", a.ctk), ("v5 CTK", a.ctk_v5)):
        if p:
            s = json.loads(Path(p).read_text(encoding="utf-8"))
            ok = not s["requestsFailed"] and not s["assertionsFailed"]
            if s.get("kind") == "cypress":   # one count: each test is a request and its checks
                detail = f"{s['requests'] - s['requestsFailed']}/{s['requests']} tests"
            else:
                detail = (f"{s['requests'] - s['requestsFailed']}/{s['requests']} requests, "
                          f"{s['assertions'] - s['assertionsFailed']}/{s['assertions']} assertions")
            tests.append((f"{label}, seed present", ok, detail))
    if not a.ctk_v5:
        tests.append(("v5 CTK", None, "none published by TM Forum for this API"))
    allrows = rows + tests
    esc = lambda t: str(t).replace("|", "\\|")
    table = [f"**Upgrade {a.component} chart {a.previous} → {a.new} on the local Canvas** ({a.api})", "",
             "| Check | Result | Detail |", "| --- | --- | --- |"]
    table += [f"| {esc(n)} | {status(ok)} | {esc(d)} |" for n, ok, d in allrows]
    if a.note:
        table += [""] + [f"- {n}" for n in a.note]
    failed = [n for n, ok, _ in allrows if ok is False]
    verdict = "Every check passed." if not failed else f"{len(failed)} check(s) failed: {', '.join(failed)}."
    write_up = [f"## {a.api} v4/v5 upgrade check: chart {a.previous} → {a.new}", "",
                f"I installed chart {a.previous} on a local ODA Canvas, seeded it through the v4 API ({seed_text(rows)}), "
                f"then upgraded to {a.new} with images built from this branch.", "",
                verdict, ""] + table[2:] + ["", "<!-- Draft for you to edit and post. Nothing has been posted. -->"]
    return "\n".join(table) + "\n", "\n".join(write_up) + "\n", failed


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--api", required=True)
    ap.add_argument("--component", required=True)
    ap.add_argument("--previous", required=True)
    ap.add_argument("--new", required=True)
    ap.add_argument("--results", required=True)
    ap.add_argument("--overlap")
    ap.add_argument("--bdd", help="the suite's cucumber JSON report")
    ap.add_argument("--ctk", help="ctk.py's summary.json for v4")
    ap.add_argument("--ctk-v5", help="ctk.py's summary.json for v5")
    ap.add_argument("--note", action="append", help="a finding to list under the table (repeatable)")
    ap.add_argument("--out", required=True, type=Path)
    a = ap.parse_args(argv)
    table, write_up, failed = build(a)
    a.out.mkdir(parents=True, exist_ok=True)
    (a.out / "results-table.md").write_text(table, encoding="utf-8", newline="\n")
    (a.out / "write-up.md").write_text(write_up, encoding="utf-8", newline="\n")
    print(table)
    print(f"wrote {a.out / 'results-table.md'} and {a.out / 'write-up.md'} (a draft: post it yourself)")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
