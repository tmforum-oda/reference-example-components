'use strict';

// PATCH /individual/{id} and /organization/{id} (chart 1.0.4). The body of a PATCH has no
// id, so processCommonAttributes mints a new id and href, and $set used to re-key the
// stored resource under them: the findOne that followed found nothing and the request
// failed with a 500. The real processCommonAttributes runs here; MongoDB, uuid and the
// other utils are stubbed, so no service is needed:  npm test (node --test)

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const Module = require('module');

const root = path.join(__dirname, '..');
const utils = path.join(root, 'utils');

// uuid and mongodb are not installed for the unit tests
let minted = 0;
const fakes = { uuid: { v4: () => `minted-${++minted}` }, mongodb: { MongoClient: function () {} } };
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return fakes[request] ? `fake:${request}` : resolve.call(this, request, ...rest);
};
for (const [name, exports] of Object.entries(fakes)) {
  require.cache[`fake:${name}`] = { id: `fake:${name}`, filename: `fake:${name}`, loaded: true, exports };
}

function stub(name, exports) {
  const file = require.resolve(path.join(utils, name));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

const sent = [];
const published = [];
let db;

const typedef = { properties: { id: {}, href: {}, '@type': {}, name: {}, familyName: {} } };
stub('swaggerUtils', {
  getPayload: req => Promise.resolve(req.body),
  getResponseType: req => req.resourceType,
  getPayloadType: req => `${req.resourceType}_Update`,
  getPayloadSchema: () => ({}),
  getTypeDefinition: () => typedef,
  updateQueryServiceType: q => q,
  updatePayloadServiceType: p => p,
  cleanPayloadServiceType: p => { delete p._serviceType; return p; }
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
stub('listResource', { listResource: () => {} });
stub('retrieveResource', { retrieveResource: () => {} });
stub('ruleUtils', { validateRequest: (req, op, payload) => Promise.resolve(payload) });
stub('operations', { processAssignmentRules: (op, payload) => Promise.resolve(payload) });
const operationsUtils = require(path.join(utils, 'operationsUtils'));
stub('operationsUtils', Object.assign({}, operationsUtils, { traverse: (req, schema, payload) => Promise.resolve(payload) }));

function memoryDb(docs) {
  const matches = (d, q) => Object.entries(q).every(([k, v]) => d[k] === v);
  const collection = {
    findOne: q => Promise.resolve(docs.find(d => matches(d, q)) || null),
    updateOne: (q, { $set }) => { const d = docs.find(x => matches(x, q)); if (d) Object.assign(d, $set); return Promise.resolve({}); }
  };
  return { docs, collection: () => collection };
}

function patch(service, op, resourceType, id, body) {
  return new Promise(done => {
    const req = { method: 'PATCH', url: `/r1-partymanagement/tmf-api/party/v4/${resourceType.toLowerCase()}/${id}`,
      headers: { host: 'x' }, swagger: { params: { id: { value: id } } }, body, resourceType };
    require(path.join(root, 'service', service))[op](req, { done }, () => {});
  });
}

const cases = [
  ['IndividualService', 'patchIndividual', 'Individual', 'familyName'],
  ['OrganizationService', 'patchOrganization', 'Organization', 'name']
];

for (const [service, op, type, attr] of cases) {
  test(`${op} updates the ${type} and keeps its id and href`, async () => {
    const href = `/r1-partymanagement/tmf-api/party/v4/${type.toLowerCase()}/p1`;
    db = memoryDb([{ id: 'p1', href, [attr]: 'X' }]);
    sent.length = 0;
    published.length = 0;
    await patch(service, op, type, 'p1', { [attr]: 'Y' });
    assert.strictEqual(sent[0].status, 200);
    assert.strictEqual(sent[0].body.id, 'p1');
    assert.strictEqual(db.docs[0].id, 'p1', 'the stored resource is not re-keyed');
    assert.strictEqual(db.docs[0].href, href);
    assert.strictEqual(db.docs[0][attr], 'Y');
    assert.strictEqual(published.length, 1, 'one attribute value change event');
  });

  test(`${op} of an unknown id is a 404, not a 500`, async () => {
    db = memoryDb([]);
    sent.length = 0;
    published.length = 0;
    await patch(service, op, type, 'nope', { [attr]: 'Y' });
    assert.strictEqual(sent[0].status, 404);
    assert.strictEqual(published.length, 0);
  });
}
