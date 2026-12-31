"""Lists the ODA Components that a user interface can be built on, with their Open APIs and resources.

    python skills/create-ui-component/scripts/components.py [--repo .] [--component <name or path>] [--json]

A component is a Helm chart in charts/, or a file with a Component resource, such as the specification that
TM Forum publishes for a TMFC number. It reads files and changes nothing. Needs PyYAML.
"""
import argparse
import json
import re
import sys
import urllib.request
from pathlib import Path

import yaml


class Loader(getattr(yaml, "CSafeLoader", yaml.SafeLoader)):
    """Leaves dates as text. Some API descriptions have examples with dates that do not exist."""


Loader.yaml_implicit_resolvers = {
    key: [r for r in resolvers if r[0] != "tag:yaml.org,2002:timestamp"]
    for key, resolvers in yaml.SafeLoader.yaml_implicit_resolvers.items()
}

SEGMENTS = ("coreFunction", "securityFunction", "managementFunction")
RELEASE = "RELEASE"
ITEM = re.compile(r"^/([\w-]+)(/\{[^/]+\})?$")
METHODS = ("get", "post", "patch", "delete")


def load_yaml(text):
    return yaml.load(text, Loader)


def value_at(values, dotted):
    for part in dotted.split("."):
        values = values.get(part) if isinstance(values, dict) else None
    return values


def plain_yaml(template, values):
    """A Component template without its Helm expressions. Every optional part is kept, with the condition as x-if."""
    conditions, lines = [], []
    for line in template.splitlines():
        control = re.match(r"^\s*\{\{-?\s*((?:if|else|end|with|range|define)\b|/\*)(.*?)-?\}\}\s*$", line)
        if control:
            word, rest = control.group(1), control.group(2).strip()
            if word in ("if", "with", "range", "define"):
                conditions.append(rest.replace(".Values.", "") if word == "if" else "")
            elif word == "end" and conditions:
                conditions.pop()
            elif word == "else" and conditions:
                conditions[-1] = f"not {conditions[-1]}" if conditions[-1] else ""
            continue
        if line.strip() in ("[]", "{}"):
            continue  # the empty side of an "else"

        def expression(match):
            inner = match.group(1).strip(" -")
            if inner == ".Release.Name":
                return RELEASE
            if re.fullmatch(r"\.Values\.[\w.]+(\s*\|\s*quote)?", inner):
                found = value_at(values, inner.split("|")[0].strip()[len(".Values."):])
                return str(found) if isinstance(found, (str, int, float, bool)) else "x"
            return "x"

        line = re.sub(r"\{\{(.*?)\}\}", expression, line)
        lines.append(line)
        start = re.match(r"^(\s*)- [\w-]+:", line)
        condition = " and ".join(c for c in conditions if c)
        if start and condition:
            lines.append(f'{start.group(1)}  x-if: {json.dumps(condition)}')
    return "\n".join(lines)


def version_of(path, url):
    found = re.search(r"/v(\d+)/?$", path or "") or re.search(r"v(\d+)\.\d", url or "")
    return f"v{found.group(1)}" if found else None


def apis_of(component):
    """The Open APIs that a Component exposes: one for each version, because each has a specification of its own."""
    found = []
    for segment in SEGMENTS:
        for api in ((component["spec"].get(segment) or {}).get("exposedAPIs") or []):
            specifications = api.get("specification") or [{}]
            if isinstance(specifications, dict):
                specifications = [specifications]
            for each in specifications:
                merged = {**api, **each}
                if merged.get("apiType", "openapi") != "openapi" or not str(api.get("id", "")).startswith("TMF") or not merged.get("url"):
                    continue
                found.append({
                    "segment": segment, "name": api["name"], "id": api["id"], "specification": merged["url"],
                    "service": strip_release(merged.get("implementation")), "path": merged.get("path"), "port": merged.get("port", 8080),
                    "version": version_of(merged.get("path"), merged["url"]), "optional": merged.get("x-if"),
                })
    ids = [a["id"] for a in found]
    for api in found:
        several = ids.count(api["id"]) > 1
        api["choice"] = f'{api["id"]}:{api["version"]}' if several else api["id"]
    return found


def strip_release(name):
    return name[len(RELEASE) + 1:] if name and name.startswith(f"{RELEASE}-") else None


def base_path(document):
    if document.get("basePath"):
        return document["basePath"]
    server = (document.get("servers") or [{}])[0]
    url = server.get("url", "")
    for name, variable in (server.get("variables") or {}).items():
        url = url.replace(f"{{{name}}}", str(variable.get("default", "")))
    return re.sub(r"^\w+://[^/]+", "", url)


def descriptions(repo):
    """Every API description in source/, by the last two parts of its base path, such as productInventory/v4."""
    found = {}
    for file in sorted((repo / "source").glob("*/**/api/*.y*ml")):
        parts = file.relative_to(repo).parts
        if "node_modules" in parts or "tests" in parts:
            continue
        head = file.read_text(encoding="utf-8", errors="replace")
        base = re.search(r"^basePath:\s*['\"]?([^'\"\s]+)", head, re.M)
        base = base.group(1) if base else base_path(load_yaml(head))
        found.setdefault("/".join(base.strip("/").split("/")[-2:]), []).append((file, base))
    return found


def source_of(repo, folder, api, known):
    """The description of an API in this repository, and how its service publishes it."""
    tail = "/".join((api["path"] or "").strip("/").split("/")[-2:])
    files = sorted(known.get(tail, []), key=lambda entry: folder not in entry[0].parts)
    if not files:
        return {}
    file, base = files[0]
    service = file.parent.parent
    code = "\n".join(f.read_text(encoding="utf-8", errors="replace") for f in [service / "index.js", service / "app.js"] if f.exists())
    docs = None
    if "basePath + '/api-docs'" in code:
        docs = "/api-docs"
    elif "basePath + 'api-docs'" in code:
        docs = "/api-docs" if base.endswith("/") else "api-docs"  # some services lack the slash
    return {"file": str(file.relative_to(repo)), "docs": docs, "entryPoint": (service / "utils" / "entrypoint.js").exists() or "_links" in code}


def resources_in(document):
    """[{path, operations, skipped}] for each resource. Paths under another resource are not supported."""
    found, skipped = {}, []
    for path, operations in document.get("paths", {}).items():
        if re.match(r"^/(hub|listener|notification|client)\b", path):
            continue
        match = ITEM.match(path)
        methods = [m.upper() for m in METHODS if m in operations]
        if not match:
            skipped.append(path)
            continue
        kept = [m for m in methods if (m in ("PATCH", "DELETE") if match.group(2) else m in ("GET", "POST"))]
        entry = found.setdefault(match.group(1), [])
        entry.extend(m for m in kept if m not in entry)
    order = ("GET", "POST", "PATCH", "DELETE")
    usable = [{"path": path, "operations": [m for m in order if m in ops]} for path, ops in found.items() if "GET" in ops]
    return usable, skipped + [f"/{path}" for path, ops in found.items() if "GET" not in ops]


def fetch(url):
    with urllib.request.urlopen(url, timeout=60) as response:
        return response.read().decode("utf-8")


def read_document(text):
    return json.loads(text) if text.lstrip().startswith("{") else load_yaml(text)


def read_chart(repo, chart, known):
    template = next(iter(sorted((chart / "templates").glob("component-*.y*ml"))), None)
    if not template:
        return None
    values = load_yaml((chart / "values.yaml").read_text(encoding="utf-8"))
    component = load_yaml(plain_yaml(template.read_text(encoding="utf-8"), values))
    result = read_component(component, chart.name)
    result["accessControl"] = bool(value_at(values, "security.authorization"))
    for api in result["apis"]:
        api.update(source_of(repo, chart.name, api, known))
    return result


def read_component(component, folder):
    metadata = component["spec"]["componentMetadata"]
    people = metadata.get("maintainers") or metadata.get("owners") or [{}]
    return {
        "folder": folder, "code": metadata.get("id"), "name": str(metadata.get("name", folder)),
        "maintainer": {"name": people[0].get("name", ""), "email": people[0].get("email", "")}, "accessControl": False, "apis": apis_of(component),
    }


def find_component(repo, wanted, known):
    """By folder, TMFC number or name, or the path of a file with a Component resource."""
    if Path(wanted).suffix in (".yaml", ".yml"):
        text = Path(wanted).read_text(encoding="utf-8")
        component = next(d for d in yaml.load_all(plain_yaml(text, {}), Loader) if d and d.get("kind") == "Component")
        return read_component(component, component["spec"]["componentMetadata"]["name"])
    for component in all_components(repo, known):
        if wanted.lower() in (component["folder"].lower(), component["name"].lower(), str(component["code"]).lower()):
            return component
    raise SystemExit(f"There is no component {wanted}. Run components.py to see them, or give the path of its Component file.")


def all_components(repo, known):
    charts = (read_chart(repo, chart, known) for chart in sorted((repo / "charts").iterdir()) if (chart / "values.yaml").exists())
    return [c for c in charts if c and any(a["segment"] == "coreFunction" for a in c["apis"])]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--repo", default=".", type=Path)
    parser.add_argument("--component", action="append", help="only this one; may be repeated")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    known = descriptions(args.repo)
    components = [find_component(args.repo, c, known) for c in args.component] if args.component else all_components(args.repo, known)
    for component in components:
        for api in component["apis"]:
            if api.get("file"):
                usable, skipped = resources_in(load_yaml((args.repo / api["file"]).read_text(encoding="utf-8")))
                api.update(resources=[r["path"] for r in usable], skipped=skipped)
    if args.json:
        json.dump(components, sys.stdout, indent=2)
        return
    for component in components:
        checks = "can check tokens and roles" if component["accessControl"] else "checks no tokens"
        print(f'{component["code"]} {component["folder"]}: {checks}')
        for api in component["apis"]:
            notes = [f'only if {api["optional"]}'] if api["optional"] else []
            notes += [f'not usable: {", ".join(api["skipped"])}'] if api.get("skipped") else []
            resources = ", ".join(api["resources"]) if "resources" in api else "description not in this repository"
            print(f'  {api["choice"]:<11} {api["name"]}: {resources}{" (" + "; ".join(notes) + ")" if notes else ""}')


if __name__ == "__main__":
    main()
