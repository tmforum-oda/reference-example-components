#!/usr/bin/env python3
"""Run a TM Forum CTK image against an API on the local Canvas, and summarise it.

    python ctk.py --image tmforumorg/tmf620-v4.1.0-ctk:1.0.1 \
                  --url https://localhost/r1-productcatalogmanagement/tmf-api/productCatalogManagement/v4/ \
                  --out ctk-v4 [--payloads payloads.json]

TM Forum's CTK images (tmforumorg/tmfNNN-vX-ctk) read /config/config.json ({url,
headers, payloads}) and write reports/jsonResults.json (Newman, run with insecure TLS).
This writes the config from the image's own example, with the URL (localhost becomes
host.docker.internal, which the container can reach) and, if given, the payloads
replaced; runs the image; and prints the request and assertion counts with each
failure. Exit code 1 when anything failed.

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
    example = json.loads(subprocess.run(["docker", "run", "--rm", "--entrypoint", "cat", a.image, "/app/config.json"],
                                        capture_output=True, text=True, check=True).stdout)
    url = re.sub(r"^(https?://)(localhost|127\.0\.0\.1)", r"\1host.docker.internal", a.url)
    example["url"] = url if url.endswith("/") else url + "/"
    example.setdefault("headers", {})["Authorization"] = a.token
    if a.payloads:
        example["payloads"] = json.loads(a.payloads.read_text(encoding="utf-8"))
    (out / "config.json").write_text(json.dumps(example, indent=2), encoding="utf-8")
    r = subprocess.run(["docker", "run", "--rm", "-v", f"{out / 'config.json'}:/config/config.json:ro",
                        "-v", f"{out / 'reports'}:/app/reports", a.image], capture_output=True, text=True, encoding="utf-8", errors="replace")
    (out / "ctk.log").write_text(r.stdout + r.stderr, encoding="utf-8")
    report = out / "reports" / "jsonResults.json"
    if not report.exists():
        print(f"no report: see {out / 'ctk.log'}")
        return 2
    s = summarise(report)
    (out / "summary.json").write_text(json.dumps(s, indent=2), encoding="utf-8")
    print(f"{a.image} at {example['url']}: {s['requests'] - s['requestsFailed']}/{s['requests']} requests, "
          f"{s['assertions'] - s['assertionsFailed']}/{s['assertions']} assertions")
    for f in s["failures"][:30]:
        print(f"  failed: {f}")
    return 1 if s["requestsFailed"] or s["assertionsFailed"] else 0


if __name__ == "__main__":
    sys.exit(main())
