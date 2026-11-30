"""Tests for the matrix scripts.

- Unit tests on a small v4/v5 pair (tests/fixtures/mini-v4.yaml, mini-v5.yaml).
- The golden test: run on the official TMF620 v4.0.0 and v5.0.0 files and check
  that every row of the hand-built #87 matrix is found (tests/golden-tmf620.json).
  The two files are downloaded once (pinned to a commit) into ~/.cache; set
  TMF620_V4 / TMF620_V5 to local copies to run offline. Skipped if neither works.

    python -m unittest discover -s tests -p "test_*.py"
"""
import json
import os
import sys
import unittest
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'scripts'))
import classify  # noqa: E402
import render_matrix  # noqa: E402

CACHE = os.path.join(os.path.expanduser('~'), '.cache', 'tmf-compat-matrix')


def fixture(name):
    return os.path.join(HERE, 'fixtures', name)


def spec_file(url, env):
    if os.environ.get(env):
        return os.environ[env]
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, url.rsplit('/', 2)[-2][:12] + '-' + url.rsplit('/', 1)[-1])
    if not os.path.exists(path):
        try:
            with urllib.request.urlopen(url, timeout=60) as resp, open(path, 'wb') as f:
                f.write(resp.read())
        except OSError:
            return None
    return path


def find(rows, kind=None, v4=None, v5=None, pattern=None, notes=None):
    for r in rows:
        if kind and r['kind'] != kind:
            continue
        if pattern and r.get('pattern') != pattern:
            continue
        if v4 and v4 not in (r.get('v4Path') or ''):
            continue
        if v5 and v5 not in (r.get('v5Path') or ''):
            continue
        if notes and notes not in (r.get('notes') or ''):
            continue
        return r
    return None


class Mini(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.m = classify.build(fixture('mini-v4.yaml'), fixture('mini-v5.yaml'), 'TMF999')
        cls.rows = cls.m['rows']

    def test_resources_paired_by_inheritance(self):
        r = self.m['resources']
        self.assertEqual([(x['v4']['path'], x['v5']['path']) for x in r], [('thing', 'thing'), ('widget', 'specialWidget')])
        self.assertTrue(find(self.rows, 'resource-rename', v4='/widget', v5='/specialWidget'))

    def test_subtype_shares_the_v5_path(self):
        # TMF639: v4 /physicalResource is v5 /resource with @type PhysicalResource
        m = classify.build(fixture('mini-v4.yaml'), fixture('mini-v5.yaml'), 'TMF999', subtypes={'widget': ('thing', 'SpecialWidget')})
        r = {x['v4']['path']: x for x in m['resources']}
        self.assertEqual((r['thing']['v5']['path'], r['thing']['v5']['schema']), ('thing', 'Thing'), 'the v5 path is still paired with its own v4 path')
        self.assertEqual((r['widget']['v5']['path'], r['widget']['v5']['schema'], r['widget']['v5Type']), ('thing', 'SpecialWidget', 'SpecialWidget'))
        self.assertNotIn('v5Type', r['thing'])
        self.assertTrue(find(m['rows'], 'resource-rename', v4='/widget', v5='/thing'))
        with self.assertRaises(SystemExit):
            classify.build(fixture('mini-v4.yaml'), fixture('mini-v5.yaml'), 'TMF999', subtypes={'widget': ('thing', 'NoSuchSchema')})

    def test_response_wrapper_stands_for_the_schema_it_wraps(self):
        # TMF639 v5: GET /resource returns Resource_RES, which is allOf [Resource] plus a discriminator
        import flatten
        doc = {'openapi': '3.0.1', 'components': {'schemas': {
            'Resource': {'type': 'object', 'properties': {'name': {'type': 'string'}},
                         'discriminator': {'propertyName': '@type', 'mapping': {'Resource': '#/components/schemas/Resource'}}},
            'Resource_RES': {'allOf': [{'$ref': '#/components/schemas/Resource'}], 'required': ['id']}}}}
        spec = flatten.Spec(doc)
        self.assertEqual(spec.unwrap('Resource_RES'), 'Resource')
        self.assertEqual(spec.unwrap('Resource'), 'Resource')
        self.assertFalse([d for d in classify.defects(spec) if d['kind'] == 'discriminator-mapping-incomplete'],
                         'a _RES wrapper is not a subtype missing from the mapping')

    def test_fvo_subtypes_are_matched_by_the_mapping_values(self):
        # TMF638 v5: Characteristic_FVO maps @type StringCharacteristic to StringCharacteristic_FVO.
        # The keys are @type values, so the _FVO subtype is covered by the value, not the key.
        import flatten
        ref = lambda n: {'$ref': f'#/components/schemas/{n}'}  # noqa: E731
        doc = {'openapi': '3.0.1', 'components': {'schemas': {
            'Characteristic_FVO': {'type': 'object', 'discriminator': {'propertyName': '@type', 'mapping': {
                'StringCharacteristic': '#/components/schemas/StringCharacteristic_FVO'}}},
            'StringCharacteristic_FVO': {'allOf': [ref('Characteristic_FVO')]},
            'BooleanCharacteristic_FVO': {'allOf': [ref('Characteristic_FVO')]}}}}
        found = [d for d in classify.defects(flatten.Spec(doc)) if d['kind'] == 'discriminator-mapping-incomplete']
        self.assertEqual([d['missing'] for d in found], [['BooleanCharacteristic_FVO']],
                         'only the subtype the mapping leaves out is reported')

    def test_sources_never_record_a_local_absolute_path(self):
        here = os.getcwd()
        self.assertEqual(classify.portable('https://raw.githubusercontent.com/x/y/abc/a.yaml'),
                         'https://raw.githubusercontent.com/x/y/abc/a.yaml')
        self.assertEqual(classify.portable(os.path.join(here, 'source', 'api', 'swagger.yaml')), 'source/api/swagger.yaml')
        outside = os.path.join(os.path.dirname(here), 'scratch-' + os.path.basename(here), 'v5.oas.yaml')
        self.assertEqual(classify.portable(outside), 'v5.oas.yaml')

    def test_server_url_variable_gives_the_base_path(self):
        # TMF639 v5: servers [{url: '{apiRoot}', variables: {apiRoot: {default: 'https://serverRoot/resourceInventory/v5'}}}]
        import flatten
        spec = flatten.Spec({'openapi': '3.0.1', 'servers': [{'url': '{apiRoot}', 'variables': {
            'apiRoot': {'default': 'https://serverRoot/resourceInventory/v5'}}}], 'components': {'schemas': {}}})
        self.assertEqual(spec.base, '/resourceInventory/v5')

    def test_a_pattern_row_lists_every_v4_path(self):
        m = classify.Matrix('TMF999', None, None)
        d = {'kind': 'ref', 'schema': 'X'}
        m.add_pattern('common.relatedEntityWrapper', 'thing', 'place', 'place', d, d)
        m.add_pattern('common.relatedEntityWrapper', 'thing', 'relationship', 'relationship', d, d)
        self.assertEqual(len(m.rows), 1)
        self.assertEqual((m.rows[0]['v4Path'], m.rows[0]['v5Path']), ('place, relationship', 'place, relationship'))

    def test_rule_kinds(self):
        self.assertTrue(find(self.rows, 'v4-only-attr', v4='legacyCode'))
        self.assertTrue(find(self.rows, 'v5-only-attr', v5='externalIdentifier'))
        self.assertTrue(find(self.rows, 'type-change', v4='size', v5='size'))
        self.assertTrue(find(self.rows, 'id-to-ref', v4='ownerId', v5='owner'))
        self.assertTrue(find(self.rows, 'rename', v4='thingPart', v5='part'))
        self.assertTrue(find(self.rows, pattern='common.relatedParty'))
        self.assertTrue(find(self.rows, 'event'))

    def test_v4_required(self):
        # v4 ThingPart requires `a`, v5 Part doesn't: a v5 part without it has no valid v4 form
        rows = [r for r in self.rows if r['kind'] == 'v4-required']
        self.assertEqual([(r['v4Path'], r['v5Path'], r['attributes'], r['warning']) for r in rows],
                         [('thingPart', 'part', ['a'], 'W-V4REQUIRED-MISSING')])
        # a resource's own required attributes (the _Create body, the id) are not rows
        self.assertFalse(any(r['kind'] == 'v4-required' and not r['v4Path'] for r in self.rows))

    def test_v4_only_rows_need_review(self):
        self.assertTrue(all(r['needsReview'] for r in self.rows if r['kind'] == 'v4-only-attr'))

    def test_codes_use_api_prefix(self):
        self.assertEqual(find(self.rows, 'v4-only-attr')['code'], 'TMF999-COMPAT-422-V4ONLY-ATTR')

    def test_defects(self):
        kinds = {(d['kind'], d['schema']) for d in self.m['defects']}
        self.assertIn(('discriminator-mapping-incomplete', 'Value'), kinds)
        self.assertIn(('required-not-defined', 'Thing'), kinds)

    def test_markdown(self):
        md = render_matrix.render(self.m)
        self.assertIn('# TMF999 v4 ⇄ v5 compatibility matrix', md)
        self.assertIn('TMF999-COMPAT-422-V4ONLY-ATTR', md)
        for r in self.rows:
            self.assertIn(f"</a>{r['id']}", md)

    def test_summary_comes_first(self):
        md = render_matrix.render(self.m)
        self.assertLess(md.index('## Summary'), md.index('## Sources'))
        summary = md[md.index('## Summary'):md.index('## Sources')]
        self.assertIn(f"| All rules | {len(self.rows)} |", summary)
        self.assertIn('still need review', summary)  # the mini matrix isn't reviewed

    def test_summary_tables(self):
        stop, v5 = render_matrix.summary_entries(self.m)
        by_row = lambda table: {i: e for e in table for i in e['rows']}  # noqa: E731
        stop_rows, v5_rows = by_row(stop), by_row(v5)
        # v4 usage to stop: the v4-only attribute, and values the narrowed type refuses
        self.assertEqual(stop_rows[find(self.rows, 'v4-only-attr')['id']]['what'], '`legacyCode`')
        self.assertIn('Send whole numbers only', stop_rows[find(self.rows, 'type-change')['id']]['text'])
        # v5 only: the v5-only attributes, the v4-required entries, the RelatedParty pattern
        for kind in ('v5-only-attr', 'v4-required', 'id-to-ref', 'patch-formats'):
            self.assertIn(find(self.rows, kind)['id'], v5_rows, kind)
        self.assertIn('PartyRoleRef', v5_rows[find(self.rows, 'common-pattern', pattern='common.relatedParty')['id']]['what'])
        # a rename maps both ways: it is in neither table
        rename = find(self.rows, 'rename')['id']
        self.assertNotIn(rename, stop_rows)
        self.assertNotIn(rename, v5_rows)

    def test_summary_merges_resources(self):
        # the same difference on two resources is one line, with both rules
        m = {'rows': [
            {'id': 'I1', 'kind': 'v4-only-drop', 'resource': 'individual', 'v4Path': 'skill[].@type', 'v5Path': None,
             'code': None, 'warning': None},
            {'id': 'O1', 'kind': 'v4-only-drop', 'resource': 'organization', 'v4Path': 'skill[].@type', 'v5Path': None,
             'code': None, 'warning': None}]}
        stop, v5 = render_matrix.summary_entries(m)
        self.assertEqual([(e['rows'], e['resources']) for e in stop], [(['I1', 'O1'], ['individual', 'organization'])])
        self.assertEqual(v5, [])


class GoldenTMF620(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with open(os.path.join(HERE, 'golden-tmf620.json'), encoding='utf-8') as f:
            cls.golden = json.load(f)
        v4 = spec_file(cls.golden['sources']['v4'], 'TMF620_V4')
        v5 = spec_file(cls.golden['sources']['v5'], 'TMF620_V5')
        if not v4 or not v5:
            raise unittest.SkipTest('TMF620 specifications not available (offline?)')
        cls.m = classify.build(v4, v5, 'TMF620')

    def test_every_87_row_is_found(self):
        missing = []
        for row_id, expects in self.golden['rows'].items():
            for e in expects:
                if 'none' in e:
                    continue
                if 'defect' in e:
                    ok = any(d['kind'] == e['defect'] and d['schema'] == e['schema'] and
                             (not e.get('missing') or e['missing'] in d.get('missing', [])) for d in self.m['defects'])
                else:
                    ok = find(self.m['rows'], e.get('kind'), e.get('v4'), e.get('v5'), e.get('pattern'), e.get('notes'))
                if not ok:
                    missing.append(f'{row_id}: {e}')
        self.assertEqual(missing, [], 'rows of the #87 matrix not found')

    def test_rows_found_beyond_87(self):
        for e in self.golden['foundBeyond87']:
            self.assertTrue(find(self.m['rows'], e['kind'], e.get('v4')), e)

    def test_v5_storage_schema(self):
        self.assertEqual(self.m['storageSchema'], 'TMF620-5.0.0')


if __name__ == '__main__':
    unittest.main()
