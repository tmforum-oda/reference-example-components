#!/usr/bin/env python3
"""Compare a TM Forum v4 and v5 specification and write matrix.json: one row per
difference, each with a rule kind, the v4 -> v5 and v5 -> v4 rules, and the
error or warning code. Also checks the v5 specification for known defects.

    python classify.py <v4 spec> <v5 spec> --api TMF620 --out matrix.json
        [--resources catalog,category,...] [--pair v4seg=v5seg] [--subtype v4seg=v5seg:V5Schema]
        [--component-name r1-...]

The rule kinds and the codes are described in references/rule-kinds.md, and
the file format in references/matrix-schema.md. Rows the script can't decide
on are marked needsReview; rows that need code no generator can write are
marked handWritten. A person reviews every row before anything is generated.
"""

import argparse
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from flatten import META, Spec, load, pair_resources, tree  # noqa: E402

SKIP_RESOURCES = ('importJob', 'exportJob')  # out of scope by default (spec §3, rule 11)


# ---------------------------------------------------------------- helpers

def tokens(name):
    return [t.lower() for t in re.findall(r'[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+', name)]


def child_names(node):
    return {k for k in (node.get('children') or {}) if k not in META}


def overlap(a, b):
    if not a or not b:
        return 0.0
    return len(a & b) / min(len(a), len(b))


def is_ref_schema(name, node=None):
    """A reference schema: named ...Ref, or extending EntityRef."""
    if not name or name.endswith('RefOrValue'):
        return False
    return name.endswith('Ref') or 'EntityRef' in ((node or {}).get('extends') or [])


def shape(d):
    """A short type description of a node, for the matrix text."""
    if d is None:
        return '—'
    if d['kind'] == 'prim':
        t = d['type'] + (f"({d['format']})" if d.get('format') else '')
    elif d['kind'] == 'ref':
        t = d['schema']
    else:
        t = 'oneOf ' + ' | '.join(d['members'])
    return f'[{t}]' if d.get('array') else t


# ---------------------------------------------------------------- common v5 patterns

def value_map(e4, e5, threshold=0.6):
    """Enum values renamed between versions, by similarity (TMF639: enable -> enabled,
    shutdown -> shuttingDown). Each v5 value is used once."""
    from difflib import SequenceMatcher
    only4, only5 = sorted(map(str, e4 - e5)), sorted(map(str, e5 - e4))
    sim = lambda a, b: SequenceMatcher(None, a.lower(), b.lower()).ratio()
    pairs = sorted(((sim(a, b), a, b) for a in only4 for b in only5), reverse=True)
    out, used = {}, set()
    for s, a, b in pairs:
        if s >= threshold and a not in out and b not in used:
            out[a] = b
            used.add(b)
    return out


def wrapper_inner(d4, d5):
    """v5 'related entity' wrapper: v4 is a flat ref with `role`, v5 is {role, <inner>} where
    <inner> carries the id (RelatedPlaceRefOrValue.place, RelatedEntityRefOrValue.entity, ...)."""
    c4, c5 = child_names(d4), child_names(d5)
    if 'id' not in c4 or 'id' in c5:
        return None
    for k, v in (d5.get('children') or {}).items():
        if k in META or k == 'role':
            continue
        if 'id' in child_names(v):
            return k
    return None


def common_pattern(attr, d4, d5):
    """Recognise the v5 common-model changes that recur across APIs. Returns a pattern id or None."""
    s4, s5 = d4.get('schema') or '', d5.get('schema') or ''
    if s4 == 'RelatedParty' and s5.startswith('RelatedParty') and s5 != 'RelatedParty':
        return 'common.relatedParty'
    if s4 == 'ContactMedium' and d5.get('mapping') and len(d5['mapping']) > 1:
        return 'common.contactMedium'
    if d4['kind'] != 'prim' and d5['kind'] != 'prim' and wrapper_inner(d4, d5):
        return 'common.relatedEntityWrapper'
    if s4 == 'AttachmentRefOrValue' and (d5['kind'] == 'oneOf' or d5.get('oneOf')):
        return 'common.attachment'
    if re.search(r'Characteristic(Value)?(Specification)?$', s5) and d5.get('mapping') and len(d5['mapping']) > 1:
        return 'common.characteristicValue'
    return None


PATTERN_TEXT = {
    'common.relatedParty': dict(
        group='RP',
        title='RelatedParty becomes RelatedPartyRefOrPartyRoleRef',
        toV5="`role` goes to the wrapper; `id`/`href`/`name`/`@referredType` go to `partyOrPartyRole`, which is a `PartyRoleRef` when `@referredType` is `PartyRole` (or ends in `Role`), otherwise a `PartyRef`",
        toV4="Flatten. `@referredType` comes from `partyOrPartyRole.@referredType`, or else from its `@type` without `Ref`; `partyId`/`partyName` of a PartyRoleRef are left out with `W-PARTYROLE`",
        warning='W-PARTYROLE'),
    'common.relatedEntityWrapper': dict(
        group='RW',
        title='A related entity becomes a {role, <entity>} wrapper (RelatedPlaceRefOrValue, RelatedEntityRefOrValue, ...)',
        toV5="`role` stays on the wrapper; the reference (`id`, `href`, `name`, `@referredType`) moves into the inner attribute, typed from `@referredType`",
        toV4='Flatten the inner reference back next to `role`',
        code='422-WRAPPER-AMBIGUOUS'),
    'common.contactMedium': dict(
        group='CM',
        title='ContactMedium becomes polymorphic in v5: the subtype comes from mediumType, and characteristic is flattened into it',
        toV5="`@type` from `mediumType` (email -> EmailContactMedium, phone/mobile/fax -> PhoneContactMedium/FaxContactMedium, postal -> GeographicAddressContactMedium, ...); the attributes of `characteristic` move up into the subtype",
        toV4='`mediumType` from `@type`; the subtype attributes go back into `characteristic`',
        code='422-CONTACTMEDIUM-TYPE'),
    'common.attachment': dict(
        group='AT',
        title='Attachment becomes oneOf Attachment | AttachmentRef, chosen by @type',
        toV5="Use the given `@type` if it is `Attachment`/`AttachmentRef`; otherwise `Attachment` if any of `content`, `url`, `mimeType`, `attachmentType` or `size` is present, else `AttachmentRef` (needs `id`)",
        toV4='Flatten',
        code='422-ATTACHMENT-AMBIGUOUS'),
    'common.characteristicValue': dict(
        group='CV',
        title='Characteristic values are polymorphic in v5: @type picks the subtype, and the subtype fixes the type of value',
        toV5="`@type` from `valueType` (string/text, integer/int, number/decimal/float/double, boolean/bool, object, map), else from the JSON type of `value` (arrays use the element type; mixed gives ObjectArray); no value and no valueType gives the base type",
        toV4='`value` and `valueType` pass through; `@type` is kept',
        code='422-CHARVALUE-TYPE', warning='W-CHARVALUE-TYPE'),
}


# ---------------------------------------------------------------- comparison

class Matrix:
    def __init__(self, api, v4, v5):
        self.api, self.v4, self.v5 = api, v4, v5
        self.rows = []
        self.counters = {}
        self.ref_version, self.ref_referred, self.formats = set(), set(), []

    def add(self, group, **row):
        n = self.counters.get(group, 0) + 1
        self.counters[group] = n
        row = dict(id=f'{group}{n}', group=group, **row)
        row.setdefault('needsReview', False)
        row.setdefault('handWritten', False)
        self.rows.append(row)
        return row

    def code(self, short):
        return f'{self.api}-COMPAT-{short}' if short and not short.startswith('W-') else short

    # ---- one pair of nodes
    def compare(self, res, group, d4, d5, path):
        # path: (v4 path, v5 path) of the parent; they differ inside a renamed attribute
        path4, path5 = path if isinstance(path, tuple) else (path, path)
        c4, c5 = d4.get('children') or {}, d5.get('children') or {}
        both = sorted(set(c4) & set(c5))
        only4 = sorted(set(c4) - set(c5))
        only5 = sorted(k for k in set(c5) - set(c4) if k not in META)

        # renames among the attributes found on one side only
        renames = []
        # suffix renames of primitives (id -> parentSpecificationId, href -> parentSpecificationHref):
        # use the prefix most of them share
        # (or the other way round: productOrderId -> orderId)
        def prefix(a, b):
            la, lb = a.lower(), b.lower()
            if lb.endswith(la) and len(b) > len(a):
                return '+' + b[:-len(a)]
            if la.endswith(lb) and len(a) > len(b) and len(b) > 2:
                return '-' + a[:-len(b)]
            return None
        suffix = {a: [b for b in only5 if c4[a]['kind'] == 'prim' and c5[b]['kind'] == 'prim' and prefix(a, b)]
                  for a in only4}
        counts = {}
        for a, bs in suffix.items():
            for b in bs:
                counts[prefix(a, b)] = counts.get(prefix(a, b), 0) + 1
        for a, bs in sorted(suffix.items()):
            bs = [b for b in bs if b in only5]
            if bs:
                b = max(bs, key=lambda x: counts[prefix(a, x)])
                renames.append((a, b, 0.9))
                only4.remove(a)
                only5.remove(b)
        for a in list(only4):
            best = None
            for b in only5:
                score = self.rename_score(a, c4[a], b, c5[b])
                if score and (best is None or score > best[0]):
                    best = (score, b)
            if best:
                renames.append((a, best[1], best[0]))
                only4.remove(a)
                only5.remove(best[1])

        # attributes the nested v4 schema requires and v5 does not: a v5 write can leave
        # them out, and the v4 view could then not be valid. (A resource's own required
        # attributes are its id, which the server sets, and its _Create attributes.)
        if path4 and 'requires' in d4 and 'requires' in d5:
            need = sorted(a for a in set(d4['requires']) - set(d5['requires']) if a in c4 and a in c5 and a not in META)
            if need:
                self.add_v4_required(res, group, d4, d5, path4, path5, need)

        for a in both:
            self.compare_attr(res, group, a, a, c4[a], c5[a], path)
        for a, b, score in renames:
            self.compare_attr(res, group, a, b, c4[a], c5[b], path, renamed=score)

        p4 = lambda a: f'{path4}.{a}' if path4 else a  # noqa: E731
        p5 = lambda a: f'{path5}.{a}' if path5 else a  # noqa: E731
        meta4 = [a for a in only4 if a in META]
        if meta4:
            self.add(group, kind='v4-only-attr', resource=res, v4Path=', '.join(p4(a) for a in meta4), v5Path=None,
                     v4='string', v5='—', toV5='Refused; moved to MigrationQuarantine by the migration', toV4='n/a',
                     code=self.code('422-V4ONLY-ATTR'), warning=None, needsReview=True,
                     notes=f"v5 `{d5.get('schema')}` is not Extensible, so it has no {', '.join(meta4)}")
        for a in (x for x in only4 if x not in META):
            self.add(group, kind='v4-only-attr', resource=res, v4Path=p4(a), v5Path=None,
                     v4=shape(c4[a]), v5='—',
                     toV5='Refused (the store holds v5 only); moved to MigrationQuarantine by the migration',
                     toV4='n/a', code=self.code('422-V4ONLY-ATTR'), warning=None,
                     needsReview=True, notes='Confirm there is no v5 home for it')
        # v5-only: refs gaining version / @referredType are one global row each
        rest = []
        for a in only5:
            if a == 'version' and is_ref_schema(d5.get('schema'), d5):
                self.ref_version.add(d5['schema'])
            elif a == '@referredType' and is_ref_schema(d5.get('schema'), d5):
                self.ref_referred.add(d5['schema'])
            else:
                rest.append(a)
        if rest:
            self.add(group, kind='v5-only-attr', resource=res, v4Path=None,
                     v5Path=', '.join(p5(a) for a in rest), v4='—', v5=', '.join(shape(c5[a]) for a in rest),
                     toV5='n/a', toV4='Left out of v4 reads; kept on a v4 PATCH',
                     code=None, warning='W-V5ONLY-ATTR')

    def add_v4_required(self, res, group, d4, d5, path4, path5, need):
        s4, s5 = d4.get('schema'), d5.get('schema')
        existing = next((r for r in self.rows if r['kind'] == 'v4-required' and r['group'] == group
                         and r['schema'] == s4 and r['attributes'] == need), None)
        if existing:   # the same schema at another place in this resource
            existing['v4Path'] += ', ' + path4
            existing['v5Path'] += ', ' + path5
            return
        listed = ' or '.join(', '.join(f'`{a}`' for a in need).rsplit(', ', 1))
        self.add(group, kind='v4-required', resource=res, v4Path=path4, v5Path=path5, schema=s4, attributes=need,
                 v4=f'{s4} requires {", ".join(need)}', v5=f'{s5}: optional', toV5='Seamless',
                 toV4=(f'An entry without {listed} is left out of v4 reads, with a warning; a v4 PATCH keeps it'
                       if d4.get('array') else f'Left out of v4 reads when it has no {listed}, with a warning; a v4 PATCH keeps it'),
                 code=None, warning='W-V4REQUIRED-MISSING')

    def rename_score(self, a, d4, b, d5):
        # v4 `xId` (string) -> v5 `x` (a Ref with id)
        if d4['kind'] == 'prim' and a.endswith('Id') and a[:-2] == b and d5['kind'] == 'ref' and 'id' in child_names(d5):
            return 1.0
        # v4 `id` -> v5 `parentSpecificationId` (suffix rename of a primitive)
        if d4['kind'] == 'prim' and d5['kind'] == 'prim' and b.lower().endswith(a.lower()) and len(b) > len(a):
            return 0.9
        if d4['kind'] == 'prim' or d5['kind'] == 'prim':
            return None
        if d4.get('schema') and d4.get('schema') == d5.get('schema'):
            return 1.0
        shared = set(tokens(a)) & set(tokens(b))
        # Every Ref has the same attributes, so two refs only match by name
        if is_ref_schema(d4.get('schema'), d4) and is_ref_schema(d5.get('schema'), d5):
            s4 = set(tokens(d4.get('schema', ''))) - {'ref'}
            s5 = set(tokens(d5.get('schema', ''))) - {'ref'}
            return 0.8 if (shared or (s4 & s5)) else None
        ov = overlap(child_names(d4), child_names(d5))
        if ov >= 0.5 and (shared or ov >= 0.8):
            return ov
        return None

    def compare_attr(self, res, group, a, b, d4, d5, path, renamed=None):
        path4, path5 = path if isinstance(path, tuple) else (path, path)
        p4 = f'{path4}.{a}' if path4 else a
        p5 = f'{path5}.{b}' if path5 else b
        sub = (p4 + ('[]' if d4.get('array') else ''), p5 + ('[]' if d5.get('array') else ''))

        pattern = common_pattern(a, d4, d5)
        if renamed is not None:
            id_to_ref = d4['kind'] == 'prim' and d5['kind'] == 'ref'
            self.add(group, kind='id-to-ref' if id_to_ref else 'rename', resource=res, v4Path=p4, v5Path=p5,
                     v4=shape(d4), v5=shape(d5),
                     toV5=(f'`{b} = {{@type: {d5.get("schema")}, id}}`' if id_to_ref else f'Rename `{a}` to `{b}`'),
                     toV4=(f'`{a} = {b}.id`; other attributes of `{b}` get `W-V5ONLY-ATTR`' if id_to_ref else f'Rename back to `{a}`'),
                     code=None, warning='W-V5ONLY-ATTR' if id_to_ref else None,
                     needsReview=renamed < 1.0, notes=f'rename detected (score {renamed:.2f})')
            if id_to_ref:
                return
        if pattern:
            self.add_pattern(pattern, res, p4, p5, d4, d5)
            if pattern in ('common.relatedParty', 'common.relatedEntityWrapper', 'common.contactMedium'):
                return
            self.compare(res, group, d4, d5, sub)
            return

        # v4 `Any` accepts every v5 value (the characteristic value pattern decides the subtype)
        if d4.get('schema') == 'Any' or d4.get('type') == 'any':
            return

        # cardinality
        if bool(d4.get('array')) != bool(d5.get('array')):
            self.add(group, kind='cardinality-change', resource=res, v4Path=p4, v5Path=p5, v4=shape(d4), v5=shape(d5),
                     toV5='Hand-written', toV4='Hand-written', code=self.code('422-CARDINALITY'), warning=None,
                     handWritten=True, needsReview=True)
            return

        if d4['kind'] == 'prim' and d5['kind'] == 'prim':
            self.compare_prim(res, group, p4, p5, d4, d5)
            return
        if d4['kind'] == 'prim' or d5['kind'] == 'prim':
            self.add(group, kind='shape-change', resource=res, v4Path=p4, v5Path=p5, v4=shape(d4), v5=shape(d5),
                     toV5='Hand-written', toV4='Hand-written', code=self.code('422-SHAPE'), warning=None,
                     handWritten=True, needsReview=True)
            return

        # v5 oneOf chosen by content, where v4 has one schema
        v5_oneof = d5['kind'] == 'oneOf' or (d5.get('oneOf') and len(d5['oneOf']) > 1)
        v4_oneof = d4['kind'] == 'oneOf' or (d4.get('oneOf') and len(d4['oneOf']) > 1)
        if v5_oneof and not v4_oneof:
            members = d5.get('members') or d5.get('oneOf')
            ref4 = d4.get('schema')
            values = [x for x in members if x != ref4]
            if ref4 in members and is_ref_schema(ref4) and len(values) == 1:
                # v4 has the ref, v5 the ref or the value itself (generated: embeddedRefs)
                acr = ''.join(w[0] for w in tokens(values[0])).upper()
                self.add(group, kind='oneOf-by-content', resource=res, v4Path=p4, v5Path=p5, v4=shape(d4),
                         v5='oneOf ' + ' | '.join(members), refType=ref4, valueType=values[0],
                         toV5=f'Store as `{ref4}` (the only choice v4 has)',
                         toV4=f'A `{values[0]}` embedded by value is shown as a `{ref4}` when it has an `id` (warning); '
                              f'one without `id` is left out, and a v4 PATCH of `{p4}` is then refused (409)',
                         code=self.code('409-UNMATCHED'), warning=f'W-EMBEDDED-{acr}', needsReview=True)
            else:
                self.add(group, kind='oneOf-by-content', resource=res, v4Path=p4, v5Path=p5, v4=shape(d4),
                         v5='oneOf ' + ' | '.join(members),
                         toV5='Choose the alternative from `@type`, else from the attributes present', toV4='Flatten',
                         code=self.code('422-AMBIGUOUS'), warning=None, handWritten=True, needsReview=True)
        # polymorphism by @type (a discriminator with several subtypes in v5 only)
        if d5.get('mapping') and len(d5['mapping']) > 1 and not d4.get('mapping') and not is_ref_schema(d5.get('schema'), d5):
            self.add(group, kind='polymorphism', resource=res, v4Path=p4, v5Path=p5, v4=shape(d4),
                     v5=f"{d5.get('schema')} ({len(d5['mapping'])} subtypes)",
                     toV5='Choose the subtype from the content', toV4='Pass through',
                     code=self.code('422-SUBTYPE'), warning=None, handWritten=True, needsReview=True)
        # a schema that contains itself (Service inside ServiceRefOrValue): its attributes are
        # compared at the outer level already
        if d4.get('recursive') or d5.get('recursive'):
            return
        self.compare(res, group, d4, d5, sub)

    def compare_prim(self, res, group, p4, p5, d4, d5):
        t4, t5 = d4['type'], d5['type']
        if t4 != t5 and 'any' not in (t4, t5):
            self.add(group, kind='type-change', resource=res, v4Path=p4, v5Path=p5, v4=t4, v5=t5,
                     toV5=f'Convert {t4} to {t5}; refuse values that don\'t convert', toV4=f'Convert {t5} to {t4}',
                     code=self.code(f'422-TYPE'), warning=None, needsReview=True,
                     notes='A v4 filter on it with a value that does not convert gives 400 FILTER-VALUE')
        elif d4.get('format') != d5.get('format'):
            self.formats.append((p4, d4.get('format'), d5.get('format')))
        e4, e5 = set(d4.get('enum') or []), set(d5.get('enum') or [])
        if (e4 or e5) and e4 != e5:
            vmap = value_map(e4, e5) if e4 and e5 else {}
            renamed = ', '.join(f'`{a}` → `{b}`' for a, b in sorted(vmap.items()))
            row = self.add(group, kind='enum-change', resource=res, v4Path=p4, v5Path=p5,
                           v4=', '.join(sorted(map(str, e4))) or 'any', v5=', '.join(sorted(map(str, e5))) or 'any',
                           toV5=(f'Map {renamed}; refuse other values v5 does not allow' if vmap else 'Refuse values v5 does not allow'),
                           toV4=(f'Map back; leave out other values v4 does not allow, with a warning' if vmap
                                 else 'Leave out values v4 does not allow, with a warning'),
                           code=self.code('422-ENUM'), warning='W-ENUM', needsReview=True,
                           notes='renamed values found by similarity' if vmap else None)
            if vmap:
                row['valueMap'] = dict(sorted(vmap.items()))

    def add_pattern(self, pattern, res, p4, p5, d4, d5):
        info = PATTERN_TEXT[pattern]
        existing = next((r for r in self.rows if r.get('pattern') == pattern), None)
        if existing:
            existing['resources'] = sorted(set(existing['resources']) | {res})
            existing['v5Path'] = ', '.join(sorted(set(existing['v5Path'].split(', ')) | {p5}))
            existing['v4Path'] = ', '.join(sorted(set(existing['v4Path'].split(', ')) | {p4}))
            return
        row = self.add(info['group'], kind='common-pattern', pattern=pattern, resource=None, resources=[res],
                       v4Path=p4, v5Path=p5, v4=shape(d4), v5=shape(d5), title=info['title'],
                       toV5=info['toV5'], toV4=info['toV4'], code=self.code(info.get('code')),
                       warning=info.get('warning'))
        if pattern == 'common.relatedParty':
            role = self.v5.schemas.get('PartyRoleRef')
            if role:
                props, _, _, _ = self.v5.merged('PartyRoleRef')
                extra = [k for k in ('partyId', 'partyName') if k in props]
                if extra:
                    row['notes'] = 'PartyRoleRef also has ' + ', '.join(extra) + ' (v5 only)'


# ---------------------------------------------------------------- global rows

def global_rows(m, pairs):
    api = m.api
    for pr in pairs:
        if pr['v4']['path'] != pr['v5']['path'] or pr['v4']['schema'] != pr['v5']['schema']:
            m.add('G', kind='resource-rename', resource=pr['v4']['path'],
                  v4Path=f"/{pr['v4']['path']} ({pr['v4']['schema']})", v5Path=f"/{pr['v5']['path']} ({pr['v5']['schema']})",
                  v4=pr['v4']['schema'], v5=pr['v5']['schema'],
                  toV5=f"Store with `@type: {pr['v5']['schema']}`" + (f", `@baseType: {pr['v4']['schema']}`" if pr['paired'].startswith('v5') else ''),
                  toV4=f"`@type: {pr['v4']['schema']}`, path `/{pr['v4']['path']}`", code=None, warning=None,
                  notes=f"paired: {pr['paired']}. A v4 filter `@type={pr['v4']['schema']}` maps to `{pr['v5']['schema']}`")
    # @type required on nested objects
    ext = sorted(n for n in m.v5.schemas if 'Extensible' in m.v5.merged(n)[3] and not re.search(r'_(FVO|MVO)$', n))
    if ext:
        m.add('G', kind='type-required', resource=None, v4Path=None, v5Path='every nested object', v4='optional',
              v5='required', toV5='Fill in a missing `@type` with the v5 schema name for that position (generated table)',
              toV4='Keep it', code=None, warning=None, notes=f'{len(ext)} v5 schemas extend Extensible')
    m.add('G', kind='href', resource=None, v4Path='href', v5Path='href', v4=f"{m.v4.base.rstrip('/')}/{{resource}}/{{id}}",
          v5=f"{m.v5.base.rstrip('/')}/{{resource}}/{{id}}", toV5='Store version-neutral `/{resource}/{id}`',
          toV4='Rebuild with the v4 base and the v4 resource name', code=None, warning=None)
    if m.formats:
        m.add('G', kind='format-change', resource=None, v4Path=', '.join(sorted({f[0] for f in m.formats})[:6]) +
              (' …' if len(m.formats) > 6 else ''), v5Path=None, v4='format', v5='format',
              toV5='Seamless', toV4='Passed through', code=None, warning=None,
              notes=f'{len(m.formats)} attributes differ only in format (e.g. uri vs plain string)')
    # stricter v5 create bodies
    stricter = []
    for pr in pairs:
        c4, c5 = pr['v4'].get('create'), pr['v5'].get('create')
        if c4 and c5:
            r4, r5 = m.v4.merged(c4)[1], m.v5.merged(c5)[1]
            extra = sorted(r5 - r4 - set(META))
            if extra:
                stricter.append(f"{pr['v5']['path']}: {', '.join(extra)}")
    if stricter:
        m.add('G', kind='create-stricter', resource=None, v4Path=None, v5Path='; '.join(stricter),
              v4='v4 create requires less', v5='v5 create (FVO) requires more',
              toV5='The stored document only has to be valid against the v5 resource schema; fill in server-side defaults',
              toV4='Seamless', code=None, warning=None, needsReview=True,
              notes='The v5 service enforces the FVO for v5 clients')
    # JSON Patch, delete codes, paging
    jp = sorted({ct for pr in pairs for ct in pr['v5']['patchContentTypes'] if 'json-patch' in ct})
    if jp:
        m.add('G', kind='patch-formats', resource=None, v4Path=None, v5Path=', '.join(jp), v4='merge patch',
              v5='merge patch + ' + ', '.join(jp), toV5='n/a', toV4='n/a', code=None, warning=None,
              notes='v5 service only')
    d4 = sorted({c for pr in pairs for c in pr['v4']['deleteCodes'] if c.startswith('2')})
    d5 = sorted({c for pr in pairs for c in pr['v5']['deleteCodes'] if c.startswith('2')})
    if d4 != d5:
        m.add('G', kind='status-codes', resource=None, v4Path='DELETE', v5Path='DELETE', v4=', '.join(d4),
              v5=', '.join(d5), toV5='Both services return 204', toV4='', code=None, warning=None)
    l4 = sorted({c for pr in pairs for c in pr['v4']['listCodes'] if c.startswith('2')})
    l5 = sorted({c for pr in pairs for c in pr['v5']['listCodes'] if c.startswith('2')})
    if l4 != l5:
        m.add('G', kind='paging-status', resource=None, v4Path='GET list', v5Path='GET list', v4=', '.join(l4),
              v5=', '.join(l5), toV5='', toV4='Each service answers a partial page with its own status', code=None,
              warning=None, notes='e.g. a partial page is 206 in v4 and 200 in v5')
    if m.ref_version:
        m.add('G', kind='v5-only-attr', resource=None, v4Path=None, v5Path='version on ' + ', '.join(sorted(m.ref_version)),
              v4='—', v5='string', toV5='n/a', toV4='Left out; kept on PATCH by the array merge', code=None,
              warning='W-V5ONLY-ATTR', notes='Refs gain `version` in v5')
    if m.ref_referred:
        m.add('G', kind='v5-only-attr', resource=None, v4Path=None, v5Path='@referredType on ' + ', '.join(sorted(m.ref_referred)),
              v4='—', v5='string', toV5='Seamless', toV4='Left out', code=None, warning='W-V5ONLY-ATTR')


def event_rows(m, pairs):
    e4, e5 = m.v4.event_schemas(), m.v5.event_schemas()
    renames = {pr['v4']['schema']: pr['v5']['schema'] for pr in pairs if pr['v4']['schema'] != pr['v5']['schema']}
    mapping, only4 = {}, []
    for name in e4:
        target = name
        for old, new in renames.items():
            if name.startswith(old) and not name.startswith(new):
                target = new + name[len(old):]
        if target in e5:
            mapping[name] = target
        else:
            only4.append(name)
    only5 = sorted(set(e5) - set(mapping.values()))
    m.add('E', kind='event', resource=None, v4Path=f'{len(e4)} event schemas', v5Path=f'{len(e5)} event schemas',
          v4=', '.join(e4[:4]) + (' …' if len(e4) > 4 else ''), v5=', '.join(e5[:4]) + (' …' if len(e5) > 4 else ''),
          toV5='Each change is published once to every listener, in the listener\'s version (spec §3, rule 12)',
          toV4='A v4 listener gets the v4 event with the resource translated to v4', code=None, warning=None,
          events={'v4ToV5': mapping, 'onlyV4': only4, 'onlyV5': only5},
          hub={'v4': m.v4.has_hub(), 'v5': m.v5.has_hub()},
          needsReview=bool(only4 or only5),
          notes=(f'v4 only: {", ".join(only4)}. ' if only4 else '') + (f'v5 only: {", ".join(only5)}.' if only5 else ''))


# ---------------------------------------------------------------- spec defects (T3)

def portable(path):
    """The source as the matrix records it: a URL as given, a file inside the working folder
    relative to it, anything else by its file name only. A matrix is committed, so it never
    records a local absolute path (a scratch folder, a user's home folder)."""
    text = str(path)
    if re.match(r'https?://', text):
        return text
    full = os.path.abspath(text)
    cwd = os.path.abspath(os.getcwd())
    try:
        inside = os.path.commonpath([full, cwd]) == cwd
    except ValueError:   # another drive on Windows
        inside = False
    return os.path.relpath(full, cwd).replace(os.sep, '/') if inside else os.path.basename(full)


def defects(spec):
    out = []
    schemas = spec.schemas
    # 1. subtypes missing from a discriminator mapping
    for name, s in schemas.items():
        mapping = (s.get('discriminator') or {}).get('mapping') or {}
        if not mapping:
            continue
        suffix = re.search(r'(_FVO|_MVO)$', name)
        suffix = suffix.group(1) if suffix else ''
        direct = []
        for n, t in schemas.items():
            m = re.search(r'(_FVO|_MVO)$', n)
            if n == name or (m.group(1) if m else '') != suffix:
                continue
            parts = t.get('allOf') or []
            if n.endswith('_RES') and len(parts) == 1 and not t.get('properties'):
                continue   # a response wrapper (TMF639 Resource_RES), not a subtype
            if any('$ref' in part and part['$ref'].split('/')[-1] == name for part in parts):
                direct.append(n)
        # The mapping's keys are @type values; its values name the schemas. A _FVO/_MVO subtype
        # (StringCharacteristic_FVO) is covered by its value, not by a key of that name.
        covered = set(mapping) | {str(v).split('/')[-1] for v in mapping.values()}
        missing = sorted(set(direct) - covered)
        if missing:
            out.append({'kind': 'discriminator-mapping-incomplete', 'schema': name, 'missing': missing,
                        'detail': f'{name} has a discriminator mapping that leaves out {len(missing)} subtype(s) that extend it'})
    # 2. oneOf alternatives that don't exclude each other
    for name, s in schemas.items():
        if 'oneOf' not in s:
            continue
        members = [x['$ref'].split('/')[-1] for x in s['oneOf'] if '$ref' in x]
        if len(members) < 2:
            continue
        exclusive = all((schemas.get(mb) or {}).get('additionalProperties') is False for mb in members)
        if not exclusive:
            out.append({'kind': 'oneOf-not-exclusive', 'schema': name, 'members': members,
                        'detail': f'{name}: the alternatives {", ".join(members)} do not exclude each other, so a JSON Schema '
                                  'validator that ignores the discriminator finds more than one match'})
    # 3. required attributes that are not defined
    for name in schemas:
        props, req, _, _ = spec.merged(name)
        undefined = sorted(r for r in req if r not in props)
        if undefined and props:
            out.append({'kind': 'required-not-defined', 'schema': name, 'attributes': undefined,
                        'detail': f'{name} requires {", ".join(undefined)}, which it does not define'})
    return out


# ---------------------------------------------------------------- main

def range_rows(m):
    """valueFrom/valueTo type changes inside a characteristic value list are part of
    the CV pattern: they get its range code."""
    cv = [x.strip() for r in m.rows if r.get('pattern') == 'common.characteristicValue'
          for x in (r.get('v5Path') or '').split(',')]
    for r in m.rows:
        if r['kind'] != 'type-change' or not r.get('v5Path'):
            continue
        parent, _, attr = r['v5Path'].rpartition('.')
        if attr in ('valueFrom', 'valueTo') and parent.rstrip('[]') in cv:
            r['code'] = m.code('422-RANGE-NOT-INTEGER')
            r['notes'] = 'Part of the characteristic value pattern (CV). ' + (r.get('notes') or '')


def build(v4src, v5src, api, resources=None, manual=None, subtypes=None):
    v4, v5 = Spec(*load(v4src), source=v4src), Spec(*load(v5src), source=v5src)
    pairs, only4, only5 = pair_resources(v4, v5, manual, subtypes)
    if resources:
        pairs = [p for p in pairs if p['v4']['path'] in resources or p['v5']['path'] in resources]
    else:
        pairs = [p for p in pairs if p['v4']['path'] not in SKIP_RESOURCES]
    m = Matrix(api, v4, v5)
    for pr in pairs:
        n4, n5 = pr['v4']['schema'], pr['v5']['schema']
        t4, t5 = tree(v4, n4, 0, (n4,)), tree(v5, n5, 0, (n5,))
        group = pr['v5']['path'][0].upper()
        m.compare(pr['v4']['path'], f'RES:{pr["v4"]["path"]}', {'kind': 'ref', **t4}, {'kind': 'ref', **t5}, '')
    # give each resource a one-letter group (unique)
    used = {'G', 'E'}  # two-letter groups (RP, RW, CM, AT, CV) can't clash with one-letter ones
    letters = {}
    with_rows = {r['group'] for r in m.rows}
    for pr in pairs:
        key = f'RES:{pr["v4"]["path"]}'
        if key not in with_rows:
            continue
        words = tokens(pr['v5']['schema'])
        prefs = [w[0].upper() for w in reversed(words)] + [c for c in pr['v5']['schema'].upper() if c.isalpha()]
        for ch in prefs + [chr(c) for c in range(65, 91)]:
            if ch not in used:
                letters[key] = ch
                used.add(ch)
                break
    counters = {}
    for row in m.rows:
        if row['group'].startswith('RES:'):
            letter = letters[row['group']]
            counters[letter] = counters.get(letter, 0) + 1
            row['group'], row['id'] = letter, f'{letter}{counters[letter]}'
    global_rows(m, pairs)
    event_rows(m, pairs)
    range_rows(m)
    order = {'G': 0, 'E': 1, 'RP': 2, 'RW': 3, 'CM': 4, 'AT': 5, 'CV': 6}
    m.rows.sort(key=lambda r: (order.get(r['group'], 10), r['group'], int(re.sub(r'\D', '', r['id']) or 0)))
    return {
        'api': api,
        'versions': {'v4': v4.version, 'v5': v5.version},
        'sources': {
            'v4': {'file': portable(v4src), 'sha256': v4.sha256, 'title': v4.title, 'basePath': v4.base, 'definitions': len(v4.schemas)},
            'v5': {'file': portable(v5src), 'sha256': v5.sha256, 'title': v5.title, 'basePath': v5.base, 'schemas': len(v5.schemas)},
        },
        'storageSchema': f'{api}-{v5.version}',
        'resources': [{'v4': {k: p['v4'][k] for k in ('path', 'schema', 'create', 'update', 'operations')},
                       'v5': {k: p['v5'][k] for k in ('path', 'schema', 'create', 'update', 'operations')},
                       'group': letters.get(f'RES:{p["v4"]["path"]}'), 'paired': p['paired'],
                       **({'v5Type': p['v5Type']} if p.get('v5Type') else {})} for p in pairs],
        'unpaired': {'v4': only4, 'v5': only5},
        'rows': m.rows,
        'defects': defects(v5),
    }


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    p.add_argument('v4')
    p.add_argument('v5')
    p.add_argument('--api', required=True, help='e.g. TMF620')
    p.add_argument('--out', default='matrix.json')
    p.add_argument('--resources', help='comma-separated v4 or v5 path segments (default: all but import/export jobs)')
    p.add_argument('--pair', action='append', default=[], help='v4segment=v5segment, for renames not found')
    p.add_argument('--subtype', action='append', default=[],
                   help='v4segment=v5segment:V5Schema, for a v4 endpoint whose resources v5 keeps as a subtype '
                        '(TMF639: physicalResource=resource:PhysicalResource)')
    p.add_argument('--v4-url', help='the pinned URL the v4 file was downloaded from, recorded instead of a local path')
    p.add_argument('--v5-url', help='the pinned URL the v5 file was downloaded from, recorded instead of a local path')
    args = p.parse_args(argv)
    res = set(args.resources.split(',')) if args.resources else None
    subtypes = {}
    for x in args.subtype:
        m = re.fullmatch(r'(\w+)=(\w+):(\w+)', x)
        if not m:
            p.error(f'--subtype {x}: expected v4segment=v5segment:V5Schema')
        subtypes[m.group(1)] = (m.group(2), m.group(3))
    result = build(args.v4, args.v5, args.api.upper(), res, dict(x.split('=', 1) for x in args.pair), subtypes)
    for side, url in (('v4', args.v4_url), ('v5', args.v5_url)):
        if url:
            result['sources'][side]['url'] = url
    with open(args.out, 'w', encoding='utf-8') as f:
        json.dump(result, f, indent=1)
        f.write('\n')
    rows = result['rows']
    kinds = {}
    for r in rows:
        kinds[r['kind']] = kinds.get(r['kind'], 0) + 1
    print(f"{args.api}: {len(result['resources'])} resources, {len(rows)} rows, "
          f"{sum(r['needsReview'] for r in rows)} to review, {sum(r['handWritten'] for r in rows)} hand-written, "
          f"{len(result['defects'])} spec defects")
    print('  ' + ', '.join(f'{k} {v}' for k, v in sorted(kinds.items())))
    print('wrote', args.out)


if __name__ == '__main__':
    main()
