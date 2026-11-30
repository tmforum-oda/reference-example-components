#!/usr/bin/env python3
"""Write compatibility-matrix.md (and upstream issue drafts for spec defects)
from matrix.json, in the layout of specs/87-productcatalog-tmf620-v4-v5.

    python render_matrix.py matrix.json --out compatibility-matrix.md [--drafts DIR]
"""

import argparse
import json
import os

GROUP_TITLES = {
    'G': 'G: rules for all resources',
    'E': 'E: events and /hub',
    'RP': 'RP: RelatedParty (common v5 pattern)',
    'AT': 'AT: Attachment (common v5 pattern)',
    'CV': 'CV: characteristic values (common v5 pattern)',
}

LEGEND = """## Legend

- **Seamless:** the translator maps the attribute both ways with no loss.
- **Warn:** a v4 read succeeds without the data and sends an `X-TMF-Compatibility-Warning` header (code `W-…`). A v4 PATCH keeps the data it can't see.
- **v4-only:** an attribute with no home in v5. The store holds v5 only, so a v4 POST or PATCH that sets one is refused with `422 {api}-COMPAT-422-V4ONLY-ATTR` and nothing is stored. The migration moves existing values to `MigrationQuarantine`.
- **v4-only, dropped** (`v4-only-drop`): a v4-only attribute with no data v5 needs, for example `@type` on an object that is not Extensible in v5. A reviewer chose to accept it: a v4 write keeps the rest of the request and drops the value, and the migration drops stored values.
- **v4 requires more** (`v4-required`): a nested v4 schema requires attributes that v5 makes optional, such as a characteristic's `value`. A v5 client can store an entry without them, which v4 can't show: a v4 read leaves the entry out with `W-V4REQUIRED-MISSING`, and a v4 PATCH of the list keeps it.
- **Error:** the request is refused with a TMF `Error` whose `code` is `{api}-COMPAT-<status>-<rule>` and whose `message` names the resource, the attribute, the reason and what to do instead.
- **Review:** ⚠ marks a row the generator could not decide on; ✎ marks a row that needs a hand-written rule. Confirm every refuse decision before generating code.
"""


def cell(v):
    if v is None or v == '':
        return '—'
    return str(v).replace('|', '\\|').replace('\n', ' ')


def flag(r):
    return (' ✎' if r.get('handWritten') else '') + (' ⚠' if r.get('needsReview') else '')


# Codes every API has: written by the translation core, not by a row
CORE_CODES = [
    ('422-V4ONLY-ATTR', 'v4-only-attr', 'A v4 write sets an attribute v5 has no home for'),
    ('400-V4ONLY-FILTER', 'v4-only-attr', 'A v4 filter or `fields` names an attribute v5 does not have'),
    ('400-FILTER-VALUE', 'type-change', 'A v4 filter value does not convert to the v5 type'),
    ('409-UNMATCHED', 'oneOf-by-content', 'A v4 PATCH would delete entries the v4 view left out'),
]
CORE_WARNINGS = [
    ('W-V5ONLY-ATTR', 'v5-only-attr', 'A v4 read leaves out attributes only v5 has'),
    ('W-V4REQUIRED-MISSING', 'v4-required', 'A v4 read leaves out an entry that lacks attributes v4 requires'),
    ('W-V4ONLY-QUARANTINED', 'v4-only-attr', 'The startup migration moved v4-only values to MigrationQuarantine'),
]


def codes_section(m):
    """Every error and warning code, with the row it comes from."""
    api = m['api']
    first = {}
    for r in m['rows']:
        for c in (r.get('code'), r.get('warning')):
            if c and c not in first:
                first[c] = r
        first.setdefault(('kind', r['kind']), r)
    rows = []
    for short, kind, text in CORE_CODES:
        c = f'{api}-COMPAT-{short}'
        r = first.get(c) or first.get(('kind', kind))
        rows.append((c, text, r))
        first.pop(c, None)
    for c, kind, text in CORE_WARNINGS:
        rows.append((c, text, first.pop(c, None) or first.get(('kind', kind))))
    for c, r in first.items():
        if isinstance(c, str):
            rows.append((c, r.get('title') or r['kind'], r))
    out = ['## Error and warning codes', '', '| Code | Status | When | Row |', '|---|---|---|---|']
    for c, text, r in rows:
        status = c.split('-COMPAT-')[1][:3] if '-COMPAT-' in c else 'warning'
        link = f"[{r['id']}](#{r['id'].lower()})" if r else '—'
        out.append(f'| `{c}` | {status} | {cell(text)} | {link} |')
    return out + ['']


def notes(r):
    """The generator's note, then the reviewer's decision and its date."""
    n = r.get('notes') if r.get('notes') not in (None, '—', 'Confirm there is no v5 home for it') or not r.get('decision') else None
    if r.get('decision'):
        d = f"**Decision ({r['reviewed']}):** {r['decision']}" if r.get('reviewed') else f"**Decision:** {r['decision']}"
        n = f"{n}. {d}" if n else d
    return n


# ---------------------------------------------------------------- summary

# What the summary says about each common v5 pattern. `v4`: the v4 usage to stop
# (what, why, instead; {code} is the row's code). `v5`: what only v5 has (what, what v4 sees).
PATTERN_SUMMARY = {
    'common.relatedParty': {
        'name': 'Related parties',
        'v5': ('Party role references: a `relatedParty` entry whose `partyOrPartyRole` is a `PartyRoleRef`, '
               'with `partyId` and `partyName`',
               'Flattened; `partyId` and `partyName` are left out, with `W-PARTYROLE`', 'party role references'),
    },
    'common.attachment': {
        'name': 'Attachments',
        'v4': ('`attachment` entries with no `@type`, no `id` and none of `url`, `content`, `mimeType`, '
               '`attachmentType` or `size`',
               'v5 must know whether an attachment is a reference or a value: refused with `{code}`',
               'Set `@type`: `AttachmentRef` with an `id`, or `Attachment` with `url` and `mimeType`'),
    },
    'common.characteristicValue': {
        'name': 'Characteristic values',
        'v4': ('Characteristic values with no `valueType`, or a `valueType` that doesn\'t match `value`',
               'v5 types each value by its `@type`: a value that fits no type is refused with `{code}`, and a type '
               'that had to be guessed is reported with `W-CHARVALUE-TYPE`',
               'Set `valueType` (string, integer, number, boolean or object) to match `value`'),
    },
    'common.contactMedium': {
        'name': 'Contact media',
        'v4': ('`mediumType` values other than email, phone, fax, postal and social (such as `mobile`), and a '
               '`characteristic` with the attributes of two kinds of medium',
               'v5 keeps the kind of medium as a subtype, not a string: `mobile` reads back as `phone` '
               '(`W-CONTACTMEDIUM-TYPE`), and a medium that fits no subtype is refused with `{code}`',
               'Use one of the five values, with only that medium\'s attributes'),
        'v5': ('A `geographicAddress` reference on a postal contact medium', 'Left out, with `W-V5ONLY-ATTR`',
               'a geographic address reference on a contact medium'),
    },
}
# Warnings a v4 read sends when it leaves out data only v5 has
HIDING_WARNINGS = {'W-V5ONLY-ATTR', 'W-V4REQUIRED-MISSING', 'W-PARTYROLE', 'W-EMBEDDED-POP'}
INSTEAD_TYPE = {'integer': 'Send whole numbers only', 'number': 'Send numbers only', 'boolean': 'Send `true` or `false` only'}


def _paths(p):
    return [x.strip() for x in (p or '').split(', ') if x.strip()]


def _leaf(p):
    return p.rsplit('.', 1)[-1]


def _attrs(p):
    """'a[].x, a[].y' -> '`a[]`: `x`, `y`'; 'version on A, B' -> '`version` on A, B'; else each path quoted."""
    if ' on ' in (p or ''):
        attr, rest = p.split(' on ', 1)
        return f'`{attr}` on {rest}'
    ps = _paths(p)
    parents = {x.rsplit('.', 1)[0] if '.' in x else '' for x in ps}
    if len(ps) > 1 and len(parents) == 1 and '' not in parents:
        return f'`{parents.pop()}`: ' + ', '.join(f'`{_leaf(x)}`' for x in ps)
    return ', '.join(f'`{x}`' for x in ps)


def _leaves(p):
    if ' on ' in (p or ''):
        return [p.split(' on ', 1)[0]]
    return [_leaf(x) for x in _paths(p)]


def _resources(r):
    return r.get('resources') or ([r['resource']] if r.get('resource') else [])


def summary_entries(m):
    """The summary's two tables, from the rows: v4 usage to stop now, and what only v5 has.
    Entries that say the same thing for several resources are merged."""
    stop, v5 = [], []

    def add(table, cat, row, what, *text, leaves=(), short=None):
        for e in table:
            if (e['what'], e['text']) == (what, text):
                break
        else:
            e = {'cat': cat, 'what': what, 'text': text, 'resources': [], 'rows': [], 'leaves': [], 'short': short}
            table.append(e)
        for x in _resources(row) or ['all']:
            if x not in e['resources']:
                e['resources'].append(x)
        e['rows'].append(row['id'])
        e['leaves'] += [x for x in leaves if x not in e['leaves']]

    for r in m['rows']:
        k, code, warning = r['kind'], r.get('code'), r.get('warning')
        if k == 'v4-only-attr':
            add(stop, 'v4-only', r, _attrs(r['v4Path']),
                f"No home in v5: refused with `{code}`; the migration moves stored values to `MigrationQuarantine`",
                'Leave it out', leaves=_leaves(r['v4Path']))
        elif k == 'v4-only-drop':
            add(stop, 'drop', r, _attrs(r['v4Path']),
                'No home in v5: a v4 write drops the value without an error, and the migration drops stored values',
                'Leave it out', leaves=_leaves(r['v4Path']))
        elif k == 'type-change':
            if code:
                add(stop, 'type', r, f"{_attrs(r['v4Path'])} values that don't convert to {r['v5']}",
                    f"{r['v4']} in v4, {r['v5']} in v5: refused with `{code}`",
                    INSTEAD_TYPE.get(r['v5'], f"Send {r['v5']} values only"),
                    leaves=[f"`{_leaf(r['v4Path'])}` ({r['v4']} → {r['v5']})"])
        elif k == 'common-pattern' and r.get('pattern') in PATTERN_SUMMARY:
            p = PATTERN_SUMMARY[r['pattern']]
            if 'v4' in p:
                what, why, instead = p['v4']
                add(stop, 'pattern', r, what, why.format(code=code), instead, short=p['name'])
            if 'v5' in p:
                what, seen, short = p['v5']
                add(v5, 'other', r, what, seen, short=short)
        elif k == 'v5-only-attr':
            add(v5, 'v5-only', r, _attrs(r['v5Path']), f"Left out, with `{warning}`; a v4 PATCH keeps it",
                leaves=_leaves(r['v5Path']))
        elif k == 'v4-required':
            attrs = ' or '.join(f'`{a}`' for a in r.get('attributes', []))
            add(v5, 'other', r, f"`{r['v5Path']}` entries without {attrs}",
                f"The entry is left out, with `{warning}`; a v4 PATCH keeps it",
                short=f"`{_leaf(r['v5Path'])}` entries without {attrs}")
        elif k == 'id-to-ref' and warning:
            add(v5, 'other', r, f"Attributes of `{r['v5Path']}` other than `id`",
                f"Only `{r['v4Path']}` is shown; the rest is left out, with `{warning}`",
                short=f"a full `{r['v5Path']}` reference")
        elif k == 'oneOf-by-content':
            codes = ', '.join(f'`{c}`' for c in (warning, code) if c)
            add(v5, 'other', r, f"`{r['v5Path']}` embedded by value (`{r.get('valueType') or r['v5']}`)",
                f"{cell(r['toV4'])} ({codes})", short=f"`{r['v5Path']}` embedded by value")
        elif k == 'patch-formats':
            add(v5, 'other', r, 'JSON Patch: ' + ', '.join(f'`{x}`' for x in _paths(r['v5Path'])),
                'Not available: a v4 PATCH is a merge patch', short='JSON Patch')
        elif k == 'event':
            ev = r.get('events') or {}
            if ev.get('onlyV4'):
                add(stop, 'event', r, ', '.join(f'`{x}`' for x in ev['onlyV4']), 'v5 has no such event',
                    'Use the create, change and delete events of each resource', leaves=ev['onlyV4'])
            if ev.get('onlyV5'):
                n = len(ev['onlyV5'])
                add(v5, 'other', r, ', '.join(f'`{x}`' for x in ev['onlyV5']), 'Not sent to v4 listeners',
                    short=f"{n} event type{'s' if n > 1 else ''}")
        else:
            if code:
                add(stop, 'other', r, cell(r.get('title') or r['kind']), f"Refused with `{code}`", 'See the row')
            if warning in HIDING_WARNINGS:
                add(v5, 'other', r, cell(r.get('title') or r['kind']), cell(r['toV4']), short=cell(r.get('title') or r['kind']))
    return stop, v5


def _some(items, n=8):
    items = list(items)
    if len(items) <= n:
        return ', '.join(items[:-1]) + (' and ' if len(items) > 1 else '') + items[-1] if items else ''
    return ', '.join(items[:n]) + f' and {len(items) - n} more'


def _rule_links(ids):
    return ', '.join(f'[{i}](#{i.lower()})' for i in ids)


def summary_section(m):
    rows = m['rows']
    stop, v5 = summary_entries(m)
    s4 = {i for e in stop for i in e['rows']}
    s5 = {i for e in v5 for i in e['rows']}
    lossless = [r for r in rows if r['id'] not in s4 | s5]
    kinds = {}
    for r in rows:
        kinds[r['kind']] = kinds.get(r['kind'], 0) + 1
    by_kind = ', '.join(f'{n} `{k}`' for k, n in sorted(kinds.items(), key=lambda x: (-x[1], x[0])))
    out = ['## Summary', '']
    review = [r['id'] for r in rows if r.get('needsReview')]
    if review:
        out += [f"⚠ {len(review)} rules still need review ({_rule_links(review)}), so this summary can change.", '']
    out += [f"{len(rows)} translation rules for {len(m['resources'])} resources ({by_kind}).", '',
            '| Rules | Count |', '|---|---|',
            f'| All rules | {len(rows)} |',
            f'| Map both ways with no loss | {len(lossless)} |',
            f'| v4 → v5: some v4 data is refused, dropped or changed | {len(s4)} |',
            f'| v5 → v4: some v5 data isn\'t shown to v4 clients | {len(s5)} |', '',
            'A rule can lose data both ways, so the last two can overlap.', '',
            '### Where v4 and v5 don\'t map both ways', '']
    renames = sum(1 for r in lossless if r['kind'] in ('rename', 'resource-rename'))
    intro = (f"{len(lossless)} of the {len(rows)} rules map both ways with no loss: v4 and v5 clients read and write "
             'the same data through them')
    if renames:
        intro += f" ({renames} of them are renames, so a v4 client sees the v5 names only when it moves to v5)"
    lossy = len(rows) - len(lossless)
    out.append(intro + (f". The other {lossy} are where a two-way mapping isn't possible:" if lossy else '.'))
    out.append('')

    def leaves(cat):
        found = []
        for e in stop:
            if e['cat'] == cat:
                found += [x for x in e['leaves'] if x not in found]
        return found

    def rules(cat, table=None):
        n = len({i for e in (table or stop) if cat in (None, e['cat']) for i in e['rows']})
        return f"{n} rule{'s' if n > 1 else ''}"

    bullets = []
    v4only = leaves('v4-only')
    if v4only:
        bullets.append(f"**v4 attributes with no home in v5** ({rules('v4-only')}): {_some(f'`{x}`' for x in v4only)}. "
                       'After the upgrade a v4 write that sets one is refused, and the startup migration moves stored '
                       'values to `MigrationQuarantine`.')
    dropped = leaves('drop')
    if dropped:
        bullets.append(f"**v4 attributes that v5 drops** ({rules('drop')}): {_some(f'`{x}`' for x in dropped)}. "
                       'A v4 write is accepted without them, and the migration removes stored values.')
    types = leaves('type')
    if types:
        bullets.append(f"**Types that v5 narrows** ({rules('type')}): {_some(types)}. A v4 value that doesn't "
                       'convert is refused.')
    for e in stop:
        if e['cat'] == 'pattern':
            bullets.append(f"**{e['short']}.** {e['text'][0]}.")
        elif e['cat'] == 'other':
            bullets.append(f"**{e['what']}.** {e['text'][0]}.")
    events = leaves('event')
    if events:
        bullets.append(f"**v4 events that v5 doesn't have:** {_some(f'`{x}`' for x in events)}.")
    if v5:
        v5attrs = []
        for e in v5:
            v5attrs += [x for x in e['leaves'] if x not in v5attrs]
        parts = []
        if v5attrs:
            parts.append(f"attributes such as {_some((f'`{x}`' for x in v5attrs), 6)}")
        parts += [e['short'] for e in v5 if e['cat'] == 'other']
        bullets.append(f"**v5 adds what v4 can't show** ({rules(None, v5)}): {_some(parts, 20)}. A v4 read leaves v5-only data out and "
                       'names it in the `X-TMF-Compatibility-Warning` header, and a v4 PATCH keeps it, so a v4 client '
                       'never deletes data it can\'t see.')
    out += [f'- {b}' for b in bullets]
    out += ['', 'The two tables turn this into actions for the API\'s clients. Stop using the v4 features in the first '
            'table now, while v4 is still served, so that moving to v5 later loses nothing. The second lists what only '
            'v5 clients get.', '', '### v4 features to stop using now', '']
    order = ['v4-only', 'drop', 'type', 'pattern', 'event', 'other']
    stop = sorted(stop, key=lambda e: order.index(e['cat']))
    if stop:
        out += ['| Stop using | Resources | Why | Instead | Rules |', '|---|---|---|---|---|']
        for e in stop:
            why, instead = e['text']
            out.append(f"| {e['what']} | {', '.join(e['resources'])} | {why} | {instead} | {_rule_links(e['rows'])} |")
    else:
        out.append('None: every v4 feature has a home in v5.')
    out += ['', '### v5-only features', '']
    if v5:
        out += ['| v5 only | Resources | What a v4 client sees | Rules |', '|---|---|---|---|']
        for e in v5:
            out.append(f"| {e['what']} | {', '.join(e['resources'])} | {e['text'][0]} | {_rule_links(e['rows'])} |")
    else:
        out.append('None: v4 clients see everything v5 holds.')
    return out + ['']


def render(m):
    api, v = m['api'], m['versions']
    out = [f"# {api} v4 ⇄ v5 compatibility matrix", '',
           f"Generated by `build-tmf-compatibility-matrix` from the two official specifications, then reviewed. "
           f"It is the authoritative mapping for the v4 translation layer, and `matrix.json` next to it is the same rows "
           f"for the generators.", '']
    out += summary_section(m)
    out += ['## Sources', '', '| | File | Notes |', '|---|---|---|']
    for side in ('v4', 'v5'):
        s = m['sources'][side]
        count = s.get('definitions', s.get('schemas'))
        where = f"[`{s['url'].split('/')[-1]}`]({s['url']})" if s.get('url') else f"`{s['file']}`"
        out.append(f"| {side} | {where} | {cell(s.get('title'))} {v[side]}, base `{cell(s.get('basePath'))}`, "
                   f"{count} schemas. SHA-256 `{s['sha256'][:8]}…{s['sha256'][-7:]}` |")
    out += ['', f"Stored documents are v5, marked `_schema: '{m['storageSchema']}'`.", '',
            '## Resources', '', '| v4 | v5 | Rows | Paired by |', '|---|---|---|---|']
    for r in m['resources']:
        out.append(f"| `/{r['v4']['path']}` ({r['v4']['schema']}) | `/{r['v5']['path']}` ({r['v5']['schema']}) | "
                   f"{r.get('group') or '—'} | {r['paired']} |")
    if m['unpaired']['v4'] or m['unpaired']['v5']:
        out += ['', f"Not paired: v4 {', '.join(m['unpaired']['v4']) or '—'}; v5 {', '.join(m['unpaired']['v5']) or '—'}."]
    out += ['', LEGEND.format(api=api)]

    groups = []
    for r in m['rows']:
        if r['group'] not in groups:
            groups.append(r['group'])
    names = {r.get('group'): f"{r['v5']['schema']}" for r in m['resources'] if r.get('group')}
    for g in groups:
        title = GROUP_TITLES.get(g) or f"{g}: {names.get(g, g)}"
        out += [f'## {title}', '', '| # | Difference | v4 | v5 | v4 → v5 (write) | v5 → v4 (read) | Error / warning | Notes |',
                '|---|---|---|---|---|---|---|---|']
        for r in (x for x in m['rows'] if x['group'] == g):
            what = r.get('title') or r['kind']
            where = r['v4Path'] if r['v4Path'] and r['v4Path'] == r['v5Path'] else \
                ' → '.join(f'`{p}`' for p in (r['v4Path'], r['v5Path']) if p)
            if r['v4Path'] and r['v4Path'] == r['v5Path']:
                where = f'`{where}`'
            if r.get('resources'):
                where += f" ({', '.join(r['resources'])})"
            codes = ', '.join(f'`{c}`' for c in (r.get('code'), r.get('warning')) if c)
            out.append(f"| <a id=\"{r['id'].lower()}\"></a>{r['id']}{flag(r)} | **{cell(what)}** {cell(where)} | {cell(r['v4'])} | {cell(r['v5'])} | "
                       f"{cell(r['toV5'])} | {cell(r['toV4'])} | {codes or '—'} | {cell(notes(r))} |")
        out.append('')

    out += codes_section(m)
    out += [f'The v5 service also answers `500 {api}-V5-500-UNMIGRATED` for a stored document the migration could not '
            'convert (it is logged at startup with the reason).', '']

    if m['defects']:
        out += ['## Defects found in the v5 specification', '',
                'These are reported upstream, never fixed in the copied specification. The v5 service works around them '
                'only with a recorded, reviewed workaround.', '', '| Kind | Schema | Detail |', '|---|---|---|']
        for d in m['defects']:
            out.append(f"| {d['kind']} | `{d['schema']}` | {cell(d['detail'])} |")
        out.append('')
    return '\n'.join(out)


DRAFT_TITLES = {
    'discriminator-mapping-incomplete': 'subtypes missing from the discriminator mapping',
    'oneOf-not-exclusive': '`oneOf` alternatives that don\'t exclude each other',
    'required-not-defined': 'required attributes that are not defined',
}


def drafts(m, folder):
    os.makedirs(folder, exist_ok=True)
    written = []
    by_kind = {}
    for d in m['defects']:
        by_kind.setdefault(d['kind'], []).append(d)
    for kind, items in by_kind.items():
        api, v5 = m['api'], m['versions']['v5']
        lines = [f"# Draft upstream issue: {api} v{v5}: {DRAFT_TITLES.get(kind, kind)}", '',
                 f"**Status:** draft, not posted. For the maintainer to raise on the `tmforum-apis/{api}_*` repository "
                 "if they agree. Found by `build-tmf-compatibility-matrix`.", '', '---', '',
                 f"**Title:** v{v5}: {DRAFT_TITLES.get(kind, kind)}", '', '## Summary', '',
                 f"In `{m['sources']['v5'].get('url', m['sources']['v5']['file']).split('/')[-1]}` (SHA-256 `{m['sources']['v5']['sha256'][:12]}…`):", '',
                 '| Schema | Detail |', '|---|---|']
        for d in items:
            lines.append(f"| `{d['schema']}` | {cell(d['detail'])} |")
        lines += ['', '## Impact', '']
        if kind == 'discriminator-mapping-incomplete':
            lines.append('A validator that applies the mapping treats it as a closed list, so a valid payload using one of '
                         'the missing subtypes may be refused, and code generators leave the subtypes out.')
            lines += ['', '## Suggested fix', '', 'Add the missing subtypes to each `discriminator.mapping`.']
        elif kind == 'oneOf-not-exclusive':
            lines.append('A JSON Schema validator that does not apply the OpenAPI `discriminator` (the default in Ajv and '
                         'the tools built on it) finds that a valid payload matches more than one alternative, and '
                         '`oneOf` ("exactly one") fails.')
            lines += ['', '## Suggested fix', '', 'Use `anyOf`, or constrain `@type` in each alternative (`enum`/`const`).']
        else:
            lines.append('Validators and generators disagree about what is required.')
            lines += ['', '## Suggested fix', '', 'Define the attributes, or remove them from `required`.']
        path = os.path.join(folder, f"upstream-issue-draft-{api}-v{v5}-{kind}.md")
        with open(path, 'w', encoding='utf-8') as f:
            f.write('\n'.join(lines) + '\n')
        written.append(path)
    return written


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    p.add_argument('matrix')
    p.add_argument('--out', default='compatibility-matrix.md')
    p.add_argument('--drafts', help='folder for upstream issue drafts (one per defect kind)')
    args = p.parse_args(argv)
    with open(args.matrix, encoding='utf-8') as f:
        m = json.load(f)
    with open(args.out, 'w', encoding='utf-8') as f:
        f.write(render(m) + '\n')
    print('wrote', args.out)
    if args.drafts:
        for path in drafts(m, args.drafts):
            print('wrote', path)


if __name__ == '__main__':
    main()
