// The items of a product order. What a customer can choose comes from the product catalog: an offering has a
// specification, which lists the characteristics of the product, and the offering can fix or limit their values.
import { interpret } from './characteristics.js';

const VALUES = 'characteristicValueSpecification';
const valuesOf = (characteristic) => characteristic[VALUES] || characteristic.productSpecCharacteristicValue || [];
const isSet = (value) => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && !value.length);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const number = (value) => (isSet(value) ? Number(value) : undefined);

/**
 * What can be chosen for a product of an offering, one entry for each characteristic of its specification:
 *   fixed     there is only one possible value, "initial", so there is nothing to choose
 *   required  the customer has to choose
 *   mode, type, options, many, unit    as in characteristics.js
 */
export function optionsOf(offering, specification) {
  return (specification?.productSpecCharacteristic || []).filter(({ name }) => name).map((characteristic) => {
    const use = (offering?.prodSpecCharValueUse || []).find((each) => each.name === characteristic.name && valuesOf(each).length
      && (!each.productSpecification?.id || each.productSpecification.id === specification.id));
    const { type, mode, options, ranges, defaults, fixed, many, unit } = interpret({
      ...characteristic, [VALUES]: valuesOf(use || characteristic), extensible: use ? undefined : characteristic.extensible,
    }, VALUES);
    const needed = characteristic.minCardinality >= 1;
    const only = fixed && (needed || Boolean(use));
    return {
      name: characteristic.name, description: characteristic.description, valueType: characteristic.valueType, regex: characteristic.regex,
      type, mode, options, many, unit, from: number(ranges[0]?.valueFrom), to: number(ranges[0]?.valueTo),
      fixed: only, required: needed && characteristic.configurable !== false,
      initial: only ? options[0].value : many ? defaults.map(({ value }) => value) : defaults[0]?.value,
    };
  });
}

export const choiceOf = (item, name) => item.product?.productCharacteristic?.find((each) => each.name === name)?.value;

/** Stores the value of one option. A blank value removes it. */
export function choose(item, { name, valueType }, value) {
  const list = item.product?.productCharacteristic || [];
  const old = list.find((each) => each.name === name);
  const entry = { ...old, name, ...(valueType && { valueType }), value };
  const next = !isSet(value) ? list.filter((each) => each !== old) : old ? list.map((each) => (each === old ? entry : each)) : [...list, entry];
  return { ...item, product: { ...item.product, productCharacteristic: next } };
}

export function newItem(items) {
  const numbers = items.map(({ id }) => Number(id)).filter(Number.isInteger);
  return { id: String(Math.max(0, ...numbers) + 1), action: 'add', quantity: 1 };
}

const reference = ({ id, name }) => ({ id, ...(name && { name }) });

/** An item that adds a product of this offering, with the values that are fixed or the default. */
export function withOffering(item, offering, specification) {
  const { itemTerm, product, productOffering, ...rest } = item;
  if (!offering) return rest;
  const terms = offering.productOfferingTerm || [];
  const start = { ...rest, productOffering: reference(offering),
    ...(terms.length === 1 && { itemTerm: terms.map(({ name, description, duration }) => ({ ...(name && { name }), ...(description && { description }), ...(duration && { duration }) })) }) };
  return optionsOf(offering, specification).reduce((all, option) => (isSet(option.initial) ? choose(all, option, option.initial) : all), start);
}

/** An item that changes or ends a product that the customer has. A change starts from the values that it has now. */
export function withProduct(item, product) {
  const { itemTerm, product: _, productOffering, ...rest } = item;
  if (!product) return rest;
  return { ...rest,
    product: { ...reference(product), ...(product.href && { href: product.href }), ...(item.action === 'modify' && { productCharacteristic: product.productCharacteristic || [] }) },
    ...(product.productOffering?.id && { productOffering: reference(product.productOffering) }) };
}

/** Another action. What was chosen for a new product means nothing for an existing one, and the other way round. */
export function withAction(item, action, products = []) {
  const next = { ...item, action };
  if ((action === 'add') !== (item.action === 'add')) {
    const { itemTerm, product, productOffering, ...rest } = next;
    return rest;
  }
  return action === 'add' ? next : withProduct(next, products.find(({ id }) => id === item.product?.id) || item.product);
}

const BUNDLES = 'bundles';

/** The offerings of a bundle that have no item yet. Each part has options of its own. */
export function missingParts(items, item, offering) {
  const linked = (item.productOrderItemRelationship || []).filter(({ relationshipType }) => relationshipType === BUNDLES)
    .map(({ id }) => items.find((each) => each.id === id)?.productOffering?.id);
  return (offering?.bundledProductOffering || []).filter(({ id }) => id && !linked.includes(id));
}

/** Adds an item for each missing part of a bundle, and refers to them in its item. "find" gives an offering and its specification. */
export function withParts(items, index, find) {
  let all = items;
  const added = [];
  for (const part of missingParts(items, items[index], find(items[index].productOffering?.id).offering)) {
    const { offering, specification } = find(part.id);
    const start = { ...newItem(all), quantity: part.bundledProductOfferingOption?.numberRelOfferDefault || 1 };
    const next = offering ? withOffering(start, offering, specification) : { ...start, productOffering: reference(part) };
    all = [...all, next];
    added.push({ id: next.id, relationshipType: BUNDLES });
  }
  return all.map((item, i) => (i === index ? { ...item, productOrderItemRelationship: [...(item.productOrderItemRelationship || []), ...added] } : item));
}

/** Without an item, and without what refers to it. */
export function withoutItem(items, index) {
  const { id } = items[index];
  return items.filter((_, i) => i !== index).map((item) => {
    const { productOrderItemRelationship: links, ...rest } = item;
    if (!links?.some((link) => link.id === id)) return item;
    const left = links.filter((link) => link.id !== id);
    return left.length ? { ...rest, productOrderItemRelationship: left } : rest;
  });
}

function problemWith(option, value) {
  if (!isSet(value)) return option.required ? 'Required' : undefined;
  const numeric = option.type === 'integer' || option.type === 'number';
  if (numeric && !option.many && typeof value !== 'number') return 'Enter a number';
  if (option.type === 'integer' && !option.many && !Number.isInteger(value)) return 'Enter a whole number';
  if (option.mode === 'range' && (value < option.from || value > option.to)) return `Enter a number ${rangeOf(option)}`;
  if (option.regex && typeof value === 'string') {
    try { if (!new RegExp(option.regex).test(value)) return 'This does not have the form that the catalog asks for'; } catch { /* The catalog has a pattern that is not valid */ }
  }
  return undefined;
}

export function rangeOf({ from, to }) {
  if (from === undefined) return to === undefined ? '' : `up to ${to}`;
  return to === undefined ? `of at least ${from}` : `from ${from} to ${to}`;
}

/** Messages as { "0.offering": ..., "0.option.simType": ... }. Items that are as they were stored are left alone. */
export function validateItems(items, find, original = []) {
  const errors = {};
  items.forEach((item, i) => {
    if (original.some((old) => same(old, item))) return;
    if (item.action === 'add' && !item.productOffering?.id) errors[`${i}.offering`] = 'Required';
    if (item.action && item.action !== 'add' && !item.product?.id) errors[`${i}.product`] = 'Required';
    if (item.quantity !== undefined && !(item.quantity >= 1)) errors[`${i}.quantity`] = 'Enter 1 or more';
    if (!['add', 'modify'].includes(item.action)) return;
    const { offering, specification } = find(item.productOffering?.id);
    for (const option of optionsOf(offering, specification)) {
      const message = !option.fixed && problemWith(option, choiceOf(item, option.name));
      if (message) errors[`${i}.option.${option.name}`] = message;
    }
  });
  return errors;
}
