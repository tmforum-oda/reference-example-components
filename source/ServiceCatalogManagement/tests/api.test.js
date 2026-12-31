'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createRequire } = require('node:module');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const root = path.join(__dirname, '..');
const COMPONENT = 'test-servicecatalogmanagement';
const mongoHost = process.env.MONGODB_HOST || '127.0.0.1';
const mongoPort = process.env.MONGODB_PORT || '27017';
const database = 'svcat_test_' + process.pid;

const services = {
  catalog: { dir: 'serviceCatalogMicroservice/implementation', api: 'serviceCatalogManagement' },
  quality: { dir: 'serviceQualityManagementMicroservice/implementation', api: 'serviceQualityManagement' },
  process: { dir: 'processFlowMicroservice/implementation', api: 'processFlowManagement' }
};
const children = [];
const events = [];
let listener, listenerUrl, mongoClient;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(what, check) {
  for (let i = 0; i < 100; i++) {
    const result = await check();
    if (result) return result;
    await sleep(100);
  }
  assert.fail('Timed out waiting for ' + what);
}

function freePort() {
  return new Promise(resolve => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch (e) { json = undefined; }
  return { status: res.status, body: json, text };
}

async function start(name, port, file, cwd) {
  const child = spawn(process.execPath, [file], {
    cwd, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, {
      PORT: String(port), COMPONENT_NAME: COMPONENT, NODE_ENV: 'production', NO_PROXY: '127.0.0.1',
      MONGODB_HOST: mongoHost, MONGODB_PORT: mongoPort, MONGODB_DATABASE: database
    })
  });
  let output = '';
  child.stdout.on('data', data => { output += data; });
  child.stderr.on('data', data => { output += data; });
  children.push(child);
  await until(name + ' to start', async () => {
    assert.equal(child.exitCode, null, name + ' stopped:\n' + output);
    return fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false);
  });
}

// The event of the given type for the resource with the given id
function event(type, id) {
  const matches = e => e.eventType === type && Object.values(e.event).some(r => r.id === id);
  return until(type, () => events.find(matches));
}

before(async () => {
  listener = http.createServer((req, res) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => { events.push(JSON.parse(data)); res.statusCode = 204; res.end(); });
  });
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  listenerUrl = `http://127.0.0.1:${listener.address().port}/listener`;

  const { MongoClient } = createRequire(path.join(root, services.catalog.dir, 'index.js'))('mongodb');
  mongoClient = await MongoClient.connect(`mongodb://${mongoHost}:${mongoPort}`,
    { useNewUrlParser: true, useUnifiedTopology: true, serverSelectionTimeoutMS: 5000 });

  await Promise.all(Object.entries(services).map(async ([name, service]) => {
    const port = await freePort();
    service.url = `http://127.0.0.1:${port}/${COMPONENT}/tmf-api/${service.api}/v4`;
    await start(name, port, 'index.js', path.join(root, service.dir));
    const hub = await call('POST', service.url + '/hub', { callback: listenerUrl });
    assert.equal(hub.status, 201, hub.text);
  }));
});

after(async () => {
  children.forEach(child => child.kill());
  if (listener) listener.close();
  if (mongoClient) {
    await mongoClient.db(database).dropDatabase();
    await mongoClient.close();
  }
});

const crud = [
  ['catalog', 'ServiceCatalog', { name: 'Catalog' }, 'Change'],
  ['catalog', 'ServiceCategory', { name: 'Category' }, 'Change'],
  ['catalog', 'ServiceCandidate', { name: 'Candidate', serviceSpecification: { id: 's1' } }, 'Change'],
  ['catalog', 'ServiceSpecification', { name: 'Specification' }, 'Change'],
  ['quality', 'ServiceLevelObjective',
    { name: 'Objective', conformanceComparator: '>', conformanceTarget: '32', serviceLevelObjectiveParameter: {} }, 'AttributeValueChange'],
  ['quality', 'ServiceLevelSpecification',
    { name: 'Level', relatedServiceLevelObjective: [{ id: 'o1' }] }, 'AttributeValueChange']
];

for (const [service, type, payload, change] of crud) {
  test(`${type}: create, read, patch and delete, with an event for each write`, async () => {
    const collection = services[service].url + '/' + type[0].toLowerCase() + type.slice(1);

    const created = await call('POST', collection, payload);
    assert.equal(created.status, 201, created.text);
    const { id, href } = created.body;
    assert.ok(id && href);
    await event(type + 'CreateEvent', id);

    const patched = await call('PATCH', `${collection}/${id}`, { name: 'New name' });
    assert.equal(patched.status, 200, patched.text);
    assert.equal(patched.body.id, id, 'PATCH must keep the id');
    assert.equal(patched.body.href, href, 'PATCH must keep the href');
    assert.equal(patched.body.name, 'New name');
    if (created.body.lastUpdate) assert.ok(patched.body.lastUpdate >= created.body.lastUpdate);
    await event(type + change + 'Event', id);

    const read = await call('GET', `${collection}/${id}`);
    assert.equal(read.status, 200);
    assert.deepEqual(read.body, patched.body);
    const listed = await call('GET', `${collection}?id=${id}`);
    assert.deepEqual(listed.body, [patched.body]);

    assert.equal((await call('DELETE', `${collection}/${id}`)).status, 204);
    const deleted = await event(type + 'DeleteEvent', id);
    assert.deepEqual(Object.values(deleted.event)[0], patched.body);

    assert.equal((await call('GET', `${collection}/${id}`)).status, 404);
    assert.equal((await call('PATCH', `${collection}/${id}`, { name: 'x' })).status, 404);
    assert.equal((await call('DELETE', `${collection}/${id}`)).status, 404);
  });
}

for (const type of ['importJob', 'exportJob']) {
  test(`${type}: create, read and delete`, async () => {
    const collection = `${services.catalog.url}/${type}`;
    const created = await call('POST', collection, { url: 'http://example.com/catalog.json' });
    assert.equal(created.status, 201, created.text);
    assert.equal((await call('GET', `${collection}/${created.body.id}`)).status, 200);
    assert.equal((await call('DELETE', `${collection}/${created.body.id}`)).status, 204);
    assert.equal((await call('GET', `${collection}/${created.body.id}`)).status, 404);
  });
}

test('ServiceSpecification: accepts the full TMF633 schema and sets the mandatory defaults', async () => {
  const url = services.catalog.url + '/serviceSpecification';
  const full = {
    '@type': 'CustomerFacingServiceSpecification',
    name: 'Broadband',
    attachment: [{ name: 'Data sheet', url: 'http://example.com/a.pdf', attachmentType: 'document' }],
    constraint: [{ id: 'c1', name: 'Constraint' }],
    entitySpecRelationship: [{ id: 'e1', relationshipType: 'dependency' }],
    featureSpecification: [{ name: 'Feature', isEnabled: true, featureSpecCharacteristic: [{ name: 'f', valueType: 'string' }] }],
    relatedParty: [{ id: 'p1', name: 'Owner', role: 'owner', '@referredType': 'Organization' }],
    resourceSpecification: [{ id: 'r1', name: 'Router' }],
    serviceLevelSpecification: [{ id: 'l1', name: 'Gold' }],
    serviceSpecRelationship: [{ id: 's1', relationshipType: 'dependency' }],
    specCharacteristic: [{
      name: 'downloadSpeed', valueType: 'number', configurable: true,
      characteristicValueSpecification: [{ valueType: 'number', unitOfMeasure: 'Mbps', isDefault: true, value: { value: 100 } }]
    }],
    targetEntitySchema: { '@type': 'Broadband', '@schemaLocation': 'http://example.com/schema.json' }
  };
  const created = await call('POST', url, full);
  assert.equal(created.status, 201, created.text);
  for (const key of Object.keys(full)) assert.deepEqual(created.body[key], full[key], key);
  assert.equal(created.body.isBundle, false);
  assert.equal(created.body.lifecycleStatus, 'In design');

  const patched = await call('PATCH', `${url}/${created.body.id}`, { specCharacteristic: [{ name: 'uploadSpeed' }] });
  assert.equal(patched.status, 200, patched.text);
  assert.deepEqual(patched.body.specCharacteristic, [{ name: 'uploadSpeed' }]);
});

test('Invalid requests get a 400 that says what is wrong', async () => {
  const url = services.catalog.url + '/serviceSpecification';
  const { id } = (await call('POST', url, { name: 'Valid' })).body;
  for (const [method, target, body] of [
    ['POST', url, {}],
    ['POST', url, { name: 'x', unknown: 1 }],
    ['PATCH', `${url}/${id}`, { isBundle: 'not a boolean' }],
    ['PATCH', `${url}/${id}`, { id: 'another id' }]
  ]) {
    const res = await call(method, target, body);
    assert.equal(res.status, 400, JSON.stringify(body) + ' ' + res.text);
    assert.ok(res.body.message);
  }
});

test('Lists can be filtered by date', async () => {
  const url = services.catalog.url + '/serviceCatalog';
  const { id, lastUpdate } = (await call('POST', url, { name: 'Dated' })).body;
  const ids = async query => (await call('GET', `${url}?${query}`)).body.map(r => r.id);
  assert.ok((await ids('lastUpdate=' + lastUpdate)).includes(id));
  assert.ok((await ids('lastUpdate>=' + lastUpdate)).includes(id));
  assert.ok(!(await ids('lastUpdate<' + lastUpdate)).includes(id));
});

test('Registering the same listener again does not duplicate it, and it can be removed', async () => {
  const hub = services.catalog.url + '/hub';
  const listenerBody = { callback: listenerUrl + '?second' };
  const first = await call('POST', hub, listenerBody);
  const second = await call('POST', hub, listenerBody);
  assert.equal(second.status, 201);
  assert.equal(second.body.id, first.body.id);
  assert.equal((await call('DELETE', `${hub}/${first.body.id}`)).status, 204);
  assert.equal((await call('DELETE', `${hub}/${first.body.id}`)).status, 404);
});

test('ProcessFlow and its TaskFlows', async () => {
  const url = services.process.url + '/processFlow';
  const created = await call('POST', url, { processFlowSpecification: 'Onboarding' });
  assert.equal(created.status, 201, created.text);
  const { id } = created.body;
  assert.equal(created.body.state, 'active');
  await event('ProcessFlowCreateEvent', id);

  // TMF701 has no operation to create a TaskFlow
  await mongoClient.db(database).collection('TaskFlow').insertMany([
    { id: 't1', _processFlowId: id, taskFlowSpecification: 'Check', state: 'new' },
    { id: 't2', _processFlowId: 'another', taskFlowSpecification: 'Check', state: 'new' }
  ]);
  const tasks = await call('GET', `${url}/${id}/taskFlow`);
  assert.deepEqual(tasks.body, [{ id: 't1', taskFlowSpecification: 'Check', state: 'new' }]);
  assert.equal((await call('GET', `${url}/${id}/taskFlow/t2`)).status, 404);
  const patched = await call('PATCH', `${url}/${id}/taskFlow/t1`, { state: 'completed' });
  assert.equal(patched.status, 200, patched.text);
  assert.deepEqual(patched.body, { id: 't1', taskFlowSpecification: 'Check', state: 'completed' });
  await event('TaskFlowStateChangeEvent', 't1');

  assert.equal((await call('DELETE', `${url}/${id}`)).status, 204);
  await event('ProcessFlowDeleteEvent', id);
  assert.equal((await call('GET', `${url}/${id}`)).status, 404);
});

test('Metrics count the events, at the path that the component exposes', async () => {
  // The metrics service always listens on port 4000
  await start('metrics', 4000, 'index.js', path.join(root, 'openMetricsMicroservice'));
  const hub = await call('POST', services.catalog.url + '/hub', { callback: 'http://127.0.0.1:4000/listener' });
  assert.equal(hub.status, 201, hub.text);
  const url = services.catalog.url + '/serviceCategory';
  const { id } = (await call('POST', url, { name: 'Counted' })).body;
  await call('DELETE', `${url}/${id}`);
  for (const metricsPath of [`/${COMPONENT}/metrics`, '/metrics']) {
    for (const name of ['ServiceCategoryCreateEvent', 'ServiceCategoryDeleteEvent']) {
      await until(name + ' at ' + metricsPath, async () =>
        (await call('GET', 'http://127.0.0.1:4000' + metricsPath)).text
          .includes(`servicecatalogmanagement_api_counter{NotificationEvent="${name}"} 1`));
    }
  }
});
