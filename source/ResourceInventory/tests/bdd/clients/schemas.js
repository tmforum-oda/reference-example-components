'use strict';

// Response validation against each version's own API specification (spec 10.1):
// the v4 client checks every response against the v4 Swagger the v4 service
// publishes, the v5 client against the official v5 OAS. So a v4 client fails if the
// translator ever returns v5-shaped data, and the reverse.
//
// Two adjustments, both documented in the compatibility matrix and upstream drafts:
// - v5: the "ref or value" oneOf schemas are made exclusive by @type (their
//   discriminator), otherwise a PartyRef also matches PartyRoleRef and every
//   relatedParty fails "must match exactly one schema in oneOf".
// - v4: format "uri" accepts URI references. The generated v4 services return a
//   relative @schemaLocation ("/docs/#/") and relative hrefs.

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const Ajv = require('ajv');
const addFormats = require('ajv-formats');

const { SUITE, ENV, VERSIONS } = require('../support/config');

// The spec files (bdd.config.json specFiles, relative to this suite), or
// <ENV>_V4_SPEC / <ENV>_V5_SPEC
const SPEC_FILES = {};
for (const v of VERSIONS) {
  SPEC_FILES[v] = process.env[`${ENV}_${v.toUpperCase()}_SPEC`] || path.join(__dirname, '..', SUITE.specFiles[v]);
}

// Resource schema per version
const SCHEMA_NAMES = {};
for (const v of VERSIONS) {
  SCHEMA_NAMES[v] = {};
  for (const r of Object.keys(SUITE.resources)) SCHEMA_NAMES[v][r] = SUITE.resources[r][v] && SUITE.resources[r][v].schema;
}

function discriminateOneOf(schemas) {
  for (const name of Object.keys(schemas)) {
    const schema = schemas[name];
    if (!Array.isArray(schema.oneOf) || !schema.discriminator || !schema.discriminator.mapping) continue;
    const prop = schema.discriminator.propertyName;
    const mapping = schema.discriminator.mapping;
    const all = Object.keys(mapping);
    const branches = schema.oneOf.map(branch => {
      const values = all.filter(k => mapping[k] === branch.$ref);
      return values.length ? { allOf: [branch, { required: [prop], properties: { [prop]: { enum: values } } }] } : branch;
    });
    branches.push({ allOf: [{ required: [prop], properties: { [prop]: { not: { enum: all } } } }, { anyOf: schema.oneOf }] });
    schema.oneOf = branches;
    delete schema.discriminator;
  }
  return schemas;
}

function createAjv(version) {
  const ajv = new Ajv({ strict: false, allErrors: true, validateSchema: false });
  addFormats(ajv);
  ajv.addFormat('base64', /^[A-Za-z0-9+/]*={0,2}$/);
  if (version === 'v4') ajv.addFormat('uri', ajv.formats['uri-reference']);
  return ajv;
}

const cache = {};

function loadValidators(version) {
  if (cache[version]) return cache[version];
  const text = fs.readFileSync(SPEC_FILES[version], 'utf8');
  const doc = /\.json$/i.test(SPEC_FILES[version]) ? JSON.parse(text) : yaml.load(text);
  const ajv = createAjv(version);
  // Swagger 2 (definitions) or OpenAPI 3 (components.schemas): v4 specs come in both
  const id = `${SUITE.api.toLowerCase()}${version}`;
  const swagger2 = !!doc.definitions && !(doc.components && doc.components.schemas);
  if (swagger2) {
    ajv.addSchema({ $id: id, definitions: doc.definitions });
  } else {
    const schemas = doc.components.schemas;
    ajv.addSchema({ $id: id, components: { schemas: version === 'v4' ? schemas : discriminateOneOf(schemas) } });
  }
  const ref = name => (swagger2 ? `${id}#/definitions/${name}` : `${id}#/components/schemas/${name}`);
  const compiled = {};
  const get = name => {
    if (!compiled[name]) compiled[name] = ajv.getSchema(ref(name)) || ajv.compile({ $ref: ref(name) });
    return compiled[name];
  };
  cache[version] = { get, ajv, file: SPEC_FILES[version] };
  return cache[version];
}

function describe(errors) {
  return (errors || []).slice(0, 10).map(e => `${e.instancePath || '(root)'} ${e.message}${e.params && e.params.allowedValues ? ' ' + JSON.stringify(e.params.allowedValues) : ''}`);
}

// Returns a list of problems (empty when the body is valid)
function validate(version, schemaName, body) {
  const v = loadValidators(version).get(schemaName);
  if (Array.isArray(body)) {
    return body.reduce((all, item, i) => all.concat(v(item) ? [] : describe(v.errors).map(e => `[${i}]${e}`)), []);
  }
  return v(body) ? [] : describe(v.errors);
}

function validateResource(version, resource, body) {
  return validate(version, SCHEMA_NAMES[version][resource], body);
}

module.exports = { validate, validateResource, SCHEMA_NAMES, SPEC_FILES, discriminateOneOf };
