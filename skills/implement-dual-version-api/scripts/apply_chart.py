#!/usr/bin/env python3
"""Add the v5 API to a component's Helm chart, metrics microservice and image build.

    python apply_chart.py --chart charts/<Component> --compat source/<Component>/shared/<api>-compat
                          --v5-spec-url https://raw.githubusercontent.com/tmforum-apis/.../<v5 OAS>
                          [--metrics source/<Component>/openMetricsMicroservice]
                          [--dockerbuild dockerbuild-config.yaml --v5-service-dir <x>V5Microservice
                           --v5-dockerfile <x>-v5-dockerfile]
                          [--changelog "TMFxxx v5 alongside v4 ..."] [--dry-run]
    python apply_chart.py --chart charts/<Component> --rename-check TMFxxx   # step 2, before any generation

What it changes (references/chart-changes.md):

1. the Component: the API's exposed API gets one specification[] entry per version, each
   with its own implementation, path, developerUI and port; the v5 entry is behind
   component.<api>v5.enabled;
2. the v4 deployment: METRICS_COMPATIBILITY_URL (the compatibility counter, rule 9);
3. new deployment-...v5.yaml and service-...v5.yaml from templates/chart;
4. values.yaml: the component.<api>v5.enabled switch (true), the <key>v5 image block, and
   the v4 and metrics images one minor version up;
5. Chart.yaml: one minor version up, with a changelog line;
6. README.md: the "<API> v4 and v5" section, before "### Management function";
7. with --metrics: compatibility.js (the counter, with this API's codes and resources),
   its test, the POST /compatibility route in index.js and the test script;
8. with --dockerbuild: the v5 image entry, the compat package in the v4 image's paths,
   and the v4 and metrics images one minor version up.

Rename-release rule (spec §3, rule 7): the v4 implementation must already be called
<release>-<name>v4. If it isn't, nothing is changed and the script says to make the
rename release first. Every edit is anchored; an anchor that is missing stops the script
with nothing written. Run again on an applied chart, it changes nothing.
"""
import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

SKILL = Path(__file__).resolve().parent.parent
TEMPLATES = SKILL / "templates"
MARK = "implement-dual-version-api"


class AnchorMissing(Exception):
    pass


class RenameReleaseNeeded(Exception):
    pass


def bump_minor(v):
    m = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)", v)
    if not m:
        raise AnchorMissing(f"version {v} is not x.y.z")
    return f"{m.group(1)}.{int(m.group(2)) + 1}.0"


def fill(text, values):
    for k, v in values.items():
        text = text.replace(f"@@{k}@@", str(v))
    left = re.findall(r"@@[A-Za-z0-9_]+@@", text)
    if left:
        raise AnchorMissing(f"template placeholders not filled: {sorted(set(left))}")
    return text


# ---------------------------------------------------------------- chart templates

def templates_of(chart):
    return {p: p.read_text(encoding="utf-8") for p in sorted((chart / "templates").glob("*.yaml"))}


def find_doc(tpls, kind, name):
    for p, s in tpls.items():
        if re.search(rf"^kind: {kind}\s*$", s, re.M) and re.search(rf"^  name: {re.escape(name)}\s*$", s, re.M):
            return p
    return None


def exposed_block(lines, api):
    """(start, end, indent) of the exposedAPIs entry whose id is the API."""
    for i, line in enumerate(lines):
        m = re.match(r"^(\s*)- name: (\S+)\s*$", line)
        if not m:
            continue
        indent = len(m.group(1))
        end = i + 1
        while end < len(lines):
            l = lines[end]
            if l.strip() and (len(l) - len(l.lstrip())) <= indent:
                break
            end += 1
        if any(re.match(rf"^\s+id: {api}\s*$", l) for l in lines[i:end]):
            return i, end, indent, m.group(2)
    raise AnchorMissing(f"component template: no exposed API with id: {api}")


def edit_component(s, api, switch, v4ver, v5ver, v5_url, base_paths=None):
    """Returns (text, info) where info has the v4 implementation, path and developerUI."""
    lines = s.split("\n")
    start, end, indent, name = exposed_block(lines, api)
    block = lines[start:end]
    key = " " * (indent + 2)
    top = {}
    for l in block:
        m = re.match(rf"^{key}(implementation|apiType|path|developerUI|port): (.*)$", l)
        if m:
            top[m.group(1)] = m.group(2).rstrip()
    spec_i = next((j for j, l in enumerate(block) if l == f"{key}specification:"), None)
    if spec_i is None:
        raise AnchorMissing(f"component template: {name} has no specification:")
    if not top:
        # already one entry per version: read the v4 entry's fields
        text = "\n".join(block)
        if f".Values.component.{switch}.enabled" not in text:
            raise AnchorMissing(f"component template: {name} has per-entry fields but no v5 entry")
        impl = re.search(r"implementation: (\S+v4)\s*$", text, re.M)
        path = re.search(r"path: (\S+/v4)\s*$", text, re.M)
        return s, {"name": name, "implementation": impl.group(1), "path": path.group(1)}
    for k in ("implementation", "path"):
        if k not in top:
            raise AnchorMissing(f"component template: {name} has no {k}:")
    if not re.search(r"v4$", top["implementation"]):
        raise RenameReleaseNeeded(top["implementation"])
    url_line = block[spec_i + 1]
    m = re.match(rf"^({key})- url: (.*)$", url_line)
    if not m:
        raise AnchorMissing(f"component template: {name} specification[0] has no url")
    item = key + "  "

    def entry(url, version, impl, path, ui):
        out = [f"{key}- url: {url}", f"{item}version: v{version}", f"{item}apiType: {top.get('apiType', 'openapi')}",
               f"{item}implementation: {impl}", f"{item}path: {path}"]
        if ui:
            out.append(f"{item}developerUI: {ui}")
        out.append(f"{item}port: {top.get('port', '8080')}")
        return out

    v5impl = re.sub(r"v4$", "v5", top["implementation"])
    # The v5 base path can name the API differently (TMF632: /tmf-api/party/v4 and
    # /tmf-api/partyManagement/v5), so replace the whole v4 base, not only the version.
    b4, b5 = ((base_paths or {}).get("v4", "").rstrip("/"), (base_paths or {}).get("v5", "").rstrip("/"))
    def to_v5(p, tail):
        if b4 and b5 and b4 + tail in p:
            return p.replace(b4 + tail, b5 + tail, 1)
        return re.sub(r"/v4" + re.escape(tail) + ("$" if not tail else ""), "/v5" + tail, p, count=1)
    v5path = to_v5(top["path"], "")
    v5ui = top.get("developerUI") and to_v5(top["developerUI"], "/")
    new_spec = ([f"{key}# One entry per version ({MARK}): the Canvas creates one ExposedAPI per entry,",
                 f"{key}# named <component>-{name}-<major version>, with that entry's apiType,",
                 f"{key}# implementation, path, developerUI and port. Both versions share the gateway policy.",
                 f"{key}specification:"]
                + entry(m.group(2), v4ver, top["implementation"], top["path"], top.get("developerUI"))
                + [f"{key}{{{{- if .Values.component.{switch}.enabled }}}}"]
                + entry(json.dumps(v5_url), v5ver, v5impl, v5path, v5ui)
                + [f"{key}{{{{- end }}}}"])
    rest = [l for j, l in enumerate(block) if j not in (spec_i, spec_i + 1)
            and not re.match(rf"^{key}(implementation|apiType|path|developerUI|port): ", l)]
    # the specification list goes where it was: after the name line
    new_block = [block[0]] + new_spec + rest[1:]
    lines[start:end] = new_block
    return "\n".join(lines), {"name": name, "implementation": top["implementation"], "path": top["path"]}


def edit_v4_deployment(s, metrics_url):
    if "METRICS_COMPATIBILITY_URL" in s:
        return s
    m = re.search(r"^(\s*)- name: NODE_ENV\n\s*value: [^\n]*\n", s, re.M)
    if not m:
        m = re.search(r"^(\s*)- name: COMPONENT_NAME\n\s*value: [^\n]*\n", s, re.M)
    if not m:
        raise AnchorMissing("v4 deployment: the NODE_ENV or COMPONENT_NAME env var")
    ind = m.group(1)
    add = f"{ind}- name: METRICS_COMPATIBILITY_URL\n{ind}  value: {metrics_url}\n"
    return s[:m.end()] + add + s[m.end():]


def metrics_url(tpls):
    for p, s in tpls.items():
        if re.search(r"^kind: Service\s*$", s, re.M) and re.search(r"^\s*- port: 4000\s*$", s, re.M):
            name = re.search(r"^  name: (\S+)\s*$", s, re.M).group(1)
            return f"http://{name}:4000/compatibility"
    raise AnchorMissing("templates: the metrics Service (port 4000)")


# ---------------------------------------------------------------- values, Chart.yaml, README

def top_block(lines, key):
    """(start, end) of a top-level key's block in values.yaml."""
    for i, l in enumerate(lines):
        if l.rstrip() == f"{key}:":
            end = i + 1
            while end < len(lines) and (not lines[end].strip() or lines[end].startswith(" ") or lines[end].startswith("#") and end + 1 < len(lines) and lines[end + 1].startswith(" ")):
                end += 1
            while end > i + 1 and not lines[end - 1].strip():
                end -= 1
            return i, end
    raise AnchorMissing(f"values.yaml: top-level {key}:")


def bump_image(lines, key):
    """Bumps <key>.image and <key>.versionLabel one minor version; returns the new version."""
    s, e = top_block(lines, key)
    new = None
    for j in range(s, e):
        m = re.match(r"^(\s+image: \S+:)(\d+\.\d+\.\d+)\s*$", lines[j])
        if m:
            new = bump_minor(m.group(2))
            old = m.group(2)
            lines[j] = m.group(1) + new
    if not new:
        raise AnchorMissing(f"values.yaml: {key}.image with an x.y.z tag")
    for j in range(s, e):
        lines[j] = re.sub(rf"^(\s+versionLabel: \S+-){re.escape(old)}\s*$", rf"\g<1>{new}", lines[j])
    return new


def edit_values(s, api, switch, v4key, v5key, metrics_key, greenfield=False):
    if re.search(rf"^  {switch}:\s*$", s, re.M):
        return s, None
    lines = s.split("\n")
    cs, ce = top_block(lines, "component")
    lines[ce:ce] = [f"  # {api} v5 alongside v4 on the same data ({MARK}). false: v4 only",
                    "  # (the documents are still stored in the v5 format).",
                    f"  {switch}:", "    enabled: true"]
    v4new = None
    if not greenfield:   # a new component's images stay at their first version
        v4new = bump_image(lines, v4key)
        if metrics_key:
            bump_image(lines, metrics_key)
    s4, e4 = top_block(lines, v4key)
    v5 = []
    for l in lines[s4:e4]:
        if l == f"{v4key}:":
            v5.append(f"{v5key}:")
        elif re.match(r"^\s+image: ", l):
            v5.append(re.sub(r"^(\s+image: \S+?):\d+\.\d+\.\d+\s*$", r"\1v5:1.0.0", l))
        elif re.match(r"^\s+versionLabel: ", l):
            v5.append(re.sub(r"^(\s+versionLabel: \S+?)-\d+\.\d+\.\d+\s*$", r"\1v5-1.0.0", l))
        else:
            v5.append(l)
    lines[e4:e4] = v5
    return "\n".join(lines), v4new


def edit_chart_yaml(s, changelog):
    m = re.search(r"^version: (\d+\.\d+\.\d+)\s*$", s, re.M)
    if not m:
        raise AnchorMissing("Chart.yaml: version: x.y.z")
    if changelog and changelog in s:
        return s, m.group(1)
    new = bump_minor(m.group(1))
    line = f"version: {new}\n# version: {new} - {changelog}" if changelog else f"version: {new}"
    return s[:m.start()] + line + s[m.end():], new


def edit_readme(s, section):
    first = section.split("\n", 1)[0]
    if first in s:
        return s
    anchor = re.search(r"^### Management function\s*$", s, re.M)
    if not anchor:
        return s.rstrip("\n") + "\n\n" + section
    return s[:anchor.start()] + section + s[anchor.start():]


# ---------------------------------------------------------------- metrics, dockerbuild

def compat_codes(compat):
    """(error codes, warning codes, resource keys) of the compat package."""
    r = subprocess.run(["node", "-e", "const c=require('.');process.stdout.write(JSON.stringify({codes:Object.keys(c.CODES),resources:Object.keys(c.RESOURCES)}))"],
                       cwd=compat, capture_output=True, text=True)
    if r.returncode:
        raise AnchorMissing(f"the compat package does not load (npm install and npm run generate first): {r.stderr[-300:]}")
    out = json.loads(r.stdout)
    warnings = set()
    for f in list((compat / "lib").rglob("*.js")) + list((compat / "rules").rglob("*.js")):
        warnings |= set(re.findall(r"['\"](W-[A-Z0-9]+(?:-[A-Z0-9]+)*)['\"]", f.read_text(encoding="utf-8")))
    warnings |= {"W-V5ONLY-ATTR", "W-V4ONLY-QUARANTINED"}
    return sorted(out["codes"]), sorted(warnings), out["resources"]


def js_list(items):
    return "[\n" + ",\n".join(f"  '{i}'" for i in items) + "\n]"


def metrics_files(metrics, compat, api):
    errors, warnings, resources = compat_codes(compat)
    values = {"API": api, "api": api.lower(), "ERROR_CODES": js_list(errors), "WARNING_CODES": js_list(warnings),
              "RESOURCES": "[" + ", ".join(f"'{r}'" for r in resources) + "]"}
    out = {}
    for name in ("compatibility.js", "compatibility.test.js"):
        out[metrics / name] = fill((TEMPLATES / "metrics" / name).read_text(encoding="utf-8"), values)
    idx = (metrics / "index.js").read_text(encoding="utf-8")
    if "compatibilityHandler" not in idx:
        m = re.search(r"const counter = new client\.Counter\(\{.*?\}\);\n", idx, re.S)
        if not m:
            raise AnchorMissing("metrics index.js: const counter = new client.Counter({...});")
        add = (f"\n// {api} v4/v5 compatibility warnings and errors reported by the v4 and v5 APIs ({MARK})\n"
               "const compatibility = require('./compatibility');\n"
               "const compatibilityCounter = compatibility.createCompatibilityCounter(client, metricName);\n"
               "server.post('/compatibility', compatibility.compatibilityHandler(compatibilityCounter));\n")
        out[metrics / "index.js"] = idx[:m.end()] + add + idx[m.end():]
    pkg_text = (metrics / "package.json").read_text(encoding="utf-8")
    pkg = json.loads(pkg_text)
    scripts = pkg.setdefault("scripts", {})
    if scripts.get("test") != "node --test":
        start = scripts.get("start") or (scripts.get("test") if scripts.get("test", "").startswith("node index") else None)
        rest = {k: v for k, v in scripts.items() if k not in ("start", "test")}
        pkg["scripts"] = dict(({"start": start} if start else {}), test="node --test", **rest)
        out[metrics / "package.json"] = json.dumps(pkg, indent=2) + "\n"
    return out


def edit_dockerbuild(s, v4_image, metrics_image, compat_rel, v5_name, v5_dockerfile, v5_service, context, v4_renames=None, greenfield=False):
    if re.search(rf"^  - name: {re.escape(v5_name)}\s*$", s, re.M):
        return s
    lines = s.split("\n")

    def entry(name):
        for i, l in enumerate(lines):
            if l.rstrip() == f"  - name: {name}":
                end = i + 1
                while end < len(lines) and lines[end].startswith("    "):
                    end += 1
                return i, end
        raise AnchorMissing(f"dockerbuild-config.yaml: image {name}")

    def bump(name):
        if greenfield:
            return
        i, e = entry(name)
        for j in range(i, e):
            m = re.match(r"^(    version: )(\d+\.\d+\.\d+)\s*$", lines[j])
            if m:
                lines[j] = m.group(1) + bump_minor(m.group(2))
                return
        raise AnchorMissing(f"dockerbuild-config.yaml: {name} version")

    bump(v4_image)
    i, e = entry(v4_image)
    for old, new in (v4_renames or {}).items():   # the v4 folder and Dockerfile, when renamed ...V4... (rule 7)
        for j in range(i, e):
            lines[j] = re.sub(rf"(?<![\w-]){re.escape(old)}(?![\w-])", new, lines[j])
    paths_end = max(j for j in range(i, e) if lines[j].startswith("      - ")) + 1
    lines.insert(paths_end, f"      - {compat_rel}")
    i, e = entry(v4_image)
    v5 = [f"  - name: {v5_name}", "    version: 1.0.0", f"    context: {context}", f"    dockerfile: {v5_dockerfile}",
          "    paths:", f"      - {context}/{v5_dockerfile}", f"      - {context}/{v5_service}", f"      - {compat_rel}"]
    lines[e:e] = v5
    if metrics_image:
        bump(metrics_image)
    return "\n".join(lines)


# ---------------------------------------------------------------- main

def rename_check(chart, api):
    """Step 2: does the exposed API's v4 implementation already follow rule 7 (...v4)?
    Needs only the chart, so it runs before the compat package exists. Raises
    RenameReleaseNeeded, or returns the implementation."""
    tpls = templates_of(Path(chart))
    comp = next((p for p, s in tpls.items() if re.search(r"^kind: Component\s*$", s, re.M)), None)
    if not comp:
        raise AnchorMissing("templates: no kind: Component")
    lines = tpls[comp].split("\n")
    start, end, _, name = exposed_block(lines, api.upper())
    impls = re.findall(r"^\s+-?\s*implementation: (\S+)\s*$", "\n".join(lines[start:end]), re.M)
    if not impls:
        raise AnchorMissing(f"component template: {name} has no implementation:")
    if not any(re.search(r"v4$", i) for i in impls):
        raise RenameReleaseNeeded(impls[0])
    return next(i for i in impls if re.search(r"v4$", i))


def apply(chart, compat, v5_spec_url, metrics=None, dockerbuild=None, v5_service_dir=None,
          v5_dockerfile=None, changelog=None, dry_run=False, v4_renames=None, greenfield=False):
    chart, compat = Path(chart), Path(compat)
    cc = json.loads((compat / "compat.config.json").read_text(encoding="utf-8"))
    api, api_lower = cc["api"], cc["api"].lower()
    switch = f"{api_lower}v5"
    v4ver, v5ver = cc["versions"]["v4"], cc["versions"]["v5"]
    changelog = changelog or f"{api} v5 alongside v4 on one v5-format store, with v4 data migrated on startup ({MARK})"
    changes = {}

    tpls = templates_of(chart)
    comp = next((p for p, s in tpls.items() if re.search(r"^kind: Component\s*$", s, re.M)), None)
    if not comp:
        raise AnchorMissing("templates: no kind: Component")
    new_comp, info = edit_component(tpls[comp], api, switch, v4ver, v5ver, v5_spec_url, cc.get("basePaths"))
    if new_comp != tpls[comp]:
        changes[comp] = new_comp

    v4impl = info["implementation"]                       # {{.Release.Name}}-prodcatapiv4
    v4name = v4impl.split("}}-", 1)[-1]                   # prodcatapiv4
    v5name = re.sub(r"v4$", "v5", v4name)
    dep = find_doc(tpls, "Deployment", v4impl)
    svc = find_doc(tpls, "Service", v4impl)
    if not dep or not svc:
        raise AnchorMissing(f"templates: the Deployment and Service {v4impl}")
    murl = metrics_url(tpls)
    new_dep = edit_v4_deployment(tpls[dep], murl)
    if new_dep != tpls[dep]:
        changes[dep] = new_dep
    v4key = re.search(r"image: \{\{\s*\.Values\.(\w+)\.image\s*\}\}", tpls[dep]).group(1)
    v5key = f"{v4key}v5"
    # the container port's name, with or without the release prefix (PartyManagement: pmapi)
    port = re.search(r"ports:\n\s*- name: (\{\{\s*\.Release\.Name\s*\}\}-)?(\S+)", tpls[dep])
    if not port:
        raise AnchorMissing("v4 deployment: a named container port")
    name = port.group(2)
    v5port = (port.group(1) or "") + (re.sub(r"4$", "5", name) if name.endswith("4") else name + "5")
    values = {"API": api, "SWITCH": switch, "V4_NAME": v4name, "V5_NAME": v5name, "V5_VALUES": v5key,
              "PORT_NAME": v5port, "METRICS_URL": murl, "V5_PATH": cc["basePaths"]["v5"].rstrip("/")}
    for tpl, src in (("deployment-v5.yaml", dep), ("service-v5.yaml", svc)):
        target = src.parent / re.sub(r"v4\.yaml$", "v5.yaml", src.name)
        if target == src:
            target = src.parent / src.name.replace(".yaml", "v5.yaml")
        text = fill((TEMPLATES / "chart" / tpl).read_text(encoding="utf-8"), values)
        if not target.exists() or target.read_text(encoding="utf-8") != text:
            changes[target] = text

    vals_p = chart / "values.yaml"
    vals = vals_p.read_text(encoding="utf-8")
    metrics_dep = next((s for p, s in tpls.items() if "metrics" in p.name and re.search(r"^kind: Deployment", s, re.M)), None)
    metrics_key = None
    if metrics_dep:
        mk = re.search(r"image: \{\{\s*\.Values\.(\w+)\.image\s*\}\}", metrics_dep)
        metrics_key = mk.group(1) if mk else None
    new_vals, _ = edit_values(vals, api, switch, v4key, v5key, metrics_key, greenfield)
    if new_vals != vals:
        changes[vals_p] = new_vals
    if new_vals != vals and not greenfield:   # greenfield: the chart's first version
        chart_p = chart / "Chart.yaml"
        new_chart, version = edit_chart_yaml(chart_p.read_text(encoding="utf-8"), changelog)
        changes[chart_p] = new_chart

    readme_p = chart / "README.md"
    if readme_p.exists():
        comp_name = re.search(r"^  name: (\S+)\s*$", vals, re.M)
        section = fill((TEMPLATES / "chart" / "readme-section.md").read_text(encoding="utf-8"), {
            "API": api, "V4_VERSION": v4ver, "V5_VERSION": v5ver, "EXPOSED": info["name"],
            "COMPONENT": comp_name.group(1) if comp_name else "<component>", "V4_PATH": cc["basePaths"]["v4"].rstrip("/"),
            "V5_PATH": cc["basePaths"]["v5"].rstrip("/"), "V4_NAME": v4name, "V5_NAME": v5name,
            "MATRIX_URL": cc.get("matrixUrl") or "compatibility-matrix.md", "SWITCH": switch, "V5_VALUES": v5key})
        if greenfield:   # a new component has no v4 data to migrate and no earlier chart
            section = re.sub(r"^\* \*\*Existing v4 data\*\*.*?\n(?=\n|\* )", "", section, flags=re.M | re.S)
            section = re.sub(r"\nWhen upgrading from an earlier chart.*?\n(?=\n|\Z)", "", section, flags=re.S)
        text = readme_p.read_text(encoding="utf-8")
        new = edit_readme(text, section)
        if new != text:
            changes[readme_p] = new

    if metrics:
        for p, text in metrics_files(Path(metrics), compat, api).items():
            if not p.exists() or p.read_text(encoding="utf-8") != text:
                changes[p] = text

    if dockerbuild:
        dockerbuild = Path(dockerbuild)
        root = dockerbuild.parent
        image_of = lambda key: re.search(rf"^{key}:\n  image: \S+/([\w.-]+):", vals, re.M)
        v4_image = image_of(v4key).group(1)
        metrics_image = image_of(metrics_key).group(1) if metrics_key and image_of(metrics_key) else None
        if not (v5_service_dir and v5_dockerfile):
            raise SystemExit("--dockerbuild needs --v5-service-dir and --v5-dockerfile")
        context = os.path.relpath(compat.parent.parent, root).replace(os.sep, "/")
        compat_rel = os.path.relpath(compat, root).replace(os.sep, "/")
        text = dockerbuild.read_text(encoding="utf-8")
        new = edit_dockerbuild(text, v4_image, metrics_image, compat_rel, f"{v4_image}v5", v5_dockerfile, v5_service_dir, context, v4_renames, greenfield)
        if new != text:
            changes[dockerbuild] = new

    if not dry_run:
        for p, text in changes.items():
            Path(p).write_text(text, encoding="utf-8", newline="\n")
    return sorted(str(p) for p in changes)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--chart", required=True)
    ap.add_argument("--compat", help="the compat package (made by instantiate.py, npm installed and generated)")
    ap.add_argument("--v5-spec-url", help="the v5 OAS URL for the specification[] entry")
    ap.add_argument("--rename-check", metavar="TMFXXX",
                    help="only check rule 7 for this API's exposed API (step 2): exit 2 if its v4 implementation "
                         "isn't ...v4. Needs only --chart, so it runs before the compat package exists")
    ap.add_argument("--metrics", help="the metrics microservice folder")
    ap.add_argument("--dockerbuild", help="dockerbuild-config.yaml")
    ap.add_argument("--v5-service-dir", help="the v5 service folder, relative to the component source folder")
    ap.add_argument("--v5-dockerfile", help="the v5 Dockerfile name, in the component source folder")
    ap.add_argument("--changelog", help="the Chart.yaml changelog line")
    ap.add_argument("--v4-rename", action="append", default=[], metavar="OLD=NEW",
                    help="a v4 folder or Dockerfile renamed for rule 7, e.g. productCatalogMicroservice=productCatalogV4Microservice (repeatable)")
    ap.add_argument("--greenfield", action="store_true",
                    help="a new component (create-oda-component): no chart or image version bumps, no changelog line")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)
    if a.rename_check:
        try:
            print(f"rule 7 holds: the v4 implementation is {rename_check(a.chart, a.rename_check)}")
            return 0
        except RenameReleaseNeeded as e:
            print(f"rename release needed: the v4 implementation is {e}, not ...v4 "
                  "(references/chart-changes.md, spec §3 rule 7).", file=sys.stderr)
            return 2
        except AnchorMissing as e:
            print(f"rename check: anchor not found: {e}", file=sys.stderr)
            return 1
    if not (a.compat and a.v5_spec_url):
        ap.error("--compat and --v5-spec-url are required (except with --rename-check)")
    try:
        changed = apply(a.chart, a.compat, a.v5_spec_url, a.metrics, a.dockerbuild, a.v5_service_dir, a.v5_dockerfile, a.changelog, a.dry_run,
                        dict(r.split("=", 1) for r in a.v4_rename), a.greenfield)
    except RenameReleaseNeeded as e:
        print(f"not applied: the v4 implementation is {e}, not ...v4. Make the rename release first "
              "(references/chart-changes.md, spec §3 rule 7), then run this again.", file=sys.stderr)
        return 2
    except AnchorMissing as e:
        print(f"not applied: anchor not found: {e}. Make this change by hand (references/chart-changes.md).", file=sys.stderr)
        return 1
    print(("would change" if a.dry_run else "changed") + f" {len(changed)} files" + (":\n  " + "\n  ".join(changed) if changed else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
