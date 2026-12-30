'use strict';

// POST /hub is idempotent (chart 1.0.4): the renamed initialization Job registers the
// metrics listener again on upgrade, and must not get it twice. MongoDB and the other
// utils are stubbed, so no service is needed:  npm test (node --test)

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const utils = path.join(__dirname, '..', 'utils');
const sent = [];
let hub;

function stub(name, exports) {
  const file = require.resolve(path.join(utils, name));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

stub('swaggerUtils', {
  getPayload: req => Promise.resolve(req.body),
  getResponseType: () => 'EventSubscription',
  getPayloadType: () => 'EventSubscriptionInput',
  getPayloadSchema: () => ({}),
  getRequestServiceType: () => 'EventSubscription'
});
stub('operationsUtils', { traverse: (req, schema, payload) => Promise.resolve(payload), processCommonAttributes: (req, type, payload) => Promise.resolve(payload) });
stub('operations', { processAssignmentRulesByType: (req, type, payload) => Promise.resolve(payload) });
stub('errorUtils', { TError: (code, message) => ({ code, message }), TErrorEnum: { INTERNAL_SERVER_ERROR: 500 }, sendError: (res, e) => sent.push({ status: 500, body: e }) });
stub('mongoUtils', {
  getMongoQuery: () => ({ criteria: {}, options: {} }),
  connect: () => Promise.resolve({ collection: () => hub }),
  sendDoc: (res, status, body) => { sent.push({ status, body }); res.done(); }
});

const { register } = require(path.join(utils, 'notificationUtils'));

function memoryHub() {
  const docs = [];
  const matches = (d, q) => Object.entries(q).every(([k, v]) =>
    v && typeof v === 'object' && '$exists' in v ? (k in d) === v.$exists : d[k] === v);
  return {
    docs,
    findOne: q => Promise.resolve(docs.find(d => matches(d, q)) || null),
    insertOne: d => { docs.push(Object.assign({ _id: `oid${docs.length}` }, d)); return Promise.resolve({}); }
  };
}

function post(body) {
  return new Promise(resolve => {
    const req = { method: 'POST', url: '/r1-partymanagement/tmf-api/party/v4/hub', headers: { host: 'x' }, body };
    register(req, { done: resolve }, () => {});
  });
}

test('registering the same callback twice stores one listener and returns it', async () => {
  hub = memoryHub();
  sent.length = 0;
  await post({ callback: 'http://r1-partymanagement-sm:4000/listener', id: 'first' });
  await post({ callback: 'http://r1-partymanagement-sm:4000/listener', id: 'second' });
  assert.strictEqual(hub.docs.length, 1);
  assert.deepStrictEqual(sent.map(s => s.status), [201, 201]);
  assert.strictEqual(sent[1].body.id, 'first', 'the second registration gets the existing listener');
  assert.ok(!('_id' in sent[1].body), 'internal fields are not returned');
});

test('a different callback or query is a new listener', async () => {
  hub = memoryHub();
  sent.length = 0;
  await post({ callback: 'http://a/listener', id: 'a' });
  await post({ callback: 'http://b/listener', id: 'b' });
  await post({ callback: 'http://a/listener', id: 'c', query: 'eventType=IndividualCreateEvent' });
  assert.strictEqual(hub.docs.length, 3);
});
