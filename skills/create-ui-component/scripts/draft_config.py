"""Drafts the configuration of a user interface from the components and APIs that the user chose.

    python skills/create-ui-component/scripts/draft_config.py --name InventoryUI --title Inventory \\
        --use ProductInventory=TMF637 --use ServiceInventory=TMF638 --out ui.config.json

--use takes the folder, TMFC number or name of a component in this repository, or the path of a Component file,
and its APIs with commas between them. TMF620:v5 chooses one version. For an API that is not described in this
repository, --describe TMF639=<file or URL> gives its description. By default that is its specification's address.

The labels, columns and texts are taken from the API descriptions, which are written for developers. Improve
them before you run generate.py. Needs PyYAML.
"""
import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import components as reader  # noqa: E402

JOBS = ("importJob", "exportJob")
PERMISSIONS = "permissionSpecificationSet"
STATUS = ("lifecycleStatus", "status", "state")
DATES = ("lastUpdate", "orderDate", "startDate", "serviceDate", "creationDate")
TITLES = ("name", "fullName", "tradingName", "externalId", "url", "description")
KNOWN = {
    PERMISSIONS: {
        "one": "permission set", "many": "Permission sets", "columns": ["name", "involvementRole", "permissionSpecification", "description"],
        "about": "What a role may do in this component.",
    },
}


def words(name):
    return re.sub(r"([a-z\d])([A-Z])", r"\1 \2", name).lower()


def plural(name):
    if re.search(r"[^aeiou]y$", name):
        return name[:-1] + "ies"
    return name + ("es" if re.search(r"(s|x|ch|sh)$", name) else "s")


def sentence(text):
    text = re.sub(r"\s+", " ", re.sub(r"Skipped properties:.*", "", text or "", flags=re.S)).strip()
    first = re.match(r"(.+?[.!?])(\s|$)", text)
    text = first.group(1) if first else text
    return (text[:1].upper() + text[1:] + ("" if text.endswith((".", "!", "?")) else ".")) if text else ""


def flat(document, schema, seen=()):
    """A definition with everything that it extends."""
    if "$ref" in schema:
        name = schema["$ref"].split("/")[-1]
        if name in seen:
            return {}
        return flat(document, definitions(document).get(name, {}), (*seen, name))
    joined = {"properties": {}, "required": [], "description": schema.get("description", "")}
    for part in schema.get("allOf", []):
        each = flat(document, part, seen)
        joined["properties"].update(each.get("properties", {}))
        joined["required"] += each.get("required", [])
        joined["description"] = each.get("description") or joined["description"]
    joined["properties"].update(schema.get("properties", {}))
    joined["required"] += schema.get("required", [])
    return joined


def definitions(document):
    return document.get("definitions") or document.get("components", {}).get("schemas", {})


def plain(name):
    return re.sub(r"_(FVO|MVO|Create|Update)$", "", name)


def definition_of(document, path):
    """The name of what GET /<path>/{id} returns, or else of what a list holds."""
    if path.lower() not in [name.lower() for name in definitions(document)]:
        operation = document["paths"].get(f"/{path}", {}).get("get", {})
        ok = operation.get("responses", {}).get("200", {})
        found = re.search(r"#/(?:definitions|components/schemas)/([\w-]+)", json.dumps(ok))
        return found.group(1) if found else path[0].upper() + path[1:]
    return next(name for name in definitions(document) if name.lower() == path.lower())


def draft_resource(document, entry):
    path = entry["path"]
    definition = definition_of(document, path)
    schema = flat(document, {"$ref": f"#/x/{definition}"})
    properties = schema["properties"]
    title = next((t for t in TITLES if t in properties), "id")
    references = [p for p, s in properties.items() if re.search(r"Ref(OrValue)?(_\w+)?\"", json.dumps(s)) and p != "relatedParty"]
    columns = [title, *[p for p in STATUS if p in properties][:1], *[p for p in references if "items" not in properties[p]][:2],
               *[p for p in ("version",) if p in properties], *[p for p in DATES if p in properties][:1]]
    listed = [*schema["required"], *[p for p in STATUS if p in properties], *references, *[p for p in properties if p.endswith("haracteristic")], "relatedParty"]
    attributes = {}
    for name in dict.fromkeys(listed):
        if name in properties and not name.startswith("@") and name not in ("id", "href", "name"):
            text = sentence(properties[name].get("description"))
            if text:
                attributes[name] = text
    resource = {
        "type": path, "path": path, "definition": plain(definition), "operations": entry["operations"], "one": words(path), "many": plural(words(path)).capitalize(),
        "about": sentence(schema["description"]) or f"A {words(path)}.", "titleField": title, "columns": columns[:5], "attributes": dict(list(attributes.items())[:8]),
    }
    if path in JOBS:
        resource.update(linked=False, byOrganization=False)
    resource.update(KNOWN.get(path, {}))
    return resource


def trimmed(document):
    """The parts of a description that forms need: request bodies, and the definitions that they use."""
    paths = {}
    for path, operations in document["paths"].items():
        if not reader.ITEM.match(path):
            continue
        kept = {}
        for method in ("post", "patch"):
            operation = operations.get(method, {})
            body = [p for p in operation.get("parameters", []) if p.get("in") == "body"]
            request = operation.get("requestBody")
            if request and "$ref" in request:
                request = document["components"]["requestBodies"][request["$ref"].split("/")[-1]]
            if request:
                kept[method] = {"requestBody": {"content": {"application/json": {"schema": request["content"]["application/json"]["schema"]}}}}
            elif body:
                kept[method] = {"parameters": [{"in": "body", "name": "body", "schema": body[0]["schema"]}]}
        if kept:
            paths[path] = kept
    used, queue = {}, [paths]
    while queue:
        for name in re.findall(r'"#/(?:definitions|components/schemas)/([^"]+)"', json.dumps(queue.pop())):
            if name not in used and name in definitions(document):
                used[name] = definitions(document)[name]
                queue.append(used[name])
    # The full definitions have what the server sets. The generated tests check columns and texts with their names.
    for entry in reader.resources_in(document)[0]:
        name = definition_of(document, entry["path"])
        used.setdefault(plain(name), {"properties": {each: {} for each in flat(document, {"$ref": f"#/x/{name}"})["properties"]}})
    result = {"info": {k: document["info"].get(k) for k in ("title", "version")}, "paths": paths}
    return {**result, "definitions": used} if document.get("definitions") else {**result, "components": {"schemas": used}}


def targets(document, definition):
    """The resources that a definition refers to, such as Service through ServiceRef."""
    found, queue, seen = set(), [definition], set()
    while queue:
        name = queue.pop()
        if name in seen or name not in definitions(document):
            continue
        seen.add(name)
        for used in re.findall(r"#/(?:definitions|components/schemas)/([\w-]+)", json.dumps(definitions(document)[name])):
            match = re.match(r"(.+?)Ref(OrValue)?$", plain(used)) or re.match(r"(.+)Relationship$", plain(used))
            if match:
                found.add(re.sub(r"Spec$", "Specification", match.group(1)))
            queue.append(used)
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--name", required=True, help="in PascalCase and ending in UI, such as InventoryUI")
    parser.add_argument("--title", required=True, help="the name that people see, such as Inventory")
    parser.add_argument("--use", required=True, action="append", metavar="COMPONENT=API[,API]")
    parser.add_argument("--describe", action="append", default=[], metavar="API=FILE_OR_URL")
    parser.add_argument("--repo", default=".", type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Z][A-Za-z\d]*UI", args.name):
        raise SystemExit("--name must be in PascalCase and end in UI, such as InventoryUI")

    known = reader.descriptions(args.repo)
    described = dict(each.split("=", 1) for each in args.describe)
    chosen, documents = [], {}
    for use in args.use:
        wanted, _, choices = use.rpartition("=")
        component = reader.find_component(args.repo, wanted, known)
        apis = []
        for choice in choices.split(","):
            matches = [a for a in component["apis"] if choice.upper() in (a["choice"].upper(), a["id"].upper())]
            if len(matches) != 1:
                have = ", ".join(a["choice"] for a in component["apis"])
                raise SystemExit(f'{component["folder"]} has {len(matches)} APIs for {choice}. Choose from: {have}')
            apis.append(matches[0])
        chosen.append((component, apis))

    counts = Counter(a["choice"].lower().replace(":", "") for _, apis in chosen for a in apis)
    result = []
    for component, apis in chosen:
        drafted = []
        for api in apis:
            key = api["choice"].lower().replace(":", "")
            if counts[key] > 1:
                key = f'{component["name"]}-{key}'
            place = described.get(api["choice"]) or described.get(api["id"]) or api.get("file") or api["specification"]
            text = reader.fetch(place) if place.startswith("https://") else (Path(place) if Path(place).exists() else args.repo / place).read_text(encoding="utf-8")
            document = reader.read_document(text)
            documents[key] = document
            usable, skipped = reader.resources_in(document)
            if skipped:
                print(f'{key}: left out {", ".join(skipped)}', file=sys.stderr)
            title = re.sub(r"^API\s+|\s+API$", "", document["info"]["title"]).strip()
            title = re.sub(r"([a-z])([A-Z])", r"\1 \2", title)
            drafted.append({
                "key": key, "id": api["id"], "title": f"{title} API", "about": f'TODO: say what this API is for. Its own words: {sentence(document["info"].get("description"))}',
                "segment": api["segment"], "dependencyName": api["name"], "specification": api["specification"], "service": api["service"], "port": api["port"],
                "path": re.sub(r"^/[^/]*", "", api["path"]) if (api["path"] or "").startswith(f"/{reader.RELEASE}") else api["path"],
                "docs": api.get("docs"), "entryPoint": api.get("entryPoint", False),
                "resources": [draft_resource(document, entry) for entry in usable],
            })
        title = words(component["folder"]).title()
        result.append({
            "key": component["name"], "code": component["code"], "title": title, "about": f"TODO: what {title} holds, in one sentence.",
            "accessControl": component["accessControl"], "apis": drafted,
        })

    every = [(component, api, r) for component in result for api in component["apis"] for r in api["resources"]]
    names = Counter(r["path"] for _, _, r in every)
    for component, api, resource in every:
        if names[resource["path"]] > 1:
            resource["type"] = f'{api["key"]}-{resource["path"]}'
            resource["many"] = f'{resource["many"]} ({api["title"].removesuffix(" API")})'
    dependencies = Counter(a["dependencyName"] for c in result for a in c["apis"])
    for component in result:
        for api in component["apis"]:
            if dependencies[api["dependencyName"]] > 1:
                api["dependencyName"] = f'{component["key"]}-{api["key"]}'

    linked = [(api["key"], r) for _, api, r in every if r.get("linked", True) and r["path"] != PERMISSIONS]
    listed = {r["definition"] for _, r in linked}
    edges = {r["type"]: targets(documents[key], r["definition"]) & listed for key, r in linked}
    connected = {t for t in edges if edges[t]} | {r["type"] for _, r in linked if any(r["definition"] in e for t, e in edges.items() if t != r["type"])}
    titles = " and ".join(c["title"] for c in result)
    config = {
        "name": args.name, "component": args.name.lower(), "id": f"SOL-{args.name}", "title": args.title,
        "description": f"A web interface for {titles}.", "about": [f"View and edit the resources of {titles} in one place."],
        "maintainer": chosen[0][0]["maintainer"], "role": f"{args.name[0].lower()}{args.name[1:]}User",
        "components": result,
        "navigation": [{"title": re.sub(r"( Management)? API$", "", a["title"]).capitalize(), "about": a["key"], "types": [r["type"] for r in a["resources"]]}
                       for c in result for a in c["apis"]],
        "map": [r["type"] for _, r in linked if r["type"] in connected][:5] if len(connected) > 1 else [],
        "labels": {}, "topics": [], "attributeTopics": {},
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(config, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    copies = args.out.parent / f"{args.out.stem}.api-docs"
    copies.mkdir(exist_ok=True)
    for key, document in documents.items():
        (copies / f"{key}.json").write_text(json.dumps(trimmed(document), separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {args.out}, and the API descriptions for its forms in {copies}")
    print("References between resources:")
    for name, found in edges.items():
        print(f'  {name} -> {", ".join(sorted(found)) or "none in this interface"}')


if __name__ == "__main__":
    main()
