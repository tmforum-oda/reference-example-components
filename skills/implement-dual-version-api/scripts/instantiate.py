#!/usr/bin/env python3
"""Copy the compat-core template into a component as <api>-compat.

    python instantiate.py --config compat.config.json --rules rules/ --out source/<Component>/shared/tmf632-compat
                          [--tests test/] [--force]

Writes lib/, scripts/, index.js, package.json and README.md from templates/compat-core,
then compat.config.json and rules/ (from generate_rules.py, or written by hand) and,
with --tests, the test folder. lib/ is never edited in a component: a fix to it goes
into the template, so every API gets it.
"""
import argparse
import json
import shutil
import sys
from pathlib import Path

SKILL = Path(__file__).resolve().parent.parent
TEMPLATE = SKILL / "templates" / "compat-core"


def instantiate(config: Path, rules: Path, out: Path, tests: Path | None = None, force: bool = False) -> Path:
    cfg = json.loads(config.read_text(encoding="utf-8"))
    api = cfg["api"]
    if out.exists() and any(out.iterdir()):
        if not force:
            raise SystemExit(f"{out} is not empty (use --force to overwrite lib/ and the generated files)")
    out.mkdir(parents=True, exist_ok=True)
    for item in ("lib", "scripts"):
        dest = out / item
        if dest.exists():
            shutil.rmtree(dest)
        shutil.copytree(TEMPLATE / item, dest)
    shutil.copy2(TEMPLATE / "index.js", out / "index.js")
    for name in ("package.json", "README.md"):
        text = (TEMPLATE / name).read_text(encoding="utf-8")
        text = text.replace("@@PACKAGE@@", f"{api.lower()}-compat").replace("@@API@@", api)
        (out / name).write_text(text, encoding="utf-8", newline="\n")
    shutil.copy2(config, out / "compat.config.json")
    if (out / "rules").exists():
        shutil.rmtree(out / "rules")
    shutil.copytree(rules, out / "rules")
    # the template's own tests (the same for every API), then the API's
    if (out / "test").exists():
        shutil.rmtree(out / "test")
    shutil.copytree(TEMPLATE / "test", out / "test")
    if tests:
        shutil.copytree(tests, out / "test", dirs_exist_ok=True)
    return out


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--config", required=True, type=Path)
    p.add_argument("--rules", required=True, type=Path, help="folder with index.js")
    p.add_argument("--out", required=True, type=Path)
    p.add_argument("--tests", type=Path)
    p.add_argument("--force", action="store_true")
    a = p.parse_args(argv)
    out = instantiate(a.config, a.rules, a.out, a.tests, a.force)
    print(f"wrote {out}; next: cd {out} && npm install && npm run generate && npm test")


if __name__ == "__main__":
    sys.exit(main())
