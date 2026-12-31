import { expect, test } from 'vitest';
import { buildLinks, connected, findUses, isNamedReference } from '../web/src/graph.js';

const COLUMNS = ['serviceCatalog', 'serviceCategory', 'serviceCandidate', 'serviceSpecification', 'service'];
const lists = {
  serviceCatalog: [{ id: 'cat', category: [{ id: 'root' }] }, { id: 'other', category: [{ id: 'gone' }] }],
  serviceCategory: [{ id: 'root' }, { id: 'sub', parentId: 'root' }, { id: 'lonely' }],
  serviceCandidate: [{ id: 'cand', category: [{ id: 'sub' }], serviceSpecification: { id: 'spec' } }],
  serviceSpecification: [{ id: 'spec' }],
  service: [{ id: 'live', serviceSpecification: { id: 'spec' } }, { id: 'part', supportingService: [{ service: { id: 'live' } }] }],
};

test('links run from left to right whichever side refers to the other, and skip missing resources', () => {
  expect(buildLinks(lists, COLUMNS)).toEqual([
    { from: 'cat', to: 'root' }, { from: 'root', to: 'sub' }, { from: 'sub', to: 'cand' }, { from: 'cand', to: 'spec' },
    { from: 'spec', to: 'live' }, { from: 'part', to: 'live' }]);
});

test('tracing follows links both ways but not to siblings', () => {
  const links = buildLinks({ ...lists, serviceCategory: [...lists.serviceCategory, { id: 'sibling', parentId: 'root' }] }, COLUMNS);
  expect([...connected(links, 'sub').ids].sort()).toEqual(['cand', 'cat', 'live', 'root', 'spec', 'sub']);
});

test('a parent can be an id or a reference, and its own list of children gives the same link', () => {
  const serviceCategory = [{ id: 'root', subCategory: [{ id: 'sub' }] }, { id: 'sub', parent: { id: 'root' } }];
  expect(buildLinks({ serviceCategory }, COLUMNS)).toEqual([{ from: 'root', to: 'sub' }]);
  expect(buildLinks({ serviceCategory: [{ id: 'root' }, serviceCategory[1]] }, COLUMNS)).toEqual([{ from: 'root', to: 'sub' }]);
});

test('a loop in the data does not hang the trace', () => {
  expect(connected([{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }], 'a').ids.size).toBe(2);
});

test('uses include parents by id, but not the resource itself', () => {
  expect(findUses(lists, 'serviceCategory', 'root').map((u) => u.item.id)).toEqual(['cat', 'sub']);
  expect(findUses(lists, 'serviceSpecification', 'spec').map((u) => u.item.id)).toEqual(['cand', 'live']);
});

test('a reference to a named record is told apart from other entries', () => {
  const spec = { id: 's', name: 'Fibre Line', version: '1.0', href: '/serviceSpecification/s' };
  expect(isNamedReference('serviceSpecification', spec)).toBe(true);
  expect(isNamedReference('serviceSpecification', { id: 's', name: 'Fibre Line', '@type': 'ServiceSpecificationRef' })).toBe(true);
  expect(isNamedReference('serviceSpecRelationship', { ...spec, relationshipType: 'dependency' })).toBe(true);
  expect(isNamedReference('serviceSpecification', { id: 's', href: spec.href })).toBe(false); // only the id is left to show
  expect(isNamedReference('attachment', { id: 'a', name: 'Leaflet', url: 'https://example.com/a.pdf' })).toBe(false);
  expect(isNamedReference('relatedParty', { id: 'vodafone', name: 'Vodafone', role: 'Owner', '@referredType': 'Organization' })).toBe(false);
  expect(isNamedReference('billingAccount', { id: 'BA-1', name: 'Household', '@referredType': 'BillingAccount' })).toBe(false);
});
