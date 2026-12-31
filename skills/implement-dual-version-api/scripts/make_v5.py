#!/usr/bin/env python3
"""Write a component's v5 service from templates/v5-service.

    python make_v5.py --spec TMF632-Party_Management-v5.0.0.oas.yaml
                      --out source/<Component>/<x>V5Microservice/implementation
                      [--compat source/<Component>/shared/tmf632-compat]   # dual running
                      [--api TMF632] [--component-name r1-partymanagement]
                      [--resources Individual,Organization] [--tests dir] [--dockerfile path] [--force]

With --compat (dual running), the resources, base paths and storage marker come from
the compat package's compat.config.json, so both services agree on them. Without it
(v5 only, spec §4.3), the resources are every path of the OAS with create, list and
retrieve operations (or --resources).

Writes the template's app.js, index.js, handlers/, utils/ and test/, the OAS into api/
(unchanged), utils/hub.js (from compat-core, for the v5-only event publisher),
service.config.json and package.json, then the API's tests (--tests), and the Dockerfile
when --dockerfile is given (its build context is the component's source folder).
"""
import argparse
import json
import os
import re
import shutil
import sys
from pathlib import Path

import yaml

SKILL = Path(__file__).resolve().parent.parent
TEMPLATE = SKILL / "templates" / "v5-service"
HUB = SKILL / "templates" / "compat-core" / "lib" / "hub.js"
GENERIC_BASES = {"Entity", "Extensible", "Addressable", "EntityRef", "Reference"}


def load_spec(path: Path):
    text = path.read_text(encoding="utf-8")
    return json.loads(text) if path.suffix == ".json" else yaml.safe_load(text)


def schemas(spec):
    return (spec.get("components") or {}).get("schemas") or {}


def ref_name(ref):
    return ref.rsplit("/", 1)[-1]


def properties(spec, name, seen=None):
    """Every property of a schema, through $ref and allOf."""
    seen = seen or set()
    if name in seen or name not in schemas(spec):
        return {}
    seen.add(name)
    out = {}

    def walk(node):
        if not isinstance(node, dict):
            return
        if "$ref" in node:
            out.update(properties(spec, ref_name(node["$ref"]), seen))
            return
        for part in node.get("allOf", []):
            walk(part)
        out.update(node.get("properties") or {})

    walk(schemas(spec)[name])
    return out


def base_type(spec, name):
    """The schema a resource extends (ProductCatalog -> Catalog), for @baseType, or None."""
    parts = schemas(spec).get(name, {}).get("allOf") or []
    if parts and "$ref" in parts[0]:
        base = ref_name(parts[0]["$ref"])
        if base not in GENERIC_BASES:
            return base
    return None


def operations(spec):
    ops = {}
    for p, item in (spec.get("paths") or {}).items():
        for m, op in item.items():
            if isinstance(op, dict) and op.get("operationId"):
                ops[op["operationId"]] = (m, p)
    return ops


def v5_resources(spec):
    """{V5Def: segment} for every path with create, list and retrieve operations."""
    ops = operations(spec)
    out = {}
    for op_id, (m, p) in ops.items():
        mm = re.fullmatch(r"create([A-Z]\w*)", op_id)
        if not mm or m != "post" or not re.fullmatch(r"/\w+", p):
            continue
        name = mm.group(1)
        if f"list{name}" in ops and f"retrieve{name}" in ops and name != "Hub":
            out[name] = p.strip("/")
    return out


def event_names(spec):
    """The v5 event names: the listener operations, ProductCatalogCreateEvent, ..."""
    return sorted(op[0].upper() + op[1:] for op, (m, p) in operations(spec).items() if p.startswith("/listener/"))


def api_name_of(spec):
    """productCatalogManagement: from the servers URL (.../productCatalogManagement/v5/),
    else the title in camel case (Product Inventory -> productInventory)."""
    for s in spec.get("servers") or []:
        url = s.get("url", "")
        for k, v in (s.get("variables") or {}).items():   # TMF639: url '{apiRoot}', the path in its default
            url = url.replace("{" + k + "}", str(v.get("default", "")))
        m = re.search(r"/([A-Za-z]+)/v\d+/?$", url)
        if m:
            return m.group(1)
    words = re.findall(r"[A-Za-z]+", re.sub(r"^\s*TMF\d+\s*", "", spec["info"]["title"]))
    if not words:
        raise SystemExit("cannot tell the API name from the OAS: pass --api-name")
    return words[0][0].lower() + words[0][1:] + "".join(w[0].upper() + w[1:] for w in words[1:])


def service_config(spec, spec_file, compat_dir, api, component_name, only, api_name=None):
    version = str(spec["info"]["version"])
    cfg = {"api": api, "version": version, "specFile": f"api/{spec_file}"}
    resources = {}
    if compat_dir:
        cc = json.loads((compat_dir / "compat.config.json").read_text(encoding="utf-8"))
        name = json.loads((compat_dir / "package.json").read_text(encoding="utf-8"))["name"]
        cfg.update(api=cc["api"], apiName=cc["apiName"], basePath=cc["basePaths"]["v5"],
                   defaultComponentName=cc.get("defaultComponentName") or component_name,
                   compatPackage=name, storageSchema=cc["storageSchema"],
                   matrixUrl=cc.get("matrixUrl"),
                   defaultLifecycleStatus=cc.get("defaultLifecycleStatus"),
                   characteristicValueBase=cc.get("characteristicValueBase"))
        for key, r in cc["resources"].items():
            if r.get("subtypeOf"):   # a v4 view of a v5 subtype (TMF639 physicalResource): v5 serves it under its base
                continue
            resources[r["v5Def"]] = {"key": key, "collection": r.get("collection") or r["v4Def"], "segment": r["v5Segment"]}
    else:
        if not api:
            raise SystemExit("--api is needed without --compat")
        api_name = api_name or api_name_of(spec)
        cfg.update(apiName=api_name, basePath=f"/tmf-api/{api_name}/v5",
                   defaultComponentName=component_name or f"r1-{api_name.lower()}",
                   compatPackage=None, storageSchema=f"{api}-{version}", matrixUrl=None,
                   defaultLifecycleStatus=None, characteristicValueBase=None)
        for name, seg in v5_resources(spec).items():
            resources[name] = {"key": seg, "collection": name, "segment": seg}
    if only:
        missing = [n for n in only if n not in resources]
        if missing:
            raise SystemExit(f"--resources: {', '.join(missing)} not among {', '.join(resources)}")
        resources = {n: resources[n] for n in only}
    if component_name:
        cfg["defaultComponentName"] = component_name
    for name, r in resources.items():
        props = properties(spec, name)
        bt = base_type(spec, name)
        if bt:
            r["baseType"] = bt
        if "lifecycleStatus" not in props:
            r["lifecycleStatus"] = False
        if "lastUpdate" not in props:
            r["lastUpdate"] = False
    cfg["resources"] = resources
    cfg["events"] = event_names(spec)
    return cfg


def make(spec_path: Path, out: Path, compat: Path | None = None, api: str | None = None,
         component_name: str | None = None, only=None, tests: Path | None = None,
         dockerfile: Path | None = None, force=False, api_name=None):
    spec_path, out = Path(spec_path), Path(out)
    compat = Path(compat) if compat else None
    if out.exists() and any(out.iterdir()) and not force:
        raise SystemExit(f"{out} is not empty (use --force to overwrite the template's files)")
    spec = load_spec(spec_path)
    cfg = service_config(spec, spec_path.name, compat, api, component_name, only, api_name)
    if not cfg["resources"]:
        raise SystemExit("no resources: the OAS has no path with create, list and retrieve operations")

    out.mkdir(parents=True, exist_ok=True)
    for item in ("handlers", "utils", "test", "api"):
        if (out / item).exists():
            shutil.rmtree(out / item)
    for item in ("handlers", "utils", "test"):
        shutil.copytree(TEMPLATE / item, out / item)
    for f in ("app.js", "index.js"):
        shutil.copy2(TEMPLATE / f, out / f)
    shutil.copy2(HUB, out / "utils" / "hub.js")
    (out / "api").mkdir()
    shutil.copy2(spec_path, out / "api" / spec_path.name)
    (out / "service.config.json").write_text(json.dumps(cfg, indent=2) + "\n", encoding="utf-8", newline="\n")

    pkg = json.loads((TEMPLATE / "package.json").read_text(encoding="utf-8"))
    pkg["name"] = f"{cfg['api'].lower()}-v5-service"
    pkg["description"] = f"{cfg['api']} v{cfg['version']} API" + (" (dual running with v4)" if compat else " (v5 only)") + ", from implement-dual-version-api"
    if compat:
        rel = os.path.relpath(compat, out).replace(os.sep, "/")
        pkg["dependencies"][cfg["compatPackage"]] = f"file:{rel}"
        pkg["dependencies"] = dict(sorted(pkg["dependencies"].items()))
    (out / "package.json").write_text(json.dumps(pkg, indent=2) + "\n", encoding="utf-8", newline="\n")
    if tests:
        shutil.copytree(tests, out / "test", dirs_exist_ok=True)

    if dockerfile:
        dockerfile = Path(dockerfile)
        context = dockerfile.parent
        text = (TEMPLATE / "Dockerfile").read_text(encoding="utf-8")
        if compat:
            text = text.replace("@@COMPAT_PACKAGE@@", compat.name)
            text = re.sub(r"# @@COMPAT_(BEGIN|END)@@\n", "", text)
        else:
            text = re.sub(r"# @@COMPAT_BEGIN@@\n.*?# @@COMPAT_END@@\n\n?", "", text, flags=re.S)
        service_dir = os.path.relpath(out.parent, context).replace(os.sep, "/")
        text = (text.replace("@@API@@", cfg["api"]).replace("@@COMPONENT_DIR@@", context.name)
                .replace("@@SERVICE_DIR@@", service_dir))
        dockerfile.write_text(text, encoding="utf-8", newline="\n")
    return cfg


def access_controlled(out: Path):
    """The component's services that check access. The new service is next to them."""
    source = Path(out).resolve().parent.parent
    return sorted(f.parent.parent.parent.name for f in source.glob("*/implementation/utils/authorization.js"))


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--spec", required=True, type=Path, help="the official v5 OAS")
    p.add_argument("--out", required=True, type=Path, help="the service's implementation folder")
    p.add_argument("--compat", type=Path, help="the compat package (dual running)")
    p.add_argument("--api", help="TMFxxx (needed without --compat)")
    p.add_argument("--api-name", help="productInventory, ... (v5 only, when the OAS servers URL does not say)")
    p.add_argument("--component-name", help="default COMPONENT_NAME for local runs")
    p.add_argument("--resources", help="comma-separated v5 resource names to serve")
    p.add_argument("--tests", type=Path, help="the API's own tests, copied into test/")
    p.add_argument("--dockerfile", type=Path, help="where to write the Dockerfile (in the component's source folder)")
    p.add_argument("--force", action="store_true")
    a = p.parse_args(argv)
    cfg = make(a.spec, a.out, a.compat, a.api, a.component_name,
               a.resources.split(",") if a.resources else None, a.tests, a.dockerfile, a.force, a.api_name)
    mode = "dual running" if cfg["compatPackage"] else "v5 only"
    print(f"wrote {a.out} ({cfg['api']} v{cfg['version']}, {mode}): {', '.join(cfg['resources'])}; "
          f"next: cd {a.out} && npm install && npm test")
    guarded = access_controlled(a.out)
    if guarded:
        print(f"WARNING: {', '.join(guarded)} checks access, and this v5 service does not: with "
              "security.authorization.mode=enforce, anyone could read and change the same data through v5. "
              "Add the checks before the chart exposes it (references/v5-service.md, 'Access control').", file=sys.stderr)


if __name__ == "__main__":
    sys.exit(main())
