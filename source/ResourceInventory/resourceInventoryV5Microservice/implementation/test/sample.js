'use strict';

// A minimal valid request body for a schema of the OAS: its required attributes only,
// following $ref, allOf and discriminated oneOf. Used by the generic tests, so they
// run for any API without hand-written payloads.

const now = new Date().toISOString();

function refName(ref) { return ref.split('/').pop(); }

function sampler(spec) {
  const schemas = (spec.components && spec.components.schemas) || {};

  // {properties, required} of a schema, through $ref and allOf
  function flatten(node, seen) {
    const out = { properties: {}, required: [], type: undefined, oneOf: undefined, discriminator: undefined };
    (function walk(n) {
      if (!n || typeof n !== 'object') return;
      if (n.$ref) {
        const name = refName(n.$ref);
        if (seen.has(name)) return;
        seen.add(name);
        walk(schemas[name]);
        return;
      }
      (n.allOf || []).forEach(walk);
      Object.assign(out.properties, n.properties || {});
      out.required.push(...(n.required || []));
      if (n.type) out.type = n.type;
      if (n.oneOf) out.oneOf = n.oneOf;
      if (n.discriminator) out.discriminator = n.discriminator;
      ['enum', 'format', 'items', 'minItems', 'minimum'].forEach(k => { if (n[k] !== undefined) out[k] = n[k]; });
    })(node);
    return out;
  }

  function value(node, typeName, depth) {
    if (depth > 8) return undefined;
    if (node && node.$ref) {
      const name = refName(node.$ref);
      return value(Object.assign({}, schemas[name], { 'x-name': name }), name, depth + 1);
    }
    const s = flatten(node, new Set());
    if (s.oneOf) {
      const mapping = (s.discriminator && s.discriminator.mapping) || {};
      const first = s.oneOf[0];
      const name = first.$ref ? refName(first.$ref) : typeName;
      const type = Object.keys(mapping).find(k => mapping[k] === first.$ref) || name;
      const v = value(first, name, depth + 1);
      if (v && typeof v === 'object') v['@type'] = type;
      return v;
    }
    if (s.enum) return s.enum[0];
    const type = s.type || (Object.keys(s.properties).length ? 'object' : 'string');
    switch (type) {
      case 'string':
        if (s.format === 'date-time') return now;
        if (s.format === 'date') return now.slice(0, 10);
        if (s.format === 'uri') return 'https://example.test/x';
        if (s.format === 'email') return 'someone@example.test';
        return 'x';
      case 'integer': return Math.max(1, s.minimum || 0);
      case 'number': return Math.max(1, s.minimum || 0);
      case 'boolean': return true;
      case 'array': return Array.from({ length: s.minItems || 0 }, () => value(s.items, typeName, depth + 1));
      default: {
        const obj = {};
        for (const k of new Set(s.required)) {
          if (k === '@type') { obj[k] = (typeName || 'Entity').replace(/_(FVO|MVO)$/, ''); continue; }
          const v = value(s.properties[k] || { type: 'string' }, undefined, depth + 1);
          if (v !== undefined) obj[k] = v;
        }
        return obj;
      }
    }
  }

  // The create body of a resource: its _FVO schema, with @type the resource name
  return function sample(resourceName) {
    const fvo = schemas[resourceName + '_FVO'] ? resourceName + '_FVO' : resourceName;
    const body = value({ $ref: '#/components/schemas/' + fvo }, fvo, 0) || {};
    body['@type'] = resourceName;
    return body;
  };
}

module.exports = { sampler };
