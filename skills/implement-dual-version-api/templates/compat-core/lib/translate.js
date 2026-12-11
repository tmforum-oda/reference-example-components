'use strict';

// v4 <-> v5 translation of the API's resources (compatibility-matrix.md).
//
//   toV5(resource, v4doc, ctx) -> {doc, problems, warnings}    v4 write -> v5 storage
//   toV4(resource, v5doc, ctx) -> {doc, warnings, omitted}     v5 storage -> v4 read
//
// Structural differences (renames, id-to-ref, related parties, attachments,
// characteristic values, embedded values) are the rules in rules/index.js, generated
// from the matrix. Everything else is handled by walking the document against the
// generated v4 and v5 shapes: an attribute that one version defines and the other does
// not is reported (v4-only on write -> problem, v5-only on read -> warning). Attributes
// neither version defines (TMF extensions with @schemaLocation) pass through unchanged.
//
// Order: on write every rule's toV5 runs, then the walk. On read the rules' toV4Before
// run, then the walk, then the rules' toV4, then entries v4 can't show are left out.

const crypto = require('crypto');
const { config, API, code, rulesFor } = require('./config');
const { RESOURCES, keyFor, v4Shape, v5Shape, v5Props, resolveV5, v4DefFor, isExtensible, v4PropName, clone } = require('./model');
const { normaliseHref, buildHref, mapHrefs, defaultV4Base } = require('./href');
const { v4OnlyHint } = require('./messages');

// v5 schemas the walk does not look inside (their rule handles them)
const OPAQUE_V5 = config.opaqueV5 || [];

// v5-only attributes that are internal keys: dropped from the v4 view without a
// warning (they are kept on PATCH by the array merge)
const SILENT_V5_ONLY = config.silentV5Only || {};

// v4-only attributes that carry no data v5 needs (matrix kind v4-only-drop, for example
// @type on a v5 object that is not Extensible): accepted on write and dropped, so the
// migration drops stored values too, and a v4 read does not show them
const DROP_V4 = config.dropV4 || {};

// v4 schema -> attributes v4 requires and v5 does not (matrix kind v4-required, for
// example a Characteristic's name and value): a v4 read leaves out an entry without them
// (with W-V4REQUIRED-MISSING), and a v4 PATCH keeps it (patch.js)
const V4_REQUIRED = config.v4Required || {};

// Nodes already refused for a more specific reason; the walk does not report them again
const REPORTED = new WeakSet();

function joinPath(path, key) { return path ? `${path}.${key}` : key; }

function resourceInfo(resource) {
  const r = RESOURCES[resource];
  if (!r) throw new Error(`Unknown ${API} resource '${resource}'`);
  return r;
}

// ---------------------------------------------------------------------------
// Generic walk over a v5-shaped document

function walk(node, v5Name, v4Name, mode, path, out) {
  if (Array.isArray(node)) {
    node.forEach((n, i) => walk(n, v5Name, v4Name, mode, `${path}[${i}]`, out));
    return;
  }
  if (!node || typeof node !== 'object' || !v5Name || REPORTED.has(node)) return;
  const shape5 = v5Shape(v5Name);
  if (!shape5) return;
  const concrete = resolveV5(v5Name, node);
  if (OPAQUE_V5.indexOf(concrete) >= 0) return;

  // On write, an attribute is v4-only only if no member of a oneOf knows it
  const props5 = mode === 'toV5' && shape5.oneOf ? v5Props(v5Name) : v5Props(concrete);
  const v4n = v4Name || v4DefFor(concrete);
  const shape4 = v4Shape(v4n);
  const props4 = shape4 ? shape4.props : null;

  if (props4) {
    for (const key of Object.keys(node)) {
      if (key.charAt(0) === '_') continue;
      // @type is checked only on write, and only where v4 defines it and v5 does not
      // (a v5 object that is not Extensible); the walk never removes it on read
      if (key === '@type' && (mode !== 'toV5' || !props4['@type'] || props5['@type'])) continue;
      const key4 = v4PropName(concrete, key);
      const d5 = props5[key];
      const d4 = props4[key4];
      if (mode === 'toV5') {
        if (d4 && !d5) {
          if ((DROP_V4[concrete] || []).indexOf(key4) >= 0) {
            delete node[key];
            continue;
          }
          out.problems.push({ code: code('422-V4ONLY-ATTR'), path: joinPath(path, key4), detail: `${API} v5 has no equivalent attribute`, hint: v4OnlyHint(joinPath(path, key4)) });
          continue;
        }
      } else if (d5 && !d4) {
        delete node[key];
        if ((SILENT_V5_ONLY[concrete] || []).indexOf(key) < 0) {
          out.warnings.push({ code: 'W-V5ONLY-ATTR', path: joinPath(path, key) });
        }
        continue;
      }
      if (d5 && d5.ref) walk(node[key], d5.ref, d4 && d4.ref, mode, joinPath(path, key4), out);
    }
  }
  // Matrix type-required: every Extensible v5 object needs @type
  if (mode === 'toV5' && node['@type'] === undefined && !shape5.oneOf && isExtensible(concrete)) {
    node['@type'] = concrete;
  }
}

// ---------------------------------------------------------------------------
// Entries v4 can't show (v4-required), checked on the finished v4 view

function missingV4(v4Name, item, keyOf) {
  const need = V4_REQUIRED[v4Name];
  if (!need || !item || typeof item !== 'object' || Array.isArray(item)) return [];
  const present = new Set(Object.keys(item).filter(k => item[k] !== undefined && item[k] !== null).map(keyOf || (k => k)));
  return need.filter(k => !present.has(k));
}

// The same check on a stored v5 entry, in v4 attribute names (patch.js)
function hiddenFromV4(v5Name, item) {
  if (!item || typeof item !== 'object') return false;
  const concrete = resolveV5(v5Name, item);
  return missingV4(v4DefFor(concrete), item, k => v4PropName(concrete, k)).length > 0;
}

function leaveOutIncomplete(node, v4Name, path, out) {
  const shape4 = v4Shape(v4Name);
  if (!shape4 || !node || typeof node !== 'object') return;
  for (const key of Object.keys(node)) {
    const d4 = shape4.props[key];
    if (!d4 || !d4.ref) continue;
    const p = joinPath(path, key);
    const value = node[key];
    const report = (at, missing) => out.warnings.push({ code: 'W-V4REQUIRED-MISSING', path: at, detail: `${API} v4 requires ${missing.join(', ')}` });
    if (Array.isArray(value)) {
      const kept = value.filter((item, i) => {
        const missing = missingV4(d4.ref, item);
        if (missing.length) { report(`${p}[${i}]`, missing); return false; }
        leaveOutIncomplete(item, d4.ref, `${p}[${i}]`, out);
        return true;
      });
      if (kept.length !== value.length) node[key] = kept;
    } else if (value && typeof value === 'object') {
      const missing = missingV4(d4.ref, value);
      if (missing.length) { report(p, missing); delete node[key]; } else leaveOutIncomplete(value, d4.ref, p, out);
    }
  }
}

function newIdFn(ctx) {
  return (ctx && ctx.idGenerator) || (() => crypto.randomUUID());
}

// What a rule gets: the resource, where to report, and helpers
function ruleContext(resource, info, out, ctx) {
  return { resource, info, out, ctx, api: API, code, newId: newIdFn(ctx), reported: REPORTED };
}

// ---------------------------------------------------------------------------
// v4 -> v5

function toV5(resource, v4doc, ctx) {
  ctx = ctx || {};
  resource = keyFor(resource, v4doc);
  const info = resourceInfo(resource);
  const doc = clone(v4doc);
  const out = { problems: [], warnings: [] };
  const rc = ruleContext(resource, info, out, ctx);

  for (const rule of rulesFor(resource)) if (rule.toV5) rule.toV5(doc, rc);
  if (doc['@type'] === undefined) doc['@type'] = info.v5Def;

  walk(doc, info.v5Def, info.v4Def, 'toV5', '', out);

  mapHrefs(doc, h => normaliseHref(h, ctx.componentName));
  if (doc.id !== undefined && doc.id !== null) doc.href = `/${resource}/${doc.id}`;

  return { doc, problems: out.problems, warnings: out.warnings };
}

// ---------------------------------------------------------------------------
// v5 -> v4

function stripInternal(doc) {
  Object.keys(doc).forEach(k => { if (k.charAt(0) === '_') delete doc[k]; });
  return doc;
}

function toV4(resource, v5doc, ctx) {
  ctx = ctx || {};
  resource = keyFor(resource, v5doc);
  const info = resourceInfo(resource);
  const doc = stripInternal(clone(v5doc));
  const out = { warnings: [], omitted: [] };
  const rc = ruleContext(resource, info, out, ctx);
  const rules = rulesFor(resource);

  for (const rule of rules) if (rule.toV4Before) rule.toV4Before(doc, rc);
  walk(doc, info.v5Def, info.v4Def, 'toV4', '', out);
  for (const rule of rules) if (rule.toV4) rule.toV4(doc, rc);
  if (Object.keys(V4_REQUIRED).length) leaveOutIncomplete(doc, info.v4Def, '', out);

  const base = ctx.v4BaseUrl || defaultV4Base(ctx.componentName);
  mapHrefs(doc, h => buildHref(h, 'v4', base));

  return { doc, warnings: out.warnings, omitted: Array.from(new Set(out.omitted)) };
}

module.exports = { toV5, toV4, walk, hiddenFromV4 };
