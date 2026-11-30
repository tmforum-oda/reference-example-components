'use strict';

// common.relatedEntityWrapper on its own (it does not depend on the API's config): the
// reference moves into the inner attribute and everything else stays on the wrapper
// (TMF639 resourceRelationship), and `one` turns a v4 object into a v5 list (TMF639 place).

const test = require('node:test');
const assert = require('node:assert');
const r = require('../lib/rules');

const rc = () => ({ api: 'TMFX', out: { warnings: [], omitted: [] } });

test('the reference moves into the inner attribute; the other attributes stay on the wrapper', () => {
  const rule = r.relatedEntityWrapper({ attr: 'rel', wrapper: 'Rel', inner: 'resource', refType: 'ResourceRef', v4Schema: 'Rel' });
  const doc = { rel: [{ id: 'r-2', href: '/r/r-2', relationshipType: 'contains', relChar: [{ name: 'slot' }], '@type': 'Rel' }] };
  rule.toV5(doc);
  assert.deepStrictEqual(doc.rel, [{ '@type': 'Rel', resource: { '@type': 'ResourceRef', id: 'r-2', href: '/r/r-2' },
                                     relationshipType: 'contains', relChar: [{ name: 'slot' }] }]);
  const c = rc();
  rule.toV4(doc, c);
  assert.deepStrictEqual(doc.rel, [{ id: 'r-2', href: '/r/r-2', relationshipType: 'contains', relChar: [{ name: 'slot' }] }]);
  assert.deepStrictEqual(c.out.warnings, []);
});

test('one: a v4 object is a v5 list of one, and v4 reads the first of several with a warning', () => {
  const rule = r.relatedEntityWrapper({ attr: 'place', wrapper: 'RelatedPlaceRef', inner: 'place', refType: 'PlaceRef', v4Schema: 'RelatedPlaceRefOrValue', one: true });
  const doc = { place: { id: 's-1', role: 'site', '@referredType': 'GeographicSite' } };
  rule.toV5(doc);
  assert.deepStrictEqual(doc.place, [{ '@type': 'RelatedPlaceRef', place: { '@type': 'PlaceRef', id: 's-1', '@referredType': 'GeographicSite' }, role: 'site' }]);
  doc.place.push({ '@type': 'RelatedPlaceRef', role: 'billing', place: { '@type': 'PlaceRef', id: 's-2' } });
  const c = rc();
  rule.toV4(doc, c);
  assert.deepStrictEqual(doc.place, { id: 's-1', '@referredType': 'GeographicSite', role: 'site' });
  assert.deepStrictEqual(c.out.warnings.map(w => [w.code, w.path]), [['W-V5ONLY-ATTR', 'place[1]']]);
  assert.deepStrictEqual(c.out.omitted, ['place'], 'a v4 PATCH of place would delete the second one');
  const empty = { place: [] };
  rule.toV4(empty, rc());
  assert.strictEqual('place' in empty, false);
});
