'use strict';

// What each organization reaches through the TMF620 v4, TMF620 v5 and TMF671 APIs, which share a
// database, and what an organization's content is. It uses a real MongoDB, and a stand-in for
// Keycloak and the TMF672 API. access.test.js covers the rest of what the v4 API checks.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createRequire } = require('node:module');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const folder = name => path.join(__dirname, '..', name, 'implementation');
const SERVICES = {
  v4: folder('productCatalogV4Microservice'), v5: folder('productCatalogV5Microservice'), promotions: folder('promotionManagementMicroservice')
};
const load = createRequire(path.join(SERVICES.v4, 'index.js'));
const jose = load('jose');

const COMPONENT = 'test-productcatalogmanagement';
const ISSUER = 'http://keycloak.test/realms/odari';
const database = 'catalog_organizations_test_' + process.pid;
const mongoHost = process.env.MONGODB_HOST || '127.0.0.1';
const mongoPort = process.env.MONGODB_PORT || '27017';
const TYPES = ['Catalog', 'Category', 'ProductOffering', 'ProductSpecification', 'ProductOfferingPrice'];

const children = [], events = [], urls = {};
let output = '';
let support, supportUrl, mongoClient, db, keys, secretDir;

const limitedTo = organizations => [{ name: 'organizationId', characteristicValueSpecification: organizations.map(value => ({ value })) }];
const role = (name, action, organizations, more = []) => ({
  name, involvementRole: name,
  permissionSpecification: TYPES.map(type => ({ function: type, action, specificationCharacteristic: limitedTo(organizations) })).concat(more)
});
const ROLES = [role('a-editor', 'ReadWrite', ['a'], [{ function: 'Promotion', action: 'ReadWrite', specificationCharacteristic: limitedTo(['a']) }]),
  role('b-editor', 'ReadWrite', ['b']), role('both', 'ReadWrite', ['a', 'b']),
  role('administrator', 'ReadWrite', ['*'], [{ function: 'Promotion', action: 'ReadWrite' }, { function: 'ImportJob', action: 'ReadWrite' }])];

const token = (roles, { audience = COMPONENT, ...claims } = {}) =>
  new jose.SignJWT({ typ: 'Bearer', azp: 'a-client', resource_access: { [COMPONENT]: { roles } }, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(ISSUER).setAudience(audience)
    .setSubject('user-' + roles.join('+')).setIssuedAt().setExpirationTime('5m').sign(keys.privateKey);

async function call(method, url, role, body, type = 'application/json') {
  const headers = body === undefined ? {} : { 'Content-Type': type };
  if (role) headers.Authorization = 'Bearer ' + await token([role]);
  // TMF620 v5 asks for the type of the resource in every body
  const type5 = url.startsWith('v5/') && body && !Array.isArray(body) ? url.split('/')[1].replace(/^\w/, c => c.toUpperCase()) : undefined;
  if (type5) body = { '@type': type5, ...body };
  const [api, rest] = [url.split('/')[0], url.slice(url.indexOf('/'))];
  const res = await fetch(urls[api] + rest, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  assert.ok(!text.includes('"_organization') && !text.includes('"_schema'), 'an internal attribute in the answer: ' + text);
  return { status: res.status, headers: res.headers, text, body: text ? JSON.parse(text) : undefined };
}

async function make(url, role, body) {
  const res = await call('POST', url, role, body);
  assert.equal(res.status, 201, url + ': ' + res.text);
  return res.body.id;
}
const names = async (url, role) => {
  const res = await call('GET', url, role);
  assert.equal(res.status, 200, res.text);
  return res.body.map(r => r.name).sort();
};

const owner4 = org => [{ id: org, role: 'Owner', '@referredType': 'Organization' }];
const owner5 = org => [{ '@type': 'RelatedPartyRefOrPartyRoleRef', role: 'Owner', partyOrPartyRole: { '@type': 'PartyRef', id: org, '@referredType': 'Organization' } }];
const ref = (type, id) => ({ '@type': type, id });

async function start(name) {
  const port = await new Promise(resolve => {
    const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
  });
  const child = spawn(process.execPath, ['index.js'], {
    cwd: SERVICES[name], stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, {
      PORT: String(port), COMPONENT_NAME: COMPONENT, NO_PROXY: '127.0.0.1', OTL_EXPORTER_TRACE_PROTO_ENABLED: 'false',
      MONGODB_HOST: mongoHost, MONGODB_PORT: mongoPort, MONGODB_DATABASE: database,
      AUTHORIZATION_MODE: 'enforce', AUTHORIZATION_ISSUER: ISSUER, AUTHORIZATION_JWKS_URL: supportUrl + '/certs',
      AUTHORIZATION_ROLES_CLAIM: `resource_access.${COMPONENT}.roles`,
      AUTHORIZATION_PERMISSIONS_URL: supportUrl + '/permissionSpecificationSet',
      COMPONENT_CLIENT_TOKEN_URL: supportUrl + '/token', COMPONENT_CLIENT_DIR: secretDir
    })
  });
  child.stdout.on('data', data => { output += data; });
  child.stderr.on('data', data => { output += data; });
  children.push(child);
  for (let i = 0; ; i++) {
    if (await fetch(`http://127.0.0.1:${port}/healthz`).then(res => res.status === 200, () => false)) break;
    assert.ok(i < 200 && child.exitCode === null, name + ' did not start:\n' + output);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const api = name === 'promotions' ? 'promotionManagement/v4' : 'productCatalogManagement/' + name;
  urls[name] = `http://127.0.0.1:${port}/${COMPONENT}/tmf-api/${api}`;
}

before(async () => {
  keys = await jose.generateKeyPair('RS256');
  const jwk = { ...await jose.exportJWK(keys.publicKey), kid: 'k1', alg: 'RS256', use: 'sig' };
  mongoClient = await load('mongodb').MongoClient.connect(`mongodb://${mongoHost}:${mongoPort}`,
    { useNewUrlParser: true, useUnifiedTopology: true, serverSelectionTimeoutMS: 5000 });
  db = mongoClient.db(database);
  support = http.createServer((req, res) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', async () => {
      const answer = body => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); };
      if (req.url === '/certs') return answer({ keys: [jwk] });
      if (req.url === '/token') return answer({ access_token: await token([], { azp: COMPONENT }), expires_in: 300 });
      if (req.url.startsWith('/permissionSpecificationSet')) return answer(ROLES);
      events.push({ listener: req.url.slice(1), ...JSON.parse(data) });
      answer({});
    });
  });
  await new Promise(resolve => support.listen(0, '127.0.0.1', resolve));
  supportUrl = `http://127.0.0.1:${support.address().port}`;
  secretDir = fs.mkdtempSync(path.join(os.tmpdir(), 'component-client-'));
  fs.writeFileSync(path.join(secretDir, 'client_id'), COMPONENT);
  fs.writeFileSync(path.join(secretDir, 'client_secret'), 'secret');
  await Promise.all(Object.keys(SERVICES).map(start));
});

after(async () => {
  children.forEach(child => child.kill());
  if (secretDir) fs.rmSync(secretDir, { recursive: true });
  if (support) { support.closeAllConnections(); support.close(); }
  if (mongoClient) { await db.dropDatabase(); await mongoClient.close(); }
});

/** A catalog with a category, an offering, its specification and its price. */
async function makeCatalog(role, org, name) {
  const made = { price: await make('v4/productOfferingPrice', role, { name }), specification: await make('v4/productSpecification', role, { name }) };
  made.offering = await make('v4/productOffering', role, { name, productSpecification: { id: made.specification }, productOfferingPrice: [{ id: made.price }] });
  made.category = await make('v4/category', role, { name, productOffering: [{ id: made.offering }] });
  made.catalog = await make('v4/catalog', role, { name, relatedParty: owner4(org), category: [{ id: made.category }] });
  return made;
}
const PATHS = { catalog: ['catalog', 'productCatalog'], category: ['category', 'category'], offering: ['productOffering', 'productOffering'],
  specification: ['productSpecification', 'productSpecification'], price: ['productOfferingPrice', 'productOfferingPrice'] };

test('The APIs have the same access files', () => {
  for (const file of ['accessToken', 'authorization', 'componentClient', 'rolePermissions', 'organizationScope', 'ownership']) {
    const [first, ...others] = Object.values(SERVICES).map(dir => fs.readFileSync(path.join(dir, 'utils', file + '.js'), 'utf8'));
    others.forEach(other => assert.equal(other, first, file));
  }
  assert.equal(...['v4', 'v5'].map(v => fs.readFileSync(path.join(SERVICES[v], 'utils/limitedChange.js'), 'utf8')));
});

test('A catalog and everything in it belongs to the owner of the catalog, in both versions', async () => {
  // The administrator's role is for every organization, so nothing but the links says whose these are
  const a = await makeCatalog('administrator', 'a', 'a1'), b = await makeCatalog('administrator', 'b', 'b1');
  for (const [part, [v4, v5]] of Object.entries(PATHS)) for (const url of ['v4/' + v4, 'v5/' + v5]) {
    assert.deepEqual(await names(url, 'a-editor'), ['a1'], url);
    assert.deepEqual(await names(url, 'both'), ['a1', 'b1'], url);
    const list = await call('GET', url, 'a-editor');
    assert.equal(list.headers.get('x-total-count'), '1', url);
    assert.deepEqual(await names(`${url}?name=b1`, 'a-editor'), []);
    assert.equal((await call('GET', `${url}/${a[part]}`, 'a-editor')).status, 200, url);
    assert.equal((await call('GET', `${url}/${b[part]}`, 'a-editor')).status, 404, url);
    assert.equal((await call('PATCH', `${url}/${b[part]}`, 'a-editor', { description: 'x' })).status, 404, url);
    assert.equal((await call('DELETE', `${url}/${b[part]}`, 'a-editor')).status, 404, url);
    const patched = await call('PATCH', `${url}/${a[part]}`, 'a-editor', { description: 'mine' });
    assert.equal(patched.status, 200, patched.text);
    assert.equal(patched.body.description, 'mine');
    assert.equal((await call('GET', url)).status, 401);
    assert.equal((await call('GET', url, 'unknown')).status, 403);
  }
});

test('v5: a catalog needs an owner that the role covers, and internal attributes cannot be sent', async () => {
  const create = body => call('POST', 'v5/productCatalog', 'a-editor', { name: 'c5', ...body });
  assert.equal((await create({})).status, 403);
  assert.equal((await create({ relatedParty: owner5('b') })).status, 403);
  const made = await create({ relatedParty: owner5('a') });
  assert.equal(made.status, 201, made.text);
  assert.equal((await call('PATCH', 'v5/productCatalog/' + made.body.id, 'a-editor', { relatedParty: owner5('b') })).status, 403);
  assert.equal((await call('PATCH', 'v5/productCatalog/' + made.body.id, 'a-editor', [{ op: 'remove', path: '/relatedParty' }], 'application/json-patch+json')).status, 403);
  assert.deepEqual((await call('GET', 'v4/catalog/' + made.body.id, 'a-editor')).body.relatedParty.map(p => p.id), ['a']);

  // A draft belongs to its creator, and not to whoever the request says
  const draft = await make('v5/category', 'a-editor', { name: 'draft5', _organization: ['b'] });
  assert.equal((await call('GET', 'v5/category/' + draft, 'b-editor')).status, 404);
  assert.equal((await call('PATCH', 'v5/category/' + draft, 'administrator', { description: 'x', _organization: ['b'] })).status, 200);
  assert.equal((await call('GET', 'v4/category/' + draft, 'b-editor')).status, 404);
  assert.equal((await call('PATCH', 'v4/category/' + draft, 'a-editor', { description: 'y' })).status, 200);
  assert.deepEqual((await db.collection('Category').findOne({ id: draft }))._organization, ['a']);
});

test('References to another organization\'s content are hidden, refused, and kept by a change', async () => {
  const a = await makeCatalog('a-editor', 'a', 'a2'), b = await makeCatalog('b-editor', 'b', 'b2');
  const related = id => [{ ...ref('ProductOfferingRelationship', id), relationshipType: 'dependsOn' }];
  const own = await make('v4/productOffering', 'a-editor', { name: 'a2 other' });

  for (const id of [b.offering, 'does-not-exist']) {
    assert.equal((await call('PATCH', 'v5/productOffering/' + a.offering, 'a-editor', { productOfferingRelationship: related(id) })).status, 400);
    assert.equal((await call('PATCH', 'v4/productOffering/' + a.offering, 'a-editor', { bundledProductOffering: [{ id }] })).status, 400);
    // Listing it would make the other organization's content the caller's own
    assert.equal((await call('POST', 'v4/category', 'a-editor', { name: 'x', productOffering: [{ id }] })).status, 400);
    assert.equal((await call('POST', 'v5/category', 'a-editor', { name: 'x', productOffering: [ref('ProductOfferingRef', id)] })).status, 400);
  }
  // A price by value, with the id of another organization's price
  const byValue = [{ '@type': 'ProductOfferingPrice', id: b.price, name: 'x' }];
  assert.equal((await call('PATCH', 'v5/productOffering/' + a.offering, 'a-editor', { productOfferingPrice: byValue })).status, 400);

  const both = related(b.offering).concat(related(own));
  assert.equal((await call('PATCH', 'v5/productOffering/' + a.offering, 'administrator', { productOfferingRelationship: both, bundledProductOffering: [ref('BundledProductOffering', b.offering), ref('BundledProductOffering', own)] })).status, 200);
  for (const url of ['v5/productOffering/' + a.offering, 'v4/productOffering/' + a.offering, 'v5/productOffering', 'v4/productOffering']) {
    const seen = await call('GET', url, 'a-editor');
    assert.ok(seen.text.includes(own) && !seen.text.includes(b.offering), url);
  }
  // The caller removes what they see. The rest stays, and they are not told
  const changes = [
    ['v5/', [{ op: 'remove', path: '/productOfferingRelationship' }], 'application/json-patch+json'],
    ['v5/', [{ op: 'remove', path: '/bundledProductOffering/0' }], 'application/json-patch+json']
  ];
  for (const [api, body, type] of changes) {
    const res = await call('PATCH', api + 'productOffering/' + a.offering, 'a-editor', body, type);
    assert.equal(res.status, 200, res.text);
    assert.ok(!res.text.includes(b.offering));
  }
  assert.equal((await call('PATCH', 'v4/productOffering/' + a.offering, 'a-editor', { bundledProductOffering: [{ id: own }] })).status, 200);
  const stored = await db.collection('ProductOffering').findOne({ id: a.offering });
  assert.deepEqual(stored.productOfferingRelationship.map(r => r.id), [b.offering]);
  assert.deepEqual(stored.bundledProductOffering.map(r => r.id).sort(), [b.offering, own].sort());
});

test('Content that two organizations share is shown to both, and changed by neither', async () => {
  const a = await makeCatalog('administrator', 'a', 'a3');
  await make('v4/catalog', 'administrator', { name: 'b3', relatedParty: owner4('b'), category: [{ id: a.category }] });
  assert.equal((await call('GET', 'v5/productOffering/' + a.offering, 'b-editor')).status, 200);
  for (const [role, status] of [['a-editor', 403], ['b-editor', 403], ['both', 200]]) for (const api of ['v4', 'v5']) {
    assert.equal((await call('PATCH', `${api}/productOffering/${a.offering}`, role, { description: 'x' })).status, status, role + ' ' + api);
  }
  assert.equal((await call('DELETE', 'v4/productOffering/' + a.offering, 'a-editor')).status, 403);
});

test('A sub-category follows its parent, whichever of the two says so', async () => {
  const parent = await make('v4/category', 'administrator', { name: 'parent4' });
  const child = await make('v4/category', 'administrator', { name: 'child4', parentId: parent });
  const listed = await make('v5/category', 'administrator', { name: 'listed4' });
  assert.equal((await call('GET', 'v4/category/' + child, 'a-editor')).status, 404, 'it is in no catalog yet');
  await make('v4/catalog', 'administrator', { name: 'a4', relatedParty: owner4('a'), category: [{ id: parent }] });
  assert.equal((await call('PATCH', 'v5/category/' + parent, 'administrator', { subCategory: [ref('CategoryRef', listed)] })).status, 200);
  for (const id of [parent, child, listed]) for (const api of ['v4', 'v5']) {
    assert.equal((await call('GET', `${api}/category/${id}`, 'a-editor')).status, 200);
    assert.equal((await call('GET', `${api}/category/${id}`, 'b-editor')).status, 404);
  }
});

test('Listeners hear in the v4 format about what their role may read', async () => {
  for (const name of ['a-editor', 'b-editor']) {
    const hub = await call('POST', 'v4/hub', name, { callback: `${supportUrl}/${name}` });
    assert.equal(hub.status, 201, hub.text);
  }
  assert.equal((await call('POST', 'v4/hub', undefined, { callback: supportUrl + '/nobody' })).status, 401);
  const id = await make('v4/catalog', 'a-editor', { name: 'a5', relatedParty: owner4('a') });
  const child = await make('v4/category', 'administrator', { name: 'child5', parentId: await make('v4/category', 'a-editor', { name: 'a5' }) });
  assert.equal((await call('DELETE', 'v4/catalog/' + id, 'a-editor')).status, 204);
  const about = id => events.filter(e => Object.values(e.event).some(r => r.id === id));
  for (let i = 0; i < 100 && (about(id).length < 2 || about(child).length < 1); i++) await new Promise(resolve => setTimeout(resolve, 100));
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.deepEqual(about(id).map(e => e.listener + ' ' + e.eventType).sort(), ['a-editor CatalogCreationNotification', 'a-editor CatalogRemoveNotification']);
  assert.deepEqual(about(child).map(e => e.listener), ['a-editor'], 'the owner of the parent category');
  assert.deepEqual(about(id)[0].event.catalog.relatedParty.map(p => p.id), ['a']);
  assert.ok(!JSON.stringify(events).includes('"_'));
});

test('Promotions and import jobs belong to no organization, so only a role without a limit reaches them', async () => {
  assert.equal((await call('GET', 'promotions/promotion')).status, 401);
  assert.equal((await call('GET', 'promotions/promotion', 'a-editor')).status, 403, 'a permission with a limit that cannot be applied');
  const id = await make('promotions/promotion', 'administrator', { name: 'Summer' });
  assert.equal((await call('GET', 'promotions/promotion/' + id, 'administrator')).body.name, 'Summer');
  assert.equal((await call('PATCH', 'promotions/promotion/' + id, 'administrator', { description: 'x' })).status, 200);
  assert.equal((await call('GET', 'v4/importJob', 'a-editor')).status, 403);
  assert.equal((await call('GET', 'v4/importJob', 'administrator')).status, 200);
});

test('v5: the entry point offers what the token allows, and a refusal is a TMF error', async () => {
  const offers = async role => Object.keys((await call('GET', 'v5/', role)).body._links);
  assert.deepEqual(await offers(), ['self']);
  const editor = await offers('a-editor');
  assert.ok(editor.includes('createProductOffering') && !editor.includes('createImportJob'), editor.join());
  const refused = await call('GET', 'v5/category');
  assert.equal(refused.headers.get('www-authenticate'), 'Bearer');
  assert.equal(refused.body['@type'], 'Error');
  // Before the validation of the body
  assert.equal((await call('POST', 'v5/category', undefined, { nonsense: 1 })).status, 401);
  assert.equal((await call('GET', 'v5/category?$or=b', 'a-editor')).status, 400);
  assert.ok(!/eyJ[\w-]+\.eyJ/.test(output), 'no token in the logs');
});
