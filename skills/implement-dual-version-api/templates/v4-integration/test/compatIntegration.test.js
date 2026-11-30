'use strict';

// The v4 service's persistence boundary, checked for every resource of this API's compat
// package (implement-dual-version-api, apply_v4.py). apply_v4.py writes this file again on
// every run, so put tests with this API's own data in other files under test/.

const test = require('node:test');
const assert = require('node:assert');
const compat = require('@@COMPAT_PACKAGE@@');
const storage = require('../utils/compatStorage');
const { migrate, migrateOnStartup } = require('../utils/migration');
const { createReporter } = require('../utils/compatMetrics');

const RESOURCES = compat.RESOURCES;
const KEYS = Object.keys(RESOURCES);
const COLLECTIONS = Object.keys(storage.COLLECTION_KEYS);

function quietly(fn) {
  const warn = console.warn, log = console.log;
  console.warn = console.log = () => {};
  try { return fn(); } finally { console.warn = warn; console.log = log; }
}

// A v4 document with only an id: every resource can store it, whatever it requires on create
const legacy = (key, id) => ({ id, href: `${storage.v4BasePath()}/${RESOURCES[key].v4Segment}/${id}` });

test('every v4 response type maps to its resource and a collection', () => {
  for (const key of KEYS) {
    const r = RESOURCES[key];
    assert.strictEqual(storage.resourceOf(r.v4Def), key, r.v4Def);
    assert.ok(COLLECTIONS.includes(storage.collectionOf(r.v4Def)), `${r.v4Def} -> ${storage.collectionOf(r.v4Def)}`);
    assert.deepStrictEqual(storage.typeCriteria(key), r.subtypeOf ? { '@type': r.v5Type } : {}, key);
  }
});

test('toStorage marks every resource as v5, and its v4 view keeps the id', () => {
  for (const key of KEYS) {
    const r = storage.toStorage(key, { id: `${key}-1` });
    assert.deepStrictEqual(r.problems, [], key);
    assert.strictEqual(r.doc._schema, compat.STORAGE_SCHEMA, key);
    if (RESOURCES[key].subtypeOf) assert.strictEqual(r.doc['@type'], RESOURCES[key].v5Type, key);
    const v = storage.toV4View(key, Object.assign({ _id: 'mongo', _serviceType: 'st' }, r.doc));
    assert.strictEqual(v.doc.id, `${key}-1`, key);
    assert.strictEqual(v.doc._schema, undefined, `${key}: the marker is not shown`);
    assert.strictEqual(v.doc._serviceType, 'st', `${key}: the service's own fields are kept`);
  }
});

test('documents not migrated yet are shown as they are', () => {
  for (const key of KEYS) {
    const doc = legacy(key, `${key}-old`);
    assert.deepStrictEqual(storage.toV4View(key, doc).doc, doc, key);
  }
});

test('a PATCH of a document not migrated yet converts it, and never rewrites _id', () => {
  for (const key of KEYS) {
    const r = storage.patchStorage(key, Object.assign({ _id: 'mongo' }, legacy(key, `${key}-old`)), {});
    assert.deepStrictEqual(r.problems, [], key);
    assert.strictEqual(r.doc._schema, compat.STORAGE_SCHEMA, key);
    assert.strictEqual(r.doc._id, undefined, key);
  }
});

test('query strings keep operators on the key', () => {
  const q = storage.parseQueryString('lastUpdate>=2026-01-01&name=a%20b&fields=name');
  assert.deepStrictEqual(q, { 'lastUpdate>': '2026-01-01', name: 'a b', fields: 'name' });
  assert.strictEqual(storage.stringifyQuery({ 'lastUpdate>': '2026-01-01', name: 'a&b' }), 'lastUpdate>=2026-01-01&name=a%26b');
});

test('?fields= returns only the requested v4 fields plus id and href', () => {
  assert.deepStrictEqual(storage.projectView({ id: '1', href: 'h', name: 'n', description: 'd' }, ['name']), { id: '1', href: 'h', name: 'n' });
});

test('sendProblems answers with one TMF Error and the status of its code', () => {
  const [code, def] = Object.entries(compat.CODES).find(([, d]) => d.status >= 400) || [];
  if (!code) return;
  const headers = {}; let body;
  const res = { setHeader: (k, v) => { headers[k] = v; }, end: b => { body = JSON.parse(b); } };
  quietly(() => storage.sendProblems(res, [{ code, path: 'x', detail: 'd' }], KEYS[0], undefined, 'create'));
  assert.strictEqual(res.statusCode, def.status);
  assert.strictEqual(body.code, code);
  assert.strictEqual(headers['Content-Type'], 'application/json');
});

test('warningCollector sets one header per resource and code', () => {
  const headers = {};
  const res = { setHeader: (k, v) => { headers[k] = v; } };
  const w = storage.warningCollector(KEYS[0], 'list');
  w.add([{ code: 'W-V5ONLY-ATTR', path: 'a' }], 'r1');
  w.add([{ code: 'W-V5ONLY-ATTR', path: 'b' }, { code: 'W-OTHER', path: 'c' }], 'r2');
  quietly(() => w.apply(res));
  assert.strictEqual(headers['X-TMF-Compatibility-Warning'].length, 3);
  assert.match(headers['X-TMF-Compatibility-Warning'][0], new RegExp(`^W-V5ONLY-ATTR; resource=${KEYS[0]}/r1;`));
});

test('compatibility counts are batched per code, resource and operation', async () => {
  const sent = [];
  const r = createReporter({ url: 'http://metrics/compatibility', flushMs: 60000, post: (u, b) => { sent.push(b); return Promise.resolve(); } });
  r.recordAll([{ code: 'W-A' }, { code: 'W-A' }, { code: 'W-B' }], 'x', 'list');
  r.record('W-A', 'x', 'read');
  assert.strictEqual(sent.length, 0, 'nothing is sent before the flush');
  await r.flush();
  assert.strictEqual(sent.length, 1, 'one call for all counts');
  assert.deepStrictEqual(sent[0].sort((a, b) => (a.code + a.operation).localeCompare(b.code + b.operation)), [
    { code: 'W-A', resource: 'x', operation: 'list', count: 2 },
    { code: 'W-A', resource: 'x', operation: 'read', count: 1 },
    { code: 'W-B', resource: 'x', operation: 'list', count: 1 }
  ]);
});

test('a metrics outage never throws, and is logged once until it recovers', async () => {
  const logs = [];
  let up = false;
  const r = createReporter({ url: 'http://m', flushMs: 60000, log: m => logs.push(m),
    post: () => up ? Promise.resolve() : Promise.reject(new Error('ECONNREFUSED')) });
  for (let i = 0; i < 3; i++) { r.record('W-A', 'x', 'read'); await r.flush(); }
  assert.strictEqual(logs.length, 1);
  up = true;
  r.record('W-A', 'x', 'read'); await r.flush();
  assert.strictEqual(logs.length, 2);
});

// ---------------------------------------------------------------------------
// The startup migration, on a minimal fake of the MongoDB 3.x driver API

function matches(doc, filter) {
  return Object.keys(filter).every(k => {
    const cond = filter[k];
    if (cond && typeof cond === 'object' && '$ne' in cond) return doc[k] !== cond.$ne;
    if (cond && typeof cond === 'object' && '$exists' in cond) return (doc[k] !== undefined) === cond.$exists;
    return doc[k] === cond;
  });
}

function fakeDb(seed) {
  const data = JSON.parse(JSON.stringify(seed));
  const coll = name => (data[name] = data[name] || []);
  const copy = d => JSON.parse(JSON.stringify(d));
  return {
    data,
    collection(name) {
      return {
        find: filter => ({ toArray: async () => coll(name).filter(d => matches(d, filter)).map(copy) }),
        async replaceOne(filter, doc) {
          const i = coll(name).findIndex(d => matches(d, filter));
          if (i < 0) return { matchedCount: 0 };
          coll(name)[i] = Object.assign({ _id: coll(name)[i]._id }, doc);
          return { matchedCount: 1 };
        },
        async updateOne(filter, update, opts) {
          const i = coll(name).findIndex(d => matches(d, filter));
          if (i >= 0) Object.assign(coll(name)[i], update.$set);
          else if (opts && opts.upsert) coll(name).push(Object.assign({}, filter, update.$set));
          return {};
        }
      };
    }
  };
}

const recorder = () => ({ record: () => {}, recordAll: () => {} });

function seed() {
  const s = {};
  COLLECTIONS.forEach((c, i) => {
    const key = storage.COLLECTION_KEYS[c];
    s[c] = [
      Object.assign({ _id: `m${i}a` }, legacy(key, `${key}-old`)),
      { _id: `m${i}b`, id: `${key}-new`, _schema: compat.STORAGE_SCHEMA },
      { _id: `m${i}c` }
    ];
  });
  return s;
}

test('the migration converts every collection, skips what has no id, and leaves v5 documents alone', async () => {
  const db = fakeDb(seed());
  const logs = [];
  const { total } = await migrate(db, { log: m => logs.push(m), reporter: recorder() });
  assert.deepStrictEqual({ converted: total.converted, failed: total.failed, skipped: total.skipped },
    { converted: COLLECTIONS.length, failed: 0, skipped: COLLECTIONS.length }, logs.join('\n'));
  for (const c of COLLECTIONS) {
    const [old, done] = db.data[c];
    assert.strictEqual(old._schema, compat.STORAGE_SCHEMA, c);
    assert.strictEqual(old._id, seed()[c][0]._id, `${c}: the same Mongo document`);
    assert.deepStrictEqual(done, seed()[c][1], `${c}: a v5 document is not touched`);
  }
  assert.match(logs[logs.length - 1], new RegExp(`^${compat.API} migration done: ${COLLECTIONS.length} converted`));
});

test('the migration is idempotent', async () => {
  const db = fakeDb(seed());
  await migrate(db, { log: () => {}, reporter: recorder() });
  const after = JSON.stringify(db.data);
  const second = await migrate(db, { log: () => {}, reporter: recorder() });
  assert.strictEqual(second.total.converted, 0);
  assert.strictEqual(JSON.stringify(db.data), after);
});

test('the migration waits for MongoDB and never throws', async () => {
  let calls = 0;
  const connect = () => (++calls < 3 ? Promise.reject(new Error('ECONNREFUSED')) : Promise.resolve(fakeDb({})));
  const r = await migrateOnStartup(connect, { delayMs: 1, log: () => {}, reporter: recorder() });
  assert.strictEqual(calls, 3);
  assert.strictEqual(r.total.converted, 0);
  assert.strictEqual(await migrateOnStartup(() => Promise.reject(new Error('down')), { attempts: 2, delayMs: 1, log: () => {} }), undefined);
});
