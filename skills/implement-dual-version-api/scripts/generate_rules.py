#!/usr/bin/env python3
"""Generate an API's compat.config.json, rules/index.js and per-row tests from its
reviewed compatibility matrix.

    python generate_rules.py matrix.json --out DIR [--v4 SPEC] [--v5 SPEC]
        --component-name r1-partymanagement [--matrix-url URL]
        [--spec-paths v4=../../x/swagger.yaml,v5=../../y/oas.yaml]

The specifications default to the matrix's sources (pinned URLs); give --v4/--v5 to
use the local copies the services run. Writes:

    DIR/compat.config.json     settings of compat-core for this API
    DIR/rules/index.js         one rule per structural matrix row, from lib/rules
    DIR/test/matrix-rows.test.js   one test per row

A row marked handWritten (and not one this script can write) becomes a stub that
throws, with a failing test named after the row. Nothing else needs a hand.
"""
import argparse
import json
import re
import sys
from pathlib import Path

SKILL = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(SKILL.parent / 'build-tmf-compatibility-matrix' / 'scripts'))
from flatten import Spec, load, refname  # noqa: E402

CV_KEYS = ['value', 'unitOfMeasure', 'valueFrom', 'valueTo']
NO_RULE = {'type-required', 'href', 'format-change', 'create-stricter', 'patch-formats', 'status-codes',
           'paging-status', 'event', 'v4-only-attr', 'v4-only-drop', 'v5-only-attr', 'v4-required'}


# ---------------------------------------------------------------- spec lookups

def prop_refs(spec, prop):
    """Schema names a property refers to (the items' for an array; every member of a oneOf)."""
    if not isinstance(prop, dict):
        return []
    if prop.get('type') == 'array':
        return prop_refs(spec, prop.get('items') or {})
    if '$ref' in prop:
        name = refname(prop['$ref'])
        s = spec.schemas.get(name) or {}
        if s.get('oneOf'):
            return [name] + [refname(x['$ref']) for x in s['oneOf'] if '$ref' in x]
        return [name]
    if prop.get('oneOf') or prop.get('anyOf'):
        return [refname(x['$ref']) for x in prop.get('oneOf', prop.get('anyOf')) if '$ref' in x]
    return []


def props(spec, name):
    """Properties of a schema; for a oneOf schema, the union of its members'."""
    s = spec.schemas.get(name) or {}
    if s.get('oneOf'):
        out = {}
        for m in s['oneOf']:
            if '$ref' in m:
                out.update(props(spec, refname(m['$ref'])))
        return out
    return spec.merged(name)[0]


def segments(path):
    return [s[:-2] if s.endswith('[]') else s for s in path.split('.')] if path else []


def schema_at(spec, root, path):
    """The schema of the attribute at a dotted path from a resource schema (the items' for an array)."""
    name = root
    for seg in segments(path):
        refs = prop_refs(spec, props(spec, name).get(seg))
        if not refs:
            return None
        name = refs[0]
    return name


def is_array_at(spec, root, path):
    segs = segments(path)
    parent = schema_at(spec, root, '.'.join(segs[:-1])) if len(segs) > 1 else root
    p = props(spec, parent).get(segs[-1]) if parent else None
    return isinstance(p, dict) and p.get('type') == 'array'


# ---------------------------------------------------------------- matrix helpers

def paths(value):
    return [p.strip() for p in (value or '').split(',') if p.strip()]


def at_of(v4path, v5path):
    """A rule location from a row's two parent paths: renamed segments become v4|v5."""
    s4 = v4path.split('.') if v4path else []
    s5 = v5path.split('.') if v5path else s4
    out = []
    for a, b in zip(s4, s5):
        out.append(a if a == b else f"{a.removesuffix('[]')}|{b}")
    return '.'.join(out)


def parent(path):
    return path.rpartition('.')[0]


def leaf(path):
    return path.rpartition('.')[2]


def js(v):
    return json.dumps(v, ensure_ascii=False)


def hint_regex(v4path):
    out = []
    for seg in v4path.split('.'):
        arr = seg.endswith('[]')
        name = re.escape(seg[:-2] if arr else seg)
        out.append(name + (r'\[\d+\]' if arr else ''))
    return '^' + r'\.'.join(out) + r'(\[\d+\])?$'


def acronym(name):
    return ''.join(c for c in name if c.isupper())


# ---------------------------------------------------------------- generator

class Generator:
    def __init__(self, m, v4, v5, component_name=None, matrix_url=None, spec_paths=None):
        self.m, self.v4, self.v5 = m, v4, v5
        self.api = m['api']
        self.res = {r['v4']['path']: r for r in m['resources']}
        self.component_name = component_name or f"r1-{re.sub(r'[^a-z]', '', m['sources']['v4'].get('title', '').lower())}"
        self.matrix_url = matrix_url or 'compatibility-matrix.md'
        self.spec_paths = spec_paths or {'v4': 'api/v4.swagger.yaml', 'v5': 'api/v5.oas.yaml'}
        self.rules = {k: [] for k in self.res}     # resource -> [(row id, js expression)]
        self.shared = {}                            # js expression -> const name
        self.stubs = []
        self.config = {}

    def v4def(self, res):
        return self.res[res]['v4']['schema']

    def v5def(self, res):
        return self.res[res]['v5']['schema']

    def resources_config(self):
        """compat.config.json `resources`. A subtype (matrix `v5Type`, TMF639 v4
        /physicalResource) is stored in its base's collection with that @type."""
        out = {}
        for k, r in self.res.items():
            out[k] = {'v4Def': r['v4']['schema'], 'v5Def': r['v5']['schema'], 'v4Segment': r['v4']['path'],
                      'v5Segment': r['v5']['path'], 'collection': r['v4']['schema']}
        for k, r in self.res.items():
            if not r.get('v5Type'):
                continue
            base = next((b for b, x in self.res.items() if not x.get('v5Type') and x['v5']['path'] == r['v5']['path']), None)
            if not base:
                raise SystemExit(f"{k}: a subtype of v5 /{r['v5']['path']}, but no resource pairs with that path")
            out[k].update(subtypeOf=base, v5Type=r['v5Type'], collection=out[base]['collection'])
        return out

    def v4_subtype_has(self, v5schema, attr):
        """True when a stored `v5schema` is read as a v4 subtype resource whose v4 schema
        has `attr`. The match is exact, as in the compat package's keyFor."""
        return any(r.get('v5Type') == v5schema and attr in props(self.v4, r['v4']['schema']) for r in self.res.values())

    def wrapper_paths(self, row):
        """(v4 path, v5 path) of each attribute of a related-entity wrapper row: the same
        name in both versions (TMF639 place, resourceRelationship), else by position."""
        p4s, p5s = paths(row['v4Path']), paths(row['v5Path'])
        out = []
        for i, p5 in enumerate(p5s):
            name = leaf(p5).removesuffix('[]')
            p4 = next((p for p in p4s if leaf(p).removesuffix('[]') == name), p4s[i] if i < len(p4s) else p4s[0])
            out.append((p4, p5))
        return out

    def wrapper_of(self, res, p4, p5):
        """The v5 wrapper of a related-entity row at p5: its schema, inner attribute and ref type,
        the v4 schema, and whether v4 has one object where v5 has a list (TMF639 place)."""
        o5 = schema_at(self.v5, self.v5def(res), parent(p5)) if parent(p5) else self.v5def(res)
        o4 = schema_at(self.v4, self.v4def(res), parent(p4)) if parent(p4) else self.v4def(res)
        d5 = props(self.v5, o5).get(leaf(p5).removesuffix('[]')) if o5 else None
        d4 = props(self.v4, o4).get(leaf(p4).removesuffix('[]')) if o4 else None
        if not (d4 and d5):
            return None
        wrapper = schema_at(self.v5, self.v5def(res), p5)
        # the inner attribute: one reference (TMF639 ResourceRelationship.resource, not its
        # resourceRelationshipCharacteristic list, whose entries also have an id)
        cands = [(k, d) for k, d in props(self.v5, wrapper).items() if prop_refs(self.v5, d) and k != 'role'
                 and 'id' in props(self.v5, prop_refs(self.v5, d)[0])] if wrapper else []
        cands.sort(key=lambda kd: (kd[1].get('type') == 'array', not any(x.endswith('Ref') for x in prop_refs(self.v5, kd[1]))))
        inner = [k for k, _ in cands]
        if not (wrapper and inner):
            return None
        refs = prop_refs(self.v5, props(self.v5, wrapper)[inner[0]])
        return {'wrapper': wrapper, 'inner': inner[0], 'ref': next((x for x in refs if x.endswith('Ref')), refs[0]),
                'v4': schema_at(self.v4, self.v4def(res), p4), 'one': d5.get('type') == 'array' and d4.get('type') != 'array'}

    def rows(self, kind=None, pattern=None):
        return [r for r in self.m['rows'] if (kind is None or r['kind'] == kind) and (pattern is None or r.get('pattern') == pattern)]

    def resources_of(self, row):
        return row.get('resources') or ([row['resource']] if row.get('resource') else [])

    def add(self, res, row_id, expr, share=False):
        if share:
            name = self.shared.get(expr)
            if not name:
                name = f'shared{len(self.shared) + 1}'
                self.shared[expr] = name
            expr = name
        self.rules[res].append((row_id, expr))

    # -------------------------------------------------- config
    def base_paths(self):
        out = {}
        for side in ('v4', 'v5'):
            b = (self.m['sources'][side].get('basePath') or '').rstrip('/')
            if not b.startswith('/tmf-api'):
                b = '/tmf-api' + (b if b.startswith('/') else '/' + b)
            out[side] = b
        return out

    def parallel_defs(self, renames):
        """v5 schema -> v4 schema at the same position, where the names differ."""
        out = {}
        seen = set()
        todo = [(self.v5def(k), self.v4def(k)) for k in self.res]
        while todo:
            n5, n4 = todo.pop(0)
            if (n5, n4) in seen:
                continue
            seen.add((n5, n4))
            if n5 != n4 and n5 not in out:
                out[n5] = n4
            p5, p4 = props(self.v5, n5), props(self.v4, n4)
            back = renames.get(n5, {})
            for a5, d5 in p5.items():
                a4 = back.get(a5, a5)
                if a4 not in p4:
                    continue
                r5, r4 = prop_refs(self.v5, d5), prop_refs(self.v4, p4[a4])
                if not r5 or not r4:
                    continue
                for x in r5:
                    todo.append((x, r4[0]))
        return dict(sorted(out.items()))

    def build_config(self):
        m = self.m
        renames, match, silent, internal, href_keys = {}, {}, {}, [], ['href']
        for r in self.rows('rename') + self.rows('id-to-ref'):
            res = r['resource']
            owner = schema_at(self.v5, self.v5def(res), parent(r['v5Path'])) if parent(r['v5Path']) else self.v5def(res)
            renames.setdefault(owner, {})[leaf(r['v5Path'])] = leaf(r['v4Path'])
            if leaf(r['v4Path']) == 'href' and leaf(r['v5Path']) not in href_keys:
                href_keys.append(leaf(r['v5Path']))
            if leaf(r['v4Path']) == 'id' and r['kind'] == 'rename':
                keys = [leaf(r['v5Path'])] + (['name'] if 'name' in props(self.v5, owner) else [])
                match[owner] = keys
        # v5 requires an id on array entries v4 has none for: an internal key
        for r in self.rows('v5-only-attr'):
            res = r.get('resource')
            for p in paths(r.get('v5Path')):
                if res and leaf(p) == 'id' and parent(p).endswith('[]'):
                    owner = schema_at(self.v5, self.v5def(res), parent(p))
                    if owner:
                        silent.setdefault(owner, []).append('id') if 'id' not in silent.get(owner, []) else None
                        if owner not in internal:
                            internal.append(owner)
                        if 'name' in props(self.v5, owner):
                            match.setdefault(owner, ['name'])
        opaque, cv_base, v4_subtypes = [], None, {}
        for r in self.rows(pattern='common.relatedParty'):
            res = self.resources_of(r)[0]
            wrapper = schema_at(self.v5, self.v5def(res), r['v5Path'])
            inner = [k for k, d in props(self.v5, wrapper).items() if prop_refs(self.v5, d) and k != 'role'] if wrapper else []
            if wrapper:
                opaque.append(wrapper)
                if inner:
                    opaque += [x for x in prop_refs(self.v5, props(self.v5, wrapper)[inner[0]])[:1] if x not in opaque]
                    match[wrapper] = [f'{inner[0]}.id', 'role']
        for r in self.rows(pattern='common.relatedEntityWrapper'):
            # the rule moves the reference in and out of the wrapper: the walk leaves both alone
            for res in self.resources_of(r):
                for p4, p5 in self.wrapper_paths(r):
                    w = self.wrapper_of(res, p4, p5)
                    if not w:
                        continue
                    opaque += [x for x in (w['wrapper'], w['ref']) if x not in opaque]
                    keys = props(self.v5, w['wrapper'])
                    match[w['wrapper']] = [f"{w['inner']}.id"] + [k for k in ('role', 'relationshipType') if k in keys][:1]
        for r in self.rows(pattern='common.characteristicValue'):
            for p5, res in ((p5, res) for p5 in paths(r['v5Path']) for res in self.res_for_path(r, p5)):
                base = schema_at(self.v5, self.v5def(res), p5)
                p4 = self.v4_path_for(res, p5)
                b4 = schema_at(self.v4, self.v4def(res), p4) if p4 else None
                if base:
                    cv_base = cv_base or base
                    if b4:
                        v4_subtypes.setdefault(base, b4)
                    known = set(props(self.v5, base)).union(*(props(self.v5, t) for t in self.v5.subtypes(base)))
                    match.setdefault(base, [k for k in CV_KEYS if k in known])
        for r in self.rows(pattern='common.contactMedium'):
            # the v5 subtypes have no v4 schema: the walk compares them with v4 ContactMedium
            for res, p4, _ in self.sites(r):
                b5 = schema_at(self.v5, self.v5def(res), p4) if p4 else None   # the pattern keeps the path
                b4 = schema_at(self.v4, self.v4def(res), p4) if p4 else None
                if b5 and b4:
                    v4_subtypes.setdefault(b5, b4)
        v4_for_v5 = self.parallel_defs(renames)
        for base, b4 in v4_subtypes.items():
            v4_for_v5.setdefault(base, b4)

        codes = {}
        def row_of(pred):
            for r in m['rows']:
                if pred(r):
                    return r['id'].lower()
            return None
        prefix = f'{self.api}-COMPAT-'
        for r in m['rows']:
            for c in (r.get('code'),):
                if c and c.startswith(prefix):
                    codes.setdefault(c[len(prefix):], {'row': r['id'].lower()})
        for short, kind in (('400-V4ONLY-FILTER', 'v4-only-attr'), ('400-FILTER-VALUE', 'type-change'), ('409-UNMATCHED', 'oneOf-by-content')):
            row = row_of(lambda r, k=kind: r['kind'] == k)
            if row:
                codes.setdefault(short, {'row': row})

        hints = []
        for r in self.rows('v4-only-attr'):
            if r.get('hint'):
                for p in paths(r['v4Path']):
                    hints.append([hint_regex(p), r['hint']])

        lifecycle = None
        for r in self.rows('create-stricter'):
            if 'lifecycleStatus' in (r.get('v5Path') or ''):
                lifecycle = r.get('defaultLifecycleStatus', 'In design')

        cfg = {
            'api': self.api,
            'apiName': self.base_paths()['v4'].split('/')[2],
            'versions': m['versions'],
            'storageSchema': m['storageSchema'],
            'matrixUrl': self.matrix_url,
            'defaultComponentName': self.component_name,
            'basePaths': self.base_paths(),
            'specs': self.spec_paths,
            'resources': self.resources_config(),
            'renames': renames,
            'v4DefForV5': v4_for_v5,
            'v4DefForSubtypes': v4_subtypes,
        }
        if cv_base:
            cfg['characteristicValueBase'] = cv_base
        drop = {}
        for r in self.rows('v4-only-drop'):
            for res in self.resources_of(r):
                for p in paths(r['v4Path']):
                    owner = schema_at(self.v5, self.v5def(res), parent(p)) if parent(p) else self.v5def(res)
                    if not owner:
                        raise SystemExit(f"{r['id']}: no v5 schema at {parent(p)!r} of {res}")
                    if leaf(p) not in drop.setdefault(owner, []):
                        drop[owner].append(leaf(p))
        cfg.update({'opaqueV5': opaque, 'silentV5Only': silent, 'internalIds': internal, 'matchKeys': match,
                    'hrefKeys': href_keys})
        if drop:
            cfg['dropV4'] = {k: sorted(v) for k, v in sorted(drop.items())}
        required = {}
        for r in self.rows('v4-required'):
            required[r['schema']] = sorted(set(required.get(r['schema'], [])) | set(r['attributes']))
        if required:
            cfg['v4Required'] = dict(sorted(required.items()))
        if lifecycle:
            cfg['defaultLifecycleStatus'] = lifecycle
        ev = next((r.get('events') for r in self.rows('event')), None)
        if ev:
            cfg['events'] = {'v5': sorted(set(ev.get('v4ToV5', {}).values()) | set(ev.get('onlyV5', [])))}
        cfg['codes'] = dict(sorted(codes.items()))
        cfg['v4OnlyHints'] = hints
        self.config = cfg
        return cfg

    def res_for_path(self, row, p5):
        """The resources of a row that have the (v5) path."""
        first = segments(p5)[0]
        return [res for res in self.resources_of(row) if first in props(self.v5, self.v5def(res))]

    def sites(self, row):
        """(resource, v4 path, is a list) for every v5 path of a common-pattern row that a
        resource has. One row can name the pattern at several places, which differ by
        resource (TMF632: individualIdentification[].attachment, organizationIdentification[]...)."""
        out = []
        for p5 in paths(row.get('v5Path') or row.get('v4Path')):
            for res in self.res_for_path(row, p5):
                owner = schema_at(self.v5, self.v5def(res), parent(p5)) if parent(p5) else self.v5def(res)
                if not owner or leaf(p5) not in props(self.v5, owner):
                    continue
                out.append((res, self.v4_path_for(res, p5), props(self.v5, owner)[leaf(p5)].get('type') == 'array'))
        return out

    def v4_path_for(self, res, p5):
        """The v4 path of a v5 path, undoing the renames of its segments."""
        out, name5, name4 = [], self.v5def(res), self.v4def(res)
        for seg in p5.split('.'):
            arr = seg.endswith('[]')
            a5 = seg[:-2] if arr else seg
            a4 = self.config_renames().get(name5, {}).get(a5, a5) if name5 else a5
            out.append(a4 + ('[]' if arr else ''))
            name5 = (prop_refs(self.v5, props(self.v5, name5).get(a5)) or [None])[0] if name5 else None
            name4 = (prop_refs(self.v4, props(self.v4, name4).get(a4)) or [None])[0] if name4 else None
        return '.'.join(out)

    def config_renames(self):
        if 'renames' in self.config:
            return self.config['renames']
        out = {}
        for r in self.rows('rename') + self.rows('id-to-ref'):
            res = r['resource']
            owner = schema_at(self.v5, self.v5def(res), parent(r['v5Path'])) if parent(r['v5Path']) else self.v5def(res)
            out.setdefault(owner, {})[leaf(r['v5Path'])] = leaf(r['v4Path'])
        return out

    # -------------------------------------------------- rules
    def build_rules(self):
        cfg = self.config or self.build_config()
        range_rows = [r for r in self.rows('type-change') if (r.get('code') or '').endswith('422-RANGE-NOT-INTEGER')]
        for r in self.rows('resource-rename'):
            self.add(r['resource'], r['id'], f"r.rootType({{ v5Type: {js(r['v5'])}, v4Type: {js(r['v4'])} }})")
        for r in self.rows(pattern='common.relatedParty'):
            for res in self.resources_of(r):
                self.add(res, r['id'], 'r.relatedParty()', share=True)
        for r in self.rows(pattern='common.relatedEntityWrapper'):
            for res in self.resources_of(r):
                for p4, p5 in self.wrapper_paths(r):
                    w = self.wrapper_of(res, p4, p5)
                    if not w:
                        self.stub(res, r, f'wrapper schema not found at {p5}')
                        continue
                    args = f"attr: {js(leaf(p5).removesuffix('[]'))}, wrapper: {js(w['wrapper'])}, inner: {js(w['inner'])}, refType: {js(w['ref'])}, v4Schema: {js(w['v4'])}"
                    self.add(res, r['id'], f"r.relatedEntityWrapper({{ {args}{', one: true' if w['one'] else ''} }})")
        for r in self.rows('id-to-ref'):
            ref = r['v5'].strip('[]')
            target = next((k for k, x in self.res.items() if x['v5']['schema'] + 'Ref' == ref), None)
            label = f"{leaf(r['v5Path'])} {target}" if target and target != leaf(r['v5Path']) else leaf(r['v5Path'])
            args = {'v4Attr': leaf(r['v4Path']), 'v5Attr': leaf(r['v5Path']), 'refType': ref}
            if target:
                args['hrefResource'] = target
            args['label'] = label
            if parent(r['v4Path']):
                self.stub(r['resource'], r, 'id-to-ref below the top of the resource')
                continue
            self.add(r['resource'], r['id'], f"r.idToRef({obj(args)})")
        for r in sorted(self.rows('rename'), key=lambda x: x['v4Path'].count('.')):
            at = at_of(parent(r['v4Path']), parent(r['v5Path']))
            self.add(r['resource'], r['id'], f"r.rename({{ at: {js(at)}, v4: {js(leaf(r['v4Path']))}, v5: {js(leaf(r['v5Path']))} }})")
        for owner in cfg['internalIds']:
            for r in self.rows('v5-only-attr'):
                for p in paths(r.get('v5Path')):
                    res = r.get('resource')
                    if res and leaf(p) == 'id' and schema_at(self.v5, self.v5def(res), parent(p)) == owner:
                        at = at_of(self.v4_path_for(res, parent(p)), parent(p))
                        self.add(res, r['id'], f"r.ensureId({{ at: {js(at)} }})", share=True)
        for r in self.rows(pattern='common.characteristicValue'):
            for p5, res in ((p5, res) for p5 in paths(r['v5Path']) for res in self.res_for_path(r, p5)):
                p4 = self.v4_path_for(res, p5)
                rng = sorted({leaf(x['v5Path']) for x in range_rows if parent(x['v5Path']).rstrip('[]') == p5.rstrip('[]')})
                attr = leaf(p4).removesuffix('[]') + ('' if leaf(p4) == leaf(p5) else '|' + leaf(p5).removesuffix('[]'))
                at = at_of(parent(p4), parent(p5))
                expr = (f"r.characteristicValues({{ at: {js(at)}, attr: {js(attr)}, base: {js(cfg.get('characteristicValueBase'))}"
                        + (f", range: {js(rng)}" if rng else '') + ' })')
                self.add(res, r['id'], expr, share=True)
        for r in self.rows('oneOf-by-content'):
            if r.get('refType') and r.get('valueType') and not parent(r['v4Path']):
                self.add(r['resource'], r['id'], f"r.embeddedRefs({{ attr: {js(r['v4Path'])}, valueType: {js(r['valueType'])}, "
                                                 f"refType: {js(r['refType'])}, warning: {js(r.get('warning') or 'W-EMBEDDED-' + acronym(r['valueType']))} }})")
            else:
                self.stub(r['resource'], r, 'choose the v5 alternative')
        for r in self.rows(pattern='common.attachment'):
            for res, p4, arr in self.sites(r):
                self.add(res, r['id'], f"r.attachment({{ at: {js(p4 + ('[]' if arr else ''))} }})", share=True)
        for r in self.rows(pattern='common.contactMedium'):
            for res, p4, arr in self.sites(r):
                self.add(res, r['id'], f"r.contactMedium({{ at: {js(p4 + ('[]' if arr else ''))} }})", share=True)
        for r in self.rows('enum-change'):
            if not r.get('resource'):
                continue
            vals = lambda s: [] if s in (None, '', 'any') else [x.strip() for x in s.split(',')]
            args = {'at': at_of(parent(r['v4Path']), parent(r['v5Path'])), 'attr': leaf(r['v4Path']),
                    'map': r.get('valueMap') or {}, 'v4Values': vals(r['v4']), 'v5Values': vals(r['v5'])}
            self.add(r['resource'], r['id'], f"r.enumMap({obj(args)})")
        for r in self.rows('type-change'):
            if r in range_rows:
                continue
            at = at_of(parent(r['v4Path']), parent(r['v5Path']))
            self.add(r['resource'], r['id'], f"r.typeChange({{ at: {js(at)}, attr: {js(leaf(r['v5Path']))}, v4: {js(r['v4'])}, v5: {js(r['v5'])} }})")
        for r in self.m['rows']:
            covered = r['kind'] in NO_RULE or r['kind'] in ('resource-rename', 'id-to-ref', 'rename', 'type-change', 'enum-change', 'oneOf-by-content') \
                or r.get('pattern') in ('common.relatedParty', 'common.relatedEntityWrapper', 'common.characteristicValue', 'common.attachment', 'common.contactMedium')
            if not covered:
                for res in self.resources_of(r) or list(self.res)[:1]:
                    self.stub(res, r, r.get('toV5') or r['kind'])
        return self.rules

    def stub(self, res, row, why):
        self.stubs.append(row['id'])
        where = ''.join(f", {k}: {js(row[k])}" for k in ('v4Path', 'v5Path') if row.get(k))
        self.add(res, row['id'], f"r.handWritten({{ row: {js(row['id'])}, kind: {js(row['kind'])}, todo: {js(why)}{where} }})")

    # -------------------------------------------------- output
    def rules_js(self):
        lines = ["'use strict';", '',
                 f"// {self.api} v4 <-> v5 rules, generated by implement-dual-version-api/scripts/generate_rules.py",
                 '// from the reviewed compatibility matrix. One rule per structural row (the comment is',
                 '// the row); the order within a resource is the order they run in. Rows the shape walk',
                 "// covers (v4-only, v5-only, @type, hrefs) have no rule. Edit only the TODO(handWritten) stubs.",
                 '', "const r = require('../lib/rules');", '']
        for expr, name in self.shared.items():
            rows = sorted({rid for rules in self.rules.values() for rid, e in rules if e == name})
            lines.append(f"const {name} = {expr};   // {', '.join(rows)}")
        if self.shared:
            lines.append('')
        lines.append('module.exports = {')
        keys = list(self.rules)
        for i, res in enumerate(keys):
            entries = self.rules[res]
            lines.append(f'  {js(res) if not re.match(r"^[A-Za-z_]\w*$", res) else res}: [')
            seen = []
            for rid, expr in entries:
                if expr in seen:
                    continue
                seen.append(expr)
                lines.append(f'    {expr},   // {rid}')
            if lines[-1].endswith(','):
                pass
            lines.append('  ]' + (',' if i < len(keys) - 1 else ''))
        lines.append('};')
        return '\n'.join(lines) + '\n'


def obj(d):
    return '{ ' + ', '.join(f'{k}: {js(v)}' for k, v in d.items()) + ' }'


# ---------------------------------------------------------------- tests

def sample(t):
    """A value of a matrix type description ('string', 'integer', '[X]', 'X', 'string(date-time)')."""
    t = (t or '').strip()
    if t.startswith('['):
        return [sample(t[1:-1])]
    base = t.split('(')[0]
    return {'string': 'x', 'integer': 1, 'number': 1.5, 'boolean': True}.get(base, {} if base and base[0].isupper() else 'x')


def place(path, value, index=0):
    """A document that has `value` at path (one entry per array)."""
    segs = path.split('.')
    doc = {}
    node = doc
    for i, seg in enumerate(segs):
        arr = seg.endswith('[]')
        name = seg[:-2] if arr else seg
        last = i == len(segs) - 1
        if last:
            node[name] = value
        else:
            child = {}
            node[name] = [child] if arr else child
            node = child
    return doc


def concrete(path):
    return path.replace('[]', '[0]')


def tests_js(g):
    api = g.api
    out = ["'use strict';", '',
           f"// One test per row of the {api} compatibility matrix, generated by generate_rules.py.",
           "// A row the services test instead (status codes, events, formats) is listed as a todo.", '',
           "const test = require('node:test');", "const assert = require('node:assert');",
           "const c = require('..');", '',
           "const ctx = { idGenerator: (() => { let n = 0; return () => `gen-${++n}`; })() };",
           "const toV5 = (r, d) => c.v4ToV5(r, d, ctx);", "const toV4 = (r, d) => c.v5ToV4(r, d, ctx);",
           "const get = (doc, path) => path.split('.').reduce((n, k) => {",
           "  if (n === undefined || n === null) return undefined;",
           "  const m = /^(.*)\\[(\\d+)\\]$/.exec(k);",
           "  return m ? (n[m[1]] || [])[Number(m[2])] : n[k];",
           "}, doc);", '']
    stubs = set(g.stubs)
    for r in g.m['rows']:
        name = f"{r['id']} {r['kind']}{' ' + r['pattern'] if r.get('pattern') else ''}: {(r.get('v4Path') or r.get('v5Path') or '')[:80]}"
        res = (g.resources_of(r) or [None])[0]
        body = None
        if r['id'] in stubs:
            body = [f"assert.fail('TODO(handWritten) {r['id']}: write the rule in rules/index.js, then this test');"]
        elif r['kind'] == 'v4-only-attr' and res:
            body = []
            for p in paths(r['v4Path']):
                body += [f"assert.ok(toV5({js(res)}, {js(place(p, sample(r['v4'].split(',')[0]) if r['v4'] else 'x'))}).problems.some(p => p.code === {js(r['code'])} && p.path === {js(concrete(p))}));"]
        elif r['kind'] == 'v4-only-drop' and res:
            body = []
            for p in paths(r['v4Path']):
                body += [f"{{ const r = toV5({js(res)}, {js(place(p, sample(r['v4'].split(',')[0]) if r['v4'] else 'x'))});",
                         f"  assert.strictEqual(r.problems.length, 0, JSON.stringify(r.problems));",
                         f"  assert.strictEqual(get(r.doc, {js(concrete(p))}), undefined); }}"]
        elif r['kind'] == 'v4-required' and res:
            body = []
            attrs = r['attributes']
            for p4, p5 in zip(paths(r['v4Path']), paths(r['v5Path'])):
                if '.' in p5 or not p5.endswith('[]'):
                    continue    # tested through the top-level lists; the BDD suite covers the rest
                a4, a5 = p4[:-2], p5[:-2]
                entry = {'@type': schema_at(g.v5, g.v5def(res), p5) or r['schema'], **{a: f'bdd {a}' for a in attrs}}
                hidden = {k: (f'bdd hidden {k}' if k == attrs[0] and len(attrs) > 1 else v) for k, v in entry.items() if k != attrs[-1]}
                changed = {**entry, attrs[0]: 'bdd changed'}
                body += [f"{{ const stored = {js({a5: [entry, hidden]})};",
                         f"  const r = toV4({js(res)}, stored);",
                         f"  assert.strictEqual(r.doc.{a4}.length, 1);",
                         f"  assert.ok(r.warnings.some(w => w.code === 'W-V4REQUIRED-MISSING' && w.path === {js(a4 + '[1]')}), JSON.stringify(r.warnings));",
                         "  // a v4 PATCH of the list keeps the entry v4 could not see",
                         f"  const p = c.v4Patch({js(res)}, stored, {js({a4: [changed]})}, ctx);",
                         "  assert.deepStrictEqual(p.problems, []);",
                         f"  assert.deepStrictEqual(p.doc.{a5}.map(e => e[{js(attrs[0])}] ?? null), {js([changed[attrs[0]], hidden.get(attrs[0])])}); }}"]
            body = body or None
        elif r['kind'] == 'v5-only-attr' and res:
            body = []
            silent = g.config.get('silentV5Only', {})
            types = [t.strip() for t in re.split(r',\s*(?![^\[]*\])', r['v5'] or '')]
            for i, p in enumerate(paths(r['v5Path'])):
                v4p = g.v4_path_for(res, p)
                owner = schema_at(g.v5, g.v5def(res), parent(p)) if parent(p) else g.v5def(res)
                doc = place(p, sample(types[i] if i < len(types) else 'string'))
                if owner and leaf(p) not in props(g.v5, owner):
                    # the attribute belongs to a subtype: name it, or the walk uses the base
                    # the nearest subtype that has it, at any depth (TMF639: ResourceFunction under LogicalResource)
                    todo, seen, sub = list(g.v5.subtypes(owner)), set(), None
                    while todo and not sub:
                        t = todo.pop(0)
                        if t in seen:
                            continue
                        seen.add(t)
                        if leaf(p) in props(g.v5, t):
                            sub = t
                        todo += g.v5.subtypes(t)
                    if sub and not parent(p) and g.v4_subtype_has(sub, leaf(p)):
                        continue   # read as that v4 subtype (matrix --subtype), which has it: not v5-only there
                    if sub:
                        node = doc
                        for seg in (parent(p).split('.') if parent(p) else []):   # top level: the resource itself (TMF639 Resource)
                            node = node[seg.removesuffix('[]')]
                            node = node[0] if isinstance(node, list) else node
                        node['@type'] = sub
                body += [f"{{ const r = toV4({js(res)}, {js(doc)});",
                         f"  assert.strictEqual(get(r.doc, {js(concrete(v4p))}), undefined);"]
                if leaf(p) not in silent.get(owner, []):
                    body += [f"  assert.ok(r.warnings.some(w => w.code === 'W-V5ONLY-ATTR')); }}"]
                else:
                    body[-1] += ' }'
        elif r['kind'] == 'rename' and res:
            doc = place(r['v4Path'], sample(r['v4']))
            body = [f"const v5 = toV5({js(res)}, {js(doc)});",
                    f"assert.notStrictEqual(get(v5.doc, {js(concrete(r['v5Path']))}), undefined);",
                    f"assert.strictEqual(get(v5.doc, {js(concrete(r['v4Path']))}), undefined);",
                    f"assert.notStrictEqual(get(toV4({js(res)}, v5.doc).doc, {js(concrete(r['v4Path']))}), undefined);"]
        elif r['kind'] == 'id-to-ref' and res:
            body = [f"const v5 = toV5({js(res)}, {js(place(r['v4Path'], 'k-1'))}).doc;",
                    f"assert.strictEqual(get(v5, {js(concrete(r['v5Path']) + '.id')}), 'k-1');",
                    f"assert.strictEqual(get(toV4({js(res)}, v5).doc, {js(concrete(r['v4Path']))}), 'k-1');"]
        elif r['kind'] == 'type-change' and res:
            good, bad = {'integer': (7, 1.5), 'number': (1.5, 'x')}.get(r['v5'], (None, None))
            if r['v4'] == 'string' and good is not None:
                good = str(good)
                bad = 'x7'
            if good is None:
                body = None
            else:
                body = [f"const ok = toV5({js(res)}, {js(place(r['v4Path'], good))});",
                        f"assert.ok(!ok.problems.some(p => p.path === {js(concrete(r['v4Path']))}), JSON.stringify(ok.problems));",
                        f"assert.strictEqual(typeof get(ok.doc, {js(concrete(r['v5Path']))}), 'number');",
                        f"assert.ok(toV5({js(res)}, {js(place(r['v4Path'], bad))}).problems.some(p => p.code === {js(r['code'])}));"]
        elif r['kind'] == 'enum-change' and res:
            vmap = r.get('valueMap') or {}
            only4 = [v.strip() for v in (r['v4'] or '').split(',') if v.strip() and v.strip() not in vmap
                     and v.strip() not in [x.strip() for x in (r['v5'] or '').split(',')]]
            only5 = [v.strip() for v in (r['v5'] or '').split(',') if v.strip() and v.strip() not in vmap.values()
                     and v.strip() not in [x.strip() for x in (r['v4'] or '').split(',')]]
            body = []
            for a, b in vmap.items():
                body += [f"{{ const v5 = toV5({js(res)}, {js(place(r['v4Path'], a))});",
                         f"  assert.deepStrictEqual(v5.problems, []);",
                         f"  assert.strictEqual(get(v5.doc, {js(concrete(r['v5Path']))}), {js(b)});",
                         f"  assert.strictEqual(get(toV4({js(res)}, v5.doc).doc, {js(concrete(r['v4Path']))}), {js(a)}); }}"]
            for a in only4:
                body += [f"assert.ok(toV5({js(res)}, {js(place(r['v4Path'], a))}).problems.some(p => p.code === {js(r['code'])}));"]
            for b in only5:
                body += [f"{{ const v4 = toV4({js(res)}, {js(place(r['v5Path'], b))});",
                         f"  assert.strictEqual(get(v4.doc, {js(concrete(r['v4Path']))}), undefined);",
                         f"  assert.ok(v4.warnings.some(w => w.code === 'W-ENUM')); }}"]
            body = body or None
        elif r['kind'] == 'resource-rename' and res:
            body = [f"const v5 = toV5({js(res)}, {{ id: 'x', name: 'x' }}).doc;", f"assert.strictEqual(v5['@type'], {js(r['v5'])});",
                    f"assert.strictEqual(toV4({js(res)}, v5).doc['@type'], {js(r['v4'])});"]
        elif r.get('pattern') == 'common.relatedParty':
            body = []
            for res in g.resources_of(r):
                body += [f"{{ const v5 = toV5({js(res)}, {{ relatedParty: [{{ id: 'p-1', role: 'owner', '@referredType': 'Organization' }}] }}).doc;",
                         "  assert.strictEqual(v5.relatedParty[0].role, 'owner');",
                         "  assert.strictEqual(Object.values(v5.relatedParty[0]).find(v => v && v.id).id, 'p-1');",
                         f"  assert.strictEqual(toV4({js(res)}, v5).doc.relatedParty[0].id, 'p-1'); }}"]
        elif r.get('pattern') == 'common.contactMedium':
            body = []
            for res, p4, arr in g.sites(r):
                one = (lambda v: [v]) if arr else (lambda v: v)
                first = concrete(p4) + ('[0]' if arr else '')
                email = place(p4, one({'mediumType': 'email', 'preferred': True, 'characteristic': {'emailAddress': 'a@example.test', 'contactType': 'work'}}))
                mobile = place(p4, one({'mediumType': 'mobile', 'characteristic': {'phoneNumber': '+44 7700 900000'}}))
                guess = place(p4, one({'mediumType': 'pager', 'characteristic': {'faxNumber': '+44 20 7946 0000'}}))
                mixed = place(p4, one({'mediumType': 'email', 'characteristic': {'emailAddress': 'a@example.test', 'phoneNumber': '1'}}))
                body += [f"{{ const v5 = toV5({js(res)}, {js(email)}); const cm = get(v5.doc, {js(first)});",
                         f"  assert.deepStrictEqual([cm['@type'], cm.emailAddress, cm.contactType, cm.mediumType, cm.characteristic], ['EmailContactMedium', 'a@example.test', 'work', undefined, undefined]);",
                         f"  const v4 = get(toV4({js(res)}, v5.doc).doc, {js(first)});",
                         f"  assert.deepStrictEqual([v4.mediumType, v4.characteristic, v4.preferred], ['email', {{ emailAddress: 'a@example.test', contactType: 'work' }}, true]); }}",
                         f"{{ const v5 = toV5({js(res)}, {js(mobile)});",
                         f"  assert.strictEqual(get(v5.doc, {js(first)})['@type'], 'PhoneContactMedium');",
                         f"  assert.ok(v5.warnings.some(w => w.code === 'W-CONTACTMEDIUM-TYPE'));",
                         f"  assert.strictEqual(get(toV4({js(res)}, v5.doc).doc, {js(first)}).mediumType, 'phone'); }}",
                         f"assert.strictEqual(get(toV5({js(res)}, {js(guess)}).doc, {js(first)})['@type'], 'FaxContactMedium');",
                         f"assert.ok(toV5({js(res)}, {js(mixed)}).problems.some(p => p.code === {js(r['code'])}));"]
        elif r.get('pattern') == 'common.attachment':
            body = []
            for res, p4, arr in g.sites(r):
                first = concrete(p4) + ('[0]' if arr else '')
                one = (lambda v: [v]) if arr else (lambda v: v)
                value = place(p4, one({'url': 'https://example.test/a.pdf', 'mimeType': 'application/pdf'}))
                ref = place(p4, one({'id': 'a-1'}))
                bad = place(p4, one({'name': 'x'}))
                body += [f"assert.strictEqual(get(toV5({js(res)}, {js(value)}).doc, {js(first)})['@type'], 'Attachment');",
                         f"assert.strictEqual(get(toV5({js(res)}, {js(ref)}).doc, {js(first)})['@type'], 'AttachmentRef');",
                         f"assert.ok(toV5({js(res)}, {js(bad)}).problems.some(p => p.code === {js(r['code'])}));"]
        elif r.get('pattern') == 'common.characteristicValue':
            body = []
            for p5, res in ((p5, res) for p5 in paths(r['v5Path']) for res in g.res_for_path(r, p5)):
                p4 = g.v4_path_for(res, p5)
                pv = parent(p4)
                name = leaf(p4).removesuffix('[]')
                if pv:
                    # values in a list below a characteristic that has the valueType (TMF620)
                    ok, bad = place(pv, None), place(pv, None)
                    set_leaf(ok, pv, {'valueType': 'integer', name: [{'value': 5}]})
                    set_leaf(bad, pv, {'valueType': 'integer', name: [{'value': 'Unlimited'}]})
                else:
                    # each characteristic has its own value and valueType (TMF637, TMF638)
                    ok = {name: [{'name': 'c', 'valueType': 'integer', 'value': 5}]}
                    bad = {name: [{'name': 'c', 'valueType': 'integer', 'value': 'Unlimited'}]}
                v5path = concrete(p5) + '[0]'
                body += [f"assert.match(get(toV5({js(res)}, {js(ok)}).doc, {js(v5path)})['@type'], /^Integer/);",
                         f"assert.ok(toV5({js(res)}, {js(bad)}).problems.some(p => p.code === {js(r['code'])}));"]
        elif r['kind'] == 'oneOf-by-content' and r.get('refType') and res:
            a = r['v4Path']
            body = [f"const stored = toV5({js(res)}, {{ id: 'x', name: 'x' }}).doc;",
                    f"stored.{a} = [{{ '@type': {js(r['valueType'])}, name: 'embedded' }}, {{ '@type': {js(r['valueType'])}, id: 'v-1', name: 'with id' }}];",
                    f"const view = toV4({js(res)}, stored);",
                    f"assert.deepStrictEqual(view.doc.{a}.map(x => x.id), ['v-1']);",
                    f"assert.ok(view.warnings.some(w => w.code === {js(r['warning'])}));",
                    f"assert.ok(c.v4Patch({js(res)}, stored, {{ {a}: [] }}, ctx).problems.some(p => p.code === {js(r['code'])}));"]
        if body is None:
            out.append(f"test.todo({js(name)});   // checked by the service and BDD tests")
        else:
            out.append(f"test({js(name)}, () => {{")
            out += ['  ' + b for b in body]
            out.append('});')
    return '\n'.join(out) + '\n'


def set_leaf(doc, path, value):
    """Replace the innermost object at path (one entry per array) with value."""
    segs = path.split('.')
    node = doc
    for i, seg in enumerate(segs):
        arr = seg.endswith('[]')
        name = seg[:-2] if arr else seg
        if i == len(segs) - 1:
            node[name] = [value] if arr else value
        else:
            node = node[name][0] if arr else node[name]


# ---------------------------------------------------------------- main

def generate(matrix, out, v4=None, v5=None, **kw):
    m = json.loads(Path(matrix).read_text(encoding='utf-8'))
    s4 = v4 or m['sources']['v4']['file']
    s5 = v5 or m['sources']['v5']['file']
    g = Generator(m, Spec(*load(str(s4)), source=str(s4)), Spec(*load(str(s5)), source=str(s5)), **kw)
    g.build_config()
    g.build_rules()
    out = Path(out)
    (out / 'rules').mkdir(parents=True, exist_ok=True)
    (out / 'test').mkdir(parents=True, exist_ok=True)
    (out / 'compat.config.json').write_text(json.dumps(g.config, indent=2, ensure_ascii=False) + '\n', encoding='utf-8', newline='\n')
    (out / 'rules' / 'index.js').write_text(g.rules_js(), encoding='utf-8', newline='\n')
    (out / 'test' / 'matrix-rows.test.js').write_text(tests_js(g), encoding='utf-8', newline='\n')
    return g


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('matrix')
    p.add_argument('--out', required=True)
    p.add_argument('--v4')
    p.add_argument('--v5')
    p.add_argument('--component-name', required=True,
                   help='<release>-<component.name in values.yaml>, e.g. r1-partymanagement: the href prefix when COMPONENT_NAME is not set')
    p.add_argument('--matrix-url')
    p.add_argument('--spec-paths', help='v4=PATH,v5=PATH: where the package finds the specs (relative to it)')
    a = p.parse_args(argv)
    spec_paths = dict(x.split('=', 1) for x in a.spec_paths.split(',')) if a.spec_paths else None
    g = generate(a.matrix, a.out, a.v4, a.v5, component_name=a.component_name, matrix_url=a.matrix_url, spec_paths=spec_paths)
    n = sum(len(v) for v in g.rules.values())
    print(f"{g.api}: {n} rules for {len(g.rules)} resources, {len(g.stubs)} hand-written stubs"
          + (f" ({', '.join(g.stubs)})" if g.stubs else '') + f"; wrote {a.out}")


if __name__ == '__main__':
    sys.exit(main())
