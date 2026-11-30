'use strict';

// PATCH /individual/{id} and /organization/{id} on v5 storage. Chart 1.0.4 fixed a v4
// PATCH that re-keyed the stored resource under a new id and answered 500; this keeps
// that guarantee for the shared patchResource: the stored id and href are kept, the
// change is stored, one event is published, and an unknown id is a 404.
// The real resourceOperations, compatStorage and tmf632-compat run here; MongoDB and the
// request plumbing are stubbed, so no service is needed:  npm test (node --test)

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const utils = path.join(__dirname, '..', 'utils');
const compat = require('tmf632-compat');

function stub(name, exports) {
  const file = require.resolve(path.join(utils, name));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

const sent = [];
const published = [];
let db;

stub('swaggerUtils', {
  getPayload: req => Promise.resolve(req.body),
  getResponseType: req => req.resourceType,
  getPayloadType: req => `${req.resourceType}_Update`,
  getPayloadSchema: () => ({}),
  updateQueryServiceType: q => q,
  cleanPayloadServiceType: p => { if (p) delete p._serviceType; return p; }
});
stub('mongoUtils', {
  connect: () => Promise.resolve(db),
  sendDoc: (res, status, body) => { sent.push({ status, body }); res.done(); }
});
stub('errorUtils', {
  TError: function (code, message) { this.code = code; this.message = message; },
  TErrorEnum: { INTERNAL_SERVER_ERROR: 1, RESOURCE_NOT_FOUND: 60 },
  sendError: (res, e) => { sent.push({ status: e.code === 60 ? 404 : 500, body: e }); res.done(); }
});
stub('notificationUtils', { publish: (req, doc) => published.push(doc) });
stub('compatEvents', { publish: () => Promise.resolve() });
stub('compatMetrics', { reporter: () => ({ recordAll: () => {}, record: () => {} }) });
stub('ruleUtils', { validateRequest: (req, op, payload) => Promise.resolve(payload) });
stub('operations', { processAssignmentRules: (op, payload) => Promise.resolve(payload) });
stub('operationsUtils', { traverse: (req, schema, payload) => Promise.resolve(payload), processCommonAttributes: (req, type, p) => Promise.resolve(p) });

const { patchResource } = require(path.join(utils, 'resourceOperations'));

function memoryDb(docs) {
  const matches = (d, q) => Object.entries(q).every(([k, v]) => d[k] === v);
  const collection = {
    findOne: q => Promise.resolve(docs.find(d => matches(d, q)) || null),
    replaceOne: (q, doc) => { const i = docs.findIndex(d => matches(d, q)); if (i >= 0) docs[i] = doc; return Promise.resolve({}); }
  };
  return { docs, collection: () => collection };
}

function patch(resourceType, id, body) {
  return new Promise(done => {
    const req = { method: 'PATCH', url: `/r1-partymanagement/tmf-api/party/v4/${resourceType.toLowerCase()}/${id}`,
      headers: { host: 'x' }, swagger: { params: { id: { value: id } } }, body, resourceType };
    const res = { done, headers: {}, setHeader(k, v) { this.headers[k] = v; } };
    patchResource(req, res, `patch${resourceType}`);
  });
}

for (const [type, attr] of [['Individual', 'familyName'], ['Organization', 'tradingName']]) {
  const resource = type.toLowerCase();

  test(`PATCH ${resource} stores the change and keeps the id and href`, async () => {
    db = memoryDb([{ id: 'p1', href: `/${resource}/p1`, '@type': type, [attr]: 'X', _schema: compat.STORAGE_SCHEMA }]);
    sent.length = 0;
    published.length = 0;
    await patch(type, 'p1', { [attr]: 'Y' });
    assert.strictEqual(sent[0].status, 200, JSON.stringify(sent[0].body));
    assert.strictEqual(sent[0].body.id, 'p1');
    assert.match(sent[0].body.href, new RegExp(`/tmf-api/party/v4/${resource}/p1$`));
    assert.strictEqual(db.docs.length, 1);
    assert.strictEqual(db.docs[0].id, 'p1', 'the stored resource is not re-keyed');
    assert.strictEqual(db.docs[0].href, `/${resource}/p1`);
    assert.strictEqual(db.docs[0][attr], 'Y');
    assert.strictEqual(published.length, 1, 'one attribute value change event');
  });

  test(`PATCH ${resource} of an unknown id is a 404`, async () => {
    db = memoryDb([]);
    sent.length = 0;
    published.length = 0;
    await patch(type, 'nope', { [attr]: 'Y' });
    assert.strictEqual(sent[0].status, 404);
    assert.strictEqual(published.length, 0);
  });
}
