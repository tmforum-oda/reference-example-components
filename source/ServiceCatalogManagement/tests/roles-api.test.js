'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createRequire } = require('node:module');
const http = require('node:http');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

// Role-based access to the component's TMF672 API, with a stand-in for Keycloak.
const service = path.join(__dirname, '../../ProductCatalog/permissionSpecificationSetMicroservice/implementation');
const serviceRequire = createRequire(path.join(service, 'index.js'));
const jose = serviceRequire('jose');

const COMPONENT = 'test-servicecatalogmanagement';
const BASE = `/${COMPONENT}/rolesAndPermissionsManagement/v5`;
const ISSUER = 'http://keycloak.test/realms/odari';
const INTERNAL_ISSUER = 'http://keycloak.internal/realms/odari';
const ADMIN = 'permissionsAdministrator';
const mongoHost = process.env.MONGODB_HOST || '127.0.0.1';
const mongoPort = process.env.MONGODB_PORT || '27017';
const database = 'svcat_roles_test_' + process.pid;

const children = [];
const events = [];
let support, supportUrl, secretDir, mongoClient, keys, open, logged, enforced;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(what, check) {
  for (let i = 0; i < 150; i++) {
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

async function start(env) {
  const port = await freePort();
  const instance = { root: `http://127.0.0.1:${port}`, output: '' };
  instance.url = instance.root + BASE;
  const child = spawn(process.execPath, ['index.js'], {
    cwd: service, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, {
      PORT: String(port), COMPONENT_NAME: COMPONENT, NODE_ENV: 'production', NO_PROXY: '127.0.0.1',
      MONGODB_HOST: mongoHost, MONGODB_PORT: mongoPort, MONGODB_DATABASE: database
    }, env && { AUTHORIZATION_ISSUER: ISSUER + ',' + INTERNAL_ISSUER, AUTHORIZATION_JWKS_URL: supportUrl + '/certs',
      AUTHORIZATION_ROLES_CLAIM: `resource_access.${COMPONENT}.roles`, AUTHORIZATION_ADMIN_ROLE: ADMIN,
      COMPONENT_CLIENT_TOKEN_URL: supportUrl + '/token', COMPONENT_CLIENT_DIR: secretDir }, env)
  });
  child.stdout.on('data', data => { instance.output += data; });
  child.stderr.on('data', data => { instance.output += data; });
  children.push(child);
  await until('the service to start', async () => {
    assert.equal(child.exitCode, null, 'the service stopped:\n' + instance.output);
    return fetch(instance.url).then(res => res.status === 200, () => false);
  });
  return instance;
}

const token = roles => new jose.SignJWT({ typ: 'Bearer', resource_access: { [COMPONENT]: { roles } } })
  .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(ISSUER).setAudience(COMPONENT)
  .setSubject('user').setIssuedAt().setExpirationTime('5m').sign(keys.privateKey);

// Like Keycloak: a token for the component itself does not have the component in its audience
const own = (subject = 'service-account', client = COMPONENT, issuer = INTERNAL_ISSUER) => new jose.SignJWT({ typ: 'Bearer', azp: client })
  .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(issuer).setAudience('account')
  .setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(keys.privateKey);

async function call(method, url, { roles, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (roles) headers.Authorization = 'Bearer ' + await token(roles);
  const res = await fetch(url, { method, headers, body: body && JSON.stringify(body) });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch (e) { json = undefined; }
  return { status: res.status, headers: res.headers, body: json, text };
}

const permission = (fn, action, more) => ({ '@type': 'PermissionSpecification', name: `${fn}:${action}`, function: fn, action, ...more });
const limit = value => ({ specificationCharacteristic: [{ '@type': 'CharacteristicSpecification', name: 'organizationId', valueType: 'string',
  characteristicValueSpecification: [{ '@type': 'StringCharacteristicValueSpecification', valueType: 'string', value }] }] });
const set = (name, ...permissionSpecification) => ({ '@type': 'PermissionSpecificationSet', name, involvementRole: name, permissionSpecification });
const SETS = '/permissionSpecificationSet';
const create = async (...args) => {
  const res = await call('POST', enforced.url + SETS, { roles: [ADMIN], body: set(...args) });
  assert.equal(res.status, 201, res.text);
  return res.body;
};

before(async () => {
  keys = await jose.generateKeyPair('RS256');
  const jwk = { ...await jose.exportJWK(keys.publicKey), kid: 'k1', alg: 'RS256', use: 'sig' };
  support = http.createServer((req, res) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', async () => {
      if (req.url === '/token') return res.end(JSON.stringify({ access_token: await own(), expires_in: 300 }));
      if (req.method === 'POST') events.push(JSON.parse(data));
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(req.url === '/certs' ? { keys: [jwk] } : {}));
    });
  });
  await new Promise(resolve => support.listen(0, '127.0.0.1', resolve));
  supportUrl = 'http://127.0.0.1:' + support.address().port;
  secretDir = fs.mkdtempSync(path.join(os.tmpdir(), 'component-client-'));
  fs.writeFileSync(path.join(secretDir, 'client_id'), COMPONENT);
  fs.writeFileSync(path.join(secretDir, 'client_secret'), 'secret');
  mongoClient = await serviceRequire('mongodb').MongoClient.connect(`mongodb://${mongoHost}:${mongoPort}`, { useNewUrlParser: true, useUnifiedTopology: true });

  // One at a time, because each writes its API description to the same file when it starts
  open = await start();
  logged = await start({ AUTHORIZATION_MODE: 'log' });
  enforced = await start({ AUTHORIZATION_MODE: 'enforce' });
});

after(async () => {
  children.forEach(child => child.kill());
  if (support) support.close();
  if (secretDir) fs.rmSync(secretDir, { recursive: true });
  if (mongoClient) {
    await mongoClient.db(database).dropDatabase();
    await mongoClient.close();
  }
});

test('without a mode, no request needs a token', async () => {
  const made = await call('POST', open.url + SETS, { body: set('open', permission('ServiceCatalog', 'Read')) });
  assert.equal(made.status, 201);
  assert.equal((await call('GET', open.url + SETS)).status, 200);
  assert.equal((await call('DELETE', open.url + SETS + '/' + made.body.id)).status, 204);
});

test('log mode refuses nothing and writes what it would refuse', async () => {
  assert.equal((await call('GET', logged.url + SETS)).status, 200);
  assert.match(logged.output, /"outcome":"refused with 401/);
});

test('everything but the open paths needs a token', async () => {
  const id = '/some-id';
  const requests = [['GET', SETS], ['HEAD', SETS], ['POST', SETS], ['GET', SETS + id], ['PATCH', SETS + id], ['DELETE', SETS + id],
    ['GET', '/hub' + id], ['DELETE', '/hub' + id], ['GET', SETS + '/'], ['GET', SETS.toUpperCase()], ['GET', '/%70ermissionSpecificationSet'],
    ['POST', '/HUB'], ['GET', '/hub/../permissionSpecificationSet'], ['GET', '/unknown']];
  for (const [method, url] of requests) {
    const res = await call(method, enforced.url + url, method === 'POST' || method === 'PATCH' ? { body: set('x') } : {});
    assert.equal(res.status, 401, method + ' ' + url);
    assert.equal(res.headers.get('www-authenticate'), 'Bearer');
  }
  assert.equal((await call('GET', enforced.root + '//' + BASE.slice(1) + SETS)).status, 401);
});

test('the API description needs no token', async () => {
  for (const url of [enforced.url, enforced.root + '/api-docs', enforced.root + '/docs/']) {
    assert.equal((await call('GET', url)).status, 200, url);
  }
});

test('Read and ReadWrite allow reading every set, and only the administrator role allows changing', async () => {
  await create('reader', permission('PermissionSpecificationSet', 'Read'));
  await create('writer', permission('PermissionSpecificationSet', 'readwrite'));
  await create('catalogs', permission('ServiceCatalog', 'ReadWrite', limit('*')));
  await create('limited', permission('PermissionSpecificationSet', 'ReadWrite', limit('a')));
  await create('any', permission('PermissionSpecificationSet', 'all'));
  const target = await create('target', permission('ServiceCatalog', 'Read', limit('a')));
  const patch = { '@type': 'PermissionSpecificationSet', description: 'changed' };

  for (const [roles, read, write] of [[['reader'], 200, 403], [['writer'], 200, 403], [[ADMIN], 200, 200], [['catalogs'], 404, 403],
    [['limited'], 404, 403], [['any'], 404, 403], [['unknown'], 404, 403], [[], 404, 403], [['catalogs', 'reader'], 200, 403]]) {
    assert.equal((await call('GET', enforced.url + SETS + '/' + target.id, { roles })).status, read, roles + ' reads');
    assert.equal((await call('PATCH', enforced.url + SETS + '/' + target.id, { roles, body: patch })).status, write, roles + ' changes');
    assert.equal((await call('POST', enforced.url + SETS, { roles, body: set('made by ' + roles) })).status, write === 200 ? 201 : 403, roles + ' creates');
  }
});

test('a role whose set has another involvementRole is not that set\'s name', async () => {
  const res = await call('POST', enforced.url + SETS, { roles: [ADMIN],
    body: { ...set('display name', permission('PermissionSpecificationSet', 'Read')), involvementRole: 'actual-role' } });
  assert.equal(res.status, 201);
  assert.equal((await call('GET', enforced.url + SETS + '/' + res.body.id, { roles: ['actual-role'] })).status, 200);
  assert.equal((await call('GET', enforced.url + SETS + '/' + res.body.id, { roles: ['display name'] })).status, 404);
  assert.deepEqual((await call('GET', enforced.url + SETS, { roles: ['display name'] })).body, []);
});

test('everyone can read the sets of their own roles, and no others', async () => {
  const own = await create('own-role', permission('ServiceCatalog', 'Read', limit('a')));
  const { involvementRole, ...unnamed } = set('by-name', permission('ServiceCatalog', 'Read', limit('a')));
  const byName = (await call('POST', enforced.url + SETS, { roles: [ADMIN], body: unnamed })).body;
  const other = await create('other-role', permission('ServiceCatalog', 'Read', limit('b')));
  const list = async (query, roles) => {
    const res = await call('GET', enforced.url + SETS + query, { roles });
    assert.equal(res.status, 200, query + ' ' + res.text);
    return res.body.map(item => item.name).sort();
  };

  assert.deepEqual((await call('GET', enforced.url + SETS, { roles: ['own-role'] })).body[0].permissionSpecification, own.permissionSpecification);
  assert.deepEqual(await list('', ['own-role']), ['own-role']);
  assert.deepEqual(await list('', ['own-role', 'by-name']), ['by-name', 'own-role']);
  assert.deepEqual(await list('', ['unknown']), []);
  assert.deepEqual(await list('', []), []);

  // A filter can only make the answer smaller
  assert.deepEqual(await list('?name=other-role', ['own-role']), []);
  assert.deepEqual(await list('?involvementRole=other-role', ['own-role']), []);
  assert.deepEqual(await list('?name=own-role%2Cother-role', ['own-role']), ['own-role']);
  assert.deepEqual(Object.keys((await call('GET', enforced.url + SETS + '?fields=name', { roles: ['own-role'] })).body[0]).sort(), ['@baseType', 'href', 'id', 'name']);

  assert.equal((await call('GET', enforced.url + SETS + '/' + own.id, { roles: ['own-role'] })).status, 200);
  assert.equal((await call('GET', enforced.url + SETS + '/' + byName.id, { roles: ['by-name'] })).status, 200);
  assert.equal((await call('GET', enforced.url + SETS + '/' + other.id, { roles: ['own-role'] })).status, 404);
  for (const [method, url] of [['PATCH', SETS + '/' + own.id], ['DELETE', SETS + '/' + own.id], ['POST', SETS], ['GET', '/hub/x'], ['GET', '/unknown']]) {
    assert.equal((await call(method, enforced.url + url, { roles: ['own-role'], body: method === 'GET' || method === 'DELETE' ? undefined : set('x') })).status, 403, method + ' ' + url);
  }
  // Log mode refuses and hides nothing
  assert.ok((await call('GET', logged.url + SETS, { roles: ['own-role'] })).body.some(item => item.name === 'other-role'));
});

test('the entry point shows the operations that the token allows', async () => {
  const shown = async (url, options) => {
    const res = await call('GET', url, options);
    assert.equal(res.status, 200, res.text);
    return Object.keys(res.body._links).filter(name => name !== 'self').sort();
  };
  const reading = ['listPermissionSpecificationSet', 'retrievePermissionSpecificationSet'];
  assert.deepEqual(await shown(enforced.url, { roles: ['any-role'] }), reading);
  assert.deepEqual(await shown(enforced.url + '/', { roles: ['writer'] }), reading);
  const all = await shown(enforced.url, { roles: [ADMIN] });
  for (const name of ['createPermissionSpecificationSet', 'patchPermissionSpecificationSet', 'deletePermissionSpecificationSet']) assert.ok(all.includes(name), name);
  assert.deepEqual(await shown(enforced.url), []);
  assert.ok((await shown(open.url)).length > all.length);
  assert.equal((await fetch(enforced.url, { headers: { Authorization: 'Bearer nonsense' } })).status, 401);
});

test('PATCH can change the permissions in a set', async () => {
  const target = await create('patched', permission('ServiceCatalog', 'Read', limit('a')));
  const change = list => call('PATCH', enforced.url + SETS + '/' + target.id,
    { roles: [ADMIN], body: { '@type': 'PermissionSpecificationSet', permissionSpecification: list } });

  const wider = [permission('ServiceCatalog', 'ReadWrite', limit('b'))];
  const res = await change(wider);
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body.permissionSpecification, wider);
  assert.equal((await change([{ '@type': 'PermissionSpecificationRef', id: 'another' }])).status, 200);
  assert.equal((await change([])).status, 200);
  assert.equal((await change([{ '@type': 'PermissionSpecification', name: 'no function or action' }])).status, 400);
});

test('the component\'s own client can read every set, and change none', async () => {
  const send = async (method, url, bearer, body) => fetch(enforced.url + url, { method, body: body && JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + bearer } });
  const target = await create('for-the-component', permission('ServiceCatalog', 'Read', limit('a')));

  const reader = await own();
  const list = await send('GET', SETS, reader);
  assert.equal(list.status, 200);
  assert.ok((await list.json()).some(item => item.id === target.id && item.permissionSpecification.length === 1));
  assert.equal((await send('POST', SETS, reader, set('made by the component'))).status, 403);
  assert.equal((await send('PATCH', SETS + '/' + target.id, reader, { '@type': 'PermissionSpecificationSet', description: 'x' })).status, 403);
  assert.equal((await send('DELETE', SETS + '/' + target.id, reader)).status, 403);
  assert.equal((await send('GET', '/hub/x', reader)).status, 403);
  assert.equal((await send('GET', SETS, await own('a-person'))).status, 401, 'a person who signed in through that client');
  assert.equal((await send('GET', SETS, await own(undefined, 'another-client'))).status, 401, 'another client, without the audience');
  assert.equal((await send('GET', SETS, await own(undefined, COMPONENT, 'http://elsewhere.test/realms/odari'))).status, 401, 'another issuer');
});

test('the health check needs no token and shows no data', async () => {
  for (const instance of [open, enforced]) {
    const res = await call('GET', instance.root + '/healthz');
    assert.equal(res.status, 200);
    assert.equal(res.text, 'OK');
  }
  assert.equal((await call('POST', enforced.root + '/healthz', { body: {} })).status, 401);
});

test('a listener can be registered without a token, and hears which role changed but not what it may do', async () => {
  const hub = await call('POST', enforced.url + '/hub', { body: { '@type': 'Hub', callback: supportUrl + '/listener' } });
  assert.equal(hub.status, 200, hub.text);
  const made = await create('announced', permission('ServiceCatalog', 'Read', limit('a')));
  const event = await until('the event', () => events.find(e => e.event.permissionSpecificationSet.id === made.id));
  assert.equal(event.eventType, 'PermissionSpecificationSetCreationNotification');
  assert.equal(event.event.permissionSpecificationSet.name, 'announced');
  // The Canvas creates the role from these
  assert.equal(event.event.permissionSpecificationSet['@baseType'], 'PermissionSpecificationSet');
  assert.equal(event.event.permissionSpecificationSet.href, `${BASE}${SETS}/${made.id}`);
  assert.equal(event.event.permissionSpecificationSet.involvementRole, 'announced');
  assert.equal(event.event.permissionSpecificationSet.permissionSpecification, undefined);
  assert.equal((await call('DELETE', enforced.url + '/hub/' + hub.body.id, { roles: ['reader'] })).status, 403);
  assert.equal((await call('DELETE', enforced.url + '/hub/' + hub.body.id, { roles: [ADMIN] })).status, 200);
});
