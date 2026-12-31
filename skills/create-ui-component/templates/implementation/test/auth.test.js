import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { accessInLinks } from '../server/access.js';
import { createAuth } from '../server/auth.js';
import { fixedConnection } from '../server/dependencies.js';
import { createHandler } from '../server/handler.js';
import { createIdentityProvider } from '../server/identityProvider.js';
import { modelOf } from '../server/model.js';
import { CONFIG } from './fixture.js';

const model = modelOf(CONFIG);
const COMPONENT = 'r1-servicecatalogmanagement';
const EVERYTHING = { service: ['GET', 'POST', 'PATCH', 'DELETE'] }; // the inventory's entry point does not say, so all of it is offered

// The entry point of an API that offers these operations.
const offers = (operations) => ({ _links: { self: { href: '/base/v4/' }, ...Object.fromEntries(operations.map((operation) => {
  const [method, path] = operation.split(' ');
  return [operation, { method, href: `/base/v4/${path}` }];
})) } });

test('access follows the operations in the entry point', () => {
  const access = (...operations) => accessInLinks(offers(operations)._links, model.apis.catalog.resources);
  expect(access()).toEqual({});
  expect(access('GET serviceCatalog', 'GET serviceCatalog/{id}', 'GET importJob', 'POST importJob', 'DELETE importJob/{id}', 'POST hub', 'GET hub'))
    .toEqual({ serviceCatalog: ['GET'], importJob: ['GET', 'POST', 'DELETE'] });
});

const OFFERS = {
  viewer: { catalog: ['GET serviceCatalog', 'GET serviceCatalog/{id}'] },
  editor: { catalog: ['GET serviceCatalog', 'POST serviceCatalog', 'GET importJob', 'POST importJob'],
    quality: ['GET serviceLevelObjective', 'POST serviceLevelObjective', 'GET serviceLevelSpecification'] },
  levels: { quality: ['GET serviceLevelObjective'] },
  boss: { permissions: ['POST permissionSpecificationSet'] },
};

// --- A stand-in for the identity provider and the component --------------------------------------------

const open = [];
let standIn;
let ui;
let state; // what the stand-in does and saw

const listen = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler).listen(0, '127.0.0.1', () => {
    open.push(server);
    resolve(`http://127.0.0.1:${server.address().port}`);
  });
});
const encoded = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (claims) => `${encoded({ alg: 'RS256' })}.${encoded(claims)}.signature`;

beforeAll(async () => {
  standIn = await listen(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const [, service, rest] = req.url.split('/');
    if (['catalog', 'quality', 'permissions', 'inventory'].includes(service) && rest === '') {
      // Like the component, this answers for the roles in the token
      const token = req.headers.authorization;
      state.accessReads.push([req.url, token]);
      if (!token || state.rejects?.(token)) { res.writeHead(401); return res.end('{"message":"The access token has expired"}'); }
      const roles = state.rolesOf?.(token) ?? JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).component_roles;
      res.writeHead(state.accessStatus);
      return res.end(JSON.stringify(offers(['GET permissionSpecificationSet'].filter(() => service === 'permissions')
          .concat(roles.flatMap((role) => OFFERS[role]?.[service] || [])))));
    }
    if (['catalog', 'quality', 'permissions', 'inventory'].includes(service)) {
      const token = req.headers.authorization;
      state.calls.push({ method: req.method, authorization: token, ...(body && { body }) });
      if (state.rejects?.(token)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        return res.end('{"code":"42","message":"The access token has expired"}');
      }
      if (state.forbids) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end('{"code":"41","message":"Your role does not cover this catalog"}');
      }
      return res.end('[]');
    }
    if (req.url === '/tenant/.well-known/openid-configuration') {
      return res.end(JSON.stringify({
        issuer: 'http://id.test/tenant', authorization_endpoint: 'http://id.test/tenant/authorize', token_endpoint: 'http://id.test/tenant/token',
        end_session_endpoint: 'http://id.test/tenant/logout', token_endpoint_auth_methods_supported: ['client_secret_post'], ...state.document,
      }));
    }
    const form = Object.fromEntries(new URLSearchParams(body));
    state.tokenRequests.push({ host: req.headers.host, ...(req.headers.authorization && { authorization: req.headers.authorization }), ...form });
    if (state.refuse) { res.writeHead(400); return res.end('{"error":"invalid_grant"}'); }
    return res.end(JSON.stringify({
      access_token: jwt({ n: state.tokenRequests.length, aud: state.audience, component_roles: state.roles, own: { roles: state.ownRoles } }),
      refresh_token: 'refresh', expires_in: state.expiresIn, refresh_expires_in: 1800,
      id_token: jwt({ iss: 'http://id.test/tenant', aud: 'ui', nonce: state.nonce, name: 'Ann', ...state.claims }),
      ...state.answer,
    }));
  });
  const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-'));
  ui = await listen((...args) => state.handler(...args));
  state = {};
  const connection = fixedConnection(model, {
    catalog: { component: COMPONENT, apis: { catalog: `${standIn}/catalog`, quality: `${standIn}/quality`, permissions: `${standIn}/permissions` } },
    inventory: { component: 'r1-inventory', apis: { inventory: `${standIn}/inventory` } },
  });
  open.makeHandler = (requiredRole, options = {}) => createHandler({
    staticDir, basePath: '/ui', model, connection,
    auth: createAuth({
      provider: createIdentityProvider({ issuer: 'http://id.test/tenant', internalUrl: `${standIn}/tenant`, rolesClaim: 'own.roles', ...options }), clientId: 'ui', publicUrl: 'https://ui.test/', prefix: '/ui',
      model, connection, cookieName: 'testui', requiredRole, ...options,
    }),
  });
});
beforeEach(() => {
  state = { handler: open.makeHandler(), roles: ['viewer'], audience: [COMPONENT, 'r1-inventory'], accessStatus: 200, expiresIn: 300, claims: {}, calls: [], accessReads: [], tokenRequests: [] };
});
afterAll(() => open.forEach((server) => { server.closeAllConnections(); server.close(); }));

const get = (url, cookie, options = {}) => fetch(`${ui}/ui${url}`, { redirect: 'manual', ...options, headers: { ...(cookie && { cookie }), ...options.headers } });
const cookieOf = (response, name) => response.headers.getSetCookie().find((value) => value.startsWith(`${name}=`));

async function start(page = '') {
  const response = await get(`/auth/login?return=${encodeURIComponent(page)}`);
  const query = new URL(response.headers.get('location')).searchParams;
  state.nonce = query.get('nonce');
  return { query, cookie: cookieOf(response, 'testui_login').split(';')[0] };
}
async function signIn(page) {
  const { query, cookie } = await start(page);
  const response = await get(`/auth/callback?code=c&state=${query.get('state')}`, cookie);
  return { response, session: cookieOf(response, 'testui_session')?.split(';')[0] };
}

// Browsers share cookies between the ports of a host, and send the one with the longest path first.
test('a cookie left by an interface at the root of the same host does not hide the sign-in', async () => {
  const { query, cookie } = await start();
  const old = 'testui_login=old; testui_session=old';
  const response = await get(`/auth/callback?code=c&state=${query.get('state')}`, `${cookie}; ${old}`);
  const session = cookieOf(response, 'testui_session')?.split(';')[0];
  const config = await (await get('/config.json', `${session}; ${old}`)).json();
  expect(config.user).toMatchObject({ name: 'Ann' });
});

test('signs in with PKCE and keeps the tokens on the server', async () => {
  const { query } = await start();
  expect(Object.fromEntries(query)).toMatchObject({ redirect_uri: 'https://ui.test/ui/auth/callback', code_challenge_method: 'S256', client_id: 'ui' });

  const { response, session } = await signIn('#/serviceCatalog');
  expect(response.headers.get('location')).toBe('https://ui.test/ui/#/serviceCatalog');
  expect(cookieOf(response, 'testui_session')).toMatch(/; Path=\/ui\/; HttpOnly; SameSite=Lax; Secure$/);
  expect(state.tokenRequests[0]).toMatchObject({ host: 'id.test', code: 'c', code_verifier: expect.any(String) });

  const config = await (await get('/config.json', session)).json();
  expect(config).toEqual({ components: [{ key: 'catalog', name: COMPONENT }, { key: 'inventory', name: 'r1-inventory' }], signIn: 'https://ui.test/ui/auth/login', user: { name: 'Ann', problems: {}, noPermission: [], access: { ...EVERYTHING, serviceCatalog: ['GET'], permissionSpecificationSet: ['GET'] } } });
  await get('/api/catalog/serviceCatalog', session, { headers: { Authorization: 'Bearer other' } });
  expect(state.calls).toEqual([{ method: 'GET', authorization: expect.stringMatching(/^Bearer eyJ.*\.signature$/) }]);
});

test('turns away people without the role to use the interface', async () => {
  state.handler = open.makeHandler('testUIUser');
  const configOf = async (cookie) => (await get('/config.json', cookie)).json();
  const { session } = await signIn();
  expect((await configOf(session)).user).toEqual({ name: 'Ann', access: {}, missingRole: 'testUIUser' });
  expect((await get('/api/catalog/serviceCatalog', session)).status).toBe(403);
  expect((await get('/api/catalog/api-docs', session)).status).toBe(403);
  expect([state.calls, state.accessReads]).toEqual([[], []]);

  state.ownRoles = ['testUIUser'];
  const { session: allowed } = await signIn();
  expect((await configOf(allowed)).user).toMatchObject({ access: { serviceCatalog: ['GET'] } });
  expect((await get('/api/catalog/serviceCatalog', allowed)).status).toBe(200);
});

test('only returns to a page of the interface', async () => {
  expect((await signIn('//evil.test')).response.headers.get('location')).toBe('https://ui.test/ui/');
});

test('refuses a callback that this browser did not start, or for another sign-in', async () => {
  const failed = (response) => {
    expect(response.headers.get('location')).toBe('https://ui.test/ui/?signin=failed');
    expect(cookieOf(response, 'testui_session')).toBeUndefined();
  };
  const { query, cookie } = await start();
  failed(await get(`/auth/callback?code=c&state=${query.get('state')}`));
  failed(await get('/auth/callback?code=c&state=other', cookie));
  failed(await get(`/auth/callback?code=c&state=${query.get('state')}`, cookie)); // used up
  for (const claims of [{ nonce: 'other' }, { aud: 'other' }, { iss: 'http://other' }]) {
    state.claims = claims;
    failed((await signIn()).response);
  }
});

test('refuses what the role does not allow, before the component is called', async () => {
  const { session } = await signIn();
  const status = async (url, options) => (await get(url, session, options)).status;
  expect((await get('/api/catalog/serviceCatalog')).status).toBe(401);
  expect(await status('/api/quality/serviceLevelObjective')).toBe(403);
  expect(await status('/api/catalog/serviceCatalog/1', { method: 'DELETE' })).toBe(403);
  const body = { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } };
  expect(await status('/api/permissions/permissionSpecificationSet', body)).toBe(403);
  expect(state.calls).toEqual([]);

  state.roles = ['boss'];
  const boss = (await signIn()).session;
  expect((await get('/api/permissions/permissionSpecificationSet', boss, body)).status).toBe(200);
});

test('refuses everything while the component does not say what is allowed', async () => {
  state.accessStatus = 500;
  const { session } = await signIn();
  expect((await get('/api/catalog/serviceCatalog', session)).status).toBe(503);
  // The other component still works
  expect((await (await get('/config.json', session)).json()).user).toMatchObject({ access: EVERYTHING, problems: { catalog: expect.stringContaining('Service Catalog') } });
  expect((await get('/api/inventory/service', session)).status).toBe(200);
  state.accessStatus = 200;
  expect((await get('/api/catalog/serviceCatalog', session)).status).toBe(200);
});

test.each([
  ['answers 403', () => { state.accessStatus = 403; }, 403, 'your roles there allow nothing'],
  ['is not in the token, and answers 401', () => { Object.assign(state, { audience: [], rejects: () => true }); }, 401, 'you have no role there'],
])('a component that %s gives no permission, which is not an error', async (_, refuse, status, why) => {
  refuse();
  const { session } = await signIn();
  await setLetExpire(session, true); // a new token would not help, so none is asked for
  expect(await (await get('/config.json', session)).json()).toMatchObject({ user: { access: EVERYTHING, problems: {}, noPermission: ['catalog'] } });
  expect(state.tokenRequests).toHaveLength(1);
  expect((await get('/api/catalog/serviceCatalog', session)).status).toBe(403);
  const { entries } = await readLog(session);
  expect(entries.filter(({ rejected }) => rejected)).toEqual([]);
  expect(entries.find(({ noPermission }) => noPermission)).toMatchObject({ status, text: expect.stringContaining(`You don’t have permission to use Service Catalog: ${why}`) });
});

test('a token that expired is replaced, also when it is not meant for the component', async () => {
  Object.assign(state, { audience: [], expiresIn: 0 });
  const { session } = await signIn();
  await setLetExpire(session, true);
  Object.assign(state, { rejects: isToken(1), expiresIn: 300 });
  expect((await get('/api/catalog/serviceCatalog', session)).status).toBe(200);
  expect(state.tokenRequests.at(-1).grant_type).toBe('refresh_token');
});

test('asks the component what each person may do, with their token', async () => {
  const { session } = await signIn();
  const catalog = () => get('/api/catalog/serviceCatalog', session);
  await Promise.all([catalog(), catalog()]);
  expect(state.accessReads).toEqual([['/catalog/', state.calls[0].authorization]]); // once, and only from the API that is called

  state.roles = ['editor'];
  const editor = (await signIn()).session;
  const accessOf = async (cookie) => (await (await get('/config.json', cookie)).json()).user.access;
  expect(await accessOf(editor)).toEqual({
    ...EVERYTHING, serviceCatalog: ['GET', 'POST'], importJob: ['GET', 'POST'], serviceLevelObjective: ['GET', 'POST'], serviceLevelSpecification: ['GET'], permissionSpecificationSet: ['GET'],
  });
  expect(await accessOf(session)).toEqual({ ...EVERYTHING, serviceCatalog: ['GET'], permissionSpecificationSet: ['GET'] });
});

test('asks to sign in again when the session ends while the component is asked', async () => {
  state.expiresIn = 0;
  const { session } = await signIn();
  await setLetExpire(session, true);
  Object.assign(state, { rejects: () => true, refuse: true });
  const response = await get('/config.json', session);
  expect(response.status).toBe(200);
  expect((await response.json()).user).toBeUndefined();
  expect((await get('/api/catalog/serviceCatalog', session)).status).toBe(401);
});

test('refreshes a token once, and ends the session when the identity provider refuses', async () => {
  state.expiresIn = 10; // always due
  const { session } = await signIn();
  await Promise.all([get('/api/catalog/serviceCatalog', session), get('/api/catalog/serviceCatalog', session)]);
  expect(state.tokenRequests.at(-1)).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'refresh' });
  state.refuse = true;
  expect((await get('/api/catalog/serviceCatalog', session)).status).toBe(401);
  expect((await (await get('/config.json', session)).json()).user).toBeUndefined();
});

test('sign-out ends the session here and gives the address that ends it at the identity provider', async () => {
  const { session } = await signIn();
  expect((await get('/auth/logout', session)).status).not.toBe(200); // a link cannot sign anyone out
  const { url } = await (await get('/auth/logout', session, { method: 'POST' })).json();
  expect(url).toMatch(/^http:\/\/id\.test\/tenant\/logout\?.*post_logout_redirect_uri=https%3A%2F%2Fui\.test%2Fui%2F/);
  expect((await get('/api/catalog/serviceCatalog', session)).status).toBe(401);
});

// --- Other providers -------------------------------------------------------------------------

test('works with a provider that follows only the standards', async () => {
  // Its access tokens are opaque, the roles are in the ID token, and it says nothing about refresh tokens or signing out
  state.handler = open.makeHandler('testUIUser', { rolesClaim: 'roles', clientSecret: 's:1', scope: 'openid profile offline_access', prompt: 'consent' });
  Object.assign(state, {
    document: { end_session_endpoint: undefined, token_endpoint_auth_methods_supported: undefined, authorization_endpoint: 'http://id.test/tenant/authorize?p=policy' },
    claims: { roles: ['testUIUser'] }, rolesOf: () => ['viewer'],
    answer: { access_token: 'opaque-1', refresh_expires_in: undefined, expires_in: 10 },
  });
  const { query } = await start();
  expect(['p', 'scope', 'prompt'].map((name) => query.get(name))).toEqual(['policy', 'openid profile offline_access', 'consent']);
  const { session } = await signIn();
  expect(state.tokenRequests[0].authorization).toBe(`Basic ${Buffer.from('ui:s%3A1').toString('base64')}`);
  expect(state.tokenRequests[0]).not.toHaveProperty('client_secret');

  // It is due for renewal. The answer has no new refresh token and no ID token
  state.answer = { access_token: 'opaque-2', refresh_token: undefined, id_token: undefined, refresh_expires_in: undefined, expires_in: 10 };
  expect((await get('/api/catalog/serviceCatalog', session)).status).toBe(200);
  expect(state.calls.at(-1).authorization).toBe('Bearer opaque-2');
  expect((await get('/api/catalog/serviceCatalog', session)).status).toBe(200);
  expect(state.tokenRequests.slice(-2).map(({ refresh_token: token }) => token)).toEqual(['refresh', 'refresh']);
  expect((await (await get('/auth/logout', session, { method: 'POST' })).json()).url).toBe('https://ui.test/ui/');
});

test('without a refresh token, a session lasts as long as its token', async () => {
  state.answer = { refresh_token: undefined, refresh_expires_in: undefined, expires_in: 10 };
  const { session } = await signIn();
  expect((await get('/api/catalog/serviceCatalog', session)).status).toBe(200);
  expect(state.tokenRequests).toHaveLength(1);
  state.answer.expires_in = 0;
  const { session: over } = await signIn();
  expect((await get('/api/catalog/serviceCatalog', over)).status).toBe(401);
});

test('nobody gets in while it is not known which claim holds the roles', async () => {
  state.handler = open.makeHandler('testUIUser', { rolesClaim: undefined, settingsDir: '/nowhere' });
  state.ownRoles = ['testUIUser'];
  const { session } = await signIn();
  expect((await (await get('/config.json', session)).json()).user).toMatchObject({ missingRole: 'testUIUser' });
  expect((await get('/api/catalog/serviceCatalog', session)).status).toBe(403);
});

test('says so when the provider cannot be reached', async () => {
  state.handler = open.makeHandler(undefined, { internalUrl: 'http://127.0.0.1:1' });
  expect((await get('/auth/login')).headers.get('location')).toBe('https://ui.test/ui/?signin=failed');
});

// --- The log ---------------------------------------------------------------------------------

const readLog = async (session, after = 0) => (await get(`/auth/log?after=${after}`, session)).json();
const setLetExpire = (session, value) => get(`/auth/log?letExpire=${value}`, session, { method: 'POST' });
const isToken = (number) => (authorization) => JSON.parse(Buffer.from(authorization.split('.')[1], 'base64url')).n === number;
const brief = ({ entries }) => entries.map(({ to, status, result, rejected }) => [to, status ?? result, ...(rejected ? ['rejected'] : [])]);

test('logs sign-in and calls, without any secret', async () => {
  const { session } = await signIn();
  await get('/api/catalog/serviceCatalog', session);
  const log = await readLog(session);
  expect(brief(log)).toEqual([['identityProvider', 'Redirect'], ['identityProvider', 200], ['catalog', 200], ['catalog', 200]]);
  expect(log.entries.slice(0, 3).map(({ url }) => url)).toEqual([
    'http://id.test/tenant/authorize', `${standIn}/tenant/token`, `${standIn}/catalog/`,
  ]);
  expect(log.entries[1].text).toMatch(/exchanged the sign-in code for a token. Token 1 is valid for (5 min|4 min 59 s|4 min 60 s)/);
  expect(log.entries[3]).toMatchObject({ method: 'GET', url: `${standIn}/catalog/serviceCatalog`, text: expect.stringMatching(/^Sent with token 1, valid/) });
  expect(log.token).toMatchObject({ number: 1, decoded: { header: { alg: 'RS256' }, claims: { n: 1 } } });
  expect(JSON.stringify(log)).not.toMatch(/eyJ|signature|"refresh"|code_verifier|code=/);
  expect((await readLog(session, log.entries.at(-1).id)).entries).toEqual([]);
});

test('a log is only shown to the session it belongs to, and reading it renews nothing', async () => {
  state.expiresIn = 10;
  const { session } = await signIn();
  expect(await readLog()).toEqual({ entries: [] });
  expect(await readLog('testui_session=other')).toEqual({ entries: [] });
  await readLog(session);
  expect(state.tokenRequests).toHaveLength(1);
});

test('can let the component reject an expired token, and then renews it once and repeats the calls', async () => {
  state.expiresIn = 0;
  state.roles = ['editor'];
  const { session } = await signIn();
  expect((await (await setLetExpire(session, true)).json()).letExpire).toBe(true);
  state.expiresIn = 300;
  state.rejects = isToken(1);
  const body = '{"name":"A"}';
  const responses = await Promise.all([
    get('/api/catalog/serviceCatalog', session),
    get('/api/catalog/serviceCatalog', session, { method: 'POST', body, headers: { 'Content-Type': 'application/json' } }),
  ]);
  expect(responses.map(({ status }) => status)).toEqual([200, 200]);
  expect(state.tokenRequests).toHaveLength(2);
  expect(state.calls.filter((call) => call.body === body)).toHaveLength(1); // the entry point rejected the token first

  const calls = (await readLog(session)).entries.slice(2);
  const at = (text) => calls.findIndex((entry) => entry.text.includes(text));
  expect(at('the entry point of the catalog API: The access token has expired. Sent with token 1, which expired')).toBe(0);
  expect(at('replace token 1, which expired')).toBeGreaterThan(0);
  expect(at('Sent with token 2')).toBeGreaterThan(at('replace token 1'));
});

test('goes back to early renewal when the component accepts an expired token', async () => {
  state.expiresIn = -20;
  const { session } = await signIn();
  await setLetExpire(session, true);
  await get('/api/catalog/serviceCatalog', session);
  const log = await readLog(session);
  expect(log.letExpire).toBe(false);
  expect(log.entries.filter(({ text }) => text.includes('not checking tokens'))).toHaveLength(1);
});

test('lets another API of the component reject an expired token too', async () => {
  state.roles = ['levels'];
  state.expiresIn = 0;
  const { session } = await signIn();
  await setLetExpire(session, true);
  state.expiresIn = 300;
  state.rejects = isToken(1);
  expect((await get('/api/quality/serviceLevelObjective', session)).status).toBe(200);
  expect(state.accessReads.map(([url]) => url)).toEqual(['/quality/', '/quality/']); // rejected, then repeated with the new token
  expect(state.tokenRequests.at(-1).grant_type).toBe('refresh_token');
});

test('logs calls that the component or the interface refuses', async () => {
  state.forbids = true;
  const { session } = await signIn();
  expect((await get('/api/catalog/serviceCatalog', session)).status).toBe(403);
  await get('/api/catalog/serviceCatalog/1', session, { method: 'DELETE' });
  const [component, own] = (await readLog(session)).entries.slice(-2);
  expect(component).toMatchObject({ status: 403, noPermission: true, text: expect.stringContaining('You don’t have permission to do this in Service Catalog: Your role does not cover this catalog.') });
  expect(own).toMatchObject({ result: 'Not sent', noPermission: true });
  expect([component.rejected, own.rejected]).toEqual([undefined, undefined]); // the log does not show them as errors
});

test('keeps the log of an ended session, for the same person only', async () => {
  state.expiresIn = 10;
  const { session } = await signIn();
  state.refuse = true;
  expect((await get('/api/catalog/serviceCatalog', session)).status).toBe(401);
  const log = await readLog(session);
  expect(log.token).toBeUndefined();
  expect(log.entries.at(-1)).toMatchObject({ status: 400, rejected: true, text: expect.stringContaining('refused to replace token 1') });

  state.refuse = false;
  const again = async (sub, cookies) => {
    state.claims = { sub };
    const { query, cookie } = await start();
    const response = await get(`/auth/callback?code=c&state=${query.get('state')}`, `${cookie}; ${cookies}`);
    return cookieOf(response, 'testui_session').split(';')[0];
  };
  const same = await again(undefined, session);
  expect((await readLog(same)).entries.length).toBe(log.entries.length + 2);
  expect((await readLog(await again('someone-else', same))).entries).toHaveLength(2);
});
