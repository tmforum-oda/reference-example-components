'use strict';

// The component with different kinds of OpenID Connect provider. For each one it starts the TMF622 API
// and the real TMF672 API with a real MongoDB. Only the files differ that the Canvas's identity operator
// writes. One stand-in plays the provider, the Canvas's info service, the Product Catalog, the Product
// Inventory and a listener.

const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createRequire } = require('node:module');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ordering = path.join(__dirname, '../productOrderingMicroservice/implementation');
const permissions = path.join(__dirname, '../../ProductCatalog/permissionSpecificationSetMicroservice/implementation');
const load = createRequire(path.join(ordering, 'index.js'));
const jose = load('jose');

const COMPONENT = 'test-productordercaptureandvalidation';
const SECRET = 'a secret: with+odd&characters%';
const mongoHost = process.env.MONGODB_HOST || '127.0.0.1';
const mongoPort = process.env.MONGODB_PORT || '27017';
const ADMIN = 'permissionsAdministrator';
const OFFERING = { id: 'broadband', name: 'Broadband' };

const GUIDS = {
  tenant: '11111111-1111-1111-1111-111111111111', api: '22222222-2222-2222-2222-222222222222',
  client: '33333333-3333-3333-3333-333333333333', service: '44444444-4444-4444-4444-444444444444', inventory: '55555555-5555-5555-5555-555555555555'
};

/**
 * issuer: the "iss" claim. discoveredIssuer: the one in the discovery document, if it differs.
 * settings: what the identity operator writes. scope: the one of the Product Inventory, in the info service.
 * user: the claims of a person's access token. own: those of a token for the component itself, for a scope.
 * signIn: what the token endpoint refuses. inventory: the audience that the Product Inventory accepts.
 */
const PROVIDERS = {
  'Entra ID': {
    issuer: `https://login.microsoftonline.com/${GUIDS.tenant}/v2.0`,
    clientId: GUIDS.client,
    methods: ['client_secret_post', 'private_key_jwt', 'client_secret_basic'],
    settings: () => ({ audience: GUIDS.api, roles_claim: 'roles', scope: `api://${GUIDS.api}/.default` }),
    scope: `api://${GUIDS.inventory}/.default`,
    user: roles => ({ aud: GUIDS.api, azp: 'the-interface', ver: '2.0', tid: GUIDS.tenant, scp: 'access_as_user', roles }),
    own: scope => {
      const [, app] = /^api:\/\/([^/]+)\/\.default$/.exec(scope) || [];
      return app && { aud: app, azp: GUIDS.client, ver: '2.0', tid: GUIDS.tenant, oid: GUIDS.service, sub: GUIDS.service };
    },
    inventory: GUIDS.inventory
  },
  'a provider that follows RFC 9068': {
    issuer: 'https://idp.example.com',
    clientId: 'component:client',
    methods: undefined, // the default is client_secret_basic
    header: { typ: 'at+jwt' },
    settings: () => ({ audience: COMPONENT, roles_claim: 'https://example.com/roles', scope: 'orders' }),
    user: roles => ({ aud: [COMPONENT], client_id: 'the-interface', 'https://example.com/roles': roles }),
    own: scope => ({ aud: scope, client_id: 'component:client', sub: 'component:client' }),
    inventory: 'orders'
  },
  // Its discovery document can have addresses that do not work in the cluster, so the operator gives them
  'Keycloak, reached at another address in the cluster': {
    issuer: 'http://localhost:8083/auth/realms/odari',
    discoveredIssuer: 'http://keycloak.canvas:8083/auth/realms/odari',
    clientId: COMPONENT,
    methods: ['private_key_jwt', 'client_secret_basic', 'client_secret_post'],
    settings: url => ({
      issuer: 'http://localhost:8083/auth/realms/odari,http://keycloak.canvas:8083/auth/realms/odari',
      discovery_url: undefined, jwks_uri: url + '/some/keys', token_endpoint: url + '/some/sign-in',
      audience: COMPONENT, roles_claim: `resource_access.${COMPONENT}.roles`
    }),
    user: roles => ({ typ: 'Bearer', aud: [COMPONENT, 'account'], azp: 'the-interface', resource_access: { [COMPONENT]: { roles } } }),
    own: () => ({ typ: 'Bearer', aud: ['inventory', 'account'], azp: COMPONENT, sub: 'a-service-account' }),
    inventory: 'inventory'
  }
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(what, check) {
  for (let i = 0; i < 150; i++) {
    const result = await check();
    if (result) return result;
    await sleep(100);
  }
  assert.fail('Timed out waiting for ' + what);
}

for (const [name, provider] of Object.entries(PROVIDERS)) describe(name, () => {
  const database = `openid_test_${process.pid}_${Object.keys(PROVIDERS).indexOf(name)}`;
  const children = [], outputs = [], requests = [], calls = [], events = [];
  let support, supportUrl, secretDir, identityDir, settings, keys, mongoClient, orders, sets, available = false;

  const sign = ({ iss = provider.issuer, sub = 'jane', exp = '5m', ...claims }, key = keys.privateKey) =>
    new jose.SignJWT({ ...claims, iss, sub }).setProtectedHeader({ alg: 'RS256', kid: 'k1', ...provider.header })
      .setIssuedAt().setExpirationTime(exp).sign(key);
  const user = (...roles) => sign(provider.user(roles));
  const ownToken = (scope, claims) => sign({ iss: provider.discoveredIssuer, ...provider.own(scope), ...claims });

  async function signIn(req, data) {
    const form = Object.fromEntries(new URLSearchParams(data));
    let { client_id: id, client_secret: secret } = form;
    const [, basic] = /^Basic (.+)$/.exec(req.headers.authorization || '') || [];
    if (basic) {
      const decode = value => new URLSearchParams('v=' + value).get('v');
      [id, secret] = Buffer.from(basic, 'base64').toString().split(':').map(decode);
    }
    const way = basic ? 'client_secret_basic' : 'client_secret_post';
    requests.push({ way, scope: form.scope });
    if (id !== provider.clientId || secret !== SECRET || !(provider.methods || ['client_secret_basic']).includes(way)) return [401, { error: 'invalid_client' }];
    if (form.grant_type !== 'client_credentials') return [400, { error: 'unsupported_grant_type' }];
    if (!provider.own(form.scope)) return [400, { error: 'invalid_scope' }];
    return [200, { token_type: 'Bearer', access_token: await ownToken(form.scope), expires_in: 300 }];
  }

  // The Canvas's info service answers which APIs this component is connected to
  const connection = (dependencyName, url, scope) => ({ serviceCharacteristic: [
    { name: 'componentName', value: COMPONENT }, { name: 'dependencyName', value: dependencyName }, { name: 'url', value: url },
    ...(scope ? [{ name: 'scope', value: scope }] : [])
  ] });

  async function answer(req, data) {
    const url = req.url.split('?')[0];
    if (url === '/idp/.well-known/openid-configuration') {
      return available ? [200, {
        issuer: provider.discoveredIssuer || provider.issuer, jwks_uri: supportUrl + '/some/keys', token_endpoint: supportUrl + '/some/sign-in',
        token_endpoint_auth_methods_supported: provider.methods
      }] : [503, {}];
    }
    if (url === '/some/keys') return [200, { keys: [{ ...await jose.exportJWK(keys.publicKey), kid: 'k1', use: 'sig' }] }]; // Entra ID gives no "alg"
    if (url === '/some/sign-in') return signIn(req, data);
    if (url === '/info/service') {
      return [200, [connection('downstreamproductcatalog', supportUrl + '/catalog'), connection('downstreamproductinventory', supportUrl + '/inventory', provider.scope)]];
    }
    const bearer = (req.headers.authorization || '').replace('Bearer ', '');
    const claims = bearer && jose.decodeJwt(bearer);
    if (url === '/listener') { events.push(JSON.parse(data)); return [201, {}]; }
    calls.push({ method: req.method, url, claims });
    if (url === '/catalog/productOffering/broadband') return [200, OFFERING];
    if (url === '/inventory/product') return claims && [].concat(claims.aud).includes(provider.inventory) ? [201, { id: 'p1' }] : [401, {}];
    return [404, {}];
  }

  async function start(dir, env) {
    const port = await new Promise(resolve => {
      const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
    });
    const child = spawn(process.execPath, ['index.js'], {
      cwd: dir, stdio: ['ignore', 'pipe', 'pipe'],
      env: Object.assign({}, process.env, {
        PORT: String(port), COMPONENT_NAME: COMPONENT, NODE_ENV: 'production', NO_PROXY: '127.0.0.1',
        MONGODB_HOST: mongoHost, MONGODB_PORT: mongoPort, MONGODB_DATABASE: database,
        AUTHORIZATION_MODE: 'enforce', IDENTITY_DIR: identityDir, COMPONENT_CLIENT_DIR: secretDir, CANVAS_INFO_HOST_PORT: supportUrl.replace('http://', ''), CANVAS_INFO_BASEPATH: '/info/'
      }, env)
    });
    children.push(child);
    const output = { text: '' };
    outputs.push(output);
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { output.text += data; });
    await until('a service to start', async () => {
      assert.equal(child.exitCode, null, output.text);
      return fetch(`http://127.0.0.1:${port}/healthz`).then(res => res.status === 200, () => false);
    });
    return `http://127.0.0.1:${port}/${COMPONENT}`;
  }

  async function call(method, url, bearer, body) {
    const res = await fetch(url, { method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...(bearer && { Authorization: 'Bearer ' + bearer }) } });
    const text = await res.text();
    return { status: res.status, text, body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : undefined };
  }
  const placeOrder = async (...roles) => call('POST', orders + '/productOrder', await user(...roles), { productOrderItem: [{ id: '1', action: 'add', productOffering: { id: 'broadband' } }] });

  before(async () => {
    keys = await jose.generateKeyPair('RS256');
    support = http.createServer((req, res) => {
      let data = '';
      req.on('data', chunk => { data += chunk; });
      req.on('end', () => answer(req, data).then(([status, body]) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      }));
    });
    await new Promise(resolve => support.listen(0, '127.0.0.1', resolve));
    supportUrl = 'http://127.0.0.1:' + support.address().port;
    secretDir = fs.mkdtempSync(path.join(os.tmpdir(), 'component-client-'));
    identityDir = fs.mkdtempSync(path.join(os.tmpdir(), 'identity-'));
    settings = { issuer: provider.issuer, discovery_url: supportUrl + '/idp/.well-known/openid-configuration', ...provider.settings(supportUrl) };
    fs.writeFileSync(path.join(secretDir, 'client_id'), provider.clientId);
    fs.writeFileSync(path.join(secretDir, 'client_secret'), SECRET + '\n');
    mongoClient = await load('mongodb').MongoClient.connect(`mongodb://${mongoHost}:${mongoPort}`, { useNewUrlParser: true, useUnifiedTopology: true, serverSelectionTimeoutMS: 5000 });

    sets = await start(permissions, { AUTHORIZATION_ADMIN_ROLE: ADMIN }) + '/rolesAndPermissionsManagement/v5/permissionSpecificationSet';
    orders = await start(ordering, { AUTHORIZATION_PERMISSIONS_URL: sets }) + '/tmf-api/productOrderingManagement/v4';
  });

  beforeEach(() => { calls.length = 0; });

  after(async () => {
    children.forEach(child => child.kill());
    for (const dir of [secretDir, identityDir]) if (dir) fs.rmSync(dir, { recursive: true });
    if (support) { support.closeAllConnections(); support.close(); }
    if (mongoClient) { await mongoClient.db(database).dropDatabase(); await mongoClient.close(); }
  });

  test('tokens are refused until the Canvas has described the provider and the provider answers', async () => {
    const status = async () => (await call('GET', orders + '/productOrder', await user('seller'))).status;
    assert.equal(await status(), 503);
    assert.equal((await call('GET', orders + '/productOrder')).status, 401, 'no token at all');
    for (const [name, value] of Object.entries(settings)) if (value) fs.writeFileSync(path.join(identityDir, name), value);
    if (settings.discovery_url) {
      await until('the provider to be tried', async () => (await status()) === 503 && outputs[1].text.includes('could not be read at ' + settings.discovery_url));
      assert.equal(await status(), 503);
    }
    available = true;
    await until('the discovery document to be read again', async () => (await status()) !== 503);
    assert.equal(await status(), 403, 'the role has no permission yet');
  });

  test('the roles in the token decide what a person may do', async () => {
    const seller = {
      '@type': 'PermissionSpecificationSet', name: 'seller', involvementRole: 'seller',
      permissionSpecification: ['ProductOrder', 'CancelProductOrder'].map(type => ({
        '@type': 'PermissionSpecification', name: type, function: type, action: 'ReadWrite',
        specificationCharacteristic: [{
          '@type': 'CharacteristicSpecification', name: 'organizationId', valueType: 'string',
          characteristicValueSpecification: [{ '@type': 'StringCharacteristicValueSpecification', valueType: 'string', value: 'a' }]
        }]
      }))
    };
    await until('the discovery document to be read again', async () => (await call('POST', sets, await user('seller'), seller)).status === 403);
    const made = await call('POST', sets, await user(ADMIN), seller);
    assert.equal(made.status, 201, made.text);
    await until('the permission to apply', async () => (await call('GET', orders + '/productOrder', await user('seller'))).status === 200);
    assert.equal((await call('GET', orders + '/productOrder', await user('stranger'))).status, 403);
    assert.equal((await call('GET', orders + '/productOrder', await user())).status, 403);
  });

  test('tokens that are not for this component are refused', async () => {
    const claims = provider.user(['seller']);
    const other = await jose.generateKeyPair('RS256');
    for (const [what, bearer] of Object.entries({
      'another audience': await sign({ ...claims, aud: 'another-api' }),
      'no audience': await sign({ ...claims, aud: undefined }),
      'another issuer': await sign({ ...claims, iss: provider.issuer + '/other' }),
      'another key': await sign(claims, other.privateKey),
      expired: await sign({ ...claims, exp: Math.floor(Date.now() / 1000) - 60 }),
      'an ID token': await sign({ ...claims, at_hash: 'x' })
    })) assert.equal((await call('GET', orders + '/productOrder', bearer)).status, 401, what);
  });

  test('an order is checked as the person, and makes a product as the component, with a token for the inventory', async () => {
    const res = await placeOrder('seller');
    assert.equal(res.status, 201, res.text);
    assert.equal(res.body.productOrderItem[0].product.id, 'p1');
    assert.deepEqual(calls.map(c => c.url), ['/catalog/productOffering/broadband', '/inventory/product']);
    assert.equal(calls[0].claims.sub, 'jane');
    assert.notEqual(calls[1].claims.sub, 'jane');
    assert.ok([].concat(calls[1].claims.aud).includes(provider.inventory));
  });

  test('a listener gets events, because the TMF672 API recognizes the component by its own token', async () => {
    const hub = await call('POST', orders + '/hub', await user('seller'), { callback: supportUrl + '/listener' });
    assert.equal(hub.status, 201, hub.text);
    await sleep(10500); // longer than CACHE_MS in rolePermissions.js, so the component looks the roles up itself
    const res = await placeOrder('seller');
    await until('the event', () => events.some(e => JSON.stringify(e).includes(res.body.id)));
  });

  test('the TMF672 API shows all sets to the component, and not to a person who signed in through its client', async () => {
    const { scope } = settings;
    const all = await call('GET', sets, await ownToken(scope));
    assert.equal(all.status, 200, all.text);
    assert.deepEqual(all.body.map(set => set.name), ['seller']);
    assert.equal((await call('POST', sets, await ownToken(scope), {})).status, 403);
    const person = await call('GET', sets, await ownToken(scope, { sub: 'jane' }));
    assert.ok(person.status === 401 || person.body.length === 0, person.text);
  });

  test('it signs in once for each scope, in a way that the provider supports, and logs no secret', () => {
    const used = new Set(requests.map(({ way }) => way));
    assert.deepEqual([...used], [provider.methods ? 'client_secret_post' : 'client_secret_basic']);
    const scopes = new Set(requests.map(({ scope }) => scope));
    assert.equal(scopes.size, provider.scope ? 2 : 1);
    assert.ok(requests.length <= scopes.size * 2, 'both APIs sign in, and neither does so for every call');
    for (const { text } of outputs) {
      assert.ok(!text.includes(SECRET) && !text.includes(encodeURIComponent(SECRET)));
      assert.ok(!/eyJ[\w-]+\.eyJ/.test(text));
    }
  });
});
