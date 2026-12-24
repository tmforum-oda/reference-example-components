'use strict';

// A v4 endpoint that is a v5 subtype under its base's path (matrix --subtype; TMF639
// v4 /physicalResource is v5 /resource with @type PhysicalResource). Skipped for an
// API without one.

const test = require('node:test');
const assert = require('node:assert');
const c = require('..');
const { keyFor } = require('../lib/model');
const { SEGMENT_TO_KEY } = require('../lib/href');

const subtypes = Object.entries(c.RESOURCES).filter(([, r]) => r.subtypeOf);

test('a subtype is stored in its base collection with its @type', () => {
  for (const [key, r] of subtypes) {
    const base = c.RESOURCES[r.subtypeOf];
    assert.ok(base && !base.subtypeOf, `${key}: subtypeOf names a base resource`);
    assert.strictEqual(r.collection, base.collection, key);
    assert.strictEqual(r.v5Segment, base.v5Segment, key);
    assert.strictEqual(c.v4ToV5(key, { id: 's-1' }, {}).doc['@type'], r.v5Type, `${key}: a v4 create without @type`);
  }
});

test('the stored @type picks the subtype, both ways', () => {
  for (const [key, r] of subtypes) {
    assert.strictEqual(keyFor(r.subtypeOf, { '@type': r.v5Type }), key);
    assert.strictEqual(keyFor(r.subtypeOf, { '@type': 'SomethingElse' }), r.subtypeOf);
    assert.strictEqual(keyFor(key, { '@type': 'SomethingElse' }), key, 'a subtype key is kept');
    const v4 = c.v5ToV4(r.subtypeOf, { id: 's-2', '@type': r.v5Type }, {}).doc;
    assert.strictEqual(v4['@type'], r.v5Type, `${key}: a base read of a stored ${r.v5Type} keeps its type`);
  }
});

test('the v5 path names the base, the v4 path the subtype', () => {
  for (const [key, r] of subtypes) {
    assert.strictEqual(SEGMENT_TO_KEY[r.v4Segment], key);
    assert.strictEqual(SEGMENT_TO_KEY[r.v5Segment], r.subtypeOf);
    assert.strictEqual(c.buildHref(`/${key}/s-3`, 'v5', 'http://h/v5'), `http://h/v5/${r.v5Segment}/s-3`);
    assert.strictEqual(c.buildHref(`/${key}/s-3`, 'v4', 'http://h/v4'), `http://h/v4/${r.v4Segment}/s-3`);
  }
});
