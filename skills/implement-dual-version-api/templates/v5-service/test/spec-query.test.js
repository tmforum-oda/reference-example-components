'use strict';

// utils/spec.js and utils/query.js on their own, for what the TMF639 v5 CTK showed (T19).

const test = require('node:test');
const assert = require('node:assert');
const Ajv = require('ajv');
const { withDiscriminatedOneOf } = require('../utils/spec');
const { buildQuery, projectDoc } = require('../utils/query');

test('a discriminator mapping to a schema outside the oneOf gets a branch of its own', () => {
  // TMF639 ResourceRefOrValue_FVO: oneOf [Resource_FVO, ResourceRef], and the mapping
  // sends LogicalResource to LogicalResource_FVO (an allOf of Resource_FVO)
  const spec = { components: { schemas: {
    Resource_FVO: { type: 'object', properties: { '@type': { type: 'string' }, name: { type: 'string' } } },
    LogicalResource_FVO: { allOf: [{ $ref: '#/components/schemas/Resource_FVO' }, { type: 'object', properties: { value: { type: 'string' } } }] },
    ResourceRef: { type: 'object', required: ['id'], properties: { '@type': { type: 'string' }, id: { type: 'string' } } },
    RefOrValue: { oneOf: [{ $ref: '#/components/schemas/Resource_FVO' }, { $ref: '#/components/schemas/ResourceRef' }],
                  discriminator: { propertyName: '@type', mapping: {
                    Resource: '#/components/schemas/Resource_FVO', ResourceRef: '#/components/schemas/ResourceRef',
                    LogicalResource: '#/components/schemas/LogicalResource_FVO' } } } } } };
  const s = withDiscriminatedOneOf(spec);
  const ajv = new Ajv({ strict: false });
  ajv.addSchema(s, 'spec');
  const valid = ajv.compile({ $ref: 'spec#/components/schemas/RefOrValue' });
  assert.ok(valid({ '@type': 'LogicalResource', name: 'n', value: '07' }), JSON.stringify(valid.errors));
  assert.ok(valid({ '@type': 'Resource', name: 'n' }), JSON.stringify(valid.errors));
  assert.ok(valid({ '@type': 'ResourceRef', id: 'r1' }), JSON.stringify(valid.errors));
  assert.ok(!valid({ '@type': 'ResourceRef' }), 'a ResourceRef still needs its id');
});

test('fields=none keeps only id, href and @type', () => {
  const q = buildQuery('fields=none');
  assert.deepStrictEqual(q.options.fields, []);
  assert.deepStrictEqual(projectDoc({ id: '1', href: '/r/1', '@type': 'Resource', name: 'n' }, q.options.fields, q.options.exclude),
                         { id: '1', href: '/r/1', '@type': 'Resource' });
});

test('fields=!a leaves a out, and a kept list wins over exclusions', () => {
  const doc = () => ({ id: '1', href: '/r/1', '@type': 'Resource', name: 'n', validFor: {}, category: 'c' });
  let q = buildQuery('fields=!validFor');
  assert.deepStrictEqual(Object.keys(projectDoc(doc(), q.options.fields, q.options.exclude)), ['id', 'href', '@type', 'name', 'category']);
  q = buildQuery('fields=name,category,!validFor');
  assert.deepStrictEqual(Object.keys(projectDoc(doc(), q.options.fields, q.options.exclude)).sort(), ['@type', 'category', 'href', 'id', 'name']);
  q = buildQuery('fields=!id');
  assert.ok('id' in projectDoc(doc(), q.options.fields, q.options.exclude), 'id is always kept');
});
