import { expect, test, vi } from 'vitest';
import { customerOf, customersOf, validateCustomer, withCustomer } from '../web/src/customer.js';

vi.mock('../ui.config.json', async () => ({ default: (await import('./fixture.js')).CONFIG }));

const owner = { id: 'vodafone', role: 'Owner', '@referredType': 'Organization' };
const jane = { id: 'C1', name: 'Jane', role: 'Customer', '@referredType': 'Individual' };

test('sets, changes and removes the customer, and leaves the other parties alone', () => {
  expect(withCustomer({}, { name: 'Jane' }).relatedParty).toEqual([{ name: 'Jane', role: 'Customer', '@referredType': 'Individual' }]);
  const order = { description: 'x', relatedParty: [jane, owner] };
  const changed = withCustomer(order, { ...jane, name: 'Bakery', '@referredType': 'Organization' });
  expect(changed).toEqual({ description: 'x', relatedParty: [{ ...jane, name: 'Bakery', '@referredType': 'Organization' }, owner] });
  expect(withCustomer({ relatedParty: [owner, jane] }, jane).relatedParty).toEqual([owner, jane]);
  expect(withCustomer(order, undefined).relatedParty).toEqual([owner]);
  expect(customerOf({ relatedParty: [owner] })).toBeUndefined();
});

test('lists each customer once, by name', () => {
  const adam = { ...jane, id: 'C2', name: 'Adam' };
  expect(customersOf([{ relatedParty: [jane, owner] }, { relatedParty: [adam] }, { relatedParty: [jane] }, {}])).toEqual([adam, jane]);
});

test('needs a name and a number, except for an order that never had a customer', () => {
  expect(validateCustomer({})).toEqual({ 'customer.name': 'Required', 'customer.id': 'Required' });
  expect(validateCustomer({ relatedParty: [{ ...jane, id: ' ' }] })).toEqual({ 'customer.id': 'Required' });
  expect(validateCustomer({ relatedParty: [jane] })).toEqual({});
  expect(validateCustomer({ relatedParty: [owner] }, { relatedParty: [owner] })).toEqual({});
  expect(validateCustomer({ relatedParty: [owner] }, { relatedParty: [jane, owner] })).toHaveProperty(['customer.name']);
});
