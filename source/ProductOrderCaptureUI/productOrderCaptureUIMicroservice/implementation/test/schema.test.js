import { describe as group, expect, test, vi } from 'vitest';
import { addTypes, bodySchema, buildPatch, describe, fieldsOf, fixedFields, formatAny, parseAny, prune, readDescription, validate, withRequired, withUpdateTime } from '../web/src/schema.js';

vi.mock('../ui.config.json', async () => ({ default: (await import('./fixture.js')).CONFIG }));

const spec = {
  api: 'catalog',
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
    expect(fieldsOf(spec, schema).map((f) => f.name)).toEqual(['name', 'url', 'description', 'isBundle', 'relatedParty', 'value', 'category', 'validFor']);
  });
  test('keep required "@" fields and ids inside nested objects', () => {
    expect(fieldsOf(spec, spec.definitions.RelatedParty, { nested: true }).map((f) => f.name)).toEqual(['id', '@referredType']);
  });
  test('recognise references to listed resources', () => {
    expect(describe(spec, 'category', schema.properties.category)).toMatchObject({ kind: 'list', item: { kind: 'ref', target: 'serviceCategory' } });
  });
  test('offer the type of what a nested reference is to, although the API does not require it', () => {
    const party = { properties: { id: {}, '@type': {}, '@referredType': { type: 'string' }, '@schemaLocation': {} } };
    expect(fieldsOf(spec, party, { nested: true }).map((f) => f.name)).toEqual(['id', '@referredType']);
    expect(fieldsOf(spec, party)).toEqual([]);
  });
  test('report what an update cannot change', () => {
    expect(fixedFields(spec, schema, { properties: { name: {}, description: {} } })).toContain('validFor');
  });
});

test('an API that requires the time of an update gets it, without a field', () => {
  const strict = { properties: { name: {}, lastUpdate: { type: 'string', format: 'date-time' } }, required: ['name', 'lastUpdate'] };
  expect(fieldsOf(spec, strict).map((f) => f.name)).toEqual(['name']);
  expect(withUpdateTime(strict, { name: 'a' })).toEqual({ name: 'a', lastUpdate: expect.stringMatching(/^\d{4}-.*Z$/) });
  expect(withUpdateTime(schema, { name: 'a' })).toEqual({ name: 'a' });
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

test('an edit also sends the unchanged fields that every PATCH has to hold', () => {
  const update = { required: ['item', 'note', '@type'], properties: { item: {}, note: {} } };
  const original = { '@type': 'Order', item: [{ id: '1', name: '' }], description: 'a' };
  expect(withRequired(update, original, { description: 'b' })).toEqual({ item: [{ id: '1' }], description: 'b' });
  expect(withRequired(update, original, { item: [{ id: '2' }] })).toEqual({ item: [{ id: '2' }] });
  expect(withRequired({ properties: {} }, original, { description: 'b' })).toEqual({ description: 'b' });
});

test('required fields come after the well-known ones, and before the rest', () => {
  const text = { type: 'string' };
  expect(fieldsOf(spec, { required: ['item'], properties: { category: text, item: text, description: text } }).map((f) => f.name)).toEqual(['description', 'item', 'category']);
});

test('prune keeps false and zero', () => {
  expect(prune({ a: false, b: 0, c: '', d: [{}], e: { f: undefined } })).toEqual({ a: false, b: 0 });
});

test.each([['900', 900], ['Gold', 'Gold'], ['true', true], ['"42"', '42'], ['{"a":1}', { a: 1 }], [' ', undefined]])(
  'any value: %s', (text, value) => {
    expect(parseAny(text)).toEqual(value);
    expect(parseAny(formatAny(value))).toEqual(value);
  });

group('descriptions', () => {
  const ref = (name) => ({ $ref: `#/definitions/${name}` });
  test('a v4 description gives the bodies of its requests', () => {
    const read = readDescription({
      paths: { '/service': { post: { parameters: [{ in: 'body', schema: ref('Service_Create') }] } }, '/service/{id}': { patch: { parameters: [{ in: 'body', schema: ref('Service_Update') }] } } },
      definitions: { Service_Create: { required: ['state'], properties: { state: {} } }, Service_Update: { properties: { name: {} } } },
    }, 'inventory');
    expect(bodySchema(read, 'service', 'POST')).toEqual({ required: ['state'], properties: { state: {} } });
    expect(Object.keys(bodySchema(read, 'service', 'PATCH').properties)).toEqual(['name']);
    expect(bodySchema(read, 'other', 'POST')).toBeUndefined();
  });

  // What v5 has and v4 does not: shared request bodies, definitions that extend others, and required types.
  const v5 = readDescription({
    paths: { '/service': { post: { requestBody: { $ref: '#/components/requestBodies/Service_FVO' } } } },
    components: {
      requestBodies: { Service_FVO: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Service_FVO' } } } } },
      schemas: {
        Extensible: { required: ['@type'], properties: { '@type': { type: 'string' } } },
        Service_FVO: { allOf: [{ $ref: '#/components/schemas/Extensible' }, { required: ['name'], properties: {
          name: { type: 'string' }, serviceSpecification: { $ref: '#/components/schemas/ServiceSpecificationRefOrValue_FVO' },
          characteristic: { type: 'array', items: { $ref: '#/components/schemas/Characteristic_FVO' } },
        } }] },
        ServiceSpecificationRef_FVO: { allOf: [{ $ref: '#/components/schemas/Extensible' }, { properties: { id: { type: 'string' } } }] },
        ServiceSpecificationRefOrValue_FVO: { oneOf: [{ $ref: '#/components/schemas/Service_FVO' }, { $ref: '#/components/schemas/ServiceSpecificationRef_FVO' }] },
        Characteristic_FVO: { allOf: [{ $ref: '#/components/schemas/Extensible' }, { properties: { value: {} } }],
          discriminator: { propertyName: '@type', mapping: { StringCharacteristic: 'a', IntegerCharacteristic: 'b', Characteristic: 'c' } } },
      },
    },
  }, 'inventory');
  test('a v5 description gives the same, and references lead to another component', () => {
    const body = bodySchema(v5, 'service', 'POST');
    expect(fieldsOf(v5, body).map(({ name, kind, target }) => [name, kind, target])).toEqual([
      ['name', 'text', undefined], ['serviceSpecification', 'ref', 'serviceSpecification'], ['characteristic', 'list', undefined]]);
    expect(validate(v5, body, {})).toEqual({ name: 'Required' });
  });
  test('a request gets the types that v5 requires, by the kind of value', () => {
    const body = { name: 'a', serviceSpecification: { id: 's' }, characteristic: [{ value: 'x' }, { value: 5 }] };
    expect(addTypes(v5, v5.bodies['post /service'], body)).toEqual({
      '@type': 'Service', name: 'a', serviceSpecification: { '@type': 'ServiceSpecificationRef', id: 's' },
      characteristic: [{ '@type': 'StringCharacteristic', value: 'x' }, { '@type': 'IntegerCharacteristic', value: 5 }],
    });
  });
  test('a type that was stored is kept, unless the value was changed to one that it cannot hold', () => {
    const typesOf = (...characteristic) => addTypes(v5, v5.bodies['post /service'], { characteristic }).characteristic.map((each) => each['@type']);
    expect(typesOf({ '@type': 'IntegerCharacteristic', value: 6 }, { '@type': 'NumberCharacteristic', value: 6 }, { '@type': 'Special', value: 6 }))
      .toEqual(['IntegerCharacteristic', 'NumberCharacteristic', 'Special']);
    expect(typesOf({ '@type': 'IntegerCharacteristic', value: 'six' }, { '@type': 'StringCharacteristic', value: 6 })).toEqual(['StringCharacteristic', 'IntegerCharacteristic']);
  });
});
