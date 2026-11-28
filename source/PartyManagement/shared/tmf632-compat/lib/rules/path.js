'use strict';

// Locations in a document, as the rules use them.
//
// A location is a dotted path of attribute names, each followed by [] if it is an
// array, for example
//
//   productSpecCharacteristic[].productSpecCharRelationship|charSpecRelationship[]
//
// "v4name|v5name" names a renamed attribute: the location matches either name, so a
// rule finds its node whether or not the rename has run yet. '' is the document.

function parse(at) {
  if (!at) return [];
  return at.split('.').map(part => {
    const array = part.endsWith('[]');
    const names = (array ? part.slice(0, -2) : part).split('|');
    return { v4: names[0], v5: names[1] || names[0], array };
  });
}

function keyOf(node, seg) {
  if (node[seg.v4] !== undefined) return seg.v4;
  if (node[seg.v5] !== undefined) return seg.v5;
  return undefined;
}

// Calls fn(node, v4path) for every object at the location. v4path uses the v4 names
// and indexes, e.g. productSpecCharacteristic[2].productSpecCharRelationship[0]
function forEachAt(doc, at, fn) {
  const segs = typeof at === 'string' ? parse(at) : at;
  (function go(node, i, path) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return;
    if (i === segs.length) { fn(node, path); return; }
    const seg = segs[i];
    const key = keyOf(node, seg);
    if (key === undefined) return;
    const p = path ? `${path}.${seg.v4}` : seg.v4;
    const value = node[key];
    if (seg.array) {
      if (Array.isArray(value)) value.forEach((v, n) => go(v, i + 1, `${p}[${n}]`));
    } else {
      go(value, i + 1, p);
    }
  })(doc, 0, '');
}

// The value of a renamed attribute, under either name
function getEither(node, attr) {
  const [v4, v5] = attr.split('|');
  if (node[v4] !== undefined) return node[v4];
  return v5 ? node[v5] : undefined;
}

// Whether the document has a value at the location (its last attribute set)
function has(doc, at) {
  const segs = parse(at);
  if (!segs.length) return false;
  const last = segs[segs.length - 1];
  let found = false;
  forEachAt(doc, segs.slice(0, -1), node => {
    if (node[last.v4] !== undefined || node[last.v5] !== undefined) found = true;
  });
  return found;
}

module.exports = { parse, forEachAt, getEither, has };
