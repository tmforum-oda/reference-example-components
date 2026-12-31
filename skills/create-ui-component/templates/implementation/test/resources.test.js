import { expect, test, vi } from 'vitest';
import { CONFIG } from './fixture.js';

vi.mock('../ui.config.json', () => ({ default: CONFIG }));
const { amountText, hasCharacteristics, relationshipTarget } = await import('../web/src/resources.js');

test('amounts are shown with their unit, and other objects are not taken for amounts', () => {
  expect(amountText({ '@type': 'Money', value: 28, unit: 'GBP' })).toBe('28 GBP');
  expect(amountText({ value: 0 })).toBe('0');
  expect([null, 28, { value: 'x' }, { value: 28, name: 'speed' }].map(amountText)).toEqual([undefined, undefined, undefined, undefined]);
});

test('relationships and bundles point to the resource that they name', () => {
  expect(['ServiceSpecRelationship', 'BundledServiceSpecification', 'BundledServiceSpecificationRelationship_FVO'].map((name) => relationshipTarget(name, 'catalog')))
    .toEqual(Array(3).fill('serviceSpecification'));
  expect(['ServiceSpecification', 'BundledGroupServiceCandidate', undefined].map((name) => relationshipTarget(name, 'catalog')).filter(Boolean)).toEqual([]);
});

test('specifications and offerings have characteristics, and instances have values', () => {
  expect(['specCharacteristic', 'productSpecCharacteristic', 'productOfferingCharacteristic', 'productCharacteristic'].map(hasCharacteristics)).toEqual([false, true, true, false]);
});
