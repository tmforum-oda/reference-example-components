#!/usr/bin/env python3
"""Plan a v4 + v5 retrofit of an existing ODA Component (add-dual-version-api, step 1-2).

    python plan.py --chart charts/PartyManagement [--source source/PartyManagement]
                   [--versions api-versions.json] [--api TMF632] [--json plan.json]

For each core exposed API of the chart it says one of:

- **no**: the API doesn't qualify (find-tmf-api-versions' reason: no v5, TMF672, ...);
- **done**: the chart already exposes it at v4 and v5;
- **elsewhere**: a `specs/*-<tmfxxx>-v4-v5` folder exists on another branch, so the
  work is in progress or done there (TMF620 on feature/87-...);
- **candidate**: it qualifies and nothing has been done, with the default versions (the
  v4 the component runs, the latest v5) and the **rename-release check** (spec §3,
  rule 7): whether the v4 deployment and service are named `...v4`, which Jobs call the
  v4 service (a Job's pod template can't change, so one that must change is renamed),
  whether a Job or the source hard-codes the service name (rule 8: use an env var the
  chart sets) and whether the v4 `POST /hub` is idempotent (the renamed Job registers
  its listener again).

If a rename release is needed, it is listed as its own change, to ship before the
matrix: the dual-version change itself must not rename anything that exists.

`--versions` reads find-tmf-api-versions' JSON; without it the script runs
find-tmf-api-versions on the chart (network, cached for a day).
"""
import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent.parent / "find-tmf-api-versions" / "scripts"))

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

SKIP_DIRS = {"node_modules", ".git", "test", "tests", "reports"}


def render(chart):
    import yaml
    out = subprocess.run(["helm", "template", "r1", str(chart)], capture_output=True, text=True, encoding="utf-8")
    if out.returncode:
        raise SystemExit("helm template failed:\n" + out.stderr)
    return [d for d in yaml.safe_load_all(out.stdout) if isinstance(d, dict)]


def versions_for(chart, path):
    if path:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    import contextlib
    import io
    import tempfile
    import api_versions
    with tempfile.TemporaryDirectory() as d:
        tmp = Path(d) / "api-versions.json"
        with contextlib.redirect_stdout(io.StringIO()):
            api_versions.main(["--chart", str(chart), "--json", str(tmp)])
        return json.loads(tmp.read_text(encoding="utf-8"))


def exposed_entries(component, api_id):
    """The core exposed API entries of the Component for one TMF id."""
    out = []
    for api in (component["spec"].get("coreFunction") or {}).get("exposedAPIs") or []:
        specs = api.get("specification") or []
        urls = " ".join(str(s.get("url", "")) for s in specs if isinstance(s, dict))
        if str(api.get("id", "")) == api_id or api_id in urls:
            out.append(api)
    return out


def spec_versions(entry):
    found = []
    for s in entry.get("specification") or []:
        if isinstance(s, dict):
            m = re.search(r"v?(\d)\.(\d+)\.(\d+)", str(s.get("url", "")).rsplit("/", 1)[-1])
            if m:
                found.append(".".join(m.groups()))
    return found


def implementations(entry):
    names = [entry.get("implementation")] + [s.get("implementation") for s in entry.get("specification") or [] if isinstance(s, dict)]
    return [n for n in names if n]


def elsewhere(api_id):
    pattern = f"specs/*-{api_id.lower()}-v4-v5/*"
    r = subprocess.run(["git", "log", "--all", "--format=%h", "-1", "--", pattern], capture_output=True, text=True)
    sha = r.stdout.strip()
    if not sha:
        return None
    refs = subprocess.run(["git", "branch", "-a", "--contains", sha, "--format=%(refname:short)"], capture_output=True, text=True).stdout.split()
    folder = subprocess.run(["git", "show", "--name-only", "--format=", sha], capture_output=True, text=True).stdout
    m = re.search(rf"specs/[^/\s]*-{api_id.lower()}-v4-v5", folder)
    return {"commit": sha, "branches": refs, "folder": m.group(0) if m else None}


def workload_for(docs, service_name):
    svc = next((d for d in docs if d.get("kind") == "Service" and d["metadata"]["name"] == service_name), None)
    if not svc:
        return None
    sel = (svc.get("spec") or {}).get("selector") or {}
    for d in docs:
        if d.get("kind") in ("Deployment", "StatefulSet"):
            labels = ((d["spec"].get("template") or {}).get("metadata") or {}).get("labels") or {}
            if sel and all(labels.get(k) == v for k, v in sel.items()):
                return d["metadata"]["name"]
    return None


def source_files(source):
    for p in Path(source).rglob("*"):
        if p.is_file() and not (SKIP_DIRS & set(p.parts)) and p.suffix in (".js", ".ts", ".py", ".json", ".yaml", ".yml", ".sh"):
            yield p


def rename_check(docs, entry, source, api):
    """What the rename release has to change before the v5 work, if anything."""
    impl = implementations(entry)
    service = impl[0] if impl else None
    deployment = workload_for(docs, service) if service else None
    base = re.sub(r"^r1-", "", service or "")
    if base.endswith("v4"):
        base = ""   # already named by rule 7: callers of it are fine
    changes, notes = [], []
    if service and not service.endswith("v4"):
        changes.append(f"rename the v4 service {service} -> {service}v4")
    if deployment and not deployment.endswith("v4"):
        changes.append(f"rename the v4 deployment {deployment} -> {re.sub(r'^r1-', 'r1-', deployment)}v4 "
                       "(it is replaced, not rolled: v4 is briefly unavailable)")
    # Jobs and other workloads that call the v4 service
    callers_env, callers_src = [], []
    for d in docs:
        if d.get("kind") not in ("Job", "Deployment", "StatefulSet", "CronJob") or d["metadata"]["name"] in (deployment,):
            continue
        text = json.dumps(d)
        if base and re.search(rf"\b(r1-)?{re.escape(base)}\b(?!v4)", text):
            callers_env.append((d["kind"], d["metadata"]["name"]))
    hardcoded = []
    if source and base:
        pat = re.compile(rf"-{re.escape(base)}(?!v4)\b[:'\"/]")
        for p in source_files(source):
            try:
                t = p.read_text(encoding="utf-8")
            except UnicodeDecodeError:
                continue
            if pat.search(t):
                hardcoded.append(str(p.relative_to(source)).replace("\\", "/"))
    jobs = [d for d in docs if d.get("kind") == "Job"]
    for kind, name in callers_env:
        changes.append(f"{kind} {name} names the v4 service in its spec: point it at {base}v4"
                       + (" and rename the Job (a Job's pod template can't change)" if kind == "Job" else ""))
    if hardcoded:
        changes.append(f"the source hard-codes the v4 service name ({', '.join(hardcoded)}): read it from an env var "
                       f"the chart sets (rule 8), {api}_V4_API_URL")
        # an initialization Job whose code changes gets a new image and env var
        init_code = any("initialization" in h.lower() for h in hardcoded)
        for j in [j["metadata"]["name"] for j in jobs if init_code and "init" in j["metadata"]["name"] and "role" not in j["metadata"]["name"]]:
            changes.append(f"rename the Job {j}: its pod template changes (new env var), and a Job's pod template can't change")
    # POST /hub idempotency in the v4 service
    if source:
        hub = [p for p in source_files(source) if p.name in ("notificationUtils.js", "hub.js", "EventsSubscriptionService.js")]
        v4hub = [p for p in hub if re.search(r"V4Microservice|^(?!.*(Initialization|Role|Metrics|MCP|permission)).*Microservice", str(p.relative_to(source)), re.I)]
        idem = any(re.search(r"idempot|duplicate", p.read_text(encoding="utf-8", errors="ignore"), re.I) for p in v4hub if p.name == "notificationUtils.js")
        if v4hub and not idem and any("rename the Job" in c for c in changes):
            changes.append("make the v4 POST /hub idempotent (an existing listener with the same callback is returned) before the renamed "
                           "Job registers again: see getDuplicateQuery in source/ProductCatalog/partyRoleMicroservice/implementation/utils/notificationUtils.js (#89)")
        elif idem:
            notes.append("the v4 POST /hub is already idempotent")
    folders = [p.name for p in Path(source).iterdir() if p.is_dir() and p.name.endswith("Microservice")] if source and Path(source).exists() else []
    v4folder = next((f for f in folders if base and base.replace("api", "").lower()[:8] in f.lower() and "Initialization" not in f), None)
    if v4folder and "V4Microservice" not in v4folder:
        notes.append(f"the source folder {v4folder} becomes {v4folder.replace('Microservice', 'V4Microservice')} in the dual-version "
                     "change itself (no chart effect, so not part of the rename release)")
    return {"service": service, "deployment": deployment, "changes": changes, "notes": notes, "needed": bool(changes)}


def plan(chart, source=None, versions=None, only=None):
    chart = Path(chart)
    source = Path(source) if source else Path("source") / chart.name
    docs = render(chart)
    component = next(d for d in docs if d.get("kind") == "Component")
    vers = versions_for(chart, versions)
    out = []
    for e in vers["apis"]:
        api = e["api"]
        if only and api not in only:
            continue
        row = {"api": api, "v4": e["v4"], "v5": e["v5"]}
        entries = exposed_entries(component, api)
        running = sorted({v for en in entries for v in spec_versions(en)})
        row["running"] = running
        if not e["qualifies"]:
            row.update(status="no", why=e["reason"])
        elif any(v.startswith("5.") for v in running) and any(v.startswith("4.") for v in running):
            row.update(status="done", why="the chart already exposes it at v4 and v5")
        elif (w := elsewhere(api)):
            row.update(status="elsewhere", why=f"{w['folder'] or 'a v4-v5 spec'} is on {', '.join(w['branches']) or w['commit']} "
                                                f"(commit {w['commit']}): finish or merge that work instead", where=w)
        else:
            v4 = next((v for v in running if v.startswith("4.")), None) or (e["v4"][-1] if e["v4"] else None)
            row.update(status="candidate", why="qualifies, and nothing has been done yet",
                       defaults={"v4": v4, "v5": e["v5"][-1]}, rename=rename_check(docs, entries[0], source, api) if entries else None)
        out.append(row)
    return {"chart": str(chart), "source": str(source), "apis": out}


def show(p):
    lines = [f"# {p['chart']}", "", "API     Status     Why"]
    for r in p["apis"]:
        lines.append(f"{r['api']:<7} {r['status']:<10} {r['why']}")
    cands = [r for r in p["apis"] if r["status"] == "candidate"]
    if not cands:
        lines += ["", "Nothing qualifies that is left to do on this component."]
    for r in cands:
        d = r["defaults"]
        lines += ["", f"## {r['api']}: v4 {d['v4']} (published {', '.join(r['v4'])}) + v5 {d['v5']} (published {', '.join(r['v5'])})"]
        rn = r.get("rename")
        if rn and rn["needed"]:
            lines.append("1. Rename release first (its own chart version, change and PR; spec §3 rule 7):")
            lines += [f"   - {c}" for c in rn["changes"]]
            lines.append("2. Then the compatibility matrix (build-tmf-compatibility-matrix), and stop for its review.")
        else:
            lines.append("1. No rename release needed. Next: the compatibility matrix, then stop for its review.")
        for n in (rn or {}).get("notes", []):
            lines.append(f"   note: {n}")
    return "\n".join(lines)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--chart", required=True)
    ap.add_argument("--source", help="the component's source folder (default source/<chart folder name>)")
    ap.add_argument("--versions", help="find-tmf-api-versions --json output")
    ap.add_argument("--api", nargs="+", help="only these APIs")
    ap.add_argument("--json", help="write the plan here")
    a = ap.parse_args(argv)
    p = plan(a.chart, a.source, a.versions, a.api)
    print(show(p))
    if a.json:
        Path(a.json).write_text(json.dumps(p, indent=2) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
