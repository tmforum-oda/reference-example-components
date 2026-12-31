#!/usr/bin/env python3
"""Add the access checks to one Node.js API microservice of an ODA Component.

    python apply_access.py --service source/<Component>/<x>Microservice/implementation
                           [--ownership <reviewed ownership.js>] [--dry-run]

The service is one that create-oda-component writes (swagger-tools, utils/, service/). The script:

1. copies templates/utils into utils/. Files of the same name are replaced;
2. writes utils/ownership.js from --ownership. Without it, and if the service has none, it
   writes a draft that lists the API's resources and stops the service until it is filled in;
3. points create, patch and delete in service/*Service.js at utils/writeResource.js, and any list
   and retrieve that read the database themselves at utils/listResource.js and retrieveResource.js;
4. adds /healthz, the access middleware and the limited entry point to index.js, getResourceId
   to utils/swaggerUtils.js, and jose and axios to package.json.

If a place for an edit is missing, it says which and changes nothing. Run it again on a service
that has the checks and it changes nothing, except for a new --ownership.
"""
import argparse
import json
import re
import sys
from pathlib import Path

import yaml

TEMPLATES = Path(__file__).resolve().parent.parent / "templates"
WRITE_REQUIRE = "const {createResource, patchResource, deleteResource} = require('../utils/writeResource');\n"
READ_REQUIRES = {op: f"const {{{op}Resource}} = require('../utils/{op}Resource');\n" for op in ("list", "retrieve")}
NEEDS = {"jose": "^4.15.9", "axios": "^1.7.3"}


class CannotApply(Exception):
    pass


def insert(text, pattern, new, where, after=True):
    found = re.findall(pattern, text)
    if len(found) != 1:
        raise CannotApply(f"{where} (found {len(found)} times)")
    return re.sub(pattern, lambda m: m.group(0) + new if after else new + m.group(0), text, count=1)


def edit_index(s):
    if "./utils/authorization" in s:
        return s
    # its own statement, because some services declare their modules in one long list
    s = insert(s, r"'use strict';[^\n]*\n", "\nconst authorization = require('./utils/authorization');\n", "index.js: 'use strict'")
    if "/healthz" not in s:
        s = insert(s, r"[ \t]*app\.use\(middleware\.swaggerMetadata\(\)\);\n",
                   "  // For the startup probe, which has no token. The gateway does not expose this path.\n"
                   "  app.use('/healthz', (req, res) => {\n"
                   "    require('./utils/mongoUtils').connect().then(() => 200, () => 503).then(status => {\n"
                   "      res.statusCode = status;\n"
                   "      res.end();\n"
                   "    });\n"
                   "  });\n", "index.js: app.use(middleware.swaggerMetadata())", after=False)
    # before the validation, so that a caller without access learns nothing about the request
    s = insert(s, r"[ \t]*app\.use\(middleware\.swaggerMetadata\(\)\);\n", "  app.use(authorization.middleware);\n",
               "index.js: app.use(middleware.swaggerMetadata())")
    return insert(s, r"[ \t]*app\.use\(swaggerDoc\.basePath, entrypointUtils\.entrypoint\);\n",
                  "  app.use(swaggerDoc.basePath, authorization.entrypoint);\n",
                  "index.js: app.use(swaggerDoc.basePath, entrypointUtils.entrypoint)", after=False)


def edit_swagger_utils(s):
    if "getResourceId" in s:
        return s
    s = insert(s, r"module\.exports = \{[ \t]*\n",
               "// The id path parameter of the request\n"
               "function getResourceId(req) {\n"
               "  return String(req.swagger.params.id.value);\n"
               "}\n\n", "utils/swaggerUtils.js: module.exports", after=False)
    return insert(s, r"module\.exports = \{[ \t]*\n", "                   getResourceId,\n", "utils/swaggerUtils.js: module.exports")


def edit_service(s, name):
    """Returns the text and the operations whose own code was replaced."""
    replaced = []
    for op in ("create", "patch", "delete", "update", "list", "retrieve"):
        for m in list(re.finditer(r"exports\.(" + op + r"[A-Z]\w*) = (?:async )?function\s*\(req, res, next\) \{\n", s)):
            operation = m.group(1)
            start = s.index(m.group(0)) + len(m.group(0))
            end = s.find("\n};", start)
            if end < 0:
                raise CannotApply(f"service/{name}: the end of exports.{operation}")
            if f"{op}Resource(req, res" in s[start:end]:
                continue
            # one that calls listResource or retrieveResource is limited already
            if op in READ_REQUIRES and (f"{op}Resource(req, res" in s[start:end] or ".collection(" not in s[start:end]):
                continue
            if op == "update":
                raise CannotApply(f"service/{name}: exports.{operation} is a PUT, which writeResource.js does not have. Add the checks to it by hand")
            call = f"{op}Resource(req, res);" if op in READ_REQUIRES else f"{op}Resource(req, res, '{operation}');"
            s = s[:start] + "  " + call + s[end:]
            replaced.append(operation)
    requires = "".join(line for op, line in READ_REQUIRES.items()
                       if any(r.startswith(op) for r in replaced) and f"utils/{op}Resource'" not in s)
    if any(not r.startswith(tuple(READ_REQUIRES)) for r in replaced) and "utils/writeResource" not in s:
        requires = WRITE_REQUIRE + requires
    if requires:
        s = insert(s, r"'use strict';[^\n]*\n", "\n" + requires, f"service/{name}: 'use strict'")
    return s, replaced


def edit_package(s):
    pkg = json.loads(s)
    missing = {name: version for name, version in NEEDS.items() if name not in pkg.get("dependencies", {})}
    if not missing:
        return s
    pkg["dependencies"] = dict(sorted({**pkg.get("dependencies", {}), **missing}.items()))
    return json.dumps(pkg, indent=2) + "\n"


def draft_ownership(spec):
    """The resources of the API, for a person to say who owns each."""
    definitions = spec.get("definitions") or {}
    types = []
    for path, operations in (spec.get("paths") or {}).items():
        if path.startswith(("/hub", "/listener")) or "{" in path or "get" not in operations:
            continue
        schema = operations["get"].get("responses", {}).get("200", {}).get("schema", {})
        ref = (schema.get("items") or schema).get("$ref", "")
        if ref:
            types.append(ref.rsplit("/", 1)[-1])
    text = (TEMPLATES / "ownership.js").read_text(encoding="utf-8")
    rows = "\n".join(f"  // {t}: {'has' if 'relatedParty' in (definitions.get(t, {}).get('properties') or {}) else 'no'} relatedParty" for t in dict.fromkeys(types))
    return text.replace("  // @@RESOURCES@@", rows)


def apply(service: Path, ownership: Path | None = None, dry_run=False):
    service = Path(service)
    read = lambda rel: (service / rel).read_text(encoding="utf-8")
    if (service / "utils" / "compatStorage.js").exists() or list((service / "utils").glob("*Storage.js")):
        raise CannotApply("this service stores another API version's format (a *Storage.js file in utils/), "
                          "so its list and retrieve code must be merged by hand (references/source.md)")
    if not (service / "api" / "swagger.yaml").exists():
        raise CannotApply("no api/swagger.yaml, so this is not a service that create-oda-component writes")
    if not any(re.search(r"notificationUtils\.register\(", f.read_text(encoding="utf-8")) for f in (service / "service").glob("*Service.js")):
        raise CannotApply("no service/*Service.js calls notificationUtils.register, so listeners would not be limited. Fix it first")

    changes, notes = {}, []

    def change(rel, text):
        if not (service / rel).exists() or read(rel) != text:
            changes[rel] = text

    for f in sorted((TEMPLATES / "utils").iterdir()):
        rel = f"utils/{f.name}"
        if (service / rel).exists() and read(rel) != f.read_text(encoding="utf-8"):
            notes.append(f"replaced {rel}")
        change(rel, f.read_text(encoding="utf-8"))
    if ownership:
        change("utils/ownership.js", Path(ownership).read_text(encoding="utf-8"))
    elif not (service / "utils" / "ownership.js").exists():
        change("utils/ownership.js", draft_ownership(yaml.safe_load(read("api/swagger.yaml"))))
        notes.append("utils/ownership.js is a draft: the service does not start until it is filled in")
    change("index.js", edit_index(read("index.js")))
    change("utils/swaggerUtils.js", edit_swagger_utils(read("utils/swaggerUtils.js")))
    change("package.json", edit_package(read("package.json")))
    for f in sorted((service / "service").glob("*Service.js")):
        text, replaced = edit_service(f.read_text(encoding="utf-8"), f.name)
        change(f"service/{f.name}", text)
        notes += [f"replaced the code of {op} in service/{f.name}" for op in replaced]
        if ".collection(" in text:
            notes.append(f"service/{f.name} STILL READS OR WRITES THE DATABASE ITSELF, without the access checks. Change it by hand")

    if not dry_run:
        for rel, text in changes.items():
            (service / rel).write_text(text, encoding="utf-8", newline="\n")
    return sorted(changes), notes


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--service", required=True, type=Path, help="the service's implementation folder")
    p.add_argument("--ownership", type=Path, help="the reviewed ownership.js of the component")
    p.add_argument("--dry-run", action="store_true")
    a = p.parse_args(argv)
    try:
        changed, notes = apply(a.service, a.ownership, a.dry_run)
    except CannotApply as e:
        print(f"not applied, nothing changed: {e}", file=sys.stderr)
        return 1
    print(("would change" if a.dry_run else "changed") + f" {len(changed)} files" + "".join(f"\n  {c}" for c in changed))
    if notes:
        print("Compare each of these with git diff, and keep the rules that were the component's own:" + "".join(f"\n  {n}" for n in notes))
    return 0


if __name__ == "__main__":
    sys.exit(main())
