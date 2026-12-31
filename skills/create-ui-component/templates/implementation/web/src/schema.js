// Turns the component's Swagger definitions into form fields, and form values into requests.
// It reads Swagger 2 (TM Forum v4) and OpenAPI 3 (v5).
import { isCharacteristic, validateCharacteristics, valuesKeyOf } from './characteristics.js';
import { plainName, refTarget } from './resources.js';

const nameOf = (ref) => ref.split('/').pop();

/** What the interface needs from an API's description, which "api" is the key of. */
export function readDescription(document, api) {
  const bodies = {};
  for (const [path, operations] of Object.entries(document.paths || {})) {
    for (const [method, operation] of Object.entries(operations)) {
      const schema = bodyOf(document, operation);
      if (schema) bodies[`${method} ${path.replace(/\/\{[^/]*\}$/, '/{id}')}`] = schema;
    }
  }
  return { api, definitions: document.definitions || document.components?.schemas || {}, bodies };
}

function bodyOf(document, operation) {
  const parameter = operation?.parameters?.find((each) => each.in === 'body');
  if (parameter) return parameter.schema;
  let body = operation?.requestBody;
  if (body?.$ref) body = document.components.requestBodies[nameOf(body.$ref)];
  return body?.content?.['application/json']?.schema;
}

/** The definition of the body that creates or changes the resource at a path, or undefined. */
export function bodySchema(spec, path, method) {
  const schema = spec.bodies[method === 'PATCH' ? `patch /${path}/{id}` : `post /${path}`];
  return schema && resolve(spec, schema).schema;
}

export function resolve(spec, schema) {
  if (!schema?.$ref) return flatten(spec, schema || {});
  const name = nameOf(schema.$ref);
  return { name, ...flatten(spec, spec.definitions[name] || {}) };
}

/** Joins the parts of a definition that extends others. Of several alternatives, a reference comes first. */
function flatten(spec, schema) {
  const options = schema.oneOf || schema.anyOf;
  if (options?.length) {
    const reference = options.find((option) => /Ref(_\w+)?$/.test(option.$ref || ''));
    return resolve(spec, reference || options[0]);
  }
  if (!schema.allOf) return { schema };
  const { allOf, ...own } = schema;
  const parts = [...allOf.map((part) => resolve(spec, part).schema), own];
  return { schema: {
    ...Object.assign({}, ...parts),
    properties: Object.assign({}, ...parts.map((part) => part.properties)),
    required: [...new Set(parts.flatMap((part) => part.required || []))],
  } };
}

/**
 * Adds the "@type" that TM Forum v5 APIs require on every object, where it is missing. The type of a value
 * follows from the value, such as StringCharacteristic.
 */
export function addTypes(spec, property, value) {
  const { schema, name } = resolve(spec, property);
  if (Array.isArray(value)) return value.map((entry) => addTypes(spec, schema.items || {}, entry));
  if (!value || typeof value !== 'object' || !schema.properties) return value;
  const typed = Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, addTypes(spec, schema.properties[key] || {}, entry)]));
  if (!schema.required?.includes('@type')) return typed;
  const base = plainName(name);
  if (typed['@type'] && !contradicts(typed['@type'], base, value)) return typed;
  return { ...typed, '@type': typeFor(Object.keys(schema.discriminator?.mapping || {}), base, value) };
}

const HOLDS = { Integer: Number.isInteger, Number: (value) => typeof value === 'number', String: (value) => typeof value === 'string', Boolean: (value) => typeof value === 'boolean' };
/** Whether a value was changed to one that its stored type, such as IntegerCharacteristic, cannot hold. */
function contradicts(type, base, { value }) {
  const kind = Object.keys(HOLDS).find((each) => type === each + base);
  return Boolean(kind) && value !== undefined && !HOLDS[kind](value);
}

function typeFor(choices, base, { value }) {
  if (choices.length < 2) return choices[0] || base;
  const kind = Number.isInteger(value) ? 'Integer' : { string: 'String', number: 'Number', boolean: 'Boolean', object: 'Object' }[typeof value];
  return choices.find((choice) => kind && choice === kind + base) || (choices.includes(base) || !choices.length ? base : choices[0]);
}

/** How a property is edited: text, longtext, url, date, choice, boolean, number, ref, object, list or any. */
export function describe(spec, name, property) {
  const { schema, name: definitionName } = resolve(spec, property);
  if (schema.type === 'array') return { kind: 'list', item: describe(spec, name, schema.items || {}) };
  const target = refTarget(definitionName, spec.api);
  if (target) return { kind: 'ref', target, schema };
  if (schema.properties) return { kind: 'object', schema, definitionName };
  if (schema.enum) return { kind: 'choice', options: schema.enum };
  if (schema.type === 'boolean') return { kind: 'boolean' };
  if (schema.type === 'integer' || schema.type === 'number') return { kind: 'number', integer: schema.type === 'integer' };
  if (schema.type === 'string') {
    if (schema.format === 'date-time') return { kind: 'date' };
    if (schema.format === 'uri' && !name.startsWith('@')) return { kind: 'url' };
    return { kind: name === 'description' ? 'longtext' : 'text' };
  }
  return { kind: 'any' };
}

const SERVER_FIELDS = ['id', 'href', 'lastUpdate'];
const ORDER = ['name', 'url', 'description', 'status', 'state', 'lifecycleStatus', 'version', 'startDateTime', 'endDateTime', 'isBundle', 'specCharacteristic'];

/**
 * The fields of a definition, in display order. "@" fields are for schema extension, so they
 * are left out unless the API requires them, and "@type" is always added by addTypes. "@referredType" stays, because it can be all that
 * says what a reference is to, such as whether an owner is an organization. Set "nested" for objects inside a resource,
 * where the id belongs to the thing being referred to and has to be entered. withUpdateTime adds "lastUpdate".
 */
export function fieldsOf(spec, schema, { nested = false } = {}) {
  const required = schema.required || [];
  return Object.entries(schema.properties || {})
    .filter(([name]) => (required.includes(name) && name !== '@type' && (nested || name !== 'lastUpdate'))
      || (nested && name === '@referredType')
      || !(name.startsWith('@') || name === 'href' || (!nested && SERVER_FIELDS.includes(name))))
    .map(([name, property]) => {
      const kind = describe(spec, name, property);
      // The descriptions of dates explain the wire format, which the date control takes care of.
      return { name, required: required.includes(name), help: kind.kind === 'date' ? undefined : property.description, ...kind };
    })
    .sort((a, b) => rank(a) - rank(b));
}

/** Adds the time of the change, for an API that requires a client to give it. */
export const withUpdateTime = (schema, body) => (schema.required?.includes('lastUpdate') ? { lastUpdate: new Date().toISOString(), ...body } : body);

function rank(field) {
  const known = ORDER.indexOf(field.name);
  if (known !== -1) return known;
  if (field.required) return ORDER.length;
  return ORDER.length + (field.name === 'relatedParty' ? 1 : 2); // it says who the owner is
}

export const isBlank = (value) => value === undefined || value === null || value === ''
  || (Array.isArray(value) && value.length === 0)
  || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0);

/** Drops blank values at every level, so that an untouched field is not sent. */
export function prune(value) {
  if (Array.isArray(value)) return value.map(prune).filter((v) => !isBlank(v));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, prune(v)]).filter(([, v]) => !isBlank(v)));
  }
  return value;
}

/**
 * Returns { "path.to.field": message } for everything the API would refuse, and for
 * characteristics that contradict themselves. Those are only checked where they differ from "original".
 */
export function validate(spec, schema, value, { nested = false, path = '', original } = {}) {
  const errors = {};
  for (const field of fieldsOf(spec, schema, { nested })) {
    const at = path ? `${path}.${field.name}` : field.name;
    const current = value?.[field.name];
    if (isBlank(prune(current))) {
      if (field.required) errors[at] = 'Required';
      continue;
    }
    Object.assign(errors, validateField(spec, field, current, at, original?.[field.name]));
  }
  return errors;
}

function validateField(spec, field, value, at, original) {
  if (field.kind === 'list') {
    const { definitionName } = field.item;
    const start = isCharacteristic(plainName(definitionName))
      ? Object.fromEntries(Object.entries(validateCharacteristics(value, valuesKeyOf(plainName(definitionName)), original)).map(([key, message]) => [`${at}.${key}`, message])) : {};
    return value.reduce((all, item, i) => (
      isBlank(prune(item)) ? all : Object.assign(all, validateField(spec, field.item, item, `${at}.${i}`, original?.[i]))), start);
  }
  if (field.kind === 'object') return validate(spec, field.schema, value, { nested: true, path: at, original });
  if (field.kind === 'url' && !URL.canParse(value)) return { [at]: 'Enter a full URL, such as https://example.com/catalog.json' };
  if (field.kind === 'number' && field.integer && !Number.isInteger(value)) return { [at]: 'Enter a whole number' };
  return {};
}

/**
 * A field of any type is edited as text. Numbers, true, false, objects and arrays are read as
 * JSON and everything else is a string; quotes force a string, as in "42".
 */
export function parseAny(text) {
  if (!text.trim()) return undefined;
  try { return JSON.parse(text) ?? text; } catch { return text; }
}

export function formatAny(value) {
  if (value === undefined) return '';
  return typeof value === 'string' && parseAny(value) === value ? value : JSON.stringify(value);
}

const equal = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, sortKeys(value[k])]));
  }
  return value;
}

/**
 * The PATCH body for an edit: only the fields that changed. The API merges field by field and
 * refuses null, so a field is cleared by sending its empty value. Kinds that have no empty
 * value are reported in "errors".
 */
export function buildPatch(spec, schema, original, edited) {
  const patch = {};
  const errors = {};
  for (const field of fieldsOf(spec, schema)) {
    const before = prune(original[field.name]);
    const after = prune(edited[field.name]);
    if (isBlank(before) && isBlank(after)) continue;
    if (equal(before, after)) continue;
    if (!isBlank(after)) patch[field.name] = after;
    else if (field.kind === 'list') patch[field.name] = [];
    else if (field.kind === 'object' && !field.schema.required?.length) patch[field.name] = {};
    else if (field.kind === 'text' || field.kind === 'longtext') patch[field.name] = '';
    else errors[field.name] = 'The API cannot clear this field once it has a value';
  }
  return { patch, errors };
}

/** Adds the fields that every PATCH has to hold, as they were, such as the items of a product order. */
export function withRequired(updateSchema, original, patch) {
  const missing = (updateSchema?.required || []).filter((name) => !name.startsWith('@') && !(name in patch) && !isBlank(prune(original[name])));
  return { ...Object.fromEntries(missing.map((name) => [name, prune(original[name])])), ...patch };
}

/** Fields that can be set when creating a resource but not changed afterwards. */
export function fixedFields(spec, createSchema, updateSchema) {
  return fieldsOf(spec, createSchema).map((f) => f.name).filter((name) => !updateSchema.properties?.[name]);
}
