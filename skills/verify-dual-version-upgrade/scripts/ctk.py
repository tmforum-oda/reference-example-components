#!/usr/bin/env python3
"""Run a TM Forum CTK image against an API on the local Canvas, and summarise it.

    python ctk.py --image tmforumorg/tmf620-v4.1.0-ctk:1.0.1 \
                  --url https://localhost/r1-productcatalogmanagement/tmf-api/productCatalogManagement/v4/ \
                  --out ctk-v4 [--payloads payloads.json]

TM Forum's CTK images (tmforumorg/tmfNNN-vX-ctk) read /config/config.json ({url,
headers, payloads}). There are two kinds:

- Newman (most v4 CTKs): the example config is /app/config.json and the report
  /app/reports/jsonResults.json (run with insecure TLS);
- Cypress (newer v5 CTKs, such as TMF632 v5.0.0): the example is /ctk/config.json, its
  URL has no trailing slash, and the reports go to /reports (mochawesome index.json).

This writes the config from the image's own example, with the URL (localhost becomes
host.docker.internal, which the container can reach) and, if given, the payloads
replaced; runs the image; and prints the request (Newman) or test (Cypress) and
assertion counts with each failure. Exit code 1 when anything failed.

Run it with the seed data present: the CTK must pass with the migrated data in place.
"""
import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")   # Windows consoles


def summarise(report):
    r = json.loads(Path(report).read_text(encoding="utf-8"))["run"]
    st = r["stats"]
    failures = [f"{(f.get('source') or {}).get('name', '?')}: {(f.get('error') or {}).get('test') or (f.get('error') or {}).get('message', '')}"
                for f in r.get("failures", [])]
    return {"requests": st["requests"]["total"], "requestsFailed": st["requests"]["failed"],
            "assertions": st["assertions"]["total"], "assertionsFailed": st["assertions"]["failed"], "failures": failures}


def summarise_cypress(report):
    """mochawesome's index.json: each test is one request and its checks."""
    r = json.loads(Path(report).read_text(encoding="utf-8"))
    tests, failures = [], []

    def walk(suite, path):
        for t in suite.get("tests", []):
            tests.append(t)
            if t.get("fail") or t.get("state") == "failed":
                msg = ((t.get("err") or {}).get("message") or "").splitlines()
                failures.append(f"{' / '.join(path + [t.get('title', '?')])}: {msg[0] if msg else ''}"[:300])
        for sub in suite.get("suites", []):
            walk(sub, path + [sub["title"]] if sub.get("title") else path)

    for res in r.get("results", []):
        walk(res, [])
    st = r.get("stats", {})
    total, failed = st.get("tests", len(tests)), st.get("failures", len(failures))
    return {"requests": total, "requestsFailed": failed, "assertions": total, "assertionsFailed": failed,
            "pending": st.get("pending", 0), "skipped": st.get("skipped", 0), "failures": failures, "kind": "cypress"}


def example_config(image):
    """(config, kind): the image's own example config.json and which kind of CTK it is."""
    for path, kind in (("/app/config.json", "newman"), ("/ctk/config.json", "cypress")):
        r = subprocess.run(["docker", "run", "--rm", "--entrypoint", "cat", image, path], capture_output=True, text=True)
        if r.returncode == 0 and r.stdout.strip():
            return json.loads(r.stdout), kind
    raise SystemExit(f"{image}: no /app/config.json or /ctk/config.json, so it isn't a CTK this script knows")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--image", required=True)
    ap.add_argument("--url", required=True, help="the API base URL, ending in /")
    ap.add_argument("--out", required=True, type=Path, help="folder for config.json and the reports")
    ap.add_argument("--payloads", type=Path, help="JSON replacing the image's example payloads")
    ap.add_argument("--token", default="Bearer 1321321")
    a = ap.parse_args(argv)
    out = a.out.resolve()
    (out / "reports").mkdir(parents=True, exist_ok=True)
    example, kind = example_config(a.image)
    url = re.sub(r"^(https?://)(localhost|127\.0\.0\.1)", r"\1host.docker.internal", a.url)
    # Newman joins "<url>resource", Cypress "<url>/resource": follow the image's example
    example["url"] = url.rstrip("/") if kind == "cypress" else (url if url.endswith("/") else url + "/")
    example.setdefault("headers", {})["Authorization"] = a.token
    if a.payloads:
        example["payloads"] = json.loads(a.payloads.read_text(encoding="utf-8"))
    (out / "config.json").write_text(json.dumps(example, indent=2), encoding="utf-8")
    reports = "/reports" if kind == "cypress" else "/app/reports"
    env = ["-e", "NODE_TLS_REJECT_UNAUTHORIZED=0"] if kind == "cypress" else []   # the local gateway's certificate
    r = subprocess.run(["docker", "run", "--rm", *env, "-v", f"{out / 'config.json'}:/config/config.json:ro",
                        "-v", f"{out / 'reports'}:{reports}", a.image], capture_output=True, text=True, encoding="utf-8", errors="replace")
    (out / "ctk.log").write_text(r.stdout + r.stderr, encoding="utf-8")
    report = out / "reports" / ("index.json" if kind == "cypress" else "jsonResults.json")
    if not report.exists():
        print(f"no report: see {out / 'ctk.log'}")
        return 2
    s = summarise_cypress(report) if kind == "cypress" else summarise(report)
    (out / "summary.json").write_text(json.dumps(s, indent=2), encoding="utf-8")
    if kind == "cypress":
        print(f"{a.image} at {example['url']}: {s['requests'] - s['requestsFailed']}/{s['requests']} tests passed"
              + (f", {s['pending']} pending" if s.get("pending") else "") + (f", {s['skipped']} skipped" if s.get("skipped") else ""))
    else:
        print(f"{a.image} at {example['url']}: {s['requests'] - s['requestsFailed']}/{s['requests']} requests, "
              f"{s['assertions'] - s['assertionsFailed']}/{s['assertions']} assertions")
    for f in s["failures"][:30]:
        print(f"  failed: {f}")
    return 1 if s["requestsFailed"] or s["assertionsFailed"] else 0


if __name__ == "__main__":
    sys.exit(main())
