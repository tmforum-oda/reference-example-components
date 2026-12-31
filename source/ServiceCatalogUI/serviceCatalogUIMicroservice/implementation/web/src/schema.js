// Turns the component's Swagger definitions into form fields, and form values into requests.
import { isCharacteristic, validateCharacteristics, valuesKeyOf } from './characteristics.js';
import { refTarget } from './resources.js';

const nameOf = (ref) => ref.split('/').pop();

export function resolve(spec, schema) {
  if (!schema?.$ref) return { schema: schema || {}, name: undefined };
  const name = nameOf(schema.$ref);
  return { schema: spec.definitions[name] || {}, name };
}

export function definition(spec, name) {
  return spec.definitions[name];
}

/** How a property is edited: text, longtext, url, date, choice, boolean, number, ref, object, list or any. */
export function describe(spec, name, property) {
  const { schema, name: definitionName } = resolve(spec, property);
  if (schema.type === 'array') return { kind: 'list', item: describe(spec, name, schema.items || {}) };
  const target = refTarget(definitionName);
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
const ORDER = ['name', 'url', 'description', 'lifecycleStatus', 'version', 'startDateTime', 'endDateTime', 'isBundle', 'specCharacteristic'];

/**
 * The fields of a definition, in display order. "@" fields are for schema extension, so they
 * are left out unless the API requires them. Set "nested" for objects inside a resource,
 * where the id belongs to the thing being referred to and has to be entered.
 */
export function fieldsOf(spec, schema, { nested = false } = {}) {
  const required = schema.required || [];
  return Object.entries(schema.properties || {})
    .filter(([name]) => required.includes(name)
      || !(name.startsWith('@') || name === 'href' || (!nested && SERVER_FIELDS.includes(name))))
    .map(([name, property]) => {
      const kind = describe(spec, name, property);
      // The descriptions of dates explain the wire format, which the date control takes care of.
      return { name, required: required.includes(name), help: kind.kind === 'date' ? undefined : property.description, ...kind };
    })
    .sort((a, b) => rank(a) - rank(b));
}

function rank(field) {
  const known = ORDER.indexOf(field.name);
  return known === -1 ? ORDER.length : known;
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
    const start = isCharacteristic(definitionName)
      ? Object.fromEntries(Object.entries(validateCharacteristics(value, valuesKeyOf(definitionName), original)).map(([key, message]) => [`${at}.${key}`, message])) : {};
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

/** Fields that can be set when creating a resource but not changed afterwards. */
export function fixedFields(spec, createSchema, updateSchema) {
  return fieldsOf(spec, createSchema).map((f) => f.name).filter((name) => !updateSchema.properties?.[name]);
}
