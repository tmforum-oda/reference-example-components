import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { claimsOf, createIdentityProvider, rolesIn } from '../server/identityProvider.js';

let server;
let address;
let document;
let hosts;
beforeAll(() => new Promise((resolve) => {
  server = http.createServer((req, res) => {
    hosts.push(req.headers.host);
    res.writeHead(document && req.url === '/tenant/.well-known/openid-configuration' ? 200 : 404);
    res.end(JSON.stringify(document));
  }).listen(0, '127.0.0.1', () => { address = `http://127.0.0.1:${server.address().port}`; hosts = []; resolve(); });
}));
afterAll(() => server.close());

test('reads the endpoints from the discovery document, once', async () => {
  const issuer = `${address}/tenant`;
  const provider = createIdentityProvider({ issuer });
  hosts = [];
  document = null;
  await expect(provider.endpoints()).rejects.toThrow('there is no discovery document');
  document = { issuer: 'http://other', authorization_endpoint: 'https://a.test/authorize', token_endpoint: 'https://b.test/token' };
  await expect(provider.endpoints()).rejects.toThrow('is of http://other and not');
  document = { ...document, issuer, token_endpoint_auth_methods_supported: ['client_secret_post'] };
  // The provider can use another host for its tokens, and does not have to support signing out
  expect(await provider.endpoints()).toEqual({ authorization: 'https://a.test/authorize', token: 'https://b.test/token', endSession: undefined, secretInBody: true });
  document = null;
  await provider.endpoints();
  expect(hosts).toEqual(Array(3).fill(new URL(address).host));
});

test('uses the address in the cluster, with the public name in the Host header', async () => {
  document = { issuer: 'https://id.test/tenant', authorization_endpoint: 'https://id.test/tenant/authorize', token_endpoint: 'https://id.test/tenant/token', end_session_endpoint: 'https://id.test/tenant/out' };
  hosts = [];
  const provider = createIdentityProvider({ issuer: 'https://id.test/tenant', internalUrl: `${address}/tenant/` });
  expect(await provider.endpoints()).toEqual({ authorization: 'https://id.test/tenant/authorize', token: `${address}/tenant/token`, endSession: 'https://id.test/tenant/out', secretInBody: false });
  await provider.request(`${address}/tenancy`); // another service at the same address
  expect(hosts).toEqual(['id.test', new URL(address).host]);
});

test('endpoints that the Canvas gives need no discovery', async () => {
  const provider = createIdentityProvider({ issuer: 'https://id.test', endpoints: { authorization: 'https://id.test/a', token: 'http://id/t', endSession: undefined } });
  expect(await provider.endpoints()).toEqual({ authorization: 'https://id.test/a', token: 'http://id/t', endSession: undefined, secretInBody: true });
});

test('takes the claim with the roles from the settings of the Canvas, also if they come later', () => {
  const settingsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'identity-'));
  const claim = (options) => createIdentityProvider({ issuer: 'https://id.test', settingsDir, ...options }).rolesClaim();
  expect(claim()).toBeUndefined();
  fs.writeFileSync(path.join(settingsDir, 'roles_claim'), 'roles\n');
  expect(claim()).toBe('roles');
  expect(claim({ rolesClaim: 'groups' })).toBe('groups');
});

test('finds roles in any claim', () => {
  expect(rolesIn({ roles: ['a', 1] }, 'roles')).toEqual(['a']);
  expect(rolesIn({ roles: 'a' }, 'roles')).toEqual(['a']);
  expect(rolesIn({ access: { 'my.ui': { roles: ['a'] } } }, 'access.my.ui.roles')).toEqual(['a']);
  expect(rolesIn({ 'https://id.test/roles': ['a'] }, 'https://id.test/roles')).toEqual(['a']);
  for (const [claims, name] of [[{}, 'roles'], [null, 'roles'], [{ roles: ['a'] }, undefined], [{}, 'constructor.name']]) expect(rolesIn(claims, name)).toEqual([]);
});

test('an access token can be unreadable', () => {
  for (const token of ['opaque', 'a.b.c', '', null]) expect(claimsOf(token)).toBeNull();
});
