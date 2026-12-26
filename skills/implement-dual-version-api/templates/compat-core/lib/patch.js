'use strict';

// v4 PATCH over a stored v5 document.
//
//   v4Patch(resource, storedV5, v4patch, ctx) -> {doc, problems, warnings}
//
// 1. Build the v4 view of the stored document.
// 2. Apply the v4 merge-patch (RFC 7386) to the view.
// 3. Translate the result to v5 (this finds v4-only attributes in the patch).
// 4. Put the patched attributes into the stored document, matching array entries by
//    key so that v5-only details of matched entries are kept.
// A patch that replaces an attribute from which the v4 view had to leave out entries
// (for example embedded values without id) is refused with 409. Entries left out because
// they lack attributes v4 requires (v4-required) are kept instead, after the patched ones.

const { config, API, code, rulesFor, allRules } = require('./config');
const { RESOURCES, keyFor, v4Shape, v5Props, resolveV5, v4DefFor, v4PropName, extendsSchema, clone } = require('./model');
const { toV5, toV4, hiddenFromV4 } = require('./translate');

// v5 schema -> the attributes that identify an array entry (compat.config.json
// "matchKeys"; a key of a base schema applies to its subtypes). Default: id.
const MATCH_KEYS = config.matchKeys || {};

// v5 schemas whose id is internal (v4 never sees it): a matched entry keeps the stored one
const INTERNAL_IDS = config.internalIds || [];

function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

function mergePatch(target, patch) {
  if (!isObject(patch)) return clone(patch);
  const result = isObject(target) ? clone(target) : {};
  for (const k of Object.keys(patch)) {
    if (patch[k] === null) delete result[k];
    else result[k] = mergePatch(result[k], patch[k]);
  }
  return result;
}

// Top-level v4 attribute -> top-level v5 attribute
function topV5Key(resource, key) {
  for (const rule of rulesFor(resource)) {
    const k = rule.topV5Key && rule.topV5Key(key);
    if (k) return k;
  }
  return key;
}

// The schema in matchKeys that applies to v5Name: itself or a base it extends
function keyedBase(v5Name) {
  if (MATCH_KEYS[v5Name]) return v5Name;
  return Object.keys(MATCH_KEYS).find(b => extendsSchema(v5Name, b));
}

function valueAt(item, path) {
  return path.split('.').reduce((n, k) => (n && typeof n === 'object' ? n[k] : undefined), item);
}

function matchKey(v5Name, item) {
  if (!isObject(item)) return undefined;
  const base = keyedBase(v5Name);
  if (base) {
    const values = MATCH_KEYS[base].map(k => valueAt(item, k));
    if (values.every(v => v === undefined)) return undefined;
    return `${base}:${JSON.stringify(values)}`;
  }
  return item.id !== undefined ? 'id:' + item.id : undefined;
}

function preserve(stored, fresh, v5Name) {
  if (Array.isArray(fresh)) {
    if (!Array.isArray(stored)) return fresh;
    const index = {};
    const matched = new Set();
    stored.forEach(s => { const k = matchKey(resolveV5(v5Name, s), s); if (k !== undefined && !(k in index)) index[k] = s; });
    const result = fresh.map(f => {
      const k = matchKey(resolveV5(v5Name, f), f);
      if (k === undefined || index[k] === undefined) return f;
      matched.add(index[k]);
      return preserve(index[k], f, v5Name);
    });
    // Entries the v4 view left out because they lack attributes v4 requires (matrix kind
    // v4-required): the v4 client could not see them, so it did not mean to remove them
    stored.forEach(s => { if (!matched.has(s) && hiddenFromV4(v5Name, s)) result.push(clone(s)); });
    return result;
  }
  if (!isObject(fresh) || !isObject(stored)) return fresh;

  const concrete = resolveV5(v5Name, fresh);

  for (const rule of allRules()) {
    if (!rule.preserve) continue;
    const r = rule.preserve(concrete, stored, fresh, v5Name);
    if (r !== undefined) return r;
  }

  const result = clone(fresh);
  const props5 = v5Props(concrete);
  const shape4 = v4Shape(v4DefFor(concrete));
  const props4 = shape4 ? shape4.props : {};
  for (const key of Object.keys(stored)) {
    const isV5Only = props5[key] && !props4[v4PropName(concrete, key)];
    if (!(key in result)) {
      if (isV5Only) result[key] = clone(stored[key]);   // v4 could not see it: keep
    } else if (props5[key] && props5[key].ref) {
      result[key] = preserve(stored[key], result[key], props5[key].ref);
    }
  }
  if (INTERNAL_IDS.indexOf(concrete) >= 0 && stored.id !== undefined) result.id = stored.id;
  return result;
}

function v4Patch(resource, storedV5, v4patch, ctx) {
  resource = keyFor(resource, storedV5);
  const info = RESOURCES[resource];
  const view = toV4(resource, storedV5, ctx);
  const problems = [];

  for (const key of Object.keys(v4patch || {})) {
    const k5 = topV5Key(resource, key);
    if (view.omitted.indexOf(k5) >= 0) {
      problems.push({
        code: code('409-UNMATCHED'),
        path: key,
        detail: `holds entries that ${API} v4 cannot show (for example a value embedded without an id); replacing it through v4 would delete them`
      });
    }
  }
  if (problems.length) return { doc: undefined, problems, warnings: view.warnings };

  const patchedV4 = mergePatch(view.doc, v4patch);
  const conv = toV5(resource, patchedV4, ctx);
  // Only problems in attributes this patch touches count: the rest came from storage
  const touched = Object.keys(v4patch || {});
  const own = conv.problems.filter(p => touched.some(t => p.path === t || p.path.indexOf(t + '.') === 0 || p.path.indexOf(t + '[') === 0));
  if (own.length) return { doc: undefined, problems: own, warnings: conv.warnings };

  const merged = clone(storedV5);
  const props5 = v5Props(info.v5Def);
  for (const key of touched) {
    const k5 = topV5Key(resource, key);
    if (v4patch[key] === null) { delete merged[k5]; continue; }
    const d5 = props5[k5];
    merged[k5] = d5 && d5.ref ? preserve(storedV5[k5], conv.doc[k5], d5.ref) : conv.doc[k5];
  }
  return { doc: merged, problems: [], warnings: conv.warnings.filter(w => touched.some(t => w.path.indexOf(t) === 0)) };
}

module.exports = { v4Patch, mergePatch, preserve, matchKey };
