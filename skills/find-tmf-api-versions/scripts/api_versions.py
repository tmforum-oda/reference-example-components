#!/usr/bin/env python3
"""List the published v4 and v5 versions of TM Forum Open APIs, and say which
APIs qualify for running v4 and v5 side by side.

Reads the official specifications in the `tmforum-apis` GitHub organisation:
one repository per API (`TMF620_ProductCatalog`, ...), with v4 Swagger files
(`*.swagger.json` / `*.swagger.yaml`) and v5 OpenAPI files (`*.oas.yaml` /
`*.oas.json`) at the top level.

    python api_versions.py --api TMF620 TMF632
    python api_versions.py --component TMFC001
    python api_versions.py --chart charts/ProductCatalog
    python api_versions.py --all

Options: --json FILE writes the result as JSON; --no-cache ignores the cache
(results are cached for a day in ~/.cache/tmf-api-versions).

A GitHub token is used when available (GITHUB_TOKEN, GH_TOKEN, or `gh auth
token`); without one the GitHub API allows 60 requests an hour, which is
enough for about 20 APIs.
"""

import argparse
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

ORG = 'tmforum-apis'
API = 'https://api.github.com'
CACHE_DIR = os.path.join(os.path.expanduser('~'), '.cache', 'tmf-api-versions')
CACHE_SECONDS = 24 * 3600
COMPONENT_SPEC_URL = ('https://raw.githubusercontent.com/tmforum-rand/TMForum-ODA-Ready-for-publication/'
                      'v1.0.0/{code}-{short}/Specification/{code}-{short}.yaml')

# APIs that never qualify, whatever is published, and why.
EXCLUDED = {
    'TMF672': 'the ODA Canvas requires TMF672 at v5, so the component always exposes v5 only',
    'TMF669': 'a security-function API (the older alternative to TMF672)',
}

VERSION_RE = re.compile(r'v?(\d+)\.(\d+)\.(\d+)', re.IGNORECASE)
# Files that are not the API's own specification
IGNORE_RE = re.compile(r'(admin|regular|_R\d+|draft|postman|ctk|conformance|profile)', re.IGNORECASE)


# ---------------------------------------------------------------- GitHub access

def _token():
    for var in ('GITHUB_TOKEN', 'GH_TOKEN'):
        if os.environ.get(var):
            return os.environ[var]
    try:
        out = subprocess.run(['gh', 'auth', 'token'], capture_output=True, text=True, timeout=15)
        if out.returncode == 0 and out.stdout.strip():
            return out.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        pass
    return None


def fetch(req, attempts=4):
    """urlopen with retries for dropped connections. Returns the body as text."""
    for n in range(attempts):
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return resp.read().decode('utf-8')
        except urllib.error.HTTPError:
            raise
        except (urllib.error.URLError, ConnectionError, TimeoutError):
            if n == attempts - 1:
                raise
            time.sleep(2 ** n)


class GitHub:
    """Minimal GitHub REST client. `get(path)` returns parsed JSON or None for 404."""

    def __init__(self, token=None):
        self.token = token

    def get(self, path):
        url = path if path.startswith('http') else API + path
        req = urllib.request.Request(url, headers={'Accept': 'application/vnd.github+json',
                                                   'User-Agent': 'tmf-api-versions'})
        if self.token:
            req.add_header('Authorization', 'Bearer ' + self.token)
        try:
            return json.loads(fetch(req))
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code == 403:
                raise SystemExit('GitHub API refused the request (rate limit?). Set GITHUB_TOKEN or run `gh auth login`.')
            raise


# ---------------------------------------------------------------- parsing

def parse_version(filename):
    """'TMF620-ProductCatalog-v4.1.0.swagger.json' -> '4.1.0' (None if no version)."""
    m = VERSION_RE.search(filename)
    return '.'.join(m.groups()) if m else None


def classify_files(api_id, names):
    """Pick the specification files out of a repository listing.

    Returns {'v4': {version: filename}, 'v5': {version: filename}}. Where one
    version has several files, the one that starts with the API id wins, then
    the shortest name.
    """
    found = {'v4': {}, 'v5': {}}
    for name in names:
        low = name.lower()
        if IGNORE_RE.search(name):
            continue
        if low.endswith(('.swagger.json', '.swagger.yaml', '_swagger.json', '_swagger.yaml')):
            kind = 'swagger'
        elif low.endswith(('.oas.yaml', '.oas.json', '.oas.yml')):
            kind = 'oas'
        else:
            continue
        version = parse_version(name)
        if not version:
            continue
        major = version.split('.')[0]
        key = 'v' + major
        if key not in found:
            continue
        # v4 is Swagger 2.0, v5 is OpenAPI 3: a mismatch is not that API's spec
        if (key == 'v4' and kind != 'swagger') or (key == 'v5' and kind != 'oas'):
            continue
        current = found[key].get(version)
        if current is None or _better(api_id, name, current):
            found[key][version] = name
    return found


def _better(api_id, a, b):
    sa, sb = a.upper().startswith(api_id), b.upper().startswith(api_id)
    if sa != sb:
        return sa
    return len(a) < len(b)


def _sort_versions(vs):
    return sorted(vs, key=lambda v: tuple(int(x) for x in v.split('.')))


def api_ids_from_text(text):
    return sorted(set(re.findall(r'\bTMF(\d{3})\b', text)))


# ---------------------------------------------------------------- inputs

def apis_from_component_spec(doc):
    """Core-function exposed API ids from a component spec YAML or a Component CR."""
    spec = doc.get('spec', doc)
    out = []
    for api in (spec.get('coreFunction') or {}).get('exposedAPIs') or []:
        api_id = str(api.get('id') or '')
        if not re.fullmatch(r'TMF\d{3}', api_id):
            urls = ' '.join(str(s.get('url', '')) for s in api.get('specification') or [] if isinstance(s, dict))
            ids = re.findall(r'TMF\d{3}', urls)
            api_id = ids[0] if ids else ''
        if api_id and api_id not in out:
            out.append(api_id)
    return out


def apis_from_component_code(code):
    import yaml
    here = os.path.dirname(os.path.abspath(__file__))
    short = None
    for path in (os.path.join(here, '..', 'references', 'component-list.md'),
                 os.path.join(here, '..', '..', 'create-oda-component', 'references', 'component-list.md')):
        if os.path.exists(path):
            for line in open(path, encoding='utf-8'):
                cells = [c.strip() for c in line.split('|')]
                if len(cells) > 3 and cells[1] == code:
                    short = cells[2]
            if short:
                break
    if not short:
        raise SystemExit(f'{code} is not in component-list.md')
    url = COMPONENT_SPEC_URL.format(code=code, short=short)
    return apis_from_component_spec(yaml.safe_load(fetch(url)))


def apis_from_chart(chart_dir):
    import yaml
    out = subprocess.run(['helm', 'template', 'r1', chart_dir], capture_output=True, text=True)
    if out.returncode != 0:
        raise SystemExit('helm template failed:\n' + out.stderr)
    for doc in yaml.safe_load_all(out.stdout):
        if isinstance(doc, dict) and doc.get('kind') == 'Component':
            return apis_from_component_spec(doc)
    raise SystemExit(f'No Component in the rendered chart {chart_dir}')


# ---------------------------------------------------------------- lookup

def list_api_repos(gh):
    repos, page = {}, 1
    while True:
        batch = gh.get(f'/orgs/{ORG}/repos?per_page=100&page={page}') or []
        for r in batch:
            m = re.match(r'TMF(\d{3})_', r['name'])
            if m and not r.get('archived'):
                repos.setdefault('TMF' + m.group(1), []).append(r)
        if len(batch) < 100:
            return repos
        page += 1


def lookup(api_id, repos, gh):
    entry = {'api': api_id, 'repository': None, 'v4': [], 'v5': [], 'files': {}, 'qualifies': False, 'reason': ''}
    candidates = repos.get(api_id) or []
    if not candidates:
        entry['reason'] = f'no {ORG} repository for {api_id}'
        return entry
    best = None
    for repo in candidates:
        listing = gh.get(f"/repos/{ORG}/{repo['name']}/contents") or []
        files = classify_files(api_id, [f['name'] for f in listing if f.get('type') == 'file'])
        score = (bool(files['v4']) + bool(files['v5']), len(files['v4']) + len(files['v5']))
        if best is None or score > best[0]:
            best = (score, repo, files)
    _, repo, files = best
    branch = repo.get('default_branch') or 'master'
    commit = gh.get(f"/repos/{ORG}/{repo['name']}/commits/{branch}") or {}
    sha = commit.get('sha')
    entry.update(repository=repo['name'], branch=branch, commit=sha,
                 v4=_sort_versions(files['v4']), v5=_sort_versions(files['v5']))
    for key in ('v4', 'v5'):
        for version, name in files[key].items():
            entry['files'][version] = {
                'file': name,
                'url': f"https://raw.githubusercontent.com/{ORG}/{repo['name']}/{sha or branch}/{name}",
            }
    return qualify(entry)


def qualify(entry):
    api_id = entry['api']
    if api_id in EXCLUDED:
        entry['qualifies'], entry['reason'] = False, EXCLUDED[api_id]
    elif not entry['v4'] and not entry['v5']:
        entry['qualifies'], entry['reason'] = False, entry['reason'] or 'no v4 or v5 specification published'
    elif not entry['v5']:
        entry['qualifies'], entry['reason'] = False, 'no v5 specification published'
    elif not entry['v4']:
        entry['qualifies'], entry['reason'] = False, 'no v4 specification published'
    else:
        entry['qualifies'], entry['reason'] = True, 'published at v4 and v5'
    return entry


# ---------------------------------------------------------------- cache

def cached(key, fn, use_cache=True):
    path = os.path.join(CACHE_DIR, re.sub(r'[^A-Za-z0-9_.-]', '_', key) + '.json')
    if use_cache and os.path.exists(path) and time.time() - os.path.getmtime(path) < CACHE_SECONDS:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    value = fn()
    try:
        os.makedirs(CACHE_DIR, exist_ok=True)
        with open(path, 'w', encoding='utf-8') as f:
            json.dump(value, f)
    except OSError:
        pass
    return value


# ---------------------------------------------------------------- output

def table(entries):
    rows = [('API', 'v4 published', 'v5 published', 'Qualifies', 'Why')]
    for e in entries:
        rows.append((e['api'], ', '.join(e['v4']) or '-', ', '.join(e['v5']) or '-',
                     'yes' if e['qualifies'] else 'no', e['reason']))
    widths = [max(len(r[i]) for r in rows) for i in range(4)]
    lines = []
    for n, r in enumerate(rows):
        lines.append('  '.join(r[i].ljust(widths[i]) for i in range(4)) + '  ' + r[4])
        if n == 0:
            lines.append('  '.join('-' * w for w in widths) + '  ---')
    return '\n'.join(lines)


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    g = p.add_mutually_exclusive_group(required=True)
    g.add_argument('--api', nargs='+', help='TMF ids, e.g. TMF620 TMF632')
    g.add_argument('--component', help='ODA Component code, e.g. TMFC001')
    g.add_argument('--chart', help='Helm chart folder of a component')
    g.add_argument('--all', action='store_true', help='every API in tmforum-apis')
    p.add_argument('--json', help='write the result to this file')
    p.add_argument('--no-cache', action='store_true')
    args = p.parse_args(argv)

    gh = GitHub(_token())
    use_cache = not args.no_cache
    repos = cached('repos', lambda: list_api_repos(gh), use_cache)

    if args.api:
        ids = [a.upper() if a.upper().startswith('TMF') else 'TMF' + a for a in args.api]
        source = 'requested'
    elif args.component:
        ids, source = apis_from_component_code(args.component.upper()), f'{args.component.upper()} core exposed APIs'
    elif args.chart:
        ids, source = apis_from_chart(args.chart), f'{args.chart} core exposed APIs'
    else:
        ids, source = sorted(repos), 'all'

    entries = [cached('api-' + i, lambda i=i: lookup(i, repos, gh), use_cache) for i in ids]
    result = {'source': source, 'organisation': ORG, 'retrieved': time.strftime('%Y-%m-%d'), 'apis': entries}
    print(f'# {source}')
    print(table(entries))
    if args.json:
        with open(args.json, 'w', encoding='utf-8') as f:
            json.dump(result, f, indent=2)
            f.write('\n')
        print(f'\nwrote {args.json}')
    return result


if __name__ == '__main__':
    sys.exit(0 if main() else 1)
