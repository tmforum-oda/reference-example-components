'use strict';

// Generic tests of the v5 service, for any API (service.config.json): every resource's
// create / retrieve / list / patch / delete with response validation on, /hub
// registration, and the events each listener gets. Uses the in-memory store.
// The API's own tests (written by hand, for its matrix rows) sit beside this file.

const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../app');
const { memoryStore } = require('../utils/store');
const { config, basePathFor } = require('../utils/config');
const { loadOfficialSpec, listOperations } = require('../utils/spec');
const compat = require('../utils/compat');
const { sampler } = require('./sample');

const COMPONENT = 'r1-generic-test';
const BASE = basePathFor(COMPONENT);
const sample = sampler(loadOfficialSpec());
const store = memoryStore();
const sent = [];
let server;
let origin;

test.before(async () => {
  server = createApp({ componentName: COMPONENT, store, validateResponses: true, log: () => {},
    post: async (url, body) => { sent.push({ url, body }); } }).listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

async function call(method, path, body, contentType = 'application/json') {
  const res = await fetch(origin + BASE + path, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': contentType },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch (e) { json = undefined; }
  return { status: res.status, json, text, headers: res.headers };
}

// events are published after the response: wait for them
async function settle() { await new Promise(r => setTimeout(r, 50)); }

const names = Object.keys(config.resources);
const OPS = new Set(listOperations(loadOfficialSpec()).map(o => o.operationId));

test('the entry point lists the operations under the component base path', async () => {
  const r = await call('GET', '');
  assert.strictEqual(r.status, 200, r.text);
  assert.strictEqual(r.json._links.self.version, config.version);
  const first = config.resources[names[0]];
  assert.strictEqual(r.json._links['create' + names[0]].href, `${BASE}/${first.segment}`);
});

for (const name of names) {
  const info = config.resources[name];
  test(`${name}: create, retrieve, list, patch and delete (responses valid against the OAS)`, async () => {
    const c = await call('POST', `/${info.segment}`, sample(name));
    assert.strictEqual(c.status, 201, c.text);
    assert.strictEqual(c.json.href, `${BASE}/${info.segment}/${c.json.id}`);
    assert.strictEqual(c.json._schema, undefined);
    const stored = store.collections[info.collection].find(d => d.id === c.json.id);
    assert.strictEqual(stored._schema, config.storageSchema);
    assert.strictEqual(stored.href, `/${info.key}/${c.json.id}`, 'href stored version-neutral');
    if (info.baseType) assert.strictEqual(c.json['@baseType'], info.baseType);

    const g = await call('GET', `/${info.segment}/${c.json.id}`);
    assert.strictEqual(g.status, 200, g.text);

    const l = await call('GET', `/${info.segment}?id=${c.json.id}`);
    assert.strictEqual(l.status, 200, l.text);
    assert.strictEqual(l.json.length, 1);
    assert.strictEqual(l.headers.get('x-total-count'), '1');

    if (OPS.has('patch' + name)) {
      const p = await call('PATCH', `/${info.segment}/${c.json.id}`, { '@type': name }, 'application/merge-patch+json');
      assert.strictEqual(p.status, 200, p.text);
    }
    if (!OPS.has('delete' + name)) return;
    assert.strictEqual((await call('DELETE', `/${info.segment}/${c.json.id}`)).status, 204);
    assert.strictEqual((await call('GET', `/${info.segment}/${c.json.id}`)).status, 404);
  });
}

test('/hub: registering is idempotent, and DELETE /hub/{id} removes the listener', async () => {
  const a = await call('POST', '/hub', { '@type': 'Hub', callback: 'http://listener.test/a' });
  assert.strictEqual(a.status, 201, a.text);
  assert.ok(a.json.id);
  const again = await call('POST', '/hub', { '@type': 'Hub', callback: 'http://listener.test/a' });
  assert.strictEqual(again.json.id, a.json.id, 'the same listener');
  assert.strictEqual(store.collections[compat.HUB].filter(l => l.callback === 'http://listener.test/a').length, 1);
  const stored = store.collections[compat.HUB].find(l => l.id === a.json.id);
  assert.strictEqual(stored._apiVersion, 'v5');
  assert.strictEqual(stored._serviceGroup, `${config.apiName}/v5`);
  assert.strictEqual((await call('DELETE', `/hub/${a.json.id}`)).status, 204);
  assert.strictEqual((await call('DELETE', `/hub/${a.json.id}`)).status, 404);
});

test('every listener gets each change once, in its own version', async () => {
  const name = names[0];
  const info = config.resources[name];
  const lower = s => s.charAt(0).toLowerCase() + s.slice(1);
  const v5 = await call('POST', '/hub', { '@type': 'Hub', callback: 'http://listener.test/v5' });
  // a v4 listener, as the v4 service registers it (it has no _apiVersion)
  store.collections[compat.HUB].push({ _id: 'v4-listener', id: 'l4', callback: 'http://listener.test/v4', _serviceGroup: `${config.apiName}/v4` });
  sent.length = 0;

  const c = await call('POST', `/${info.segment}`, sample(name));
  assert.strictEqual(c.status, 201, c.text);
  await settle();
  const toV5 = sent.filter(s => s.url === 'http://listener.test/v5');
  if (config.events.indexOf(name + 'CreateEvent') >= 0) {
    assert.strictEqual(toV5.length, 1);
    assert.strictEqual(toV5[0].body.eventType, name + 'CreateEvent');
    assert.strictEqual(toV5[0].body.event[lower(name)].id, c.json.id);
    assert.strictEqual(toV5[0].body.event[lower(name)].href, c.json.href, 'the v5 href');
  } else {
    assert.strictEqual(toV5.length, 0, 'the OAS defines no create event');
  }
  const toV4 = sent.filter(s => s.url === 'http://listener.test/v4');
  if (compat.DUAL) {
    const v4Def = compat.RESOURCES[info.key].v4Def;
    assert.strictEqual(toV4.length, 1, 'a v4 listener gets v4 events from the v5 service');
    assert.strictEqual(toV4[0].body.eventType, v4Def + (((compat.CONFIG.events || {}).v4 || []).length ? 'CreateEvent' : 'CreationNotification'));
  } else {
    assert.strictEqual(toV4.length, 0, 'v5 only: no v4 events');
  }

  sent.length = 0;
  assert.strictEqual((await call('DELETE', `/${info.segment}/${c.json.id}`)).status, 204);
  await settle();
  if (config.events.indexOf(name + 'DeleteEvent') >= 0) {
    assert.deepStrictEqual(sent.filter(s => s.url === 'http://listener.test/v5').map(s => s.body.eventType), [name + 'DeleteEvent']);
  }
  await call('DELETE', `/hub/${v5.json.id}`);
  store.collections[compat.HUB] = store.collections[compat.HUB].filter(l => l.id !== 'l4');
});

test('without a database, the operations answer 501', async () => {
  const bare = createApp({ componentName: COMPONENT }).listen(0);
  await new Promise(resolve => bare.once('listening', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${bare.address().port}${BASE}/${config.resources[names[0]].segment}`);
    assert.strictEqual(res.status, 501);
    assert.match((await res.json()).message, /without a database/);
  } finally { bare.close(); }
});
