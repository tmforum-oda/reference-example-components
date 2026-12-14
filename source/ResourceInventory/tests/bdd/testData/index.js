'use strict';

// The suite's test data (test-data.yaml), drafted by generate_features.py and then
// reviewed: one version-neutral entry per key, rendered as a create body for either
// API version.
//
//   <kind>:                 # a resource key of bdd.config.json
//     <key>:
//       name: Home Bundle   # the run id is appended when it is created
//       both: { ... }       # attributes sent in both versions
//       v4: { ... }         # attributes sent only through v4 (the v4 shape)
//       v5: { ... }         # attributes sent only through v5 (the v5 shape)
//
// A string "{{id:<kind>/<key>}}" or "{{name:<kind>/<key>}}" refers to another entry:
// it is created first, and the placeholder becomes its id or name. If that entry was
// not created in the scenario, the object (or array item) holding the reference is
// left out. The version's client adds @type and the defaults its *_FVO requires.
//
//   payload('v5', 'productOffering', 'home-bundle', ctx) -> a v5 create body

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { RESOURCES, nameAttr } = require('../support/config');

const KINDS = RESOURCES;
const REF = /\{\{(id|name):([^/}]+)\/([^}]+)\}\}/g;

let cached;
function load() {
  if (!cached) cached = yaml.load(fs.readFileSync(path.join(__dirname, 'test-data.yaml'), 'utf8')) || {};
  return cached;
}

function entry(kind, key) {
  if (KINDS.indexOf(kind) < 0) throw new Error(`Unknown kind '${kind}' (expected one of ${KINDS.join(', ')})`);
  const e = load()[kind] && load()[kind][key];
  if (!e) throw new Error(`The test data has no ${kind} '${key}' (it has: ${Object.keys(load()[kind] || {}).join(', ')})`);
  return e;
}

function keys(kind) {
  return Object.keys(load()[kind] || {});
}

// The entries this entry refers to, as [kind, key] pairs
function references(kind, key) {
  const text = JSON.stringify(entry(kind, key));
  const refs = [];
  const seen = new Set();
  for (const m of text.matchAll(REF)) {
    const id = `${m[2]}/${m[3]}`;
    if (!seen.has(id) && id !== `${kind}/${key}`) {
      seen.add(id);
      refs.push([m[2], m[3]]);
    }
  }
  return refs;
}

// Everything the given entries need, dependencies first, each once. The entries
// themselves come last unless `withoutRoots` is set.
function creationOrder(roots, { withoutRoots } = {}) {
  const order = [];
  const seen = new Set();
  const visit = (kind, key, stack) => {
    const id = `${kind}/${key}`;
    if (seen.has(id)) return;
    if (stack.indexOf(id) >= 0) throw new Error(`The test data refers in a circle: ${stack.concat(id).join(' -> ')}`);
    references(kind, key).forEach(([k, x]) => visit(k, x, stack.concat(id)));
    seen.add(id);
    order.push([kind, key]);
  };
  roots.forEach(([kind, key]) => visit(kind, key, []));
  if (!withoutRoots) return order;
  const rootIds = new Set(roots.map(([k, x]) => `${k}/${x}`));
  return order.filter(([k, x]) => !rootIds.has(`${k}/${x}`));
}

function everything() {
  return creationOrder(KINDS.flatMap(kind => keys(kind).map(key => [kind, key])));
}

const MISSING = Symbol('missing');

// Replaces the placeholders; MISSING when a reference was not created
function resolve(node, ctx) {
  if (typeof node === 'string') {
    let missing = false;
    const out = node.replace(REF, (_, what, kind, key) => {
      const r = ctx.ref(kind, key);
      if (!r) { missing = true; return ''; }
      return r[what];
    });
    return missing ? MISSING : out;
  }
  if (Array.isArray(node)) return node.map(x => resolve(x, ctx)).filter(x => x !== MISSING);
  if (node && typeof node === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(node)) {
      const r = resolve(v, ctx);
      if (r === MISSING) return MISSING;
      out[k] = r;
    }
    return out;
  }
  return node;
}

function payload(version, kind, key, ctx) {
  const c = Object.assign({ ref: () => undefined, name: n => n }, ctx);
  const e = entry(kind, key);
  const body = resolve(Object.assign({}, e.both, e[version]), c);
  const out = body === MISSING ? {} : body;
  if (e.name !== undefined) out[nameAttr(kind)] = c.name(e.name);
  return out;
}

module.exports = { KINDS, load, entry, keys, references, creationOrder, everything, payload };
