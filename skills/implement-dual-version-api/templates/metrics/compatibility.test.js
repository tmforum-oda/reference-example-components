'use strict';

// Run with: npm test (needs Node 18+ for node:test; the image itself runs on Node 10)
const test = require('node:test');
const assert = require('node:assert');
const client = require('prom-client');
const compat = require('./compatibility');

// Any API: the first codes and resources of this component's lists
const ERR = compat.ERROR_CODES[0];
const ERR2 = compat.ERROR_CODES[compat.ERROR_CODES.length - 1];
const W = 'W-V5ONLY-ATTR';
const W2 = compat.WARNING_CODES.find(c => c !== W) || W;
const R = compat.RESOURCES[0];
const R2 = compat.RESOURCES[compat.RESOURCES.length - 1];

function fakeRes() {
  const res = { statusCode: 200, body: undefined };
  res.status = function (c) { res.statusCode = c; return res; };
  res.send = function (b) { res.body = b; return res; };
  res.end = function () { return res; };
  return res;
}

function setup() {
  const register = new client.Registry();
  const counter = compat.createCompatibilityCounter(client, 'r1_productcatalogmanagement', register);
  return { register, handler: compat.compatibilityHandler(counter) };
}

async function valueOf(register, labels) {
  const metric = await register.getSingleMetric('r1_productcatalogmanagement_@@api@@_compatibility_total').get();
  const match = metric.values.find(v => Object.keys(labels).every(k => v.labels[k] === labels[k]));
  return match ? match.value : 0;
}

test('kind is derived from the code', () => {
  assert.strictEqual(compat.kindOf(ERR), 'error');
  assert.strictEqual(compat.kindOf(W), 'warning');
  assert.strictEqual(compat.kindOf('nonsense'), undefined);
});

test('a single report increments the counter with bounded labels', async () => {
  const { register, handler } = setup();
  const res = fakeRes();
  handler({ body: { code: W, kind: 'warning', resource: R2, operation: 'read' } }, res);
  assert.strictEqual(res.statusCode, 204);
  assert.strictEqual(await valueOf(register, { code: W, resource: R2, operation: 'read', kind: 'warning' }), 1);
});

test('a batch with counts is applied in full', async () => {
  const { register, handler } = setup();
  const res = fakeRes();
  handler({ body: [
    { code: W2, resource: R, operation: 'list', count: 7 },
    { code: ERR2, resource: R2, operation: 'patch' }
  ] }, res);
  assert.strictEqual(res.statusCode, 204);
  assert.strictEqual(await valueOf(register, { code: W2 }), 7);
  assert.strictEqual(await valueOf(register, { code: ERR2, kind: 'error' }), 1);
});

test('a batch with one bad report changes nothing', async () => {
  const { register, handler } = setup();
  const res = fakeRes();
  handler({ body: [
    { code: W2, resource: R, operation: 'list' },
    { code: W2, resource: R + '/6b1d', operation: 'read' }
  ] }, res);
  assert.strictEqual(res.statusCode, 400);
  assert.match(res.body.error, /report 1: unknown resource/);
  assert.strictEqual(await valueOf(register, { code: W2 }), 0);
});

test('invalid label values and counts are rejected with a reason', () => {
  const cases = [
    [{ code: 'X', resource: R, operation: 'read' }, /unknown code/],
    [{ code: W, kind: 'error', resource: R, operation: 'read' }, /is a warning, not a error/],
    [{ code: W, resource: R, operation: 'delete' }, /unknown operation/],
    [{ code: W, resource: R, operation: 'read', count: 0 }, /count must be/],
    [{ code: W, resource: R, operation: 'read', count: 1.5 }, /count must be/],
    ['text', /must be an object/]
  ];
  for (const [report, expected] of cases) {
    assert.match(compat.validateReport(report).error, expected);
  }
});

test('an empty batch is rejected', () => {
  const { handler } = setup();
  const res = fakeRes();
  handler({ body: [] }, res);
  assert.strictEqual(res.statusCode, 400);
});
