'use strict';

// The access checks of every API in access.test.config.json, with a real MongoDB and a stand-in
// for Keycloak and for the TMF672 API. It creates each resource for two organizations, and tries
// to reach one from the other. The rules come from the service's own utils/ownership.js.
//
// For each resource: its type, its collection path, and bodies that the API accepts for create
// and patch. The owner of a root resource is added here. Set "delete" to false if there is none.
//
// Set "ownerFromCaller" to true if the API sets the owner itself, from the organization of the caller.
//
// "links" gives, for each attribute in the "references" of ownership.js, a value with "$id" where
// the id of the other resource goes. Both resources must be root ones.
//
// This covers what is the same for every API. The links between resources (what a container
// shows, shared content, hidden references) differ, so write tests of those next to this one.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createRequire } = require('node:module');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const config = require('./access.test.config.json');
const COMPONENT = 'test-component';
const ISSUER = 'http://keycloak.test/realms/odari';
const CLIENT_SECRET = 'the-secret-of-the-component';
const temporary = [];
const mongoHost = process.env.MONGODB_HOST || '127.0.0.1';
const mongoPort = process.env.MONGODB_PORT || '27017';
const database = 'access_test_' + process.pid;
const SHARED = ['accessToken', 'authorization', 'componentClient', 'rolePermissions', 'organizationScope', 'ownership', 'listResource',
  'retrieveResource', 'writeResource', 'notificationUtils', 'entrypoint'];

const children = [], events = [], outputs = [];
let support, supportUrl, mongoClient, jose, keys, otherKeys;
let permissionSets = [], permissionsStatus = 200;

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

async function start(service, mode) {
  const port = await freePort();
  const child = spawn(process.execPath, ['index.js'], {
    cwd: path.join(root, service.dir), stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, {
      PORT: String(port), COMPONENT_NAME: COMPONENT, NODE_ENV: 'production', NO_PROXY: '127.0.0.1',
      MONGODB_HOST: mongoHost, MONGODB_PORT: mongoPort, MONGODB_DATABASE: database,
      AUTHORIZATION_MODE: mode, AUTHORIZATION_ISSUER: ISSUER, AUTHORIZATION_JWKS_URL: supportUrl + '/certs',
      AUTHORIZATION_ROLES_CLAIM: `resource_access.${COMPONENT}.roles`,
      AUTHORIZATION_PERMISSIONS_URL: supportUrl + '/permissionSpecificationSet',
      COMPONENT_CLIENT_TOKEN_URL: supportUrl + '/token', COMPONENT_CLIENT_DIR: credentials(CLIENT_SECRET)
    })
  });
  const output = { text: '' };
  outputs.push(output);
  child.stdout.on('data', data => { output.text += data; });
  child.stderr.on('data', data => { output.text += data; });
  children.push(child);
  await until(`${service.dir} (${mode}) to start`, async () => {
    assert.equal(child.exitCode, null, service.dir + ' stopped:\n' + output.text);
    return fetch(`http://127.0.0.1:${port}/healthz`).then(res => res.status === 200, () => false);
  });
  return `http://127.0.0.1:${port}/${COMPONENT}${service.basePath}`;
}

function token(roles, { claims = {}, key = keys.privateKey, issuer = ISSUER, audience = COMPONENT, expires = '5m' } = {}) {
  return new jose.SignJWT({ typ: 'Bearer', azp: 'a-client', resource_access: { [COMPONENT]: { roles } }, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(issuer).setAudience(audience).setSubject('user-' + roles.join('+')).setIssuedAt().setExpirationTime(expires).sign(key);
}

async function call(method, url, { roles, bearer, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (roles) bearer = await token(roles);
  if (bearer) headers.Authorization = 'Bearer ' + bearer;
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch (e) { json = undefined; }
  return { status: res.status, headers: res.headers, body: json, text };
}

// The files of the Secret that the Canvas's credentials operator writes
function credentials(secret) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'component-client-'));
  temporary.push(dir);
  if (secret) for (const [name, value] of Object.entries({ client_id: COMPONENT, client_secret: secret })) fs.writeFileSync(path.join(dir, name), value);
  return dir;
}

// Like Keycloak: a token for the component itself, which does not have the component in its audience
async function signIn(form) {
  const given = Object.fromEntries(new URLSearchParams(form));
  if (given.grant_type !== 'client_credentials' || given.client_id !== COMPONENT || given.client_secret !== CLIENT_SECRET) return [401, {}];
  const access_token = await token([], { audience: 'account', claims: { azp: COMPONENT, preferred_username: 'service-account-' + COMPONENT } });
  return [200, { access_token, expires_in: 300 }];
}

// Like the TMF672 API: only with a token, and only the sets of its own roles, except for the component itself
async function readPermissions(req) {
  const [, bearer] = /^Bearer (.+)$/.exec(req.headers.authorization || '') || [];
  try {
    const { payload } = await jose.jwtVerify(bearer, keys.publicKey, { issuer: ISSUER });
    const { roles } = payload.resource_access[COMPONENT];
    const isComponent = payload.preferred_username === 'service-account-' + COMPONENT;
    return [permissionsStatus, permissionSets.filter(set => roles.includes(set.name) || isComponent)];
  } catch (error) {
    return [401, {}];
  }
}

function role(name, action, organizations) {
  return {
    name, involvementRole: name,
    permissionSpecification: Object.keys(config.services[0].rules.OWNERSHIP).map(type => ({
      function: type, action,
      specificationCharacteristic: organizations && [{
        name: 'organizationId', characteristicValueSpecification: organizations.map(value => ({ value }))
      }]
    }))
  };
}

for (const service of config.services) for (const resource of service.resources) {
  if (resource.links && !Array.isArray(Object.values(resource.links)[0])) throw new Error('"links" takes a list for each attribute');
}

const isRoot = (service, type) => Boolean(service.rules.OWNERSHIP[type].root);
const ownedBy = (service, org) => [{ id: org, name: org, role: service.rules.OWNER_ROLE, '@referredType': 'Organization' }];
const bodyFor = (service, resource, org) =>
  Object.assign({}, resource.create, isRoot(service, resource.type) ? { relatedParty: ownedBy(service, org) } : {});
const ids = res => res.body.map(r => r.id);

before(async () => {
  for (const service of config.services) {
    const dir = path.join(root, service.dir);
    const load = createRequire(path.join(dir, 'index.js'));
    service.rules = load('./utils/ownership');
    service.basePath = load('js-yaml').safeLoad(fs.readFileSync(path.join(dir, 'api', 'swagger.yaml'), 'utf8')).basePath.replace(/\/$/, '');
    jose = jose || load('jose');
    mongoClient = mongoClient || await load('mongodb').MongoClient.connect(`mongodb://${mongoHost}:${mongoPort}`,
      { useNewUrlParser: true, useUnifiedTopology: true, serverSelectionTimeoutMS: 5000 });
  }
  keys = await jose.generateKeyPair('RS256');
  otherKeys = await jose.generateKeyPair('RS256');
  const jwk = { ...await jose.exportJWK(keys.publicKey), kid: 'k1', alg: 'RS256', use: 'sig' };
  permissionSets = [role('a-viewer', 'Read', ['a']), role('a-editor', 'ReadWrite', ['a']), role('b-viewer', 'Read', ['b']),
    role('b-editor', 'ReadWrite', ['b']), role('administrator', 'ReadWrite', ['*']), role('no-limit', 'ReadWrite', undefined)];

  support = http.createServer((req, res) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/certs') return res.end(JSON.stringify({ keys: [jwk] }));
      if (req.url === '/token') return signIn(data).then(([status, body]) => { res.statusCode = status; res.end(JSON.stringify(body)); });
      if (req.url.split('?')[0] === '/permissionSpecificationSet') {
        return readPermissions(req).then(([status, sets]) => { res.statusCode = status; res.end(JSON.stringify(sets)); });
      }
      events.push({ listener: req.url, ...JSON.parse(data) });
      res.statusCode = 204;
      res.end();
    });
  });
  await new Promise(resolve => support.listen(0, '127.0.0.1', resolve));
  supportUrl = `http://127.0.0.1:${support.address().port}`;
  await Promise.all(config.services.map(async service => {
    [service.url, service.loggedUrl] = await Promise.all([start(service, 'enforce'), start(service, 'log')]);
  }));
});

after(async () => {
  children.forEach(child => child.kill());
  temporary.forEach(dir => fs.rmSync(dir, { recursive: true }));
  if (support) { support.closeAllConnections(); support.close(); }
  if (mongoClient) {
    await mongoClient.db(database).dropDatabase();
    await mongoClient.close();
  }
});

if (config.services.length > 1) test('Every API has the same access files', () => {
  for (const file of SHARED) {
    const [first, ...others] = config.services.map(s => fs.readFileSync(path.join(root, s.dir, 'utils', file + '.js'), 'utf8'));
    for (const other of others) assert.equal(other, first, `utils/${file}.js differs between the services`);
  }
});

for (const service of config.services) {
  test(`${service.dir}: ownership.js and this test cover the same resources`, () => {
    const definitions = Object.keys(service.rules.OWNERSHIP);
    for (const { type } of service.resources) assert.ok(definitions.includes(type), type + ' is not in ownership.js');
  });

  for (const resource of service.resources) {
    const { type } = resource;

    test(`${type}: a missing, forged, expired or misdirected token gets a 401`, async () => {
      const url = service.url + resource.path;
      for (const [method, target] of [['GET', url], ['POST', url], ['GET', url + '/x'], ['PATCH', url + '/x'], ['DELETE', url + '/x']]) {
        if ((method === 'PATCH' && !resource.patch) || (method === 'DELETE' && resource.delete === false)) continue;
        assert.equal((await call(method, target, { body: method === 'GET' ? undefined : {} })).status, 401, method);
      }
      const bad = {
        nonsense: 'not.a.token',
        'other key': await token(['administrator'], { key: otherKeys.privateKey }),
        expired: await token(['administrator'], { expires: Math.floor(Date.now() / 1000) - 60 }),
        'other issuer': await token(['administrator'], { issuer: 'http://keycloak.test/realms/other' }),
        'other audience': await token(['administrator'], { audience: 'another-component' }),
        'ID token': await token(['administrator'], { claims: { at_hash: 'x' } }),
        unsigned: new jose.UnsecuredJWT({ resource_access: { [COMPONENT]: { roles: ['administrator'] } } })
          .setIssuer(ISSUER).setAudience(COMPONENT).setSubject('x').setExpirationTime('5m').encode()
      };
      for (const [name, bearer] of Object.entries(bad)) assert.equal((await call('GET', url, { bearer })).status, 401, name);
    });

    test(`${type}: each organization reaches only its own`, async () => {
      const url = service.url + resource.path;
      for (const roles of [[], ['unknown'], ['no-limit']]) assert.equal((await call('GET', url, { roles })).status, 403, roles.join());
      assert.equal((await call('POST', url, { roles: ['a-viewer'], body: bodyFor(service, resource, 'a') })).status, 403);

      const made = {};
      for (const org of ['a', 'b']) {
        const res = await call('POST', url, { roles: [org + '-editor'], body: bodyFor(service, resource, org) });
        assert.equal(res.status, 201, res.text);
        assert.ok(!res.text.includes('"_'), 'no internal attributes in the answer');
        made[org] = res.body.id;
      }
      if (isRoot(service, type)) {
        assert.equal((await call('POST', url, { roles: ['a-editor'], body: bodyFor(service, resource, 'b') })).status, 403, 'owned by another');
        const unowned = await call('POST', url, { roles: ['a-editor'], body: resource.create });
        assert.equal(unowned.status, resource.ownerFromCaller ? 201 : 403, 'without an owner');
        if (resource.patch) {
          assert.equal((await call('PATCH', `${url}/${made.a}`, { roles: ['a-editor'], body: { ...resource.patch, relatedParty: ownedBy(service, 'b') } })).status, 403, 'given away');
        }
      }

      const list = await call('GET', url, { roles: ['a-viewer'] });
      assert.equal(list.status, 200, list.text);
      assert.ok(ids(list).includes(made.a) && !ids(list).includes(made.b), 'the list');
      assert.equal(list.headers.get('x-total-count'), String(list.body.length), 'the count tells nothing about other organizations');
      assert.deepEqual((await call('GET', `${url}?id=${made.b}`, { roles: ['a-viewer'] })).body, [], 'a filter');
      assert.equal((await call('GET', `${url}?$or=x`, { roles: ['a-viewer'] })).status, 400, 'an operator as a filter');
      assert.equal((await call('GET', `${url}/${made.a}`, { roles: ['a-viewer'] })).status, 200);
      assert.equal((await call('GET', `${url}/${made.b}`, { roles: ['a-viewer'] })).status, 404);
      const both = ids(await call('GET', url, { roles: ['a-viewer', 'b-viewer'] }));
      assert.ok(both.includes(made.a) && both.includes(made.b), 'roles are combined');

      const writes = [];
      if (resource.patch) writes.push(['PATCH', resource.patch, 200]);
      if (resource.delete !== false) writes.push(['DELETE', undefined, 204]);
      for (const [method, body, done] of writes) {
        assert.equal((await call(method, `${url}/${made.a}`, { roles: ['a-viewer'], body })).status, 403, method + ' by a viewer');
        assert.equal((await call(method, `${url}/${made.b}`, { roles: ['a-editor'], body })).status, 404, method + ' of a hidden resource');
        assert.equal((await call(method, `${url}/${made.b}`, { roles: ['a-editor', 'b-viewer'], body })).status, 403, method + ' of a readable one');
        const res = await call(method, `${url}/${made.a}`, { roles: ['a-editor'], body });
        assert.equal(res.status, done, res.text);
        assert.ok(!res.text.includes('"_'));
      }
    });
  }

  for (const resource of service.resources) for (const [attribute, value] of Object.entries(resource.links || {})) {
    const name = attribute.split('.')[0];

    test(`${resource.type}: a reference in ${attribute} to another organization's resource is hidden and refused`, async () => {
      const url = service.url + resource.path;
      const target = service.resources.find(r => r.type === service.rules.OWNERSHIP[resource.type].references[attribute]);
      const linkTo = (...targets) => [].concat(...targets.map(id => JSON.parse(JSON.stringify(value).replaceAll('$id', id))));
      const made = {};
      for (const org of ['a', 'b']) {
        const res = await call('POST', service.url + target.path, { roles: ['administrator'], body: bodyFor(service, target, org) });
        assert.equal(res.status, 201, res.text);
        made[org] = res.body.id;
      }
      const both = await call('POST', url, { roles: ['administrator'], body: { ...bodyFor(service, resource, 'a'), [name]: linkTo(made.a, made.b) } });
      assert.equal(both.status, 201, both.text);
      const one = `${url}/${both.body.id}`;

      for (const target of [one, `${one}?fields=${name}`, `${url}?id=${both.body.id}`]) {
        const seen = await call('GET', target, { roles: ['a-viewer'] });
        assert.equal(seen.status, 200, seen.text);
        assert.ok(seen.text.includes(made.a) && !seen.text.includes(made.b), target);
      }
      // the caller was not shown the other reference, so replacing the list keeps it
      const patched = await call('PATCH', one, { roles: ['a-editor'], body: { [name]: [] } });
      assert.equal(patched.status, 200, patched.text);
      assert.ok(!patched.text.includes(made.b));
      const all = await call('GET', one, { roles: ['administrator'] });
      assert.ok(all.text.includes(made.b) && !all.text.includes(made.a));

      for (const id of [made.b, 'does-not-exist']) {
        const refused = await call('POST', url, { roles: ['a-editor'], body: { ...bodyFor(service, resource, 'a'), [name]: linkTo(id) } });
        assert.equal(refused.status, 400, refused.text);
        assert.equal((await call('PATCH', `${url}/${made.a}`, { roles: ['a-editor'], body: { [name]: linkTo(id) } })).status, 400);
      }
      assert.equal((await call('POST', url, { roles: ['a-editor'], body: { ...bodyFor(service, resource, 'a'), [name]: linkTo(made.a) } })).status, 201);
    });
  }

  test(`${service.dir}: the entry point offers what the token allows`, async () => {
    const methods = async options => {
      const res = await call('GET', service.url, options);
      assert.equal(res.status, 200, res.text);
      return Object.entries(res.body._links).filter(([name]) => name !== 'self').map(([, link]) => link.method);
    };
    const viewer = await methods({ roles: ['a-viewer'] });
    assert.ok(viewer.length > 0 && viewer.every(method => method === 'GET'), viewer.join());
    assert.ok((await methods({ roles: ['a-editor'] })).includes('POST'));
    assert.deepEqual(await methods(), []);
    assert.equal((await call('GET', service.url, { bearer: 'not.a.token' })).status, 401);
  });

  test(`${service.dir}: a listener hears only what its role may read`, async () => {
    const resource = service.resources[0];
    const callback = name => `${supportUrl}/${name}${config.services.indexOf(service)}`;
    assert.equal((await call('POST', service.url + '/hub', { body: { callback: callback('nobody') } })).status, 401);
    for (const org of ['a', 'b']) {
      const hub = await call('POST', service.url + '/hub', { roles: [org + '-viewer'], body: { callback: callback(org) } });
      assert.equal(hub.status, 201, hub.text);
    }
    const res = await call('POST', service.url + resource.path, { roles: ['a-editor'], body: bodyFor(service, resource, 'a') });
    const about = e => Object.values(e.event).some(r => r.id === res.body.id);
    await until('the event', () => events.some(about));
    await sleep(300);
    assert.deepEqual(events.filter(about).map(e => supportUrl + e.listener), [callback('a')]);
    assert.ok(!JSON.stringify(events.filter(about)).includes('"_organization'));
  });

  test(`${service.dir}: log mode refuses nothing, and no token is logged`, async () => {
    const target = service.loggedUrl + service.resources[0].path;
    assert.equal((await call('GET', target)).status, 200);
    const bearer = await token(['a-viewer']);
    assert.equal((await call('GET', target, { bearer })).status, 200);
    assert.ok(outputs.some(({ text }) => /refused with 401/.test(text)));
    assert.ok(outputs.every(({ text }) => !/eyJ[\w-]+\.eyJ/.test(text)));
  });
}

test('A changed permission applies to tokens already issued, and access stops when permissions cannot be read', async () => {
  const service = config.services[0];
  const bearer = await token(['a-viewer']);
  const status = async () => (await call('GET', service.url + service.resources[0].path, { bearer })).status;
  assert.equal(await status(), 200);
  permissionSets = permissionSets.filter(set => set.name !== 'a-viewer');
  await until('the refusal', async () => (await status()) === 403);
  permissionsStatus = 500;
  await until('the failure', async () => (await status()) === 503);
});
