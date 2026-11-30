#!/usr/bin/env python3
"""Load a TM Forum v4 (Swagger 2.0) and v5 (OpenAPI 3) specification and build
an attribute tree for every resource, so the two versions can be compared.

Generalises #87's flatten_tmf620.py: it finds the resources from the paths
both specifications define, follows allOf, $ref, oneOf and arrays (4 levels
deep by default) and keeps, for every attribute, its type, the schema it
refers to, whether it is required or read-only, enums and discriminators.

    python flatten.py <v4 spec> <v5 spec> [--out DIR] [--pair v4seg=v5seg ...]

Specs can be local files or URLs, JSON or YAML. With --out it writes one
text file per resource and version (v4_<Resource>.txt, v5_<Resource>.txt),
in the same line format as #87, for reading by eye.
"""

import argparse
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

import yaml

MAXDEPTH = 4
META = ('@type', '@baseType', '@schemaLocation')


# ---------------------------------------------------------------- loading

def load(src):
    """Return (document, raw bytes). src is a path or an http(s) URL."""
    if re.match(r'https?://', src):
        for attempt in range(5):
            try:
                with urllib.request.urlopen(src, timeout=60) as resp:
                    raw = resp.read()
                break
            except (urllib.error.URLError, ConnectionError, TimeoutError):
                if attempt == 4:
                    raise
                time.sleep(2 ** attempt)
    else:
        with open(src, 'rb') as f:
            raw = f.read()
    return yaml.safe_load(raw.decode('utf-8')), raw


class Spec:
    """One specification, version-independent accessors."""

    def __init__(self, doc, raw=b'', source=''):
        self.doc = doc
        self.source = source
        self.sha256 = hashlib.sha256(raw).hexdigest() if raw else ''
        if 'swagger' in doc:
            self.kind, self.schemas = 'v4', doc.get('definitions', {})
            self.base = doc.get('basePath', '')
        elif 'openapi' in doc:
            self.kind, self.schemas = 'v5', (doc.get('components') or {}).get('schemas', {})
            servers = doc.get('servers') or [{}]
            url = servers[0].get('url', '')
            for k, v in (servers[0].get('variables') or {}).items():   # TMF639 v5: url '{apiRoot}', the path in its default
                url = url.replace('{' + k + '}', str(v.get('default', '')))
            self.base = re.sub(r'^https?://[^/]+', '', url)
        else:
            raise ValueError(f'{source}: neither Swagger 2.0 nor OpenAPI 3')
        self.title = (doc.get('info') or {}).get('title', '')
        self.version = str((doc.get('info') or {}).get('version', ''))

    # ---- paths
    def paths(self):
        return self.doc.get('paths') or {}

    def response_schema(self, op, codes=('200', '201')):
        for code in codes:
            r = (op.get('responses') or {}).get(code) or (op.get('responses') or {}).get(int(code))
            if not r:
                continue
            if '$ref' in r:
                r = (self.doc.get('components') or {}).get('responses', {}).get(refname(r['$ref'])) or {}
            if self.kind == 'v4':
                s = r.get('schema')
            else:
                s = ((r.get('content') or {}).get('application/json') or {}).get('schema')
            if s:
                if s.get('type') == 'array':
                    s = s.get('items', {})
                if '$ref' in s:
                    return self.unwrap(refname(s['$ref']))
        return None

    def unwrap(self, name):
        """A response wrapper that adds nothing but `required` and a discriminator
        (TMF639 v5 Resource_RES: allOf [Resource]) stands for the schema it wraps."""
        s = self.schemas.get(name) or {}
        parts = s.get('allOf') or []
        if len(parts) == 1 and '$ref' in parts[0] and not s.get('properties'):
            return refname(parts[0]['$ref'])
        return name

    def request_schema(self, op):
        if self.kind == 'v4':
            for p in op.get('parameters') or []:
                if p.get('in') == 'body' and '$ref' in (p.get('schema') or {}):
                    return refname(p['schema']['$ref'])
            return None
        body = op.get('requestBody') or {}
        if '$ref' in body:
            body = self.doc['components']['requestBodies'][refname(body['$ref'])]
        for ct, media in (body.get('content') or {}).items():
            s = media.get('schema') or {}
            if '$ref' in s:
                return refname(s['$ref'])
        return None

    def content_types(self, op):
        if self.kind == 'v4':
            return op.get('consumes') or self.doc.get('consumes') or []
        body = op.get('requestBody') or {}
        if '$ref' in body:
            body = self.doc['components']['requestBodies'][refname(body['$ref'])]
        return list((body.get('content') or {}).keys())

    def status_codes(self, op):
        return sorted(str(c) for c in (op.get('responses') or {}))

    def resources(self):
        """{segment: {'schema', 'create', 'update', 'ops': {...}}} for collections with /{id}."""
        out = {}
        paths = self.paths()
        for p, item in paths.items():
            m = re.fullmatch(r'/([A-Za-z]+)', p)
            if not m or m.group(1) in ('hub', 'listener'):
                continue
            seg = m.group(1)
            id_path = next((q for q in paths if re.fullmatch(r'/' + seg + r'/\{[^}]+\}', q)), None)
            if not id_path:
                continue
            ops = {}
            for method, op in item.items():
                if method in ('get', 'post'):
                    ops['list' if method == 'get' else 'create'] = op
            for method, op in paths[id_path].items():
                if method in ('get', 'patch', 'delete', 'put'):
                    ops[{'get': 'retrieve'}.get(method, method)] = op
            schema = None
            for name in ('retrieve', 'list', 'create'):
                if name in ops:
                    schema = self.response_schema(ops[name])
                    if schema:
                        break
            out[seg] = {
                'schema': schema,
                'create': self.request_schema(ops['create']) if 'create' in ops else None,
                'update': self.request_schema(ops['patch']) if 'patch' in ops else None,
                'operations': sorted(ops),
                'listCodes': self.status_codes(ops['list']) if 'list' in ops else [],
                'deleteCodes': self.status_codes(ops['delete']) if 'delete' in ops else [],
                'patchContentTypes': self.content_types(ops['patch']) if 'patch' in ops else [],
            }
        return out

    def has_hub(self):
        return '/hub' in self.paths()

    def event_schemas(self):
        """Event names defined by the spec: schemas named *Event (not *EventPayload)."""
        return sorted(n for n in self.schemas if re.search(r'[A-Za-z]Event$', n)
                      and not re.search(r'_(FVO|MVO)$', n) and n not in ('Event', 'BaseEvent'))

    # ---- schemas
    def merged(self, name, seen=()):
        """(properties, required, discriminator mapping, ancestors) of a schema, following allOf."""
        s = self.schemas.get(name) or {}
        props, req, anc = {}, set(s.get('required') or []), []
        for part in s.get('allOf') or []:
            if '$ref' in part:
                parent = refname(part['$ref'])
                if parent in seen:
                    continue
                p, r, _, a = self.merged(parent, seen + (name,))
                props.update(p)
                req |= r
                anc += [parent] + a
            else:
                props.update(part.get('properties') or {})
                req |= set(part.get('required') or [])
        props.update(s.get('properties') or {})
        mapping = ((s.get('discriminator') or {}).get('mapping') or {})
        return props, req, mapping, anc

    def subtypes(self, name):
        """Schemas anywhere in the file that extend `name` directly (allOf $ref), excluding FVO/MVO/events."""
        out = []
        for n, s in self.schemas.items():
            if re.search(r'_(FVO|MVO)$', n) or n == name:
                continue
            for part in s.get('allOf') or []:
                if '$ref' in part and refname(part['$ref']) == name:
                    out.append(n)
        return sorted(out)


def refname(r):
    return r.split('/')[-1]


# ---------------------------------------------------------------- trees

def describe(spec, prop):
    """Describe one property: dict with kind (prim|ref|array|oneOf) and details."""
    if not isinstance(prop, dict):
        return {'kind': 'prim', 'type': 'any'}
    if '$ref' in prop:
        name = refname(prop['$ref'])
        target = spec.schemas.get(name) or {}
        if target.get('type') in ('string', 'integer', 'number', 'boolean') and not target.get('properties') and not target.get('allOf'):
            # a named primitive, usually an enum (TMF639 ResourceOperationalStateType): compare its values
            d = describe(spec, target)
            d['schema'] = name
            return d
        return {'kind': 'ref', 'schema': name}
    if 'oneOf' in prop or 'anyOf' in prop:
        members = [refname(x['$ref']) if '$ref' in x else x.get('type', 'any') for x in prop.get('oneOf', prop.get('anyOf'))]
        return {'kind': 'oneOf', 'members': members}
    if prop.get('type') == 'array':
        item = describe(spec, prop.get('items') or {})
        item['array'] = True
        return item
    d = {'kind': 'prim', 'type': prop.get('type', 'any')}
    if prop.get('format'):
        d['format'] = prop['format']
    if prop.get('enum'):
        d['enum'] = list(prop['enum'])
    return d


def tree(spec, name, depth=0, stack=()):
    """Attribute tree of a schema: {'schema', 'required', 'mapping', 'oneOf', 'children': {attr: node}}."""
    s = spec.schemas.get(name)
    node = {'schema': name, 'children': {}}
    if s is None:
        node['missing'] = True
        return node
    if 'oneOf' in s:
        node['oneOf'] = [refname(x['$ref']) for x in s['oneOf'] if '$ref' in x]
        # children: union of the members' attributes, so both sides can be compared
        if any(m in stack for m in node['oneOf']):
            node['recursive'] = True
        if depth < MAXDEPTH:
            for m in node['oneOf']:
                if m not in stack:
                    for k, v in tree(spec, m, depth + 1, stack + (m,))['children'].items():
                        node['children'].setdefault(k, v)
        return node
    props, req, mapping, anc = spec.merged(name)
    if mapping:
        node['mapping'] = sorted(mapping)
    if anc:
        node['extends'] = anc
    node['required'] = sorted(req)
    for attr in sorted(props):
        d = describe(spec, props[attr])
        d['required'] = attr in req
        if isinstance(props[attr], dict) and props[attr].get('readOnly'):
            d['readOnly'] = True
        target = d.get('schema')
        if d['kind'] == 'oneOf' and depth < MAXDEPTH:
            # an inline oneOf: its children are the union of the alternatives' attributes
            d['children'] = {}
            if any(mname in stack for mname in d['members']):
                d['recursive'] = True
            for mname in d['members']:
                if mname in spec.schemas and mname not in stack:
                    for k, v in tree(spec, mname, depth + 1, stack + (mname,))['children'].items():
                        d['children'].setdefault(k, v)
        if d['kind'] == 'ref' and target and target in stack:
            d['recursive'] = True
        if d['kind'] == 'ref' and target and depth < MAXDEPTH and target not in stack:
            sub = tree(spec, target, depth + 1, stack + (target,))
            d['children'] = sub['children']
            for k in ('mapping', 'oneOf', 'extends', 'recursive'):
                if k in sub:
                    d[k] = sub[k]
            if 'required' in sub:
                d['requires'] = sub['required']   # what the referred schema requires
        node['children'][attr] = d
    # A polymorphic schema: its subtypes' attributes belong to it too (e.g. `value`
    # is only defined on StringCharacteristicValueSpecification and the others)
    if mapping and depth < MAXDEPTH:
        for sub in sorted(mapping):
            target = refname(mapping[sub]) if isinstance(mapping[sub], str) else sub
            if target != name and target in spec.schemas and target not in stack:
                for k, v in tree(spec, target, depth + 1, stack + (target,))['children'].items():
                    node['children'].setdefault(k, v)
    return node


def lines(node, prefix=''):
    """#87-style text lines: path[*] : type."""
    out = []
    for attr, d in node['children'].items():
        path = f'{prefix}.{attr}' if prefix else attr
        star = '*' if d.get('required') else ''
        if d['kind'] == 'prim':
            t = d['type'] + (f"({d['format']})" if d.get('format') else '') + (f" enum{d['enum']}" if d.get('enum') else '')
        elif d['kind'] == 'ref':
            t = d['schema']
        else:
            t = 'oneOf' + str(d['members'])
        if d.get('array'):
            t = f'[{t}]'
        out.append(f'{path}{star} : {t}' + (' readOnly' if d.get('readOnly') else ''))
        if d.get('children'):
            out += lines(d, path + ('[]' if d.get('array') else ''))
    return out


# ---------------------------------------------------------------- pairing

def pair_resources(v4, v5, manual=None, subtypes=None):
    """Pair v4 and v5 resources. Same segment first, then a v5 schema that extends
    the v4 one (e.g. ProductCatalog extends Catalog), then manual pairs.

    subtypes: {v4 segment: (v5 segment, v5 schema)} for a v4 endpoint whose resources
    v5 keeps as a subtype under another path (TMF639 v4 /physicalResource is a v5
    /resource with @type PhysicalResource). It is paired with that v5 path, compared
    against the subtype schema, and doesn't use the v5 path up."""
    r4, r5 = v4.resources(), v5.resources()
    manual = dict(manual or {})
    subtypes = dict(subtypes or {})
    pairs, used5 = [], set()
    for seg4, info4 in r4.items():
        if seg4 in subtypes:
            seg5, schema5 = subtypes[seg4]
            if seg5 not in r5 or schema5 not in v5.schemas:
                raise SystemExit(f"--subtype {seg4}={seg5}:{schema5}: v5 has no path /{seg5} or no schema {schema5}")
            info5 = dict(r5[seg5], schema=schema5)
            pairs.append({'v4': dict(path=seg4, **info4), 'v5': dict(path=seg5, **info5),
                          'paired': f'subtype: v5 /{seg5} with @type {schema5}', 'v5Type': schema5})
            continue
        seg5 = manual.get(seg4)
        how = 'manual' if seg5 else None
        if not seg5 and seg4 in r5:
            seg5, how = seg4, 'same path'
        if not seg5:
            for s5, info5 in r5.items():
                if s5 in used5 or not info5['schema'] or not info4['schema']:
                    continue
                _, _, _, anc = v5.merged(info5['schema'])
                if info4['schema'] in anc:
                    seg5, how = s5, f"v5 {info5['schema']} extends {info4['schema']}"
                    break
        if seg5 and seg5 in r5:
            used5.add(seg5)
            pairs.append({'v4': dict(path=seg4, **info4), 'v5': dict(path=seg5, **r5[seg5]), 'paired': how})
    only4 = sorted(set(r4) - {p['v4']['path'] for p in pairs})
    only5 = sorted(set(r5) - used5)
    return pairs, only4, only5


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    p.add_argument('v4')
    p.add_argument('v5')
    p.add_argument('--out')
    p.add_argument('--pair', action='append', default=[], help='v4segment=v5segment')
    args = p.parse_args(argv)
    v4 = Spec(*load(args.v4), source=args.v4)
    v5 = Spec(*load(args.v5), source=args.v5)
    pairs, only4, only5 = pair_resources(v4, v5, dict(x.split('=', 1) for x in args.pair))
    for pr in pairs:
        print(f"{pr['v4']['path']:<28} {pr['v4']['schema']:<28} <-> {pr['v5']['path']:<28} {pr['v5']['schema']}  ({pr['paired']})")
    if only4:
        print('only in v4:', ', '.join(only4))
    if only5:
        print('only in v5:', ', '.join(only5))
    if args.out:
        os.makedirs(args.out, exist_ok=True)
        for pr in pairs:
            for spec, side in ((v4, 'v4'), (v5, 'v5')):
                name = pr[side]['schema']
                with open(os.path.join(args.out, f'{side}_{name}.txt'), 'w', encoding='utf-8') as f:
                    f.write('\n'.join(lines(tree(spec, name, 0, (name,)))) + '\n')
        print('wrote', args.out)


if __name__ == '__main__':
    main()
