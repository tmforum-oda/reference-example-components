'use strict';

// Starts each API microservice as a local process and calls it over HTTP, with a real MongoDB.
// What to test is in api.test.config.json. For each resource:
//
//   type           the definition in the API's swagger.yaml, for example ServiceCatalog
//   path           the collection path, for example /serviceCatalog
//   create, patch  bodies that the API must accept. Leave out "patch" if the API has no PATCH
//   invalid        a body that the API must refuse with a 400 (optional)
//   dateAttribute  a date-time attribute that the service sets, to test the date filters (optional)
//   delete         false if the API has no DELETE
//
// The services need their dependencies (npm install). MONGODB_HOST and MONGODB_PORT choose the
// MongoDB; each run uses its own database and drops it at the end.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createRequire } = require('node:module');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const root = path.join(__dirname, '..');
const config = require('./api.test.config.json');
const COMPONENT = 'test-component';
const mongoHost = process.env.MONGODB_HOST || '127.0.0.1';
const mongoPort = process.env.MONGODB_PORT || '27017';
const database = 'api_test_' + process.pid;

const children = [];
const events = [];
let listener, listenerUrl, mongoClient, metricsUrl;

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

async function start(name, port, cwd) {
  const child = spawn(process.execPath, ['index.js'], {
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

// The event that the API specification defines for a change, or undefined if it has none
function eventName(service, type, changes) {
  return changes.map(change => type + change + 'Event').find(name => service.definitions[name]);
}

async function expectEvent(service, type, changes, id) {
  const name = eventName(service, type, changes);
  const about = e => Object.values(e.event).some(r => r.id === id);
  if (name) await until(name, () => events.find(e => e.eventType === name && about(e)));
  await sleep(200); // time for a duplicate, or for an event that the specification does not have
  const received = events.filter(about).map(e => e.eventType);
  events.length = 0;
  assert.deepEqual(received, name ? [name] : [], 'one event, named as in the specification');
}

before(async () => {
  listener = http.createServer((req, res) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => { events.push(JSON.parse(data)); res.statusCode = 204; res.end(); });
  });
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  listenerUrl = `http://127.0.0.1:${listener.address().port}/listener`;

  const first = createRequire(path.join(root, config.services[0].dir, 'index.js'));
  mongoClient = await first('mongodb').MongoClient.connect(`mongodb://${mongoHost}:${mongoPort}`,
    { useNewUrlParser: true, useUnifiedTopology: true, serverSelectionTimeoutMS: 5000 });

  if (config.metrics) {
    const port = await freePort();
    await start('metrics', port, path.join(root, config.metrics));
    metricsUrl = `http://127.0.0.1:${port}`;
  }
  for (const service of config.services) {
    const dir = path.join(root, service.dir);
    const swagger = createRequire(path.join(dir, 'index.js'))('js-yaml')
      .safeLoad(require('node:fs').readFileSync(path.join(dir, 'api', 'swagger.yaml'), 'utf8'));
    service.definitions = swagger.definitions;
    const port = await freePort();
    service.url = `http://127.0.0.1:${port}/${COMPONENT}${swagger.basePath.replace(/\/$/, '')}`;
    await start(service.dir, port, dir);

    // Twice, as the initialization job does after an upgrade
    const ids = [];
    for (let i = 0; i < 2; i++) {
      const hub = await call('POST', service.url + '/hub', { callback: listenerUrl });
      assert.equal(hub.status, 201, hub.text);
      ids.push(hub.body.id);
    }
    assert.equal(ids[0], ids[1], 'registering a listener again returns the existing one');
    if (metricsUrl) assert.equal((await call('POST', service.url + '/hub', { callback: metricsUrl + '/listener' })).status, 201);
  }
});

after(async () => {
  children.forEach(child => child.kill());
  if (listener) { listener.closeAllConnections(); listener.close(); }
  if (mongoClient) {
    await mongoClient.db(database).dropDatabase();
    await mongoClient.close();
  }
});

for (const service of config.services) {
  for (const resource of service.resources) {
    const { type } = resource;

    test(`${type}: create, read, change and delete, with one event for each write`, async () => {
      const collection = service.url + resource.path;
      const created = await call('POST', collection, resource.create);
      assert.equal(created.status, 201, created.text);
      const { id, href } = created.body;
      assert.ok(id && href, 'id and href are set');
      await expectEvent(service, type, ['Create'], id);
      let current = created.body;

      if (resource.patch) {
        const patched = await call('PATCH', `${collection}/${id}`, resource.patch);
        assert.equal(patched.status, 200, patched.text);
        assert.equal(patched.body.id, id, 'PATCH keeps the id');
        assert.equal(patched.body.href, href, 'PATCH keeps the href');
        for (const key of Object.keys(resource.patch)) assert.deepEqual(patched.body[key], resource.patch[key], key);
        const changes = ['state', 'status'].some(key => key in resource.patch) ? ['StateChange'] : [];
        await expectEvent(service, type, changes.concat('AttributeValueChange', 'Change'), id);
        assert.equal((await call('PATCH', `${collection}/no-such-id`, resource.patch)).status, 404);
        current = patched.body;
      }

      assert.deepEqual((await call('GET', `${collection}/${id}`)).body, current);
      assert.deepEqual((await call('GET', `${collection}?id=${id}`)).body, [current]);

      if (resource.delete !== false) {
        assert.equal((await call('DELETE', `${collection}/${id}`)).status, 204);
        await expectEvent(service, type, ['Delete'], id);
        assert.equal((await call('GET', `${collection}/${id}`)).status, 404);
        assert.equal((await call('DELETE', `${collection}/${id}`)).status, 404);
      }
    });

    if (resource.invalid) test(`${type}: an invalid request gets a 400 that says what is wrong`, async () => {
      const res = await call('POST', service.url + resource.path, resource.invalid);
      assert.equal(res.status, 400, res.text);
      assert.ok(res.body.message);
    });

    if (resource.dateAttribute) test(`${type}: the list can be filtered by date`, async () => {
      const collection = service.url + resource.path;
      const created = (await call('POST', collection, resource.create)).body;
      const value = created[resource.dateAttribute];
      assert.ok(value, resource.dateAttribute + ' is set');
      const found = async operator => (await call('GET', `${collection}?${resource.dateAttribute}${operator}${value}`))
        .body.some(r => r.id === created.id);
      assert.equal(await found('='), true);
      assert.equal(await found('>='), true);
      assert.equal(await found('<'), false);
    });
  }
}

if (config.metrics) test('Metrics count the events, at the path that the component exposes', async () => {
  const service = config.services[0];
  const { type, path: resourcePath, create } = service.resources[0];
  assert.equal((await call('POST', service.url + resourcePath, create)).status, 201);
  await until(type + ' in the metrics', async () =>
    (await call('GET', `${metricsUrl}/${COMPONENT}/metrics`)).text.includes(`NotificationEvent="${eventName(service, type, ['Create'])}"`));
});
