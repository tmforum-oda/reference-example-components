'use strict';

// Orders with the access checks on: which orders reach the Product Catalog and the Product Inventory,
// who owns the products that they create, and who may cancel an order. It uses a real MongoDB, and a
// stand-in for Keycloak, the TMF672 API, the Canvas's info service and the two other components.

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createRequire } = require('node:module');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const service = path.join(__dirname, '../productOrderingMicroservice/implementation');
const load = createRequire(path.join(service, 'index.js'));
const jose = load('jose');

const COMPONENT = 'test-productordercaptureandvalidation';
const ISSUER = 'http://keycloak.test/realms/odari';
const database = 'orders_test_' + process.pid;
const mongoHost = process.env.MONGODB_HOST || '127.0.0.1';
const mongoPort = process.env.MONGODB_PORT || '27017';

const OFFERING = { id: 'broadband', name: 'Broadband', href: '/catalog/productOffering/broadband' };
// What the catalog lets each role retrieve. An offering of b can also be visible to a role of a
const OFFERING_OF_B = { id: 'partner-tv', name: 'Partner TV', href: '/catalog/productOffering/partner-tv' };
const VISIBLE = { 'a-editor': [OFFERING], 'a-reseller': [OFFERING, OFFERING_OF_B], 'b-editor': [OFFERING_OF_B], administrator: [OFFERING, OFFERING_OF_B] };
let support, supportUrl, mongoClient, keys, child, api, secretDir, inventoryStatus, catalogStatus;
let calls = [];

function role(name, action, organizations) {
  return {
    name, involvementRole: name,
    permissionSpecification: ['ProductOrder', 'CancelProductOrder'].map(type => ({
      function: type, action,
      specificationCharacteristic: [{ name: 'organizationId', characteristicValueSpecification: organizations.map(value => ({ value })) }]
    }))
  };
}
const ROLES = [role('a-editor', 'ReadWrite', ['a']), role('a-reseller', 'ReadWrite', ['a']), role('b-editor', 'ReadWrite', ['b']), role('administrator', 'ReadWrite', ['*'])];

const token = (roles, claims = {}) =>
  new jose.SignJWT({ typ: 'Bearer', azp: 'a-client', resource_access: { [COMPONENT]: { roles } }, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(ISSUER).setAudience(COMPONENT)
    .setSubject('user-' + roles.join('+')).setIssuedAt().setExpirationTime('5m').sign(keys.privateKey);

async function call(method, url, role, body) {
  const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await token([].concat(role)) };
  const res = await fetch(api + url, { method, headers, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, text, body: text ? JSON.parse(text) : undefined };
}

const ownedBy = org => [{ id: org, name: org, role: 'Owner', '@referredType': 'Organization' }];
const orderFor = (org, offering = OFFERING.id) => ({
  relatedParty: [...ownedBy(org), { id: 'jane', name: 'Jane', role: 'Customer', '@referredType': 'Individual' }],
  productOrderItem: [{ id: '1', action: 'add', productOffering: { id: offering } }]
});

// The Canvas's info service answers which APIs this component is connected to
const connection = (dependencyName, url) => ({ serviceCharacteristic: [
  { name: 'componentName', value: COMPONENT }, { name: 'dependencyName', value: dependencyName }, { name: 'url', value: url }
] });

async function answer(req, data) {
  const url = req.url.split('?')[0];
  if (url === '/certs') return [200, { keys: [{ ...await jose.exportJWK(keys.publicKey), kid: 'k1', alg: 'RS256', use: 'sig' }] }];
  if (url === '/token') return [200, { access_token: await token([], { azp: COMPONENT, component: true }), expires_in: 300 }];
  if (url === '/permissionSpecificationSet') return [200, ROLES];
  if (url === '/info/service') {
    return [200, [connection('downstreamproductcatalog', supportUrl + '/catalog'), connection('downstreamproductinventory', supportUrl + '/inventory')]];
  }
  const bearer = (req.headers.authorization || '').replace('Bearer ', '');
  calls.push({ method: req.method, url, claims: bearer && jose.decodeJwt(bearer), body: data && JSON.parse(data) });
  if (url.startsWith('/catalog/')) {
    if (catalogStatus !== 200) return [catalogStatus, {}];
    if (url === '/catalog/productOffering' || url === '/catalog/') return [200, [OFFERING, OFFERING_OF_B]];
    const { claims } = calls.at(-1);
    const roles = claims ? claims.resource_access[COMPONENT].roles : [];
    // The component itself sees everything, so a test fails if it asks as itself
    const visible = claims.component ? [OFFERING, OFFERING_OF_B] : roles.flatMap(name => VISIBLE[name] || []);
    const offering = visible.find(({ id }) => url === '/catalog/productOffering/' + id);
    return offering ? [200, offering] : [404, {}];
  }
  if (url === '/inventory/product') return [inventoryStatus, inventoryStatus === 201 ? { id: 'p1', href: '/inventory/product/p1', name: 'Broadband' } : {}];
  return [404, {}];
}

before(async () => {
  keys = await jose.generateKeyPair('RS256');
  mongoClient = await load('mongodb').MongoClient.connect(`mongodb://${mongoHost}:${mongoPort}`,
    { useNewUrlParser: true, useUnifiedTopology: true, serverSelectionTimeoutMS: 5000 });
  support = http.createServer((req, res) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => answer(req, data).then(([status, body]) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    }));
  });
  await new Promise(resolve => support.listen(0, '127.0.0.1', resolve));
  supportUrl = `http://127.0.0.1:${support.address().port}`;
  secretDir = fs.mkdtempSync(path.join(os.tmpdir(), 'component-client-'));
  fs.writeFileSync(path.join(secretDir, 'client_id'), COMPONENT);
  fs.writeFileSync(path.join(secretDir, 'client_secret'), 'secret');

  const port = await new Promise(resolve => {
    const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
  });
  child = spawn(process.execPath, ['index.js'], {
    cwd: service, stdio: 'ignore',
    env: Object.assign({}, process.env, {
      PORT: String(port), COMPONENT_NAME: COMPONENT, NODE_ENV: 'production', NO_PROXY: '127.0.0.1',
      MONGODB_HOST: mongoHost, MONGODB_PORT: mongoPort, MONGODB_DATABASE: database,
      AUTHORIZATION_MODE: 'enforce', AUTHORIZATION_ISSUER: ISSUER, AUTHORIZATION_JWKS_URL: supportUrl + '/certs',
      AUTHORIZATION_ROLES_CLAIM: `resource_access.${COMPONENT}.roles`,
      AUTHORIZATION_PERMISSIONS_URL: supportUrl + '/permissionSpecificationSet',
      CANVAS_INFO_HOST_PORT: supportUrl.replace('http://', ''), CANVAS_INFO_BASEPATH: '/info/',
      COMPONENT_CLIENT_TOKEN_URL: supportUrl + '/token', COMPONENT_CLIENT_DIR: secretDir
    })
  });
  api = `http://127.0.0.1:${port}/${COMPONENT}/tmf-api/productOrderingManagement/v4`;
  for (let i = 0; ; i++) {
    if (await fetch(`http://127.0.0.1:${port}/healthz`).then(res => res.status === 200, () => false)) break;
    assert.ok(i < 150 && child.exitCode === null, 'the service did not start');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
});

beforeEach(() => { calls = []; inventoryStatus = 201; catalogStatus = 200; });

after(async () => {
  if (child) child.kill();
  if (secretDir) fs.rmSync(secretDir, { recursive: true });
  if (support) { support.closeAllConnections(); support.close(); }
  if (mongoClient) { await mongoClient.db(database).dropDatabase(); await mongoClient.close(); }
});

test('An order is checked in the catalog as the caller, and creates a product with the same owner as the component', async () => {
  const res = await call('POST', '/productOrder', 'a-editor', orderFor('a'));
  assert.equal(res.status, 201, res.text);
  assert.equal(res.body.state, 'acknowledged');
  assert.equal(res.body.productOrderItem[0].productOffering.name, 'Broadband');
  assert.equal(res.body.productOrderItem[0].product.id, 'p1');
  assert.ok(!res.text.includes('"_'));

  assert.deepEqual(calls.map(c => c.method + ' ' + c.url), ['GET /catalog/productOffering/broadband', 'POST /inventory/product']);
  assert.equal(calls[0].claims.sub, 'user-a-editor', 'the catalog gets the token of the caller');
  assert.ok(calls[1].claims.component && calls[1].claims.azp === COMPONENT, 'the inventory gets the component\'s own token');
  assert.deepEqual(partiesOf(calls[1].body), ['Customer jane', 'Owner a']);
  assert.equal(calls[1].body.productOrderItem[0].productOrderId, res.body.id);

  const stored = await call('GET', '/productOrder/' + res.body.id, 'a-editor');
  assert.equal(stored.body.productOrderItem[0].product.id, 'p1');
});

const partiesOf = order => order.relatedParty.map(({ id, role }) => role + ' ' + id).sort();

test('The owner of an order is the organization of the caller, and goes to the product with the customer', async () => {
  const [, customer] = orderFor('a').relatedParty;
  for (const [relatedParty, expected] of [
    [undefined, ['Owner a']],
    [[customer], ['Customer jane', 'Owner a']],
    [[{ ...customer, id: 'b', '@referredType': 'Organization' }], ['Customer b', 'Owner a']]
  ]) {
    calls = [];
    const res = await call('POST', '/productOrder', 'a-editor', { ...orderFor('a'), relatedParty });
    assert.equal(res.status, 201, res.text);
    assert.deepEqual(partiesOf(res.body), expected);
    assert.deepEqual(partiesOf(calls[1].body), expected, 'the product');
    // A customer gets no access
    assert.equal((await call('GET', '/productOrder/' + res.body.id, 'b-editor')).status, 404);
  }
});

test('An order for another organization is refused before any call to another component', async () => {
  const owner = { id: 'a', name: 'a', role: 'Owner', '@referredType': 'Organization' };
  const refused = [ownedBy('b'), [owner, ...ownedBy('b')], [{ ...owner, id: 'b', role: 'owner' }], [{ ...owner, '@referredType': 'Individual' }]];
  for (const relatedParty of refused) {
    const res = await call('POST', '/productOrder', 'a-editor', { ...orderFor('a'), relatedParty });
    assert.equal(res.status, 403, res.text);
  }
  assert.deepEqual(calls, []);
});

test('A caller with a role for all or several organizations cannot place an order', async () => {
  for (const roles of [['administrator'], ['a-editor', 'b-editor'], ['a-editor', 'administrator']]) {
    assert.equal((await call('POST', '/productOrder', roles, orderFor('a'))).status, 403, roles.join());
  }
  assert.deepEqual(calls, []);
});

test('A change to an order keeps its owner, whoever makes it', async () => {
  const { id, productOrderItem } = (await call('POST', '/productOrder', 'a-editor', orderFor('a'))).body;
  const change = (role, relatedParty) => call('PATCH', '/productOrder/' + id, role, { productOrderItem, relatedParty });
  const john = { id: 'john', name: 'John', role: 'Customer', '@referredType': 'Individual' };
  for (const role of ['a-editor', 'administrator']) {
    for (const parties of [[john], [john, ...ownedBy('a')]]) {
      const res = await change(role, parties);
      assert.equal(res.status, 200, res.text);
      assert.deepEqual(partiesOf(res.body), ['Customer john', 'Owner a'], role);
    }
    assert.equal((await change(role, ownedBy('b'))).status, 403, role);
  }
  assert.equal((await change('b-editor', ownedBy('b'))).status, 404, 'an order that the caller cannot see');
  assert.deepEqual(partiesOf((await call('GET', '/productOrder/' + id, 'a-editor')).body), ['Customer john', 'Owner a']);
});

test('An unknown offering refuses the order, and creates no product', async () => {
  const res = await call('POST', '/productOrder', 'a-editor', orderFor('a', 'unknown'));
  assert.equal(res.status, 422, res.text);
  assert.ok(calls.every(c => c.method === 'GET'));
});

test('An offering that the caller cannot retrieve is refused like one that does not exist', async () => {
  const answers = [];
  for (const id of [OFFERING_OF_B.id, 'unknown']) {
    const res = await call('POST', '/productOrder', 'a-editor', orderFor('a', id));
    assert.equal(res.status, 422, res.text);
    assert.ok(!res.text.includes(OFFERING_OF_B.name));
    answers.push(res.text.replace(id, 'ID'));
  }
  assert.equal(answers[0], answers[1]);
  assert.ok(calls.every(c => c.method === 'GET'));
});

test('An offering of another organization can be ordered by a caller who can retrieve it', async () => {
  const res = await call('POST', '/productOrder', 'a-reseller', orderFor('a', OFFERING_OF_B.id));
  assert.equal(res.status, 201, res.text);
  assert.equal(res.body.productOrderItem[0].productOffering.name, OFFERING_OF_B.name);
  assert.deepEqual(partiesOf(res.body), ['Customer jane', 'Owner a']);
});

test('One hidden offering refuses the whole order, also in a nested item', async () => {
  const hidden = { id: '2', action: 'add', productOffering: { id: OFFERING_OF_B.id } };
  const [item] = orderFor('a').productOrderItem;
  for (const productOrderItem of [[item, hidden], [{ ...item, productOrderItem: [hidden] }]]) {
    const res = await call('POST', '/productOrder', 'a-editor', { ...orderFor('a'), productOrderItem });
    assert.equal(res.status, 422, res.text);
  }
  assert.ok(calls.every(c => c.method === 'GET'));
});

test('An id that leads to another address of the catalog is not an offering', async () => {
  for (const id of ['', '.', '..', '../productOffering/' + OFFERING.id, OFFERING.id + '?fields=name']) {
    const res = await call('POST', '/productOrder', 'a-editor', orderFor('a', id));
    assert.equal(res.status, 422, JSON.stringify(id) + ' ' + res.text);
  }
});

test('A change cannot add an offering that the caller cannot retrieve', async () => {
  const { id, productOrderItem } = (await call('POST', '/productOrder', 'a-editor', orderFor('a'))).body;
  const change = (role, items) => call('PATCH', '/productOrder/' + id, role, { productOrderItem: items });
  const other = { id: '2', action: 'add', productOffering: { id: OFFERING_OF_B.id } };
  calls = [];
  assert.equal((await change('b-editor', [other])).status, 404, 'an order that the caller cannot see');
  assert.deepEqual(calls, [], 'the offerings of a hidden order are not checked');
  assert.equal((await change('a-editor', [...productOrderItem, other])).status, 422);
  assert.equal((await call('GET', '/productOrder/' + id, 'a-editor')).body.productOrderItem.length, 1);

  const changed = await change('a-reseller', [...productOrderItem, other]);
  assert.equal(changed.status, 200, changed.text);
  assert.equal(changed.body.productOrderItem[1].productOffering.name, OFFERING_OF_B.name);
  // An offering that the order already has stays, for a caller who cannot retrieve it too
  const kept = await change('a-editor', changed.body.productOrderItem);
  assert.equal(kept.status, 200, kept.text);
});

test('An order is refused with the reason when the catalog cannot check its offerings', async () => {
  for (const [status, expected] of [[401, 403], [403, 422], [500, 503]]) {
    catalogStatus = status;
    const res = await call('POST', '/productOrder', 'a-editor', orderFor('a'));
    assert.equal(res.status, expected, 'the catalog answered ' + status + ': ' + res.text);
  }
  assert.ok(calls.every(c => c.method === 'GET'));
  assert.ok(calls.every(c => !c.claims.component), 'it does not ask again as the component');
});

test('An order is kept when the inventory refuses the product', async () => {
  inventoryStatus = 403;
  const res = await call('POST', '/productOrder', 'a-editor', orderFor('a'));
  assert.equal(res.status, 201, res.text);
  assert.equal(res.body.productOrderItem[0].product, undefined);
});

test('A cancellation belongs to the owner of its order', async () => {
  const order = (await call('POST', '/productOrder', 'a-editor', orderFor('a'))).body;
  const cancellation = { cancellationReason: 'Moved house', productOrder: { id: order.id } };
  assert.equal((await call('POST', '/cancelProductOrder', 'b-editor', cancellation)).status, 400);
  const byAdministrator = await call('POST', '/cancelProductOrder', 'administrator', cancellation);
  assert.equal(byAdministrator.status, 201, byAdministrator.text);
  const byOwner = await call('POST', '/cancelProductOrder', 'a-editor', cancellation);
  assert.equal(byOwner.status, 201, byOwner.text);
  assert.ok(!byOwner.text.includes('"_'));

  const seen = async role => (await call('GET', '/cancelProductOrder', role)).body.map(c => c.id).sort();
  assert.deepEqual(await seen('a-editor'), [byAdministrator.body.id, byOwner.body.id].sort());
  assert.deepEqual(await seen('b-editor'), []);
  assert.equal((await call('GET', '/cancelProductOrder/' + byOwner.body.id, 'b-editor')).status, 404);
});
