'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createRequire } = require('node:module');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Role-based access to the Service Catalog and Service Quality Management APIs, with a stand-in for
// Keycloak and for the TMF672 API.
const service = path.join(__dirname, '../serviceCatalogMicroservice/implementation');
const qualityService = path.join(__dirname, '../serviceQualityManagementMicroservice/implementation');
const serviceRequire = createRequire(path.join(service, 'index.js'));
const jose = serviceRequire('jose');

const COMPONENT = 'test-servicecatalogmanagement';
const ISSUER = 'http://keycloak.test/realms/odari';
const CLIENT_SECRET = 'the-secret-of-the-component';
const temporary = [];
const mongoHost = process.env.MONGODB_HOST || '127.0.0.1';
const mongoPort = process.env.MONGODB_PORT || '27017';
const database = 'svcat_authz_test_' + process.pid;

const children = [];
const events = [];
const outputs = {};
let support, supportUrl, mongoClient, db, keys, otherKeys, enforced, logged, quality, qualityLogged;
let permissionSets = [];
let permissionsStatus = 200;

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

async function start(name, env, cwd = service, api = 'serviceCatalogManagement') {
  const port = await freePort();
  const child = spawn(process.execPath, ['index.js'], {
    cwd, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, {
      PORT: String(port), COMPONENT_NAME: COMPONENT, NODE_ENV: 'production', NO_PROXY: '127.0.0.1',
      MONGODB_HOST: mongoHost, MONGODB_PORT: mongoPort, MONGODB_DATABASE: database,
      AUTHORIZATION_ISSUER: ISSUER, AUTHORIZATION_JWKS_URL: supportUrl + '/certs',
      AUTHORIZATION_ROLES_CLAIM: `resource_access.${COMPONENT}.roles`,
      AUTHORIZATION_PERMISSIONS_URL: supportUrl + '/permissionSpecificationSet',
      COMPONENT_CLIENT_TOKEN_URL: supportUrl + '/token', COMPONENT_CLIENT_DIR: credentials(CLIENT_SECRET)
    }, env)
  });
  outputs[name] = '';
  child.stdout.on('data', data => { outputs[name] += data; });
  child.stderr.on('data', data => { outputs[name] += data; });
  children.push(child);
  await until(name + ' to start', async () => {
    assert.equal(child.exitCode, null, name + ' stopped:\n' + outputs[name]);
    return fetch(`http://127.0.0.1:${port}/healthz`).then(res => res.status === 200, () => false);
  });
  return `http://127.0.0.1:${port}/${COMPONENT}/tmf-api/${api}/v4`;
}

function token(roles, { claims = {}, key = keys.privateKey, issuer = ISSUER, audience = COMPONENT, expires = '5m', subject = 'user-' + roles.join('+') } = {}) {
  return new jose.SignJWT({ typ: 'Bearer', azp: 'a-client', resource_access: { [COMPONENT]: { roles } }, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(issuer).setAudience(audience).setSubject(subject).setIssuedAt().setExpirationTime(expires).sign(key);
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

const CATALOG_CONTENT = ['ServiceCatalog', 'ServiceCategory', 'ServiceCandidate', 'ServiceSpecification'];
const SERVICE_LEVELS = ['ServiceLevelSpecification', 'ServiceLevelObjective'];

function role(name, action, organizations, functions = [...CATALOG_CONTENT, ...SERVICE_LEVELS]) {
  return {
    name, involvementRole: name,
    permissionSpecification: functions.map(fn => ({
      function: fn, action,
      specificationCharacteristic: organizations && [{
        name: 'organizationId', characteristicValueSpecification: organizations.map(value => ({ value }))
      }]
    }))
  };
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

const owner = id => [{ id, role: 'Owner', '@referredType': 'Organization' }];
const refs = (...ids) => ids.map(id => ({ id }));

// Two organizations with the same structure. "shared" is a specification that both offer.
function content(org) {
  return {
    ServiceCatalog: [{ id: org + '-catalog', name: org, relatedParty: owner(org), category: refs(org + '-category') }],
    ServiceCategory: [
      { id: org + '-category', name: org, category: refs(org + '-child'), serviceCandidate: refs(org + '-candidate') },
      { id: org + '-child', name: org },
      { id: org + '-by-parent', name: org, parentId: org + '-child' }
    ],
    ServiceCandidate: [
      { id: org + '-candidate', name: org, serviceSpecification: { id: org + '-specification' } },
      { id: org + '-by-category', name: org, category: refs(org + '-by-parent'), serviceSpecification: { id: 'shared' } }
    ],
    ServiceSpecification: [{ id: org + '-specification', name: org, serviceLevelSpecification: refs(org + '-level', 'shared-level'),
      serviceSpecRelationship: [{ id: (org === 'a' ? 'b' : 'a') + '-specification', relationshipType: 'dependency' }] }],
    ServiceLevelSpecification: [{ id: org + '-level', name: org, relatedServiceLevelObjective: refs(org + '-objective', 'shared-objective') }],
    ServiceLevelObjective: [{ id: org + '-objective', name: org }]
  };
}

before(async () => {
  keys = await jose.generateKeyPair('RS256');
  otherKeys = await jose.generateKeyPair('RS256');
  const jwk = { ...await jose.exportJWK(keys.publicKey), kid: 'k1', alg: 'RS256', use: 'sig' };

  permissionSets = [
    role('a-viewer', 'Read', ['a']), role('b-viewer', 'read', ['b']), role('a-editor', 'ReadWrite', ['a']),
    role('ab-editor', 'ReadWrite', ['a', 'b']), role('administrator', 'ReadWrite', ['*']),
    role('job-viewer', 'Read', undefined, ['ImportJob']),
    role('catalog-only', 'Read', ['a'], ['ServiceCatalog']), role('levels-only', 'Read', ['a'], ['ServiceLevelSpecification']),
    role('no-limit', 'Read', undefined), role('empty-limit', 'Read', []), role('canvasRole', 'all', ['*'])
  ];
  permissionSets.push({ ...role('other-limit', 'Read', ['*']) });
  permissionSets[permissionSets.length - 1].permissionSpecification.forEach(p => p.specificationCharacteristic.push({
    name: 'region', characteristicValueSpecification: [{ value: 'EU' }] }));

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

  mongoClient = await serviceRequire('mongodb').MongoClient.connect(`mongodb://${mongoHost}:${mongoPort}`,
    { useNewUrlParser: true, useUnifiedTopology: true, serverSelectionTimeoutMS: 5000 });
  db = mongoClient.db(database);
  for (const org of ['a', 'b']) {
    for (const [type, docs] of Object.entries(content(org))) await db.collection(type).insertMany(docs);
  }
  await db.collection('ServiceSpecification').insertOne({ id: 'shared', name: 'shared' });
  await db.collection('ServiceSpecification').insertOne({ id: 'orphan', name: 'orphan' });
  await db.collection('ServiceLevelSpecification').insertMany([
    { id: 'shared-level', name: 'shared' }, { id: 'orphan-level', name: 'orphan', relatedServiceLevelObjective: refs('orphan-objective') }]);
  await db.collection('ServiceLevelObjective').insertMany([{ id: 'shared-objective', name: 'shared' }, { id: 'orphan-objective', name: 'orphan' }]);
  await db.collection('ServiceCatalog').insertOne({ id: 'unowned-catalog', name: 'unowned',
    relatedParty: [{ id: 'a', role: 'Supplier', '@referredType': 'Organization' }] });

  [enforced, logged, quality, qualityLogged] = await Promise.all([
    start('enforced', { AUTHORIZATION_MODE: 'enforce', INTERNAL_LISTENER_URL: supportUrl + '/metrics' }),
    start('logged', { AUTHORIZATION_MODE: 'log' }),
    start('quality', { AUTHORIZATION_MODE: 'enforce' }, qualityService, 'serviceQualityManagement'),
    start('qualityLogged', { AUTHORIZATION_MODE: 'log' }, qualityService, 'serviceQualityManagement')
  ]);
});

after(async () => {
  children.forEach(child => child.kill());
  temporary.forEach(dir => fs.rmSync(dir, { recursive: true }));
  if (support) support.close();
  if (mongoClient) {
    await db.dropDatabase();
    await mongoClient.close();
  }
});

const ids = res => res.body.map(r => r.id).sort();

test('A missing, forged, expired or misdirected token gets a 401', async () => {
  for (const url of [enforced + '/serviceCatalog', quality + '/serviceLevelObjective']) {
    const none = await call('GET', url);
    assert.equal(none.status, 401);
    assert.equal(none.headers.get('www-authenticate'), 'Bearer');

    const unsigned = new jose.UnsecuredJWT({ resource_access: { [COMPONENT]: { roles: ['administrator'] } } })
      .setIssuer(ISSUER).setAudience(COMPONENT).setSubject('x').setExpirationTime('5m').encode();
    const publicKeyAsSecret = await new jose.SignJWT({ resource_access: { [COMPONENT]: { roles: ['administrator'] } } })
      .setProtectedHeader({ alg: 'HS256', kid: 'k1' }).setIssuer(ISSUER).setAudience(COMPONENT).setSubject('x')
      .setExpirationTime('5m').sign(new TextEncoder().encode(await jose.exportSPKI(keys.publicKey)));
    const bad = {
      nonsense: 'not.a.token',
      'other key': await token(['administrator'], { key: otherKeys.privateKey }),
      expired: await token(['administrator'], { expires: Math.floor(Date.now() / 1000) - 60 }),
      'other issuer': await token(['administrator'], { issuer: 'http://keycloak.test/realms/other' }),
      'other audience': await token(['administrator'], { audience: 'another-component' }),
      'ID token': await token(['administrator'], { claims: { at_hash: 'x' } }),
      unsigned, publicKeyAsSecret
    };
    for (const [name, bearer] of Object.entries(bad)) {
      const res = await call('GET', url, { bearer });
      assert.equal(res.status, 401, name + ' ' + res.text);
      assert.match(res.headers.get('www-authenticate'), /invalid_token/, name);
    }
  }
});

test('Every operation on data needs a token, and the API description does not', async () => {
  for (const [method, target] of [['GET', '/serviceCatalog/a-catalog'], ['POST', '/serviceSpecification'], ['PATCH', '/serviceCategory/a-category'],
    ['DELETE', '/serviceCandidate/a-candidate'], ['GET', '/importJob'], ['POST', '/exportJob'], ['POST', '/hub'], ['DELETE', '/hub/1']]) {
    assert.equal((await call(method, enforced + target, { body: method === 'GET' ? undefined : {} })).status, 401, method + ' ' + target);
  }
  for (const [method, target] of [['GET', '/serviceLevelObjective'], ['GET', '/serviceLevelSpecification/a-level'], ['POST', '/serviceLevelObjective'],
    ['PATCH', '/serviceLevelSpecification/a-level'], ['DELETE', '/serviceLevelObjective/a-objective'], ['POST', '/hub'], ['DELETE', '/hub/1']]) {
    assert.equal((await call(method, quality + target, { body: method === 'GET' ? undefined : {} })).status, 401, method + ' ' + target);
  }
  for (const api of [enforced, quality]) assert.equal((await call('GET', api + '/api-docs')).status, 200);
});

test('The entry point shows the operations that the token allows', async () => {
  const shown = async (url, options) => {
    const res = await call('GET', url, options);
    assert.equal(res.status, 200, res.text);
    const { self, ...links } = res.body._links;
    assert.equal(self.title, 'Service Catalog Management');
    return Object.entries(links).map(([name, { method }]) => [name, method]);
  };
  const names = async (...args) => (await shown(...args)).map(([name]) => name).sort();

  for (const url of [enforced, enforced + '/']) {
    const viewer = await shown(url, { roles: ['a-viewer'] });
    assert.ok(viewer.every(([, method]) => method === 'GET'), JSON.stringify(viewer));
    assert.deepEqual(viewer.map(([name]) => name).filter(name => name.startsWith('list')).sort(),
      ['listServiceCandidate', 'listServiceCatalog', 'listServiceCategory', 'listServiceSpecification']);
  }
  const editor = await names(enforced, { roles: ['a-editor'] });
  for (const name of ['createServiceCatalog', 'patchServiceCategory', 'deleteServiceSpecification', 'registerListener']) assert.ok(editor.includes(name), name);
  assert.ok(!editor.some(name => /Job|^listenTo/.test(name)), editor.join());
  assert.deepEqual(await names(enforced, { roles: ['job-viewer'] }), ['listImportJob', 'retrieveImportJob']);
  assert.ok((await names(enforced, { roles: ['administrator'] })).includes('deleteServiceCatalog'));

  assert.deepEqual(await names(enforced), []);
  assert.deepEqual(await names(enforced, { roles: ['unknown'] }), []);
  const bad = await call('GET', enforced, { bearer: await token(['administrator'], { expires: Math.floor(Date.now() / 1000) - 60 }) });
  assert.equal(bad.status, 401);
  assert.match(bad.headers.get('www-authenticate'), /invalid_token/);
  assert.ok((await names(logged, { roles: ['a-viewer'] })).includes('listenToServiceCatalogCreateEvent'));

  // What is shown is what the API then does
  const everything = Object.values((await call('GET', logged)).body._links).slice(1).filter(({ href }) => !/\/(listener|hub)/.test(href));
  for (const role of ['a-viewer', 'a-editor', 'job-viewer', 'administrator', 'catalog-only']) {
    const offered = Object.values((await call('GET', enforced, { roles: [role] })).body._links).map(({ method, href }) => method + ' ' + href);
    for (const { method, href } of everything) {
      const { status } = await call(method, new URL(href.replace('{id}', 'none'), enforced).href, { roles: [role], body: method === 'GET' || method === 'DELETE' ? undefined : [] });
      assert.equal(status !== 403, offered.includes(method + ' ' + href), `${role} ${method} ${href} ${status}`);
    }
  }
});

test('A valid token without a permission that applies gets a 403', async () => {
  for (const roles of [[], ['unknown'], ['no-limit'], ['empty-limit'], ['other-limit'], ['canvasRole'], ['job-viewer']]) {
    assert.equal((await call('GET', enforced + '/serviceCatalog', { roles })).status, 403, roles.join());
  }
  const elsewhere = await token([], { claims: { realm_access: { roles: ['administrator'] }, resource_access: { other: { roles: ['administrator'] } } } });
  assert.equal((await call('GET', enforced + '/serviceCatalog', { bearer: elsewhere })).status, 403);
  assert.equal((await call('GET', enforced + '/serviceCategory', { roles: ['catalog-only'] })).status, 403);
  assert.equal((await call('GET', enforced + '/importJob', { roles: ['job-viewer'] })).status, 200);
});

test('A role sees only the catalogs of its organization and what they contain', async () => {
  const expected = {
    serviceCatalog: ['a-catalog'], serviceCategory: ['a-by-parent', 'a-category', 'a-child'],
    serviceCandidate: ['a-by-category', 'a-candidate'], serviceSpecification: ['a-specification', 'shared']
  };
  for (const [type, visible] of Object.entries(expected)) {
    const list = await call('GET', `${enforced}/${type}`, { roles: ['a-viewer'] });
    assert.equal(list.status, 200, list.text);
    assert.deepEqual(ids(list), visible);
    assert.equal(list.headers.get('x-total-count'), String(visible.length));
    for (const id of visible) assert.equal((await call('GET', `${enforced}/${type}/${id}`, { roles: ['a-viewer'] })).status, 200, id);
    const other = visible[0].replace(/^a-/, 'b-');
    assert.equal((await call('GET', `${enforced}/${type}/${other}`, { roles: ['a-viewer'] })).status, 404);
    assert.deepEqual((await call('GET', `${enforced}/${type}?id=${other}`, { roles: ['a-viewer'] })).body, []);
  }
  assert.equal((await call('GET', enforced + '/serviceSpecification/orphan', { roles: ['a-viewer'] })).status, 404);
  assert.equal((await call('GET', enforced + '/serviceCatalog?$or=x', { roles: ['a-viewer'] })).status, 400);
});

test('Pages count only what the role sees, and references to other organizations are left out', async () => {
  const page = await call('GET', enforced + '/serviceCategory?limit=1', { roles: ['a-viewer'] });
  assert.equal(page.status, 206);
  assert.equal(page.headers.get('x-total-count'), '3');
  const { body } = await call('GET', enforced + '/serviceSpecification/a-specification', { roles: ['a-viewer'] });
  assert.deepEqual(body.serviceSpecRelationship, []);
  const all = await call('GET', enforced + '/serviceSpecification/a-specification', { roles: ['administrator'] });
  assert.equal(all.body.serviceSpecRelationship.length, 1);
});

test('Roles are combined, and an administrator sees everything', async () => {
  assert.deepEqual(ids(await call('GET', enforced + '/serviceCatalog', { roles: ['a-viewer', 'b-viewer'] })), ['a-catalog', 'b-catalog']);
  assert.deepEqual(ids(await call('GET', enforced + '/serviceCatalog', { roles: ['administrator'] })), ['a-catalog', 'b-catalog', 'unowned-catalog']);
  // Reading B through one role does not let the other role, which writes A, write to B
  const roles = ['a-editor', 'b-viewer'];
  assert.equal((await call('PATCH', enforced + '/serviceCatalog/b-catalog', { roles, body: { name: 'x' } })).status, 403);
});

test('A read-only role cannot write', async () => {
  const roles = ['a-viewer'];
  assert.equal((await call('POST', enforced + '/serviceCatalog', { roles, body: { name: 'x', relatedParty: owner('a') } })).status, 403);
  assert.equal((await call('PATCH', enforced + '/serviceCatalog/a-catalog', { roles, body: { name: 'x' } })).status, 403);
  assert.equal((await call('DELETE', enforced + '/serviceCatalog/a-catalog', { roles })).status, 403);
});

test('An editor cannot reach, take or give away content across organizations', async () => {
  const roles = ['a-editor'];
  const write = (method, target, body) => call(method, enforced + target, { roles, body });
  const refused = [
    [404, 'PATCH', '/serviceCatalog/b-catalog', { name: 'x' }],
    [404, 'DELETE', '/serviceCandidate/b-candidate'],
    [403, 'PATCH', '/serviceSpecification/shared', { name: 'x' }],
    [403, 'DELETE', '/serviceSpecification/shared'],
    [403, 'POST', '/serviceCatalog', { name: 'x' }],
    [403, 'POST', '/serviceCatalog', { name: 'x', relatedParty: owner('b') }],
    [403, 'POST', '/serviceCatalog', { name: 'x', relatedParty: [...owner('a'), ...owner('b')] }],
    [403, 'PATCH', '/serviceCatalog/a-catalog', { relatedParty: owner('b') }],
    [403, 'PATCH', '/serviceCatalog/a-catalog', { relatedParty: [] }],
    [403, 'POST', '/serviceSpecification', { name: 'x', relatedParty: owner('b') }],
    [400, 'PATCH', '/serviceCatalog/a-catalog', { category: refs('b-category') }],
    [400, 'POST', '/serviceCandidate', { name: 'x', category: refs('b-category'), serviceSpecification: { id: 'a-specification' } }],
    [400, 'POST', '/serviceCandidate', { name: 'x', serviceSpecification: { id: 'b-specification' } }],
    [400, 'POST', '/serviceCandidate', { name: 'x', serviceSpecification: { id: 'does-not-exist' } }],
    [400, 'POST', '/serviceCategory', { name: 'x', parentId: 'b-category' }]
  ];
  for (const [status, method, target, body] of refused) {
    const res = await write(method, target, body);
    assert.equal(res.status, status, `${method} ${target} ${JSON.stringify(body)} ${res.text}`);
  }
  // The answer is the same for a hidden record and for one that does not exist
  const [hidden, missing] = [refused[12], refused[13]];
  const texts = await Promise.all([hidden, missing].map(async ([, method, target, body]) =>
    (await write(method, target, body)).body.message.replace(body.serviceSpecification.id, '')));
  assert.equal(texts[0], texts[1]);
  assert.deepEqual(ids(await call('GET', enforced + '/serviceCatalog', { roles: ['b-viewer'] })), ['b-catalog']);
});

test('An editor can build a catalog from the bottom up, and another organization never sees it', async () => {
  const roles = ['a-editor'];
  const created = [];
  const create = async (type, body) => {
    const res = await call('POST', `${enforced}/${type}`, { roles, body });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.body._organization, undefined);
    created.push([type, res.body.id]);
    assert.equal((await call('GET', `${enforced}/${type}/${res.body.id}`, { roles: ['a-viewer'] })).status, 200);
    assert.equal((await call('GET', `${enforced}/${type}/${res.body.id}`, { roles: ['b-viewer'] })).status, 404);
    return res.body.id;
  };
  const specification = await create('serviceSpecification', { name: 'New' });
  const candidate = await create('serviceCandidate', { name: 'New', serviceSpecification: { id: specification } });
  const category = await create('serviceCategory', { name: 'New', serviceCandidate: refs(candidate) });
  await create('serviceCatalog', { name: 'New', relatedParty: owner('a'), category: refs(category) });
  for (const [type, id] of created) {
    const patched = await call('PATCH', `${enforced}/${type}/${id}`, { roles, body: { name: 'Renamed' } });
    assert.equal(patched.status, 200, patched.text);
    assert.ok(!patched.text.includes('_organization'));
  }
  for (const [type, id] of created.reverse()) assert.equal((await call('DELETE', `${enforced}/${type}/${id}`, { roles })).status, 204);
});

test('A change keeps the references that the caller was not shown', async () => {
  const target = '/serviceSpecification/a-specification';
  const res = await call('PATCH', enforced + target, { roles: ['a-editor'], body: { serviceSpecRelationship: [{ id: 'shared', relationshipType: 'dependency' }] } });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body.serviceSpecRelationship.map(r => r.id), ['shared']);
  const all = await call('GET', enforced + target, { roles: ['administrator'] });
  assert.deepEqual(all.body.serviceSpecRelationship.map(r => r.id), ['shared', 'b-specification']);
});

test('A role for several organizations must say which one a new resource is for', async () => {
  const create = body => call('POST', enforced + '/serviceCategory', { roles: ['ab-editor'], body });
  assert.equal((await create({ name: 'x' })).status, 400);
  const placed = await create({ name: 'x', parentId: 'b-child' });
  assert.equal(placed.status, 201, placed.text);
  assert.equal((await call('GET', `${enforced}/serviceCategory/${placed.body.id}`, { roles: ['a-viewer'] })).status, 404);
  assert.equal((await call('GET', `${enforced}/serviceCategory/${placed.body.id}`, { roles: ['b-viewer'] })).status, 200);
  assert.equal((await call('DELETE', `${enforced}/serviceCategory/${placed.body.id}`, { roles: ['ab-editor'] })).status, 204);
});

test('A listener gets only the events that its role may read', async () => {
  const hub = enforced + '/hub';
  const register = (roles, name) => call('POST', hub, { roles, body: { callback: `${supportUrl}/${name}` } });
  const a = await register(['a-viewer'], 'listener-a');
  const b = await register(['b-viewer'], 'listener-b');
  assert.equal(a.status, 201, a.text);
  assert.ok(!a.text.includes('_access'));
  assert.equal((await register([], 'nobody')).status, 403);
  assert.notEqual((await register(['b-viewer'], 'listener-a')).body.id, a.body.id, 'a listener is not shared between callers');

  const res = await call('POST', enforced + '/serviceSpecification', { roles: ['a-editor'], body: { name: 'Announced' } });
  const about = e => e.eventType === 'ServiceSpecificationCreateEvent' && e.event.serviceSpecification.id === res.body.id;
  await until('the events', () => events.filter(about).length === 2);
  await sleep(300);
  const received = events.filter(about);
  assert.deepEqual(received.map(e => e.listener).sort(), ['/listener-a', '/metrics']);
  assert.ok(!JSON.stringify(received).includes('_organization'));

  assert.equal((await call('DELETE', `${hub}/${a.body.id}`, { roles: ['b-viewer'] })).status, 404);
  assert.equal((await call('DELETE', `${hub}/${a.body.id}`, { roles: ['a-viewer'] })).status, 204);
  assert.equal((await call('DELETE', `${hub}/${b.body.id}`, { roles: ['b-viewer'] })).status, 204);
});

test('A listener gets no events after its role lost the permission, or when the component cannot sign in', async () => {
  const sets = permissionSets;
  permissionSets = [...sets, role('leaver', 'Read', ['a'])];
  const announce = async (url, listener) => {
    const res = await call('POST', url + '/serviceSpecification', { roles: ['a-editor'], body: { name: 'Announced' } });
    const about = () => events.filter(e => e.eventType === 'ServiceSpecificationCreateEvent' && e.event.serviceSpecification.id === res.body.id);
    await until('the event', () => about().some(e => e.listener === '/metrics'));
    await sleep(300);
    return about().some(e => e.listener === listener);
  };
  const hub = await call('POST', enforced + '/hub', { roles: ['leaver'], body: { callback: supportUrl + '/leaver' } });
  assert.equal(hub.status, 201, hub.text);
  assert.equal(await announce(enforced, '/leaver'), true);

  // Another instance on the same database, whose secret is wrong or missing. Requests still work.
  for (const secret of ['wrong', '']) {
    const name = 'secret-' + (secret || 'missing');
    const unable = await start(name, { AUTHORIZATION_MODE: 'enforce', INTERNAL_LISTENER_URL: supportUrl + '/metrics', COMPONENT_CLIENT_DIR: credentials(secret) });
    assert.equal(await announce(unable, '/leaver'), false, name);
    assert.match(outputs[name], /no event sent to listener/);
  }

  permissionSets = [...sets, role('leaver', 'Read', ['b'])];
  await until('the end of the events', async () => !await announce(enforced, '/leaver'));
  await until('the listener to be removed', async () => (await call('DELETE', `${enforced}/hub/${hub.body.id}`, { roles: ['leaver'] })).status === 204);
  permissionSets = sets;
  for (const output of Object.values(outputs)) assert.ok(!output.includes(CLIENT_SECRET));
});

test('Callers with different roles never share what was looked up, and a token that TMF672 refuses gets a 401', async () => {
  const list = roles => call('GET', enforced + '/serviceCatalog', { roles });
  const [a, b, nobody] = await Promise.all([list(['a-viewer']), list(['b-viewer']), list(['unknown'])]);
  assert.deepEqual([ids(a), ids(b), nobody.status], [['a-catalog'], ['b-catalog'], 403]);
  permissionsStatus = 401;
  try {
    const res = await list(['a-viewer', 'not-looked-up-yet']);
    assert.equal(res.status, 401);
    assert.match(res.headers.get('www-authenticate'), /invalid_token/);
  } finally {
    permissionsStatus = 200;
  }
});

// --- Service Quality Management ----------------------------------------------------------------

const objective = { name: 'New', conformanceComparator: '>=', conformanceTarget: '99', serviceLevelObjectiveParameter: { name: 'Availability' } };

test('Both APIs have the same access rules', () => {
  // The images are built from separate folders, so each has its own copy of these files
  for (const file of ['accessToken', 'authorization', 'componentClient', 'rolePermissions', 'organizationScope', 'listResource', 'retrieveResource', 'writeResource', 'notificationUtils', 'entrypoint']) {
    const [catalog, copy] = [service, qualityService].map(dir => fs.readFileSync(path.join(dir, 'utils', file + '.js'), 'utf8'));
    assert.equal(copy, catalog, `utils/${file}.js differs. Copy the changed one to the other service`);
  }
});

test('Service levels belong to the organization whose specifications use them', async () => {
  const expected = {
    serviceLevelSpecification: { a: ['a-level', 'shared-level'], all: ['a-level', 'b-level', 'orphan-level', 'shared-level'] },
    serviceLevelObjective: { a: ['a-objective', 'shared-objective'], all: ['a-objective', 'b-objective', 'orphan-objective', 'shared-objective'] }
  };
  for (const [type, { a, all }] of Object.entries(expected)) {
    const list = await call('GET', `${quality}/${type}`, { roles: ['a-viewer'] });
    assert.equal(list.status, 200, list.text);
    assert.deepEqual(ids(list), a);
    assert.equal(list.headers.get('x-total-count'), '2');
    assert.deepEqual(ids(await call('GET', `${quality}/${type}`, { roles: ['administrator'] })), all);
    for (const id of all) {
      assert.equal((await call('GET', `${quality}/${type}/${id}`, { roles: ['a-viewer'] })).status, a.includes(id) ? 200 : 404, id);
    }
  }
  for (const roles of [[], ['no-limit'], ['catalog-only'], ['job-viewer']]) {
    assert.equal((await call('GET', quality + '/serviceLevelObjective', { roles })).status, 403, roles.join());
  }
  assert.equal((await call('GET', quality + '/serviceLevelSpecification', { roles: ['levels-only'] })).status, 200);
  assert.equal((await call('GET', quality + '/serviceLevelObjective', { roles: ['levels-only'] })).status, 403);
});

test('The entry point of the quality API shows the operations that the token allows', async () => {
  const names = async (url, roles) => Object.keys((await call('GET', url, { roles })).body._links).filter(name => name !== 'self').sort();
  assert.deepEqual(await names(quality, ['a-viewer']),
    ['listServiceLevelObjective', 'listServiceLevelSpecification', 'retrieveServiceLevelObjective', 'retrieveServiceLevelSpecification']);
  assert.deepEqual(await names(quality, ['levels-only']), ['listServiceLevelSpecification', 'retrieveServiceLevelSpecification']);
  const editor = await names(quality, ['a-editor']);
  for (const name of ['createServiceLevelObjective', 'patchServiceLevelSpecification', 'deleteServiceLevelObjective', 'registerListener']) assert.ok(editor.includes(name), name);
  assert.deepEqual(await names(quality), []);
  assert.deepEqual(await names(quality, ['catalog-only']), []);
});

test('An editor cannot reach or take the service levels of another organization', async () => {
  const refused = [
    [403, ['a-viewer'], 'PATCH', quality + '/serviceLevelObjective/a-objective', { name: 'x' }],
    [403, ['a-viewer'], 'POST', quality + '/serviceLevelObjective', objective],
    [404, ['a-editor'], 'PATCH', quality + '/serviceLevelObjective/b-objective', { name: 'x' }],
    [404, ['a-editor'], 'DELETE', quality + '/serviceLevelSpecification/b-level'],
    [404, ['a-editor'], 'DELETE', quality + '/serviceLevelSpecification/orphan-level'],
    [403, ['a-editor', 'b-viewer'], 'PATCH', quality + '/serviceLevelSpecification/b-level', { name: 'x' }],
    [403, ['a-editor'], 'PATCH', quality + '/serviceLevelSpecification/shared-level', { name: 'x' }],
    [403, ['a-editor'], 'DELETE', quality + '/serviceLevelObjective/shared-objective'],
    // A reference would make the other organization's service level visible, in either API
    [400, ['a-editor'], 'PATCH', quality + '/serviceLevelSpecification/a-level', { relatedServiceLevelObjective: refs('b-objective') }],
    [400, ['a-editor'], 'POST', quality + '/serviceLevelSpecification', { name: 'x', relatedServiceLevelObjective: refs('b-objective') }],
    [400, ['a-editor'], 'PATCH', enforced + '/serviceSpecification/a-specification', { serviceLevelSpecification: refs('b-level') }],
    [400, ['a-editor'], 'POST', enforced + '/serviceSpecification', { name: 'x', serviceLevelSpecification: refs('b-level') }],
    [400, ['ab-editor'], 'POST', quality + '/serviceLevelObjective', objective]
  ];
  for (const [status, roles, method, url, body] of refused) {
    const res = await call(method, url, { roles, body });
    assert.equal(res.status, status, `${roles} ${method} ${url} ${JSON.stringify(body)} ${res.text}`);
  }
  assert.deepEqual(ids(await call('GET', quality + '/serviceLevelObjective', { roles: ['b-viewer'] })), ['b-objective', 'shared-objective']);
});

test('An editor can add service levels to a specification, and another organization never sees them', async () => {
  const roles = ['a-editor'];
  const created = [];
  const create = async (url, body) => {
    const res = await call('POST', url, { roles, body });
    assert.equal(res.status, 201, res.text);
    assert.ok(!res.text.includes('_organization'));
    created.push(`${url}/${res.body.id}`);
    assert.equal((await call('GET', created.at(-1), { roles: ['a-viewer'] })).status, 200);
    assert.equal((await call('GET', created.at(-1), { roles: ['b-viewer'] })).status, 404);
    return res.body.id;
  };
  const target = await create(quality + '/serviceLevelObjective', objective);
  const level = await create(quality + '/serviceLevelSpecification', { name: 'New', relatedServiceLevelObjective: refs(target) });
  await create(enforced + '/serviceSpecification', { name: 'New', serviceLevelSpecification: refs(level) });
  for (const url of created) {
    const patched = await call('PATCH', url, { roles, body: { name: 'Renamed' } });
    assert.equal(patched.status, 200, patched.text);
    assert.ok(!patched.text.includes('_organization'));
  }
  for (const url of created.reverse()) assert.equal((await call('DELETE', url, { roles })).status, 204);
});

test('Service levels follow a specification that moves to another organization', async () => {
  const see = async role => ids(await call('GET', quality + '/serviceLevelObjective', { roles: [role] })).includes('orphan-objective');
  assert.equal(await see('b-viewer'), false);
  const link = serviceLevelSpecification => call('PATCH', enforced + '/serviceSpecification/b-specification', { roles: ['administrator'], body: { serviceLevelSpecification } });
  assert.equal((await link(refs('b-level', 'shared-level', 'orphan-level'))).status, 200);
  assert.equal(await see('b-viewer'), true);
  assert.equal(await see('a-viewer'), false);
  assert.equal((await link(refs('b-level', 'shared-level'))).status, 200);
  assert.equal(await see('b-viewer'), false);
});

test('A listener of the quality API gets only the events that its role may read', async () => {
  const register = (role, name) => call('POST', quality + '/hub', { roles: [role], body: { callback: `${supportUrl}/${name}` } });
  const [a, b] = [await register('a-viewer', 'quality-a'), await register('b-viewer', 'quality-b')];
  assert.equal(a.status, 201, a.text);
  const { body: { id } } = await call('POST', quality + '/serviceLevelObjective', { roles: ['a-editor'], body: objective });
  await call('PATCH', `${quality}/serviceLevelObjective/${id}`, { roles: ['a-editor'], body: { name: 'Renamed' } });
  await call('DELETE', `${quality}/serviceLevelObjective/${id}`, { roles: ['a-editor'] });
  const about = () => events.filter(e => e.event.serviceLevelObjective && e.event.serviceLevelObjective.id === id);
  await until('the events', () => about().length === 3);
  await sleep(300);
  assert.deepEqual(about().map(e => e.listener), Array(3).fill('/quality-a'));
  assert.ok(!JSON.stringify(about()).includes('_organization'));
  assert.equal((await call('DELETE', `${quality}/hub/${a.body.id}`, { roles: ['b-viewer'] })).status, 404);
  assert.equal((await call('DELETE', `${quality}/hub/${a.body.id}`, { roles: ['a-viewer'] })).status, 204);
  assert.equal((await call('DELETE', `${quality}/hub/${b.body.id}`, { roles: ['b-viewer'] })).status, 204);
});

test('Log mode refuses nothing, and never logs the token', async () => {
  const bearer = await token(['a-viewer']);
  assert.equal((await call('GET', logged + '/serviceCatalog')).status, 200);
  assert.equal((await call('GET', logged + '/serviceCatalog', { bearer })).body.length, 3);
  assert.equal((await call('GET', qualityLogged + '/serviceLevelObjective')).body.length, 4);
  assert.match(outputs.logged, /refused with 401/);
  assert.match(outputs.qualityLogged, /refused with 401/);
  assert.match(outputs.logged, /"roles":\["a-viewer"\],"outcome":"allowed for organizations a"/);
  for (const output of Object.values(outputs)) {
    assert.ok(!output.includes(bearer));
    assert.ok(!/eyJ[\w-]+\.eyJ/.test(output));
  }
});

test('A changed permission applies to tokens already issued, and access stops when permissions cannot be read', async () => {
  const bearer = await token(['a-viewer']);
  const get = () => call('GET', enforced + '/serviceCatalog', { bearer });
  permissionSets[0] = role('a-viewer', 'Read', ['b']);
  await until('the new permission', async () => { const res = await get(); return ids(res).join() === 'b-catalog'; });
  permissionsStatus = 500;
  await until('the refusal', async () => (await get()).status === 503);
  await until('the refusal of the quality API', async () => (await call('GET', quality + '/serviceLevelObjective', { bearer })).status === 503);
});
