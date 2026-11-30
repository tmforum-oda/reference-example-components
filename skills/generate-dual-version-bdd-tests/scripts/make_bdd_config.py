#!/usr/bin/env python3
"""Draft bdd.config.json, the description of an API that the BDD suite's support code reads.

    python make_bdd_config.py --v5-service source/<C>/<x>V5Microservice/implementation
                              [--compat source/<C>/shared/<api>-compat]
                              --out source/<C>/tests/bdd [--metrics-env PRODCAT_METRICS_URL]

It reads the v5 service's service.config.json (from implement-dual-version-api's
make_v5.py) and, for a dual-version API, the compat package's compat.config.json. From
the v5 OAS it works out, per resource:

- the v5 @type and *_FVO schema, and the defaults a create body needs beyond name;
- whether lastUpdate is required (the client then sets it);
- the cleanup order: a resource that refers to another is deleted first.

A value the script can't be sure of is listed under "review" with the reason: a
required attribute with no known default, or a cycle in the references. Review those,
change the file, and delete the "review" list before instantiating the suite.

A v5 service not made by make_v5.py (hand-written, as in #87) has no service.config.json.
Give --v5-spec, the v5 OAS the service runs (and --api for a v5-only API): the script
works out the same description from it. A hand-written compat package has no
compat.config.json: generate one from the reviewed matrix with generate_rules.py into a
work folder, and give that folder as --compat (see SKILL.md, step 1).
"""
import argparse
import json
import os
import re
import sys
from pathlib import Path

SKILL = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(SKILL.parent / "implement-dual-version-api" / "scripts"))
from make_v5 import load_spec, schemas, ref_name, properties, service_config  # noqa: E402
sys.path.insert(0, str(Path(__file__).resolve().parent))
from samples import Specs  # noqa: E402


def required(spec, name, seen=None):
    """Required properties of a schema, through $ref and allOf."""
    seen = seen or set()
    if name in seen or name not in schemas(spec):
        return set()
    seen.add(name)
    out = set()

    def walk(node):
        if not isinstance(node, dict):
            return
        if "$ref" in node:
            out.update(required(spec, ref_name(node["$ref"]), seen))
            return
        for part in node.get("allOf", []):
            walk(part)
        out.update(node.get("required") or [])

    walk(schemas(spec)[name])
    return out


def refs_in(spec, name, stop, seen=None):
    """Every schema name reachable from name, without walking into the schemas in stop."""
    seen = seen if seen is not None else set()

    def walk(node):
        if isinstance(node, dict):
            if "$ref" in node:
                n = ref_name(node["$ref"])
                if n not in seen:
                    seen.add(n)
                    if n not in stop and n in schemas(spec):
                        walk(schemas(spec)[n])
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    walk(schemas(spec).get(name, {}))
    return seen


def v4_props(defs, name, seen=None):
    """Properties of a v4 definition, through $ref and allOf."""
    seen = seen or set()
    if name in seen or name not in defs:
        return {}
    seen.add(name)
    out = {}

    def walk(node):
        if "$ref" in node:
            out.update(v4_props(defs, ref_name(node["$ref"]), seen))
            return
        for part in node.get("allOf", []):
            walk(part)
        out.update(node.get("properties") or {})

    walk(defs[name])
    return out


def default_for(spec, prop, schema, lifecycle):
    """(value, reason): reason is None when the value is certain enough."""
    if prop == "lifecycleStatus":
        return lifecycle or "In design", None if lifecycle else "no defaultLifecycleStatus in the compat config"
    s = schema
    if "$ref" in s:
        target = schemas(spec).get(ref_name(s["$ref"]), {})
        if target.get("enum"):
            return target["enum"][0], None
        if target.get("type") == "object" or target.get("allOf") or target.get("properties"):
            props = properties(spec, ref_name(s["$ref"]))
            value = {"@type": re.sub(r"_FVO$", "", ref_name(s["$ref"]))} if "@type" in props else {}
            if "id" in props:
                value["id"] = f"bdd-{prop}"
            return value, f"a reference the test data must point at something real ({ref_name(s['$ref'])})"
        s = target
    if s.get("enum"):
        return s["enum"][0], None
    t = s.get("type")
    if t == "boolean":
        return False, "a required boolean"
    if t in ("integer", "number"):
        return 0, "a required number"
    if t == "array":
        return [], "a required array"
    return f"bdd-{prop}", "a required string with no known default"


def cleanup_order(spec, resources):
    """Kahn's order on 'A refers to B' (A goes first); a cycle is broken at the resource
    that refers to the most others, and reported."""
    types = {key: r["v5"]["schema"] for key, r in resources.items()}
    stop = set(types.values())
    refers = {}
    for key, t in types.items():
        found = refs_in(spec, t, stop)
        refers[key] = {k for k, other in types.items() if k != key and any(
            n in found for n in (f"{other}Ref", f"{other}RefOrValue", f"{other}Ref_FVO", f"{other}RefOrValue_FVO"))}
    order, left, cycles = [], list(resources), []
    while left:
        free = [k for k in left if not any(k in refers[o] for o in left if o != k)]
        if not free:
            k = max(left, key=lambda x: (len(refers[x] & set(left)), -left.index(x)))
            cycles.append(f"{k} <-> {', '.join(sorted(o for o in left if k in refers[o]))}")
            free = [k]
        for k in free:
            order.append(k)
            left.remove(k)
    return order, cycles


def service_description(v5_service: Path, compat: Path | None, v5_spec: Path | None = None, api: str | None = None):
    """The v5 service's service.config.json, or, for a service that make_v5.py didn't write,
    the same description worked out from its v5 OAS."""
    p = v5_service / "service.config.json"
    if p.exists() and not v5_spec:
        return json.loads(p.read_text(encoding="utf-8"))
    if not v5_spec:
        raise SystemExit(f"{v5_service} has no service.config.json (it wasn't made by make_v5.py): "
                         "give --v5-spec, the v5 OAS the service runs")
    v5_spec = Path(v5_spec)
    # a compat.config.json generated into a work folder has no package.json next to it
    package = Path(compat) if compat and (Path(compat) / "package.json").exists() else None
    if compat and not package:
        api = api or json.loads((Path(compat) / "compat.config.json").read_text(encoding="utf-8"))["api"]
    sc = service_config(load_spec(v5_spec), v5_spec.name, package, api, None, None)
    sc["specFile"] = os.path.relpath(v5_spec.resolve(), v5_service.resolve()).replace(os.sep, "/")
    return sc


def make_config(v5_service: Path, out: Path, compat: Path | None = None, metrics_env=None, env_prefix=None,
                v5_spec: Path | None = None, api: str | None = None):
    v5_service, out = Path(v5_service), Path(out)
    sc = service_description(v5_service, compat, v5_spec, api)
    v5_file = v5_service / sc["specFile"]
    spec = load_spec(v5_file)
    rel = lambda p: os.path.relpath(Path(p).resolve(), out.resolve()).replace(os.sep, "/")
    cc = None
    if compat:
        compat = Path(compat)
        cc = json.loads((compat / "compat.config.json").read_text(encoding="utf-8"))
    api = sc["api"]
    cfg = {
        "api": api,
        "envPrefix": env_prefix or api,
        "versions": ["v4", "v5"] if cc else ["v5"],
        "componentName": re.sub(r"^r1-", "", (cc or {}).get("defaultComponentName") or sc["defaultComponentName"]),
        "basePaths": dict(cc["basePaths"]) if cc else {"v5": sc["basePath"]},
        "specFiles": {"v5": rel(v5_file)},
    }
    v4_defs = {}
    if cc:
        cfg["specFiles"] = {"v4": rel(compat / cc["specs"]["v4"]), "v5": rel(v5_file)}
        v4_spec = load_spec(compat / cc["specs"]["v4"])
        v4_defs = v4_spec.get("definitions") or (v4_spec.get("components") or {}).get("schemas") or {}
    if metrics_env:
        cfg["metricsEnv"] = metrics_env
    review = []
    resources = {}
    by_key = {r["key"]: name for name, r in sc["resources"].items()}
    keys = list(cc["resources"]) if cc else list(by_key)
    for key in keys:
        v5def = cc["resources"][key]["v5Def"] if cc else by_key[key]
        r = {}
        if cc:
            c = cc["resources"][key]
            r["v4"] = {"path": c["v4Segment"], "schema": c["v4Def"]}
            if f"{c['v4Def']}_Create" in v4_defs:
                r["v4"]["create"] = f"{c['v4Def']}_Create"
        props = properties(spec, v5def)
        fvo = f"{v5def}_FVO" if f"{v5def}_FVO" in schemas(spec) else None
        req = required(spec, fvo) if fvo else set()
        fprops = properties(spec, fvo) if fvo else props
        defaults = {}
        for p in sorted(req - {"@type", "name", "lastUpdate"}):
            value, reason = default_for(spec, p, fprops.get(p, {}), (cc or sc).get("defaultLifecycleStatus"))
            defaults[p] = value
            if reason:
                review.append(f"resources.{key}.v5.defaults.{p}: {reason}")
        # The suite names a resource (and filters lists) by an attribute both versions have
        v4props = v4_props(v4_defs, cc["resources"][key]["v4Def"]) if cc else None
        in_both = lambda p: p in fprops and (v4props is None or p in v4props)
        if not in_both("name"):
            strings = sorted(p for p in fprops if in_both(p) and (fprops.get(p) or {}).get("type") == "string"
                             and not p.startswith("@") and p not in ("id", "href"))
            strings.sort(key=lambda p: (p not in req, p))
            r["nameAttr"] = strings[0] if strings else "id"
            where = f"{v5def} has no name" if "name" not in fprops else f"the v4 {cc['resources'][key]['v4Def']} has no name"
            review.append(f"resources.{key}.nameAttr: {where}; the suite names it by {r['nameAttr']}")
        if cc and r["v4"].get("create"):
            # what the v4 create schema requires beyond the name (a component's own
            # swagger.yaml may require more than TM Forum's)
            v4s = Specs({"definitions": v4_defs})
            node = v4s.get(r["v4"]["create"])
            v4props = v4s.props(node)
            v4req = [p for p in v4s.required(node) if p not in ("@type", r.get("nameAttr", "name"))]
            if v4req:
                r["v4"]["defaults"] = {p: v4s.leaf(v4props.get(p, {}), p, "v4", 1) for p in v4req}
                for p in v4req:
                    review.append(f"resources.{key}.v4.defaults.{p}: required by {r['v4']['create']}")
        c = cc["resources"][key] if cc else {}
        served = cc["resources"][c["subtypeOf"]]["v5Def"] if c.get("subtypeOf") else v5def   # a subtype is served under its base
        v5 = {"path": sc["resources"][served]["segment"], "schema": v5def, "type": c.get("v5Type") or v5def}
        if fvo:
            v5["fvo"] = fvo
        v5["defaults"] = defaults
        v5["lastUpdate"] = "lastUpdate" in req
        r["v5"] = v5
        resources[key] = r
    cfg["resources"] = resources
    order, cycles = cleanup_order(spec, resources)
    cfg["cleanupOrder"] = order
    for c in cycles:
        review.append(f"cleanupOrder: the resources refer to each other ({c}); check which must be deleted first")
    if review:
        cfg["review"] = review
    return cfg


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--v5-service", required=True, type=Path, help="the v5 service's implementation folder (with service.config.json)")
    ap.add_argument("--v5-spec", type=Path, help="the v5 OAS the service runs, when it has no service.config.json (a hand-written service)")
    ap.add_argument("--api", help="TMFxxx, with --v5-spec and no --compat")
    ap.add_argument("--compat", type=Path, help="the compat package (dual-version APIs)")
    ap.add_argument("--out", required=True, type=Path, help="the BDD suite folder; bdd.config.json is written there")
    ap.add_argument("--metrics-env", help="the environment variable for the metrics URL (default <API>_METRICS_URL)")
    ap.add_argument("--env-prefix", help="the prefix of the suite's environment variables (default the API, e.g. TMF632)")
    a = ap.parse_args(argv)
    cfg = make_config(a.v5_service, a.out, a.compat, a.metrics_env, a.env_prefix, a.v5_spec, a.api)
    a.out.mkdir(parents=True, exist_ok=True)
    (a.out / "bdd.config.json").write_text(json.dumps(cfg, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {a.out / 'bdd.config.json'}: {len(cfg['resources'])} resources")
    for r in cfg.get("review", []):
        print(f"  review: {r}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
