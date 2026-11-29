#!/usr/bin/env python3
"""Draft the upgrade seed: v4 documents the migration must quarantine or leave alone.

    python make_seed.py --suite source/<C>/tests/bdd --matrix <matrix.json> --out seed.json
                        [--rows P7,S5,S8] [--unconvertible 1]

The seed has, from the reviewed compatibility matrix:

- one document per `v4-only-attr` row: the smallest v4 body with a value at the row's
  v4 path. The migration must move that value to MigrationQuarantine and convert the
  rest ("quarantined");
- one document per `v4-only-drop` row, with a value at the row's v4 path. The value
  carries no data (an `@type` on an object that isn't Extensible in v5), so the
  migration converts the document and leaves the value out ("dropped");
- by default one document per resource with a `type-change` row whose v4 value can be
  out of range for v5 (string -> integer or number), holding a value that doesn't
  convert ("unconvertible"). The migration must leave it unchanged; v4 still serves it
  and v5 refuses it (500 UNMIGRATED).

`--rows` keeps only the given row ids (to reproduce an earlier run exactly);
`--unconvertible N` changes how many unconvertible documents there are (0 for none).

seed.js writes the suite's test data (every entry, as "converted") and these documents
through the v4 API of the release installed from the previous chart.
"""
import argparse
import json
import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")   # Windows consoles

HERE = Path(__file__).resolve().parent
BDD_SCRIPTS = HERE.parent.parent / "generate-dual-version-bdd-tests" / "scripts"
sys.path.insert(0, str(BDD_SCRIPTS))
sys.path.insert(0, str(HERE.parent.parent / "implement-dual-version-api" / "scripts"))
from samples import Specs, NotSampled  # noqa: E402
from make_v5 import load_spec  # noqa: E402
from generate_features import is_path, indexed, merge  # noqa: E402

UNCONVERTIBLE = {("string", "integer"): "Unlimited", ("string", "number"): "not a number"}


def v4_root(cfg, specs, r):
    v4 = cfg["resources"][r]["v4"]
    return v4.get("create") if v4.get("create") in specs.defs else v4["schema"]


def strip(body, cfg, r):
    """The name and the reviewed defaults are added by seed.js."""
    v4 = cfg["resources"][r]["v4"]
    for k in [cfg["resources"][r].get("nameAttr", "name")] + list(v4.get("defaults", {})):
        body.pop(k, None)
    return body


def realistic(body, cfg, specs, r):
    """Adds the reviewed v5 create defaults that v4 has too (TMF620's priceType): v4 may
    leave them out, but a client that does is unusual, and the CTK expects them in
    responses, so a seed without them fails the CTK for a reason the upgrade didn't cause."""
    v4props = specs.props(specs.get(v4_root(cfg, specs, r)))
    name = cfg["resources"][r].get("nameAttr", "name")   # seed.js names each document
    for k, v in (cfg["resources"][r].get("v5", {}).get("defaults") or {}).items():
        if k in v4props and k not in body and k != name and k not in (cfg["resources"][r]["v4"].get("defaults") or {}):
            body[k] = v
    return body


def make_seed(suite, matrix, rows=None, unconvertible=1):
    suite = Path(suite)
    cfg = json.loads((suite / "bdd.config.json").read_text(encoding="utf-8"))
    if "v4" not in cfg.get("versions", []):
        raise SystemExit("the suite has no v4 API: an upgrade seed is written through v4")
    specs = Specs(load_spec(suite / cfg["specFiles"]["v4"]))
    m = json.loads(Path(matrix).read_text(encoding="utf-8"))
    wanted = set(rows) if rows else None
    docs, skipped = [], []
    per_resource = {}
    for row in m["rows"]:
        if wanted is not None and row["id"] not in wanted:
            continue
        r = row.get("resource")
        if r not in cfg["resources"]:
            continue
        kind = row.get("kind")
        try:
            if kind in ("v4-only-attr", "v4-only-drop"):
                paths = [p.strip() for p in row["v4Path"].split(",")]
                if not all(is_path(p) for p in paths):
                    raise NotSampled("the v4 paths are a description, not paths")
                body = {}
                for p in paths:
                    b, _ = specs.along(v4_root(cfg, specs, r), p, "v4")
                    merge(body, strip(b, cfg, r))
                realistic(body, cfg, specs, r)
                expect = "quarantined" if kind == "v4-only-attr" else "dropped"
                docs.append({"row": row["id"], "resource": r, "expect": expect,
                             expect: [indexed(p) for p in paths], "body": body})
            elif kind == "type-change":
                bad = UNCONVERTIBLE.get((row.get("v4"), row.get("v5")))
                if bad is None:
                    continue
                if wanted is None and (per_resource.get(r, 0) >= 1 or len([d for d in docs if d["expect"] == "unconvertible"]) >= unconvertible):
                    continue
                body, _ = specs.along(v4_root(cfg, specs, r), row["v4Path"], "v4", value=bad)
                docs.append({"row": row["id"], "resource": r, "expect": "unconvertible", "code": row.get("code"),
                             "path": indexed(row["v4Path"]), "body": realistic(strip(body, cfg, r), cfg, specs, r)})
                per_resource[r] = per_resource.get(r, 0) + 1
        except NotSampled as e:
            skipped.append((row["id"], str(e)))
    if wanted is not None:
        missing = wanted - {d["row"] for d in docs} - {s[0] for s in skipped}
        if missing:
            raise SystemExit(f"rows not found or not seedable: {', '.join(sorted(missing))}")
    return {"api": cfg["api"], "matrix": str(matrix), "documents": docs, "skipped": skipped}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--suite", required=True, type=Path, help="the BDD suite folder (with bdd.config.json)")
    ap.add_argument("--matrix", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--rows", help="comma-separated row ids to keep")
    ap.add_argument("--unconvertible", type=int, default=1, help="how many unconvertible documents (default 1)")
    a = ap.parse_args(argv)
    seed = make_seed(a.suite, a.matrix, a.rows.split(",") if a.rows else None, a.unconvertible)
    a.out.write_text(json.dumps(seed, indent=2) + "\n", encoding="utf-8", newline="\n")
    kinds = {}
    for d in seed["documents"]:
        kinds[d["expect"]] = kinds.get(d["expect"], 0) + 1
    print(f"wrote {a.out}: {len(seed['documents'])} documents {kinds}")
    for rid, why in seed["skipped"]:
        print(f"  skipped {rid}: {why}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
