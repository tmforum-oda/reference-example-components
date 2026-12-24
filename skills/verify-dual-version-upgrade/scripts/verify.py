#!/usr/bin/env python3
"""Check a dual-version upgrade on a running ODA Canvas (spec 4.5, steps 3-5).

    # before the upgrade, with the previous chart installed and seeded:
    python verify.py snapshot --suite <bdd> --compat <compat> --seeded seeded.json --out before.json
    # after `helm upgrade` to the new chart:
    python verify.py check    --suite <bdd> --compat <compat> --seeded seeded.json --before before.json --out results.json
    python verify.py overlap  --suite <bdd> --compat <compat> --before before.json --out overlap.json

Options shared by all: --release r1, --namespace components, --gateway https://localhost,
--mongo-deployment <release>-mongodb, --database tmf, --hub-collection HUB.

snapshot records what the upgrade must keep: the Helm revision, the ExposedAPI UIDs,
the deployments and Jobs, the API's hub listeners and, for the overlap check, the raw
stored form of one seeded document of each kind (converted, quarantined, dropped,
unconvertible).

check compares the release with the snapshot and reads the seed back:

- the ExposedAPIs kept their UIDs; the new ones are listed and must be ready;
- which deployments rolled; whether each Job is untouched or replaced;
- the listeners: one per callback, none duplicated;
- the migration log line, `<api> migration done: N converted (Q with quarantined
  attributes...), F left unchanged...`, against the seed: N = converted + quarantined + dropped,
  Q = quarantined, F = unconvertible; and the MigrationQuarantine records;
- the compatibility counter with operation="migration";
- every seeded document through v4 and v5: converted and quarantined ones read through
  both (the quarantined attribute gone), and a dropped one is stored converted without
  the dropped value; an unconvertible one is served by v4 and
  refused by v5 with 500 ...-UNMIGRATED;
- a change through v4 and one through v5 each add one to the business-event counter.

overlap writes copies of the snapshot's raw v4 documents straight into MongoDB (what
the old v4 pod writes during the rolling update, after the new one has migrated) and
reads them through v5: they must be converted, quarantined, dropped or refused like the seed.
The copies are deleted afterwards (--keep to leave them).

Each command prints a table and writes JSON; the exit code is 1 when a check failed.
"""
import argparse
import json
import re
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")   # Windows consoles

MIGRATION = re.compile(r"(\S+) migration done: (\d+) converted \((\d+) with quarantined attributes(?:, (\d+) given [^)]*)?\), "
                       r"(\d+) left unchanged(?:, (\d+) skipped)?")


# ------------------------------------------------------------------ plumbing

def run(cmd, check=True, stdin=None):
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", input=stdin)
    if check and r.returncode:
        raise SystemExit(f"{' '.join(cmd[:4])}...: {r.stderr.strip()[:500]}")
    return r.stdout


def kget(a, kind):
    return json.loads(run(["kubectl", "get", kind, "-n", a.namespace, "-o", "json"]))["items"]


def mongo(a, js):
    """Runs a mongo shell script that prints one JSON value."""
    cmd = ["kubectl", "exec", "-i", "-n", a.namespace, f"deploy/{a.mongo_deployment}", "--"]
    for shell in ("mongo", "mongosh"):
        r = subprocess.run(cmd + [shell, a.database, "--quiet"], capture_output=True, text=True, encoding="utf-8", input=js)
        if r.returncode == 0:
            lines = [l for l in r.stdout.splitlines() if l.strip()]
            return json.loads(lines[-1]) if lines else None
    raise SystemExit(f"mongo: {r.stderr.strip()[:500]}")


def http(method, url, body=None, content_type="application/json"):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={"Accept": "application/json", "Content-Type": content_type})
    ctx = ssl._create_unverified_context() if re.match(r"https://(localhost|127\.0\.0\.1)", url) else None
    try:
        with urllib.request.urlopen(req, context=ctx, timeout=30) as r:
            text = r.read().decode()
            return r.status, (json.loads(text) if text.strip().startswith(("{", "[")) else text), dict(r.headers)
    except urllib.error.HTTPError as e:
        text = e.read().decode()
        try:
            return e.code, json.loads(text), dict(e.headers)
        except ValueError:
            return e.code, text, dict(e.headers)


class Ctx:
    def __init__(self, a):
        self.a = a
        self.suite = json.loads((Path(a.suite) / "bdd.config.json").read_text(encoding="utf-8"))
        self.cc = json.loads((Path(a.compat) / "compat.config.json").read_text(encoding="utf-8"))
        self.component = f"{a.release}-{self.suite['componentName']}"
        self.base = {v: f"{a.gateway.rstrip('/')}/{self.component}{p}" for v, p in self.suite["basePaths"].items()}
        self.metrics_url = a.metrics_url or f"{a.gateway.rstrip('/')}/{self.component}/metrics"

    def url(self, version, resource, id=None):
        seg = self.suite["resources"][resource][version]["path"]
        return f"{self.base[version]}/{seg}" + (f"/{id}" if id else "")

    def collection(self, resource):
        return self.cc["resources"][resource]["collection"]

    def v5_type(self, resource):
        v5 = self.suite["resources"][resource]["v5"]
        return v5.get("type") or v5["schema"]


def counters(ctx, suffix):
    status, text, _ = http("GET", ctx.metrics_url)
    if status != 200 or not isinstance(text, str):
        return None
    out = []
    for line in text.splitlines():
        m = re.match(r"^(\w+)\{([^}]*)\}\s+([\d.e+]+)$", line)
        if m and m.group(1).endswith(suffix):
            out.append((dict(re.findall(r'(\w+)="([^"]*)"', m.group(2))), float(m.group(3))))
    return out


def table(rows):
    w = max(len(r[0]) for r in rows)
    return "\n".join(f"{'PASS' if ok is True else 'FAIL' if ok is False else 'info'}  {name.ljust(w)}  {detail}" for name, ok, detail in rows)


def finish(rows, out, extra=None):
    print(table(rows))
    data = {"checks": [{"check": n, "ok": ok, "detail": d} for n, ok, d in rows]}
    data.update(extra or {})
    Path(out).write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    return 1 if any(ok is False for _, ok, _ in rows) else 0


# ------------------------------------------------------------------ snapshot

def state(ctx):
    a = ctx.a
    rel = [r for r in json.loads(run(["helm", "list", "-n", a.namespace, "-o", "json"])) if r["name"] == a.release]
    owned = lambda i: i["metadata"]["name"].startswith(f"{a.release}-")
    exposed = {i["metadata"]["name"]: {"uid": i["metadata"]["uid"], "ready": bool((i.get("status") or {}).get("implementation", {}).get("ready")),
                                       "url": (i.get("status") or {}).get("apiStatus", {}).get("url")}
               for i in kget(a, "exposedapis") if owned(i)}
    deps = {i["metadata"]["name"]: {"uid": i["metadata"]["uid"], "images": [c["image"] for c in i["spec"]["template"]["spec"]["containers"]],
                                    "template": json.dumps(i["spec"]["template"], sort_keys=True)}
            for i in kget(a, "deployments") if owned(i)}
    jobs = {i["metadata"]["name"]: {"uid": i["metadata"]["uid"], "images": [c["image"] for c in i["spec"]["template"]["spec"]["containers"]]}
            for i in kget(a, "jobs") if owned(i)}
    group = ctx.cc.get("apiName", "")
    hub = mongo(a, f"print(JSON.stringify(db.getCollection('{a.hub_collection}').find({{}}, {{_id: 0}}).toArray()))") or []
    # the hub collection is shared by the component's APIs; this API's listeners carry
    # its name (tmf-api/productCatalogManagement), the others only the component's
    hub = [h for h in hub if group and group in str(h.get("_serviceGroup", "")) + str(h.get("query", ""))]
    return {"helm": rel[0] if rel else None, "exposedapis": exposed, "deployments": deps, "jobs": jobs, "hub": hub}


def snapshot(a):
    ctx = Ctx(a)
    snap = state(ctx)
    seeded = json.loads(Path(a.seeded).read_text(encoding="utf-8"))
    legacy = {}
    for d in seeded["documents"]:
        if d["expect"] in legacy:
            continue
        doc = mongo(a, f"print(JSON.stringify(db.getCollection('{ctx.collection(d['resource'])}').findOne({{id: {json.dumps(d['id'])}}}, {{_id: 0}})))")
        if doc:
            legacy[d["expect"]] = {"resource": d["resource"], "doc": doc, "seeded": d}
    snap["legacy"] = legacy
    Path(a.out).write_text(json.dumps(snap, indent=2) + "\n", encoding="utf-8")
    print(f"snapshot: helm revision {snap['helm'] and snap['helm']['revision']} ({snap['helm'] and snap['helm']['chart']}), "
          f"{len(snap['exposedapis'])} ExposedAPIs, {len(snap['deployments'])} deployments, {len(snap['jobs'])} Jobs, "
          f"{len(snap['hub'])} listener(s), raw documents for {sorted(legacy)}")
    return 0


# ------------------------------------------------------------------ check

def attr_at(doc, path):
    """Values at an indexed path ('a[0].b'), or [] when absent."""
    cur = [doc]
    for seg in path.split("."):
        m = re.match(r"^(.*?)(\[(\d+)\])?$", seg)
        nxt = []
        for c in cur:
            if isinstance(c, list):
                c = c[0] if c else None
            if isinstance(c, dict) and m.group(1) in c:
                v = c[m.group(1)]
                nxt.append(v[int(m.group(3))] if m.group(2) and isinstance(v, list) and len(v) > int(m.group(3)) else v)
        cur = nxt
    return cur


def business_events(ctx):
    series = counters(ctx, "_api_counter")
    return None if series is None else sum(v for _, v in series)


def wait_for(fn, target, seconds=30):
    end = time.time() + seconds
    v = fn()
    while v is not None and v < target and time.time() < end:
        time.sleep(2)
        v = fn()
    return v


def check(a):
    ctx = Ctx(a)
    before = json.loads(Path(a.before).read_text(encoding="utf-8"))
    seeded = json.loads(Path(a.seeded).read_text(encoding="utf-8"))
    after = state(ctx)
    rows = []

    # Release, ExposedAPIs, workloads
    hb, ha = before["helm"] or {}, after["helm"] or {}
    rows.append(("helm upgrade", ha.get("status") == "deployed" and ha.get("revision", 0) > hb.get("revision", 0),
                 f"{hb.get('chart')} rev {hb.get('revision')} -> {ha.get('chart')} rev {ha.get('revision')} ({ha.get('status')})"))
    changed = [n for n, e in before["exposedapis"].items() if after["exposedapis"].get(n, {}).get("uid") != e["uid"]]
    rows.append(("ExposedAPI UIDs kept", not changed, f"{len(before['exposedapis']) - len(changed)}/{len(before['exposedapis'])} kept"
                 + (f"; changed or gone: {', '.join(changed)}" if changed else "")))
    new = {n: e for n, e in after["exposedapis"].items() if n not in before["exposedapis"]}
    rows.append(("new ExposedAPIs ready", all(e["ready"] for e in new.values()) if new else None,
                 ", ".join(f"{n} ({'ready' if e['ready'] else 'NOT ready'})" for n, e in new.items()) or "none"))
    notready = [n for n, e in after["exposedapis"].items() if not e["ready"]]
    rows.append(("all ExposedAPIs ready", not notready, ", ".join(notready) or f"{len(after['exposedapis'])} ready"))
    rolled = [n for n, d in before["deployments"].items() if n in after["deployments"] and after["deployments"][n]["template"] != d["template"]]
    gone = [n for n in before["deployments"] if n not in after["deployments"]]
    added = [n for n in after["deployments"] if n not in before["deployments"]]
    rows.append(("deployments", None, f"rolled: {', '.join(rolled) or 'none'}; added: {', '.join(added) or 'none'}; removed: {', '.join(gone) or 'none'}"))
    jobs = [f"{n} {'untouched' if after['jobs'].get(n, {}).get('uid') == j['uid'] else 'replaced' if n in after['jobs'] else 'removed'}"
            for n, j in before["jobs"].items()]
    rows.append(("Jobs", None, "; ".join(jobs) or "none"))

    # Listeners
    by_cb = {}
    for h in after["hub"]:
        by_cb.setdefault(h.get("callback"), []).append(h)
    dup = {cb: len(v) for cb, v in by_cb.items() if len(v) > 1}
    rows.append(("listeners", not dup and len(after["hub"]) >= len(before["hub"]),
                 f"{len(before['hub'])} before, {len(after['hub'])} after" + (f"; duplicated: {dup}" if dup else "")
                 + "".join(f"; {cb}{' (_apiVersion ' + str(v[0]['_apiVersion']) + ')' if '_apiVersion' in v[0] else ''}" for cb, v in by_cb.items())))

    # Migration log and quarantine
    docs = seeded["documents"]
    want = {"converted": sum(d["expect"] in ("converted", "quarantined", "dropped") for d in docs),
            "quarantined": sum(d["expect"] == "quarantined" for d in docs), "failed": sum(d["expect"] == "unconvertible" for d in docs)}
    # every running pod of the release (`kubectl logs deploy/x` may pick a pod of the
    # old ReplicaSet that is still terminating); the migration may still be running
    found, end = None, time.time() + 90
    while not found and time.time() < end:
        for pod in kget(a, "pods"):
            name = pod["metadata"]["name"]
            if not name.startswith(f"{a.release}-") or pod["status"].get("phase") != "Running" or pod["metadata"].get("deletionTimestamp"):
                continue
            logs = run(["kubectl", "logs", name, "-n", a.namespace, "--all-containers", "--tail", "5000"], check=False)
            m = list(MIGRATION.finditer(logs))
            if m:
                found = (name, m[0], logs)
                break
        if not found:
            time.sleep(5)
    if not found:
        rows.append(("migration log line", False, "no deployment logged '<api> migration done: ...'"))
    else:
        name, m, logs = found
        got = {"converted": int(m.group(2)), "quarantined": int(m.group(3)), "failed": int(m.group(5))}
        rows.append(("migration log line", got == want, f"{name}: {m.group(0)}  (seed expects {want['converted']} converted, "
                                                         f"{want['quarantined']} quarantined, {want['failed']} left unchanged)"))
        extra_runs = len(list(MIGRATION.finditer(logs))) - 1
        if extra_runs:
            rows.append(("later migration runs", None, f"{extra_runs} more line(s) in the same log"))
    qids = [d["id"] for d in docs if d["expect"] == "quarantined"]
    q = mongo(a, f"print(JSON.stringify(db.MigrationQuarantine.find({{id: {{$in: {json.dumps(qids)}}}}}, {{_id: 0}}).toArray()))") or []
    qby = {r["id"]: r for r in q}
    missing = []
    for d in docs:
        if d["expect"] != "quarantined":
            continue
        rec = qby.get(d["id"])
        removed = [x.get("path", "") for x in (rec or {}).get("removed", [])]
        for p in d.get("quarantined", []):
            leaf = re.sub(r"\[\d+\]", "", p).split(".")[-1]
            if not any(re.sub(r"\[\d+\]", "", r).split(".")[-1] == leaf for r in removed):
                missing.append(f"{d['row']} {p} (has: {', '.join(removed) or 'no record'})")
    rows.append(("MigrationQuarantine records", not missing, f"{len(q)}/{len(qids)} records" + (f"; missing: {'; '.join(missing)}" if missing else "")))

    # Compatibility counter
    series = counters(ctx, "_compatibility_total")
    if series is None:
        rows.append(("compatibility counter", False, f"no metrics at {ctx.metrics_url}"))
    else:
        mig = {}
        for labels, v in series:
            if labels.get("operation") == "migration":
                mig[labels.get("code")] = mig.get(labels.get("code"), 0) + v
        nq = sum(len(d.get("quarantined", [])) for d in docs if d["expect"] == "quarantined")
        ok = mig.get("W-V4ONLY-QUARANTINED", 0) >= nq and sum(v for c, v in mig.items() if not c.startswith("W-")) >= want["failed"]
        rows.append(("compatibility counter (migration)", ok, ", ".join(f"{c} x{int(v)}" for c, v in sorted(mig.items())) or "no migration series"))

    # Reads
    problems, counts = [], {}
    for d in docs:
        r = d["resource"]
        s4, b4, h4 = http("GET", ctx.url("v4", r, d["id"]))
        s5, b5, h5 = http("GET", ctx.url("v5", r, d["id"]))
        e = d["expect"]
        ok = s4 == 200
        why = f"v4 {s4}"
        if e in ("converted", "quarantined", "dropped"):
            ok = ok and s5 == 200
            why += f", v5 {s5}"
            if e == "quarantined" and s4 == 200:
                left = [p for p in d.get("quarantined", []) if attr_at(b4, p)]
                if left:
                    ok, why = False, why + f", v4 still has {left}"
            if e == "dropped":
                # the stored document, not a read: a read could hide a value the migration kept
                stored = mongo(a, f"print(JSON.stringify(db.getCollection('{ctx.collection(r)}').findOne({{id: {json.dumps(d['id'])}}}, {{_id: 0}})))") or {}
                left = [p for p in d.get("dropped", []) if attr_at(stored, p)]
                if "_schema" not in stored or left:
                    ok, why = False, why + (", stored NOT converted" if "_schema" not in stored else f", still stored: {left}")
            warn = h4.get("X-TMF-Compatibility-Warning") or h4.get("x-tmf-compatibility-warning")
            if warn and e == "converted":
                why += f", v4 warns {warn[:80]}"
        else:
            code = b5.get("code", "") if isinstance(b5, dict) else str(b5)
            ok = ok and s5 == 500 and "UNMIGRATED" in str(code)
            why += f", v5 {s5} {code}"
        counts[e] = counts.get(e, [0, 0])
        counts[e][0] += 1
        counts[e][1] += ok
        if not ok:
            problems.append((e, f"{r}/{d['id']} ({d.get('row') or d.get('key')}): {why}"))
    for e, (n, okn) in sorted(counts.items()):
        rows.append((f"read back: {e}", okn == n, f"{okn}/{n}" + ("; " + "; ".join(p for k, p in problems if k == e)[:800] if okn != n else "")))

    # Business events through both versions
    target = next((d for d in docs if d["expect"] == "converted"), None)
    if target and not a.no_events:
        start = business_events(ctx)
        if start is None:
            rows.append(("business events", False, f"no _api_counter at {ctx.metrics_url}"))
        else:
            r = target["resource"]
            # the suite's name attribute: both versions have it (TMF632's Individual has no description)
            attr = ctx.suite["resources"][r].get("nameAttr", "name")
            s4, b4, _ = http("PATCH", ctx.url("v4", r, target["id"]), {attr: "Changed through v4 (upgrade check)"})
            n4 = wait_for(lambda: business_events(ctx), start + 1)
            s5, b5, _ = http("PATCH", ctx.url("v5", r, target["id"]), {"@type": ctx.v5_type(r), attr: "Changed through v5 (upgrade check)"},
                            content_type="application/merge-patch+json")
            n5 = wait_for(lambda: business_events(ctx), n4 + 1)
            rows.append(("business events", s4 == 200 and s5 == 200 and n4 == start + 1 and n5 == n4 + 1,
                         f"v4 PATCH {s4}: counter {int(start)} -> {int(n4)}; v5 PATCH {s5}: -> {int(n5)}"
                         + ("; v5 sent no event: does the v5 service publish events to its hub listeners?" if s5 == 200 and n5 == n4 else "")
                         + ("; v4 sent no event" if s4 == 200 and n4 == start else "")
                         + (f"; v4 said {str(b4)[:150]}" if s4 != 200 else "") + (f"; v5 said {str(b5)[:150]}" if s5 != 200 else "")))
    return finish(rows, a.out, {"after": {k: v for k, v in after.items() if k != "deployments"}})


# ------------------------------------------------------------------ overlap

def overlap(a):
    ctx = Ctx(a)
    before = json.loads(Path(a.before).read_text(encoding="utf-8"))
    rows, made = [], []
    for e, item in sorted(before.get("legacy", {}).items()):
        r, doc = item["resource"], dict(item["doc"])
        old = doc["id"]
        doc["id"] = f"overlap-{old}"
        for k, v in list(doc.items()):
            if isinstance(v, str) and old in v and k != "id":
                doc[k] = v.replace(old, doc["id"])
        doc.pop("_schema", None)
        coll = ctx.collection(r)
        mongo(a, f"db.getCollection('{coll}').deleteMany({{id: {json.dumps(doc['id'])}}}); "
                 f"db.getCollection('{coll}').insertOne({json.dumps(doc)}); print(JSON.stringify(1))")
        made.append((coll, doc["id"]))
        s5, b5, _ = http("GET", ctx.url("v5", r, doc["id"]))
        stored = mongo(a, f"print(JSON.stringify(db.getCollection('{coll}').findOne({{id: {json.dumps(doc['id'])}}}, {{_id: 0}})))") or {}
        if e == "unconvertible":
            s4, _, _ = http("GET", ctx.url("v4", r, doc["id"]))
            code = b5.get("code", "") if isinstance(b5, dict) else ""
            ok = s5 == 500 and "UNMIGRATED" in code and s4 == 200 and "_schema" not in stored
            rows.append((f"overlap: {e} {r}", ok, f"v5 GET {s5} {code}; v4 GET {s4}; stored {'marked' if '_schema' in stored else 'unchanged'}"))
        else:
            ok = s5 == 200 and "_schema" in stored
            detail = f"v5 GET {s5}; stored {'converted' if '_schema' in stored else 'NOT converted'}"
            if e == "quarantined":
                q = mongo(a, f"print(JSON.stringify(db.MigrationQuarantine.findOne({{id: {json.dumps(doc['id'])}}}, {{_id: 0}})))")
                ok = ok and bool(q)
                detail += f"; quarantine record {'with ' + ', '.join(x.get('path', '') for x in q.get('removed', [])) if q else 'MISSING'}"
            if e == "dropped":
                left = [p for p in item["seeded"].get("dropped", []) if attr_at(stored, p)]
                ok = ok and not left
                detail += f"; still stored: {left}" if left else "; dropped value gone"
            rows.append((f"overlap: {e} {r}", ok, detail))
    if not made:
        rows.append(("overlap", False, "the snapshot has no raw documents (run snapshot with --seeded)"))
    if not a.keep:
        for coll, id in made:
            mongo(a, f"db.getCollection('{coll}').deleteMany({{id: {json.dumps(id)}}}); db.MigrationQuarantine.deleteMany({{id: {json.dumps(id)}}}); print(1)")
    return finish(rows, a.out)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("snapshot", "check", "overlap"):
        p = sub.add_parser(name)
        p.add_argument("--suite", required=True, help="the BDD suite folder (bdd.config.json)")
        p.add_argument("--compat", required=True, help="the compat package (compat.config.json)")
        p.add_argument("--release", default="r1")
        p.add_argument("--namespace", default="components")
        p.add_argument("--gateway", default="https://localhost")
        p.add_argument("--metrics-url")
        p.add_argument("--mongo-deployment")
        p.add_argument("--database", default="tmf")
        p.add_argument("--hub-collection", default="HUB")
        p.add_argument("--out", required=True)
        if name in ("snapshot", "check"):
            p.add_argument("--seeded", required=True, help="seeded.json from seed.js")
        if name in ("check", "overlap"):
            p.add_argument("--before", required=True, help="before.json from snapshot")
        if name == "check":
            p.add_argument("--no-events", action="store_true", help="skip the business-event check")
        if name == "overlap":
            p.add_argument("--keep", action="store_true", help="leave the overlap documents in place")
    a = ap.parse_args(argv)
    a.mongo_deployment = a.mongo_deployment or f"{a.release}-mongodb"
    return {"snapshot": snapshot, "check": check, "overlap": overlap}[a.cmd](a)


if __name__ == "__main__":
    sys.exit(main())
