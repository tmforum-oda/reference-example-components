import { describe as group, expect, test } from 'vitest';
import { buildPatch, describe, fieldsOf, fixedFields, formatAny, parseAny, prune, validate } from '../web/src/schema.js';

const spec = {
  definitions: {
    TimePeriod: { properties: { endDateTime: { type: 'string', format: 'date-time' }, startDateTime: { type: 'string', format: 'date-time' } } },
    ServiceCategoryRef: { required: ['id'], properties: { id: { type: 'string' }, name: { type: 'string' } } },
    RelatedParty: { required: ['@referredType', 'id'], properties: { id: { type: 'string' }, '@type': { type: 'string' }, '@referredType': { type: 'string' } } },
    Any: {},
  },
};
const schema = {
  required: ['name'],
  properties: {
    id: { type: 'string' }, lastUpdate: { type: 'string', format: 'date-time' }, '@type': { type: 'string' },
    description: { type: 'string' }, name: { type: 'string' }, isBundle: { type: 'boolean' },
    url: { type: 'string', format: 'uri' }, value: { $ref: '#/definitions/Any' },
    category: { type: 'array', items: { $ref: '#/definitions/ServiceCategoryRef' } },
    relatedParty: { type: 'array', items: { $ref: '#/definitions/RelatedParty' } },
    validFor: { $ref: '#/definitions/TimePeriod' },
  },
};

group('fields', () => {
  test('leave out what the server sets and extension fields', () => {
    expect(fieldsOf(spec, schema).map((f) => f.name)).toEqual(['name', 'url', 'description', 'isBundle', 'value', 'category', 'relatedParty', 'validFor']);
  });
  test('keep required "@" fields and ids inside nested objects', () => {
    expect(fieldsOf(spec, spec.definitions.RelatedParty, { nested: true }).map((f) => f.name)).toEqual(['id', '@referredType']);
  });
  test('recognise references to listed resources', () => {
    expect(describe(spec, 'category', schema.properties.category)).toMatchObject({ kind: 'list', item: { kind: 'ref', target: 'serviceCategory' } });
  });
  test('report what an update cannot change', () => {
    expect(fixedFields(spec, schema, { properties: { name: {}, description: {} } })).toContain('validFor');
  });
});

group('validate', () => {
  test('finds missing required values at every level', () => {
    expect(validate(spec, schema, { relatedParty: [{ id: '1' }] })).toEqual({ name: 'Required', 'relatedParty.0.@referredType': 'Required' });
  });
  test('ignores entries that were added and left blank', () => {
    expect(validate(spec, schema, { name: 'a', relatedParty: [{}] })).toEqual({});
  });
  test('checks URLs', () => {
    expect(validate(spec, schema, { name: 'a', url: 'nope' })).toHaveProperty('url');
  });
});

group('buildPatch', () => {
  const original = { id: '1', name: 'a', description: 'd', isBundle: false, category: [{ id: 'c' }], validFor: { startDateTime: 'x' } };
  test('sends only what changed', () => {
    expect(buildPatch(spec, schema, original, { ...original, name: 'b' })).toEqual({ patch: { name: 'b' }, errors: {} });
  });
  test('ignores key order', () => {
    expect(buildPatch(spec, schema, { category: [{ id: 'c', name: 'n' }] }, { category: [{ name: 'n', id: 'c' }] }).patch).toEqual({});
  });
  test('clears text, lists and objects with their empty value, because the API refuses null', () => {
    expect(buildPatch(spec, schema, original, { id: '1', name: 'a', isBundle: false }).patch).toEqual({ description: '', category: [], validFor: {} });
  });
  test('says so when a value cannot be cleared', () => {
    expect(buildPatch(spec, schema, original, { ...original, isBundle: undefined }).errors).toHaveProperty('isBundle');
  });
});

test('prune keeps false and zero', () => {
  expect(prune({ a: false, b: 0, c: '', d: [{}], e: { f: undefined } })).toEqual({ a: false, b: 0 });
});

test.each([['900', 900], ['Gold', 'Gold'], ['true', true], ['"42"', '42'], ['{"a":1}', { a: 1 }], [' ', undefined]])(
  'any value: %s', (text, value) => {
    expect(parseAny(text)).toEqual(value);
    expect(parseAny(formatAny(value))).toEqual(value);
  });
