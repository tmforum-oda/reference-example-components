#!/usr/bin/env python3
"""Write the BDD suite's support layer from templates/bdd and a reviewed bdd.config.json.

    python instantiate_bdd.py --config source/<C>/tests/bdd/bdd.config.json --out source/<C>/tests/bdd
                              [--v4-dockerfile x-v4-dockerfile] [--v5-dockerfile x-v5-dockerfile]
                              [--metrics-dockerfile openMetricsMicroservice-dockerfile]
                              [--project prodcat-tmf620] [--package productcatalog-tmf620-bdd]
                              [--force]

It writes clients/ (<Api>Client, <Api>V4Client, <Api>V5Client, schemas), support/,
features/step-definition/Hooks.js, cucumber.js, package.json, docker-compose.yaml,
scripts/run-local.js and test/generic.test.js. Feature files, the other step
definitions and testData/ come from generate_features.py and the review of the drafted
test data; this script leaves them alone.

The support files are the same for every API: a fix goes into templates/bdd, then the
suite is instantiated again with --force.
"""
import argparse
import json
import re
import shutil
import sys
from pathlib import Path

SKILL = Path(__file__).resolve().parent.parent
TEMPLATE = SKILL / "templates" / "bdd"
# Files instantiate owns; everything else in the suite folder is left as it is
OWNED = ["clients", "support", "features/step-definition", "cucumber.js", "package.json",
         "docker-compose.yaml", "scripts/run-local.js", "test/generic.test.js", "test/features.test.js", ".gitignore"]


class NotReviewed(Exception):
    pass


def class_prefix(api):
    """'TMF620' -> 'Tmf620'"""
    return api[0].upper() + api[1:].lower()


def block(text, name, keep):
    pattern = rf"# @@{name}_BEGIN@@\n(.*?)# @@{name}_END@@\n"
    return re.sub(pattern, (lambda m: m.group(1)) if keep else "", text, flags=re.S)


def instantiate(config: Path, out: Path, v4_dockerfile=None, v5_dockerfile=None, metrics_dockerfile=None,
                project=None, package=None, description=None, force=False):
    config, out = Path(config), Path(out)
    cfg = json.loads(config.read_text(encoding="utf-8"))
    if cfg.get("review"):
        raise NotReviewed("bdd.config.json still has a 'review' list:\n  " + "\n  ".join(cfg["review"]))
    api = cfg["api"]
    versions = cfg.get("versions", ["v4", "v5"])
    existing = [p for p in OWNED if (out / p).exists() and p != ".gitignore"]
    if existing and not force:
        raise SystemExit(f"{out} already has {', '.join(existing)} (use --force to write them again)")
    ports = dict({"v4": 18084, "v5": 18085, "metrics": 14000, "mongo": 27087}, **(cfg.get("local") or {}).get("ports", {}))
    component = f"r1-{cfg['componentName']}"
    values = {
        "Api": class_prefix(api), "API": api, "api": api.lower(), "ENV": cfg.get("envPrefix") or api,
        "PACKAGE": package or f"{cfg['componentName']}-{api.lower()}-bdd",
        "DESCRIPTION": description or f"BDD tests for the {api} {' and '.join(versions)} APIs",
        "PROJECT": project or f"{cfg['componentName']}-{api.lower()}",
        "COMPONENT": component,
        "V4_DOCKERFILE": v4_dockerfile or "", "V5_DOCKERFILE": v5_dockerfile or "",
        "METRICS_DOCKERFILE": metrics_dockerfile or "",
        "V4_PORT": str(ports["v4"]), "V5_PORT": str(ports["v5"]), "METRICS_PORT": str(ports["metrics"]),
        "MONGO_PORT": str(ports["mongo"]),
    }
    if "v4" in versions and not v4_dockerfile:
        raise SystemExit("--v4-dockerfile is needed for a dual-version suite (docker-compose.yaml)")
    if not v5_dockerfile:
        raise SystemExit("--v5-dockerfile is needed (docker-compose.yaml)")
    for d in ("clients", "support"):
        if (out / d).exists():
            shutil.rmtree(out / d)
    written = []
    for src in sorted(TEMPLATE.rglob("*")):
        if src.is_dir():
            continue
        rel = src.relative_to(TEMPLATE).as_posix().replace("__Api__", values["Api"])
        text = src.read_text(encoding="utf-8")
        if src.name == "docker-compose.yaml":
            text = block(text, "V4", "v4" in versions)
            text = block(text, "METRICS", bool(metrics_dockerfile))
            if not metrics_dockerfile:
                text = text.replace("      METRICS_COMPATIBILITY_URL: http://metrics:4000/compatibility\n", "")
                text = text.replace("      metrics:\n        condition: service_started\n", "")
        for k, v in values.items():
            text = text.replace(f"@@{k}@@", v)
        left = re.findall(r"@@\w+@@", text)
        if left:
            raise SystemExit(f"{rel}: placeholders left: {', '.join(sorted(set(left)))}")
        dest = out / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(text, encoding="utf-8", newline="\n")
        written.append(rel)
    if config.resolve() != (out / "bdd.config.json").resolve():
        shutil.copy2(config, out / "bdd.config.json")
        written.append("bdd.config.json")
    return written


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--v4-dockerfile")
    ap.add_argument("--v5-dockerfile")
    ap.add_argument("--metrics-dockerfile")
    ap.add_argument("--project", help="the docker compose project name")
    ap.add_argument("--package", help="the package.json name")
    ap.add_argument("--description", help="the package.json description")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args(argv)
    try:
        written = instantiate(a.config, a.out, a.v4_dockerfile, a.v5_dockerfile, a.metrics_dockerfile,
                              a.project, a.package, a.description, a.force)
    except NotReviewed as e:
        print(f"not written: {e}", file=sys.stderr)
        return 2
    print(f"wrote {len(written)} files in {a.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
