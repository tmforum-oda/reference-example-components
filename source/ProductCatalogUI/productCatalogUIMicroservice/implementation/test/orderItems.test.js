import { expect, test } from 'vitest';
import { choiceOf, choose, missingParts, newItem, optionsOf, validateItems, withAction, withOffering, withParts, withProduct, withoutItem } from '../web/src/orderItems.js';

const values = (...list) => list.map((value) => ({ value, valueType: typeof value === 'number' ? 'integer' : 'string' }));
const fibre = { id: 's1', productSpecCharacteristic: [
  { name: 'speed', valueType: 'integer', minCardinality: 1, maxCardinality: 1, characteristicValueSpecification: [{ value: 100, isDefault: true }, { value: 900 }] },
  { name: 'address', valueType: 'string', minCardinality: 1, maxCardinality: 1 },
  { name: 'date', valueType: 'date', minCardinality: 0, maxCardinality: 1 },
  { name: 'extenders', valueType: 'integer', minCardinality: 1, maxCardinality: 1, characteristicValueSpecification: [{ valueFrom: '0', valueTo: '3' }, { value: 0, isDefault: true }] },
  { name: 'upload', valueType: 'integer', configurable: false, minCardinality: 1, characteristicValueSpecification: values(20, 100) },
] };
const basic = { id: 'o1', name: 'Fibre', productSpecification: { id: 's1' }, productOfferingTerm: [{ '@type': 'ProductOfferingTerm', name: '24 months', duration: { amount: 24, units: 'month' } }] };
const pro = { ...basic, id: 'o2', name: 'Fibre Pro', prodSpecCharValueUse: [{ name: 'speed', productSpecification: { id: 's1' }, productSpecCharacteristicValue: values(900) }] };
const bundle = { id: 'o3', name: 'Bundle', bundledProductOffering: [{ id: 'o1', name: 'Fibre' }, { id: 'gone', name: 'Old', bundledProductOfferingOption: { numberRelOfferDefault: 2 } }] };
const find = (id) => { const offering = [basic, pro, bundle].find((each) => each.id === id); return { offering, specification: offering?.productSpecification && fibre }; };

test('an offering can fix a value that its specification leaves open', () => {
  expect(optionsOf(basic, fibre).map(({ name, fixed, required, initial }) => [name, fixed, required, initial])).toEqual([
    ['speed', false, true, 100], ['address', false, true, undefined], ['date', false, false, undefined], ['extenders', false, true, 0], ['upload', false, false, undefined]]);
  expect(optionsOf(pro, fibre)[0]).toMatchObject({ fixed: true, initial: 900 });
  expect(optionsOf(undefined, undefined)).toEqual([]);
});

test('choosing an offering takes its terms, its fixed values and the defaults', () => {
  const item = withOffering(newItem([]), pro, fibre);
  expect(item).toEqual({ id: '1', action: 'add', quantity: 1, productOffering: { id: 'o2', name: 'Fibre Pro' },
    itemTerm: [{ name: '24 months', duration: { amount: 24, units: 'month' } }],
    product: { productCharacteristic: [{ name: 'speed', valueType: 'integer', value: 900 }, { name: 'extenders', valueType: 'integer', value: 0 }] } });
  expect(withOffering(item, undefined)).toEqual({ id: '1', action: 'add', quantity: 1 });
});

test('options are replaced, and removed when blank, without touching the others', () => {
  const [, address] = optionsOf(basic, fibre);
  const item = choose({ product: { name: 'x', productCharacteristic: [{ name: 'other', value: 1 }] } }, address, 'a');
  expect(choiceOf(choose(item, address, 'b'), 'address')).toBe('b');
  expect(choose(item, address, '')).toEqual({ product: { name: 'x', productCharacteristic: [{ name: 'other', value: 1 }] } });
});

test('says what is missing or not allowed, and leaves stored items alone', () => {
  const item = withOffering(newItem([]), basic, fibre);
  expect(validateItems([item], find)).toEqual({ '0.option.address': 'Required' });
  expect(validateItems([item], find, [item])).toEqual({});
  expect(validateItems([choose(choose(item, { name: 'address' }, 'a'), { name: 'extenders' }, 4)], find)).toEqual({ '0.option.extenders': 'Enter a number from 0 to 3' });
  expect(validateItems([newItem([]), { id: '2', action: 'delete', quantity: 0 }], find)).toEqual({ '0.offering': 'Required', '1.product': 'Required', '1.quantity': 'Enter 1 or more' });
});

test('a change starts from the values that the product has, and ending it needs only the product', () => {
  const product = { id: 'p1', name: 'My fibre', href: '/p1', productOffering: { id: 'o1', name: 'Fibre', href: 'x' }, productCharacteristic: [{ name: 'speed', value: 100 }] };
  const item = withAction(withOffering(newItem([]), basic, fibre), 'modify');
  expect(item).toEqual({ id: '1', action: 'modify', quantity: 1 });
  const changed = withProduct(item, product);
  expect(changed).toMatchObject({ product: { id: 'p1', productCharacteristic: [{ name: 'speed', value: 100 }] }, productOffering: { id: 'o1', name: 'Fibre' } });
  expect(withAction(changed, 'delete', [product]).product).toEqual({ id: 'p1', name: 'My fibre', href: '/p1' });
});

test('each part of a bundle gets an item, and removing one also removes the reference to it', () => {
  const items = withParts([withOffering({ ...newItem([]), id: '4' }, bundle)], 0, find);
  expect(items.map(({ id, quantity, productOffering }) => [id, quantity, productOffering.id])).toEqual([['4', 1, 'o3'], ['5', 1, 'o1'], ['6', 2, 'gone']]);
  expect(items[0].productOrderItemRelationship).toEqual([{ id: '5', relationshipType: 'bundles' }, { id: '6', relationshipType: 'bundles' }]);
  expect(choiceOf(items[1], 'speed')).toBe(100);
  expect(missingParts(items, items[0], bundle)).toEqual([]);
  const left = withoutItem(items, 1);
  expect(left[0].productOrderItemRelationship).toEqual([{ id: '6', relationshipType: 'bundles' }]);
  expect(missingParts(left, left[0], bundle).map(({ id }) => id)).toEqual(['o1']);
});
