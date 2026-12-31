'use strict';

// The /hub event publisher (spec §3, rule 12), for any API: the first resource of
// compat.config.json, against a fake HUB collection.

const test = require('node:test');
const assert = require('node:assert');
const c = require('..');

const resource = Object.keys(c.RESOURCES)[0];
const info = c.RESOURCES[resource];
const api = c.CONFIG.apiName;
const lower = s => s.charAt(0).toLowerCase() + s.slice(1);

function fakeDb(listeners) {
  return {
    collection: () => ({
      find: filter => ({ toArray: async () => listeners.filter(l => filter._serviceGroup.$in.indexOf(l._serviceGroup) >= 0) })
    })
  };
}

function setup(listeners) {
  const sent = [];
  const events = c.createPublisher({ connect: async () => fakeDb(listeners), post: async (url, body) => { sent.push({ url, body }); }, log: () => {} });
  return { events, sent };
}

// the v4 event name: from the v4 specification when the v4 service names its events so (events.v4)
const v4Create = ((c.CONFIG.events || {}).v4 || []).length ? `${info.v4Def}CreateEvent` : `${info.v4Def}CreationNotification`;
const stored = () => c.v4ToV5(resource, { id: 'r-1', name: 'One' }, {}).doc;
const listeners = [
  { id: 'l4', callback: 'http://v4.test/cb', _serviceGroup: `${api}/v4` },                           // registered before dual-running
  { id: 'l4c', callback: 'http://v4.test/canvas', _serviceGroup: `tmf-api/${api}` },                  // the same, behind the Canvas's component prefix
  c.listenerDoc('v5', { callback: 'http://v5.test/cb' }, 'l5'),
  c.listenerDoc('v5', { callback: 'http://v5.test/only-delete', query: `eventType=${info.v5Def}DeleteEvent` }, 'l5d')
];

test('every listener gets one event in its own version', async () => {
  const { events, sent } = setup(listeners);
  const n = await events.publish({ resource, change: 'create', doc: stored(), versions: ['v4', 'v5'] });
  assert.strictEqual(n, 3, 'the delete-only listener is not notified of a create');
  const v4 = sent.find(s => s.url === 'http://v4.test/cb').body;
  assert.strictEqual(sent.find(s => s.url === 'http://v4.test/canvas').body.eventType, v4Create,
                     'a v4 listener registered through the Canvas gateway (group tmf-api/<apiName>) gets the v4 event');
  const v5 = sent.find(s => s.url === 'http://v5.test/cb').body;
  assert.strictEqual(v4.eventType, v4Create);
  assert.strictEqual(v4.event[lower(info.v4Def)].id, 'r-1');
  assert.strictEqual(v4.event[lower(info.v4Def)]._schema, undefined);
  assert.strictEqual(v5.eventType, `${info.v5Def}CreateEvent`);
  assert.strictEqual(v5['@type'], v5.eventType);
  assert.strictEqual(v5.event[lower(info.v5Def)]['@type'], info.v5Def);
});

test('versions limits the listeners: the v4 service notifies only v5 listeners', async () => {
  const { events, sent } = setup(listeners);
  await events.publish({ resource, change: 'delete', doc: stored(), versions: ['v5'] });
  assert.deepStrictEqual(sent.map(s => s.url).sort(), ['http://v5.test/cb', 'http://v5.test/only-delete']);
});

test('a v5 event the OAS does not define is not sent', async () => {
  const names = (c.CONFIG.events || {}).v5 || [];
  const missing = ['create', 'delete'].find(k => names.length && names.indexOf(info.v5Def + (k === 'create' ? 'CreateEvent' : 'DeleteEvent')) < 0);
  if (!missing) return;   // this API defines both
  const { events, sent } = setup(listeners);
  await events.publish({ resource, change: missing, doc: stored(), versions: ['v5'] });
  assert.strictEqual(sent.length, 0);
});

test('a failing listener does not stop the others, and publish never rejects', async () => {
  const sent = [];
  const events = c.createPublisher({
    connect: async () => fakeDb(listeners),
    post: async (url, body) => { if (url.startsWith('http://v4')) throw new Error('down'); sent.push(url); },
    log: () => {}
  });
  assert.strictEqual(await events.publish({ resource, change: 'create', doc: stored() }), 1);
  const broken = c.createPublisher({ connect: async () => { throw new Error('no db'); }, log: () => {} });
  assert.strictEqual(await broken.publish({ resource, change: 'create', doc: stored() }), 0);
});
