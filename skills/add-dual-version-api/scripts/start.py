#!/usr/bin/env python3
"""Write specs/<name>/spec.md and tasks.md for one API from the plan (add-dual-version-api).

    python start.py --plan plan.json --api TMF632 --name 92-partymanagement-tmf632-v4-v5 \
                    [--issue "#92"] [--v4 4.0.0] [--v5 5.0.0] [--out specs] [--force]

The plan comes from plan.py --json. The versions default to the plan's (the v4 the
component runs, the latest v5). The resources section is filled in later from the
matrix. Existing files are kept unless --force.
"""
import argparse
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
TEMPLATES = HERE.parent / "templates"


def chart_version(chart):
    p = Path(chart) / "Chart.yaml"
    m = re.search(r"^version:\s*(\S+)", p.read_text(encoding="utf-8"), re.M) if p.exists() else None
    return m.group(1) if m else "?"


def fill(text, values):
    for k, v in values.items():
        text = text.replace(f"@@{k}@@", v)
    left = sorted(set(re.findall(r"@@[A-Za-z0-9_]+@@", text)))
    if left:
        raise SystemExit(f"unfilled placeholders: {', '.join(left)}")
    return text


def start(plan, api, name, out="specs", issue=None, v4=None, v5=None, force=False):
    row = next((r for r in plan["apis"] if r["api"] == api), None)
    if not row:
        raise SystemExit(f"{api} is not in the plan")
    if row["status"] != "candidate":
        raise SystemExit(f"{api} is not a candidate: {row['status']}: {row['why']}")
    chart = Path(plan["chart"])
    rn = row.get("rename") or {}
    v4 = v4 or row["defaults"]["v4"]
    v5 = v5 or row["defaults"]["v5"]
    if v4 not in row["v4"] or v5 not in row["v5"]:
        raise SystemExit(f"{api} v4 {v4} / v5 {v5}: not published (v4 {row['v4']}, v5 {row['v5']})")
    service = re.sub(r"^r1-", "", rn.get("service") or chart.name.lower())
    if rn.get("needed"):
        status = "**needed first**, as its own chart version and PR (task R1)."
        task = "### R1. Rename release (its own change, before T1)\n" + "\n".join(f"- {c}" for c in rn["changes"]) + \
               "\n- A chart version of its own, with a README \"Upgrading to\" section (as ProductCatalog 1.4.6, #89).\n" \
               "- **Review:** merged and published before T1 starts.\n"
    else:
        status = "not needed: the v4 names already follow rule 7."
        task = ""
    values = {
        "API": api, "api": api.lower(), "V4": v4, "V5": v5, "CHART": chart.name, "CHART_VERSION": chart_version(chart),
        "COMPONENT_TITLE": re.sub(r"(?<=[a-z])(?=[A-Z])", " ", chart.name), "SERVICE": service,
        "V4_DEPLOYMENT": rn.get("deployment") or "?", "RETRIEVED": plan.get("retrieved", "today"),
        "V4_PUBLISHED": ", ".join(row["v4"]), "V5_PUBLISHED": ", ".join(row["v5"]),
        "RENAME_STATUS": status, "RENAME_TASK": task,
        "ISSUE": issue or "no issue yet", "ISSUE_LINE": f"Issue: {issue}." if issue else "Issue: none yet.",
        "RESOURCES": "_(filled in from the matrix at T1)_",
    }
    folder = Path(out) / name
    folder.mkdir(parents=True, exist_ok=True)
    written = []
    for t in ("spec.md", "tasks.md"):
        dest = folder / t
        if dest.exists() and not force:
            continue
        dest.write_text(fill((TEMPLATES / t).read_text(encoding="utf-8"), values), encoding="utf-8", newline="\n")
        written.append(str(dest))
    return written


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--plan", required=True)
    ap.add_argument("--api", required=True)
    ap.add_argument("--name", required=True, help="the specs folder name, e.g. 92-partymanagement-tmf632-v4-v5")
    ap.add_argument("--issue")
    ap.add_argument("--v4")
    ap.add_argument("--v5")
    ap.add_argument("--out", default="specs")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args(argv)
    plan = json.loads(Path(a.plan).read_text(encoding="utf-8"))
    for w in start(plan, a.api.upper(), a.name, a.out, a.issue, a.v4, a.v5, a.force):
        print(f"wrote {w}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
