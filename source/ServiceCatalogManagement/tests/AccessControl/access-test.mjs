#!/usr/bin/env node
// Loads, checks and removes the access test data. See README.md.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { administer, call, clientRole, must, only } from '../keycloak.mjs';

const data = JSON.parse(readFileSync(new URL('access-test-data.json', import.meta.url), 'utf8'));
const CATALOG_TYPES = ['ServiceCatalog', 'ServiceCategory', 'ServiceCandidate', 'ServiceSpecification'];
const LEVEL_TYPES = ['ServiceLevelSpecification', 'ServiceLevelObjective'];
const TYPES = [...CATALOG_TYPES, ...LEVEL_TYPES];
const PERMISSIONS_CACHE_MS = 15000; // the APIs keep permissions for 10 seconds

function setting(name, fallback) {
  const value = process.env[name] || fallback;
  if (value) return value.replace(/\/$/, '');
  console.error(`Set ${name}. README.md lists the settings.`);
  process.exit(2);
}

const commands = { load, check, cleanup };
const command = commands[process.argv[2]];
if (!command) {
  console.error('Usage: node access-test.mjs load|check|cleanup');
  process.exit(2);
}

const COMPONENT = setting('COMPONENT_NAME', 'r1-servicecatalogmanagement');
const BASE = setting('BASE_URL', 'https://localhost');
const CATALOG_URL = setting('CATALOG_URL', `${BASE}/${COMPONENT}/tmf-api/serviceCatalogManagement/v4`);
const QUALITY_URL = setting('QUALITY_URL', `${BASE}/${COMPONENT}/tmf-api/serviceQualityManagement/v4`);
const ROLES_URL = setting('ROLES_URL', `${BASE}/${COMPONENT}/rolesAndPermissionsManagement/v5`);
const KEYCLOAK_URL = setting('KEYCLOAK_URL');
const REALM = setting('KEYCLOAK_REALM', 'odari');
const PASSWORD = setting('TEST_USER_PASSWORD');
const CLIENT_ID = setting('AUTHORIZATION_CLIENT_ID', COMPONENT);
const ADMINISTRATOR_ROLE = setting('ADMINISTRATOR_ROLE', 'permissionsAdministrator');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const collection = type => `${LEVEL_TYPES.includes(type) ? QUALITY_URL : CATALOG_URL}/${type[0].toLowerCase()}${type.slice(1)}`;
const SETS = `${ROLES_URL}/permissionSpecificationSet`;

// --- Keycloak -----------------------------------------------------------------------------

const keycloak = () => administer({ url: KEYCLOAK_URL, realm: REALM, username: setting('KEYCLOAK_ADMIN', 'admin'), password: setting('KEYCLOAK_ADMIN_PASSWORD') });

async function signIn(username, field = 'access_token') {
  const answer = await must(200, 'POST', `${KEYCLOAK_URL}/realms/${REALM}/protocol/openid-connect/token`, { form: {
    grant_type: 'password', client_id: data.client, username, password: PASSWORD, scope: 'openid'
  } });
  return answer[field];
}

async function addUser(kc, client, username, roles) {
  await kc('POST', '/users', {
    username, enabled: true, emailVerified: true, email: `${username}@example.com`, firstName: 'Access', lastName: 'Test'
  }, [201, 409]);
  const user = await only(kc, `/users?exact=true&username=${username}`, `user ${username}`);
  await kc('PUT', `/users/${user.id}/reset-password`, { type: 'password', value: PASSWORD, temporary: false });
  const mappings = [];
  for (const role of roles) mappings.push(await clientRole(kc, client, role === '$administratorRole' ? ADMINISTRATOR_ROLE : role));
  if (mappings.length > 0) await kc('POST', `/users/${user.id}/role-mappings/clients/${client.id}`, mappings);
}

// --- Commands -----------------------------------------------------------------------------

const named = (list, prefix) => list.filter(item => (item.name || '').startsWith(prefix));

async function load() {
  const kc = await keycloak();
  const client = await only(kc, `/clients?clientId=${encodeURIComponent(CLIENT_ID)}`, `client ${CLIENT_ID}`);
  await kc('POST', '/clients', {
    clientId: data.client, name: 'Access test sign-in', publicClient: true, directAccessGrantsEnabled: true, standardFlowEnabled: false
  }, [201, 409]);
  await addUser(kc, client, data.administrator, ['$administratorRole']);

  const administrator = await signIn(data.administrator);
  if (named(await must(200, 'GET', SETS, { token: administrator }), data.rolePrefix).length > 0) {
    throw new Error('The test data is already there. Run cleanup first.');
  }
  for (const set of data.permissionSets) await must(201, 'POST', SETS, { token: administrator, body: set });
  console.log(`Created ${data.permissionSets.length} permission sets`);

  for (const user of data.users) await addUser(kc, client, user.username, user.roles);
  console.log(`Created ${data.users.length} users`);

  const token = await signIn(`${data.rolePrefix}catalog-admin`);
  await permitted(token);
  const created = {};
  // {"$ref": name} becomes a reference to the resource that was created with that name
  const resolve = value => {
    if (Array.isArray(value)) return value.map(resolve);
    if (!value || typeof value !== 'object') return value;
    const { $ref, ...rest } = value;
    const result = Object.fromEntries(Object.entries(rest).map(([key, item]) => [key, resolve(item)]));
    if (!$ref) return result;
    // TMF657 has no name in a reference to an objective
    const name = created[$ref].conformanceTarget ? {} : { name: $ref };
    return { id: created[$ref].id, ...name, ...result };
  };
  for (const { type, body } of data.catalog) {
    created[body.name] = await must(201, 'POST', collection(type), { token, body: resolve(body) });
  }
  console.log(`Created ${data.catalog.length} catalog resources`);
}

/** Waits until both APIs have read the new permission sets. */
async function permitted(token) {
  const end = Date.now() + PERMISSIONS_CACHE_MS;
  for (const type of ['ServiceCatalog', 'ServiceLevelObjective']) {
    while ((await call('GET', collection(type), { token })).status === 403 && Date.now() < end) await sleep(1000);
  }
}

async function check() {
  let passed = 0;
  const failures = [];
  const same = (what, actual, expected) => {
    if (isDeepStrictEqual(actual, expected)) { passed++; return; }
    failures.push(what);
    console.log(`FAILED ${what}\n  expected ${JSON.stringify(expected)}\n  got      ${JSON.stringify(actual)}`);
  };
  const answers = async (what, expected, method, url, options) => {
    const result = await call(method, url, options);
    same(what, result.status, expected);
    return result.body;
  };

  const tokens = {};
  for (const user of data.users) tokens[user.username] = await signIn(user.username);
  const as = name => tokens[data.rolePrefix + name];
  await permitted(as('catalog-admin'));

  const byName = {};
  for (const type of TYPES) {
    for (const item of named(await must(200, 'GET', collection(type), { token: as('catalog-admin') }), data.namePrefix)) {
      byName[item.name.slice(data.namePrefix.length)] = { ...item, url: `${collection(type)}/${item.id}` };
    }
  }
  const item = name => {
    if (!byName[name]) throw new Error(`There is no "${data.namePrefix}${name}". Run load first.`);
    return byName[name];
  };

  console.log('Requests without a valid access token');
  const idToken = await signIn(`${data.rolePrefix}catalog-admin`, 'id_token');
  for (const [api, url] of [['catalog', collection('ServiceCatalog')], ['quality', collection('ServiceLevelObjective')], ['roles', SETS]]) {
    await answers(`${api} API without a token`, 401, 'GET', url);
    await answers(`${api} API with an altered token`, 401, 'GET', url, { token: as('catalog-admin').replace(/\.[^.]+$/, '.AAAA') });
    await answers(`${api} API with an ID token`, 401, 'GET', url, { token: idToken });
  }
  await answers('creating a permission set without a token', 401, 'POST', SETS, { body: data.permissionSets[0] });

  console.log('What each user sees in the catalogs');
  const seenBy = async (token, type) => {
    const list = await call('GET', collection(type), { token });
    return list.status === 200 ? named(list.body, data.namePrefix).map(entry => entry.name).sort() : list.status;
  };
  for (const user of data.users) {
    for (const type of TYPES) {
      same(`${user.username} lists ${type}`, await seenBy(tokens[user.username], type), user.sees[type]);
    }
    // Asking for one resource must give the same answer as the list
    for (const { type, body } of data.catalog.filter(entry => ['ServiceSpecification', 'ServiceLevelObjective'].includes(entry.type))) {
      const sees = user.sees[type];
      const expected = typeof sees === 'number' ? sees : sees.includes(body.name) ? 200 : 404;
      await answers(`${user.username} gets ${body.name}`, expected, 'GET',
        item(body.name.slice(data.namePrefix.length)).url, { token: tokens[user.username] });
    }
  }
  const related = async name => ((await call('GET', item('Vodafone Specification').url, { token: as(name) })).body
    .serviceSpecRelationship || []).map(relation => relation.name);
  same('vodafone-viewer is not told about the related partner specification', await related('vodafone-viewer'), []);
  same('both-viewer sees the related partner specification', await related('both-viewer'), [`${data.namePrefix}Partner Specification`]);

  console.log('Which operations the entry point shows each user');
  for (const user of data.users) {
    for (const [api, url, types] of [['catalog', CATALOG_URL, CATALOG_TYPES], ['quality', QUALITY_URL, LEVEL_TYPES]]) {
      const entry = await call('GET', `${url}/`, { token: tokens[user.username] });
      const shown = entry.status === 200 ? types.filter(type => entry.body._links[`list${type}`]) : entry.status;
      // A user with no role gets a 401 everywhere. Otherwise a list is shown if it answers.
      const listed = types.filter(type => typeof user.sees[type] !== 'number');
      same(`${user.username} is shown the lists of the ${api} API that it can read`, shown, user.roles.length > 0 ? listed : 401);
    }
  }
  const offers = async (name, url = CATALOG_URL) => Object.entries((await call('GET', `${url}/`, { token: as(name) })).body._links).filter(([key]) => key !== 'self');
  same('partner-viewer is shown only GET operations', (await offers('partner-viewer')).filter(([, link]) => link.method !== 'GET'), []);
  same('partner-editor is shown changes', (await offers('partner-editor')).some(([key]) => key === 'createServiceCatalog'), true);
  same('partner-viewer is shown only GET operations on service levels',
    (await offers('partner-viewer', QUALITY_URL)).filter(([, link]) => link.method !== 'GET'), []);
  same('partner-editor is shown changes to service levels',
    (await offers('partner-editor', QUALITY_URL)).some(([key]) => key === 'createServiceLevelObjective'), true);

  console.log('What each user may change in the catalogs');
  // Writes a value that is already there. An objective has no description
  const change = async (name, target, expected) => answers(`${name} changes ${target}`, expected, 'PATCH', item(target).url,
    { token: as(name), body: item(target).description ? { description: item(target).description } : { name: item(target).name } });
  await change('vodafone-editor', 'Vodafone Specification', 200);
  await change('vodafone-editor', 'Vodafone Catalog', 200);
  await change('vodafone-editor', 'Partner Specification', 404);
  await change('vodafone-editor', 'Shared Specification', 403);
  await change('vodafone-editor', 'Orphan Specification', 404);
  await change('partner-editor', 'Partner Draft Specification', 200);
  await change('partner-editor', 'Vodafone Catalog', 404);
  await change('mixed', 'Vodafone Category', 200);
  await change('mixed', 'Partner Category', 403);
  await change('catalog-admin', 'Shared Specification', 200);
  await change('catalog-admin', 'Unowned Catalog', 200);
  for (const name of ['vodafone-viewer', 'both-viewer', 'specification-viewer', 'no-limit', 'roles-admin']) {
    await change(name, 'Vodafone Specification', 403);
  }
  await change('no-role', 'Vodafone Specification', 401);
  await answers('vodafone-viewer deletes a catalog', 403, 'DELETE', item('Vodafone Catalog').url, { token: as('vodafone-viewer') });
  await answers('vodafone-editor deletes the partner catalog', 404, 'DELETE', item('Partner Catalog').url, { token: as('vodafone-editor') });

  const partner = data.catalog.find(entry => entry.body.name === `${data.namePrefix}Partner Catalog`).body.relatedParty;
  const temporary = { name: `${data.namePrefix}Temporary`, description: 'Made and deleted by the check' };
  await answers('vodafone-editor creates a catalog for the partner', 403, 'POST', collection('ServiceCatalog'),
    { token: as('vodafone-editor'), body: { ...temporary, relatedParty: partner } });
  await answers('vodafone-editor creates a catalog without an owner', 403, 'POST', collection('ServiceCatalog'),
    { token: as('vodafone-editor'), body: temporary });
  await answers('vodafone-editor offers a partner specification', 400, 'POST', collection('ServiceCandidate'),
    { token: as('vodafone-editor'), body: { ...temporary, serviceSpecification: { id: item('Partner Specification').id } } });
  const made = await answers('vodafone-editor creates a specification', 201, 'POST', collection('ServiceSpecification'),
    { token: as('vodafone-editor'), body: temporary });
  if (made?.id) {
    const url = `${collection('ServiceSpecification')}/${made.id}`;
    await answers('partner-viewer gets the new Vodafone specification', 404, 'GET', url, { token: as('partner-viewer') });
    await answers('vodafone-viewer gets the new Vodafone specification', 200, 'GET', url, { token: as('vodafone-viewer') });
    await answers('vodafone-editor deletes it', 204, 'DELETE', url, { token: as('vodafone-editor') });
  }

  console.log('What each user may change in the service levels');
  await change('vodafone-editor', 'Vodafone Service Level', 200);
  await change('vodafone-editor', 'Vodafone Objective', 200);
  await change('vodafone-editor', 'Partner Objective', 404);
  await change('vodafone-editor', 'Shared Service Level', 403);
  await change('vodafone-editor', 'Shared Objective', 403);
  await change('vodafone-editor', 'Orphan Objective', 404);
  await change('partner-editor', 'Partner Service Level', 200);
  await change('partner-editor', 'Vodafone Service Level', 404);
  await change('mixed', 'Vodafone Objective', 200);
  await change('mixed', 'Partner Objective', 403);
  await change('catalog-admin', 'Orphan Service Level', 200);
  for (const name of ['vodafone-viewer', 'both-viewer', 'specification-viewer', 'no-limit', 'roles-admin']) {
    await change(name, 'Vodafone Objective', 403);
  }
  await change('no-role', 'Vodafone Objective', 401);
  await answers('vodafone-viewer deletes an objective', 403, 'DELETE', item('Vodafone Objective').url, { token: as('vodafone-viewer') });
  await answers('vodafone-editor deletes the partner objective', 404, 'DELETE', item('Partner Objective').url, { token: as('vodafone-editor') });
  await answers('vodafone-editor uses the partner objective', 400, 'POST', collection('ServiceLevelSpecification'),
    { token: as('vodafone-editor'), body: { ...temporary, relatedServiceLevelObjective: [{ id: item('Partner Objective').id }] } });
  await answers('vodafone-editor adds the partner service level to a specification', 400, 'PATCH', item('Vodafone Specification').url,
    { token: as('vodafone-editor'), body: { serviceLevelSpecification: [{ id: item('Partner Service Level').id }] } });
  const level = await answers('vodafone-editor creates a service level', 201, 'POST', collection('ServiceLevelSpecification'),
    { token: as('vodafone-editor'), body: { ...temporary, relatedServiceLevelObjective: [{ id: item('Vodafone Objective').id }] } });
  if (level?.id) {
    const url = `${collection('ServiceLevelSpecification')}/${level.id}`;
    await answers('partner-viewer gets the new Vodafone service level', 404, 'GET', url, { token: as('partner-viewer') });
    await answers('vodafone-viewer gets the new Vodafone service level', 200, 'GET', url, { token: as('vodafone-viewer') });
    await answers('vodafone-editor deletes the service level', 204, 'DELETE', url, { token: as('vodafone-editor') });
  }

  console.log('Who may read and change the roles');
  const sets = named(await must(200, 'GET', SETS, { token: as('roles-admin') }), data.rolePrefix);
  const setOf = name => sets.find(set => set.name === data.rolePrefix + name);
  const own = setOf('vodafone-viewer');
  const wider = setOf('catalog-admin').permissionSpecification;
  for (const user of data.users) {
    const name = user.username.slice(data.rolePrefix.length);
    const refused = user.roles.length > 0 ? 403 : 401;
    const readsAll = ['roles-viewer', 'roles-editor', 'roles-admin'].includes(name);
    const readable = sets.filter(set => readsAll || user.roles.includes(set.name));
    const list = await answers(`${name} lists the roles`, refused === 401 ? 401 : 200, 'GET', SETS, { token: as(name) });
    if (refused !== 401) {
      same(`${name} is shown the right roles`, named(list || [], data.rolePrefix).map(set => set.name).sort(), readable.map(set => set.name).sort());
    }
    await answers(`${name} gets one role`, refused === 401 ? 401 : readable.includes(own) ? 200 : 404, 'GET', `${SETS}/${own.id}`, { token: as(name) });
    if (name === 'roles-admin') continue;
    await answers(`${name} widens a role`, refused, 'PATCH', `${SETS}/${own.id}`,
      { token: as(name), body: { '@type': own['@type'], permissionSpecification: wider } });
    await answers(`${name} creates a role`, refused, 'POST', SETS, { token: as(name), body: { ...data.permissionSets[0], name: `${data.rolePrefix}temporary` } });
    await answers(`${name} deletes a role`, refused, 'DELETE', `${SETS}/${own.id}`, { token: as(name) });
  }

  const extra = await answers('roles-admin creates a role', 201, 'POST', SETS,
    { token: as('roles-admin'), body: { ...data.permissionSets[0], name: `${data.rolePrefix}temporary`, involvementRole: `${data.rolePrefix}temporary` } });
  if (extra?.id) await answers('roles-admin deletes it', 204, 'DELETE', `${SETS}/${extra.id}`, { token: as('roles-admin') });

  console.log('A changed role applies to tokens that were already issued (takes about 20 seconds)');
  const viewer = setOf('specification-viewer');
  const setPermissions = permissionSpecification => call('PATCH', `${SETS}/${viewer.id}`,
    { token: as('roles-admin'), body: { '@type': viewer['@type'], permissionSpecification } });
  const partnerPermission = setOf('partner-viewer').permissionSpecification.filter(p => p.function === 'ServiceSpecification');
  const expected = name => data.users.find(user => user.username === data.rolePrefix + name).sees.ServiceSpecification;
  const becomes = async names => {
    const end = Date.now() + PERMISSIONS_CACHE_MS;
    let seen;
    do {
      await sleep(1000);
      seen = await seenBy(as('specification-viewer'), 'ServiceSpecification');
    } while (!isDeepStrictEqual(seen, names) && Date.now() < end);
    return seen;
  };
  try {
    same('roles-admin moves specification-viewer to the partner', (await setPermissions(partnerPermission)).status, 200);
    same('specification-viewer now sees the partner specifications', await becomes(expected('partner-viewer')), expected('partner-viewer'));
  } finally {
    same('roles-admin moves it back', (await setPermissions(viewer.permissionSpecification)).status, 200);
  }
  same('specification-viewer sees the Vodafone specifications again', await becomes(expected('specification-viewer')), expected('specification-viewer'));

  console.log(`${passed} passed, ${failures.length} failed`);
  if (failures.length > 0) process.exitCode = 1;
}

async function cleanup() {
  const kc = await keycloak();
  const client = await only(kc, `/clients?clientId=${encodeURIComponent(CLIENT_ID)}`, `client ${CLIENT_ID}`);
  const [signInClient] = await kc('GET', `/clients?clientId=${data.client}`);
  if (!signInClient) return console.log('There is no test data to remove');

  // The administrator may have been removed by an earlier cleanup that stopped half way
  await addUser(kc, client, data.administrator, ['$administratorRole']);
  const administrator = await signIn(data.administrator);
  const sets = named(await must(200, 'GET', SETS, { token: administrator }), data.rolePrefix);

  if (sets.some(set => set.name === `${data.rolePrefix}catalog-admin`)) {
    await addUser(kc, client, `${data.rolePrefix}catalog-admin`, [`${data.rolePrefix}catalog-admin`]);
    const token = await signIn(`${data.rolePrefix}catalog-admin`);
    await permitted(token);
    for (const type of TYPES) {
      for (const { id } of named(await must(200, 'GET', collection(type), { token }), data.namePrefix)) {
        await must(204, 'DELETE', `${collection(type)}/${id}`, { token });
      }
    }
  }
  // The set that the catalog cleanup depends on goes last, so that a failed cleanup can be run again
  sets.sort((a, b) => a.name.endsWith('catalog-admin') - b.name.endsWith('catalog-admin'));
  for (const { id } of sets) await must(204, 'DELETE', `${SETS}/${id}`, { token: administrator });

  // The Canvas deletes these roles too when it hears that the sets are gone. If both do it at the
  // same moment, Keycloak answers 500, so look again until there are none left.
  const roles = `/clients/${client.id}/roles`;
  const remaining = async () => named(await kc('GET', roles), data.rolePrefix);
  for (let attempt = 1; (await remaining()).length > 0; attempt++) {
    if (attempt > 5) throw new Error('Keycloak did not delete the test roles. Run cleanup again.');
    if (attempt > 1) await sleep(1000);
    for (const { name } of await remaining()) await kc('DELETE', `${roles}/${name}`, undefined, [204, 404, 500]);
  }
  for (const { username } of data.users) {
    const [user] = await kc('GET', `/users?exact=true&username=${username}`);
    if (user) await kc('DELETE', `/users/${user.id}`);
  }
  await kc('DELETE', `/clients/${signInClient.id}`);
  console.log('Removed the catalog resources, permission sets, roles, users and sign-in client');
}

await command().catch(error => {
  console.error(error.cause ? `${error.message}: ${error.cause.message || error.cause.code}` : error.message);
  process.exitCode = 1;
});
