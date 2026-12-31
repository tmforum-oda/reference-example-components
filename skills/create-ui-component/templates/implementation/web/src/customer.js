// The customer that a product order is for. TM Forum APIs record it as a related party with the role "Customer".
// The owner of an order is another related party. Whoever places the order cannot choose it, so no form shows it.
import { RESOURCES } from './resources.js';

const isCustomer = (party) => party?.role?.toLowerCase() === 'customer';

/** What a customer can be, as the referred type of the related party. */
export const KINDS = { Individual: 'A person', Organization: 'An organization' };

/** Whether resources of this type are for a customer that the person who creates one has to name. */
export const isForCustomer = (type) => RESOURCES[type].definition === 'ProductOrder';

export const customerOf = (item) => (Array.isArray(item?.relatedParty) ? item.relatedParty.find(isCustomer) : undefined);

/** The item with another customer, or without one if "customer" is undefined. The other related parties stay. */
export function withCustomer(item, customer) {
  const parties = item.relatedParty || [];
  const at = parties.findIndex(isCustomer);
  const next = customer && { '@referredType': 'Individual', ...customer, role: 'Customer' };
  const others = parties.filter((_, i) => i !== at);
  return { ...item, relatedParty: next ? [...others.slice(0, Math.max(at, 0)), next, ...others.slice(Math.max(at, 0))] : others };
}

/** The customers of some items, each once, by name. */
export function customersOf(items) {
  const found = new Map();
  for (const item of items) {
    const customer = customerOf(item);
    if (customer?.id && customer.name && !found.has(customer.id)) found.set(customer.id, customer);
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Messages as { "customer.name": ... }. An order that was stored without a customer can stay that way. */
export function validateCustomer(item, original) {
  const customer = customerOf(item);
  if (!customer?.name && !customer?.id && original && !customerOf(original)) return {};
  return Object.fromEntries(['name', 'id'].filter((name) => !customer?.[name]?.trim()).map((name) => [`customer.${name}`, 'Required']));
}
