"""Unit tests for api_versions.py, with recorded GitHub responses (no network).

    python -m unittest discover -s scripts -p "test_*.py"
"""
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import api_versions as av  # noqa: E402

FIXTURES = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures')


class RecordedGitHub:
    """Serves recorded responses from fixtures/github.json, keyed by request path."""

    def __init__(self):
        with open(os.path.join(FIXTURES, 'github.json'), encoding='utf-8') as f:
            self.responses = json.load(f)
        self.calls = []

    def get(self, path):
        self.calls.append(path)
        return self.responses.get(path)


class ClassifyFiles(unittest.TestCase):
    def test_tmf620_listing(self):
        names = ['README.md', 'TMF620-ProductCatalog-v4.0.0.swagger.json', 'TMF620-ProductCatalog-v4.1.0.swagger.json',
                 'TMF620-Product_Catalog_Management-v5.0.0.oas.yaml', 'TMF620_Product_Catalog_Management.admin.swagger.json',
                 'TMF620_Product_Catalog_Management.regular.swagger.json',
                 'TMF620_Product_Catalog_Management_API_v4.1.0_swagger.json']
        f = av.classify_files('TMF620', names)
        self.assertEqual(f['v4'], {'4.0.0': 'TMF620-ProductCatalog-v4.0.0.swagger.json',
                                   '4.1.0': 'TMF620-ProductCatalog-v4.1.0.swagger.json'})
        self.assertEqual(f['v5'], {'5.0.0': 'TMF620-Product_Catalog_Management-v5.0.0.oas.yaml'})

    def test_v3_and_release_files_ignored(self):
        names = ['TMF633-ServiceCatalog-3.0.0.swagger.json', 'TMF633_Service_Catalog_Management.admin.swagger_R17.5.json',
                 'TMF633-ServiceCatalog-v4.0.0.swagger.json']
        f = av.classify_files('TMF633', names)
        self.assertEqual(list(f['v4']), ['4.0.0'])
        self.assertEqual(f['v5'], {})

    def test_wrong_format_for_major_is_ignored(self):
        f = av.classify_files('TMF999', ['TMF999-X-v5.0.0.swagger.json', 'TMF999-X-v4.0.0.oas.yaml'])
        self.assertEqual(f, {'v4': {}, 'v5': {}})


class Qualify(unittest.TestCase):
    def entry(self, api, v4, v5):
        return av.qualify({'api': api, 'v4': v4, 'v5': v5, 'reason': ''})

    def test_both_published(self):
        self.assertTrue(self.entry('TMF632', ['4.0.0'], ['5.0.0'])['qualifies'])

    def test_no_v5(self):
        e = self.entry('TMF671', ['4.0.0', '4.1.0'], [])
        self.assertFalse(e['qualifies'])
        self.assertIn('no v5', e['reason'])

    def test_tmf672_excluded_even_when_both_exist(self):
        e = self.entry('TMF672', ['4.0.0'], ['5.1.0'])
        self.assertFalse(e['qualifies'])
        self.assertIn('requires TMF672 at v5', e['reason'])

    def test_tmf669_excluded_as_security_api(self):
        e = self.entry('TMF669', ['4.0.0'], ['5.0.0'])
        self.assertFalse(e['qualifies'])
        self.assertIn('security', e['reason'])


class Lookup(unittest.TestCase):
    def test_recorded_lookup(self):
        gh = RecordedGitHub()
        repos = av.list_api_repos(gh)
        self.assertEqual(sorted(repos), ['TMF620', 'TMF671', 'TMF672'])
        e = av.lookup('TMF620', repos, gh)
        self.assertTrue(e['qualifies'])
        self.assertEqual(e['v4'], ['4.0.0', '4.1.0'])
        self.assertEqual(e['v5'], ['5.0.0'])
        self.assertEqual(e['commit'], '24e69f3026f2b514baa27d7206540fc7b55bcb45')
        self.assertTrue(e['files']['5.0.0']['url'].endswith('/24e69f3026f2b514baa27d7206540fc7b55bcb45/'
                                                           'TMF620-Product_Catalog_Management-v5.0.0.oas.yaml'))
        self.assertFalse(av.lookup('TMF671', repos, gh)['qualifies'])
        self.assertFalse(av.lookup('TMF999', repos, gh)['qualifies'])


class ComponentInputs(unittest.TestCase):
    def test_component_spec_uses_core_exposed_ids(self):
        doc = {'spec': {'coreFunction': {'exposedAPIs': [{'id': 'TMF620'}, {'id': 'TMF671'}],
                                         'dependentAPIs': [{'id': 'TMF633'}]},
                        'securityFunction': {'exposedAPIs': [{'id': 'TMF672'}]}}}
        self.assertEqual(av.apis_from_component_spec(doc), ['TMF620', 'TMF671'])

    def test_component_cr_reads_ids_from_spec_urls(self):
        doc = {'kind': 'Component', 'spec': {'coreFunction': {'exposedAPIs': [
            {'name': 'productcatalogmanagement', 'specification': [
                {'url': 'https://raw.githubusercontent.com/tmforum-apis/TMF620_ProductCatalog/master/TMF620-ProductCatalog-v4.0.0.swagger.json'},
                {'url': 'https://raw.githubusercontent.com/tmforum-apis/TMF620_ProductCatalog/main/TMF620-Product_Catalog_Management-v5.0.0.oas.yaml'}]},
            {'name': 'productcatalogmcp', 'specification': [{'implementation': 'r1-prodcatmcp', 'apiType': 'mcp'}]}]}}}
        self.assertEqual(av.apis_from_component_spec(doc), ['TMF620'])


if __name__ == '__main__':
    unittest.main()
