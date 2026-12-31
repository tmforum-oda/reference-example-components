"""Generates a user interface component from its configuration.

    python skills/create-ui-component/scripts/generate.py --config ui.config.json

Writes source/<Name>/ and charts/<Name>/, and adds the image to dockerbuild-config.yaml and the interface to
README.md. It stops, without writing, if the configuration cannot work, or if the folders exist. With --force it
writes over the files that it generates in them. Changes made to those files by hand are then lost, except to
ui.config.json when that is the file given with --config.
"""
import argparse
import datetime
import json
import re
import sys
from collections import Counter
from pathlib import Path

TEMPLATES = Path(__file__).resolve().parent.parent / "templates"
METHODS = {"GET", "POST", "PATCH", "DELETE"}


def texts_in(value):
    if isinstance(value, str):
        return [value]
    return [text for each in (value.values() if isinstance(value, dict) else value if isinstance(value, list) else []) for text in texts_in(each)]


def problems_in(config):
    """Why a configuration cannot work, in words."""
    found = []
    if not re.fullmatch(r"[A-Z][A-Za-z\d]*UI", config["name"]):
        found.append("name must be in PascalCase and end in UI")
    if not re.fullmatch(r"[a-z][a-z\d]{0,39}", config["component"]):
        found.append("component must have only small letters and digits, and at most 40 of them")
    found += [f"replace this text: {text}" for text in texts_in(config) if "TODO" in text]
    apis = [(c, a) for c in config["components"] for a in c["apis"]]
    resources = [(a, r) for _, a in apis for r in a["resources"]]
    for what, names in {
        "component key": [c["key"] for c in config["components"]], "API key": [a["key"] for _, a in apis],
        "resource type": [r["type"] for _, r in resources], "dependencyName": [a["dependencyName"] for _, a in apis],
    }.items():
        found += [f"the {what} {name} is used {n} times" for name, n in Counter(names).items() if n > 1]
        found += [f"the {what} {name!r} may only have letters, digits and -" for name in names if not re.fullmatch(r"[A-Za-z\d-]+", name)]
    for url, n in Counter(a["specification"] for _, a in apis).items():
        if n > 1:
            owners = ", ".join(f'{a["id"]} of {c["title"]}' for c, a in apis if a["specification"] == url)
            found.append(f"{owners} have the same specification address. The Canvas finds an API by that address, so it would connect "
                         "all of them to one component. Keep one of them, and make another interface for the others")
    types = {r["type"] for _, r in resources}
    for a, r in resources:
        if "GET" not in r["operations"] or not set(r["operations"]) <= METHODS:
            found.append(f'{r["type"]}: operations must include GET, and otherwise only have {", ".join(sorted(METHODS))}')
        if not r.get("columns"):
            found.append(f'{r["type"]}: give at least one column')
    shown = [t for group in config["navigation"] for t in group["types"]]
    found += [f"{t} is in the navigation or the map, and is not a resource" for t in sorted({*shown, *config.get("map", [])} - types)]
    found += [f"{t} is not in the navigation, so nobody can open it" for t in sorted(types - set(shown))]
    if len(config.get("map", [])) == 1:
        found.append("a map needs at least two types")
    if any(r["definition"] == "PermissionSpecificationSet" and r.get("path") != "permissionSpecificationSet" for _, r in resources):
        found.append("a PermissionSpecificationSet must have the path permissionSpecificationSet")
    return found


def quoted(text):
    return json.dumps(text, ensure_ascii=False)


def dependencies(config, segment):
    lines = []
    for component in config["components"]:
        for api in component["apis"]:
            if api["segment"] != segment:
                continue
            lines += [f"    # {component['title']}", f"    - name: {api['dependencyName']}", f"      id: {api['id']}", "      apiType: openapi", "      required: true",
                      "      specification:", f"      - url: {quoted(api['specification'])}"]
    return "\n" + "\n".join(lines) if lines else " []"


def component_values(config):
    lines = []
    for component in config["components"]:
        lines += [f"  {component['key']}:", "    releaseName: r1", f"    name: {component['key']}", '    componentName: ""', "    apis:"]
        for api in component["apis"]:
            lines += [f"      {api['key']}:", '        url: ""']
            if api.get("service"):
                lines += [f"        service: {api['service']}", f"        port: {api.get('port', 8080)}", f"        path: {api['path']}"]
    return "\n" + "\n".join(lines)


def table(rows):
    return "\n".join(f"| {' | '.join(row)} |" for row in rows)


def tokens(config, organization, folder, microservice):
    components = config["components"]
    titles = [c["title"] for c in components]
    joined = titles[0] if len(titles) == 1 else f"{', '.join(titles[:-1])} and {titles[-1]}"
    dependent = [[f"`{a['dependencyName']}`", a["id"], c["title"] + (f" ({c['code']})" if c.get("code") else "")] for c in components for a in c["apis"]]
    resources = [[c["title"], a["id"], f"`{r['type']}`", ", ".join({"GET": "View", "POST": "create", "PATCH": "edit", "DELETE": "delete"}[o] for o in r["operations"])]
                 for c in components for a in c["apis"] for r in a["resources"]]
    unchecked = [c["title"] for c in components if not c.get("accessControl")]
    access = ("Each component checks the token of the person when it is installed with `security.authorization.mode=enforce`, and the interface then only shows "
              "what their roles allow. Without that setting, everyone who may open the interface can do everything in the table.")
    if unchecked:
        access = (f"**{', '.join(unchecked)}: no access checks.** Everyone who may open the interface can see and change everything there. So can anything else that reaches the APIs, "
                  "with or without this interface. The `add-component-access-control` skill adds checks to a component. Set its `accessControl` to `true` in `ui.config.json` after that.")
    values = "\n".join(
        f"| `components.{c['key']}.releaseName` | `r1` | Helm release of {c['title']} |\n| `components.{c['key']}.componentName` | `<releaseName>-{c['key']}` | Name of the component |\n"
        + "\n".join(f"| `components.{c['key']}.apis.{a['key']}.url` | {'built from the names' if a.get('service') else 'required without a Canvas'} | Base URL of the {a['id']} API |" for a in c["apis"])
        for c in components)
    upstreams = {c["key"]: {"component": f"r1-{c['key']}", "apis": {a["key"]: f"http://localhost:{8081 + i}/r1-{c['key']}{a['path'] or ''}" for i, a in enumerate(c["apis"], sum(len(x["apis"]) for x in components[:n]))}} for n, c in enumerate(components)}
    return {
        "NAME": folder, "COMPONENT": config["component"], "TITLE": config["title"], "TITLE_YAML": quoted(config["title"]), "ID": config["id"], "ROLE": config["role"],
        "ROLE_DESCRIPTION": quoted(f"May use the {config['title']} interface. What they may do in a component that checks tokens comes from their roles there"),
        "DESCRIPTION": config["description"], "DESCRIPTION_YAML": quoted(f"{config['description']} A solution component, not a TM Forum standard one."),
        "CHART_DESCRIPTION": quoted(f"A solution component with a user interface for {joined}"),
        "MAINTAINER_NAME": quoted(config["maintainer"]["name"]), "MAINTAINER_EMAIL": quoted(config["maintainer"]["email"]),
        "DATE": datetime.date.today().isoformat(), "MICROSERVICE": microservice, "IMAGE": f"{organization}/{config['component']}:1.0.0", "COMPONENT_TITLES": joined,
        "CORE_DEPENDENCIES": dependencies(config, "coreFunction"), "SECURITY_DEPENDENCIES": dependencies(config, "securityFunction"),
        "COMPONENT_VALUES": component_values(config), "DEPENDENT_TABLE": table(dependent), "RESOURCE_TABLE": table(resources), "ACCESS": access, "VALUES_TABLE": values,
        "UPSTREAMS_EXAMPLE": json.dumps(upstreams),
    }


def filled(text, values):
    return re.sub(r"__([A-Z]+(?:_[A-Z]+)*)__", lambda m: values.get(m.group(1), m.group(0)), text)


def files(config, values, api_docs):
    """{path in the repository: text} of everything that this script writes."""
    name, component = config["name"], config["component"]
    source, code = f"source/{name}", f"source/{name}/{values['MICROSERVICE']}/implementation"
    result = {}
    for file in sorted((TEMPLATES / "implementation").rglob("*")):
        if file.is_file() and not {"node_modules", "dist"} & set(file.parts):
            result[f"{code}/{file.relative_to(TEMPLATES / 'implementation').as_posix()}"] = filled(file.read_text(encoding="utf-8"), values)
    for file in sorted((TEMPLATES / "chart").rglob("*")):
        if file.is_file():
            place = file.relative_to(TEMPLATES / "chart").as_posix().replace("-ui", f"-{component}", 1)
            result[f"charts/{name}/{place}"] = filled(file.read_text(encoding="utf-8"), values)
    result[f"{source}/{component}-dockerfile"] = filled((TEMPLATES / "source/ui-dockerfile").read_text(encoding="utf-8"), values)
    result[f"{source}/{component}-dockerfile.dockerignore"] = "".join(f"{values['MICROSERVICE']}/implementation/{d}\n" for d in ("node_modules", "dist"))
    result[f"{source}/README.md"] = filled((TEMPLATES / "source/README.md").read_text(encoding="utf-8"), values)
    result[f"{code}/ui.config.json"] = json.dumps(config, indent=2, ensure_ascii=False) + "\n"
    for key, text in api_docs.items():
        result[f"{code}/api-docs/{key}.json"] = text
    return result


def add_image(repo, config, values):
    file = repo / "dockerbuild-config.yaml"
    text = file.read_text(encoding="utf-8")
    if re.search(rf"^\s*- name: {config['component']}\s*$", text, re.M):
        return None
    folder = f"source/{config['name']}"
    entry = (f"\n  # {config['name']}\n  - name: {config['component']}\n    version: 1.0.0\n    context: {folder}\n    dockerfile: {config['component']}-dockerfile\n    paths:\n"
             f"      - {folder}/{config['component']}-dockerfile\n      - {folder}/{config['component']}-dockerfile.dockerignore\n      - {folder}/{values['MICROSERVICE']}\n")
    file.write_text(text.rstrip("\n") + "\n" + entry, encoding="utf-8")
    return None


def add_to_readme(repo, config):
    file = repo / "README.md"
    text = file.read_text(encoding="utf-8") if file.exists() else ""
    name = config["name"]
    if f"(charts/{name}/)" in text:
        return None
    works_with = ", ".join(f"{c['code']} {c['title']}" if c.get("code") else c["title"] for c in config["components"])
    row = f"| {config['title']} UI, for {works_with} | `{config['component']}` | [charts/{name}](charts/{name}/) | [source/{name}](source/{name}/) |\n"
    rows = re.search(r"^## User interfaces\n(?:(?!^## ).*\n)*?(?:\|.*\n)+", text, re.M)
    if not rows:
        return f"README.md has no table of user interfaces. Add {name} to it."
    file.write_text(text[:rows.end()] + row + text[rows.end():], encoding="utf-8")
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument("--repo", default=".", type=Path)
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()
    config = json.loads(args.config.read_text(encoding="utf-8"))
    found = problems_in(config)
    beside = args.config.parent / f"{args.config.stem}.api-docs"
    beside = beside if beside.exists() else args.config.parent / "api-docs"
    api_docs = {}
    for key in [a["key"] for c in config["components"] for a in c["apis"]]:
        if (beside / f"{key}.json").exists():
            api_docs[key] = (beside / f"{key}.json").read_text(encoding="utf-8")
        else:
            found.append(f"there is no description of {key} in {beside}. Run draft_config.py again")
    if found:
        raise SystemExit("Nothing was written:\n" + "\n".join(f"- {p}" for p in found))

    build = args.repo / "dockerbuild-config.yaml"
    organization = re.search(r"^organization:\s*(\S+)", build.read_text(encoding="utf-8"), re.M) if build.exists() else None
    if not organization:
        raise SystemExit(f"{build} must name the Docker Hub organization of the images.")
    organization = organization.group(1)
    name = config["name"]
    microservice = f"{name[0].lower()}{name[1:]}Microservice"
    written = files(config, tokens(config, organization, name, microservice), api_docs)
    values = tokens(config, organization, name, microservice)
    for folder in (args.repo / "source" / name, args.repo / "charts" / name):
        if folder.exists() and not args.force:
            raise SystemExit(f"{folder} exists. Edit its ui.config.json, or use --force to write over its files.")
    left = sorted({token for text in written.values() for token in re.findall(r"__([A-Z]+(?:_[A-Z]+)*)__", text)})
    assert not left, f"tokens without a value: {left}"
    for path, text in written.items():
        target = args.repo / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8", newline="\n")
    print(f"Wrote {len(written)} files in source/{name} and charts/{name}")
    for note in (add_image(args.repo, config, values), add_to_readme(args.repo, config)):
        if note:
            print(note, file=sys.stderr)


if __name__ == "__main__":
    main()
