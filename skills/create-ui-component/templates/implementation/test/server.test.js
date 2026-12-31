import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { fixedConnection } from '../server/dependencies.js';
import { createHandler, resolveApiPath } from '../server/handler.js';
import { modelOf } from '../server/model.js';
import { CONFIG } from './fixture.js';

const model = modelOf(CONFIG);

const seen = [];
const open = [];
let ui;
let prefixed;

const listen = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler).listen(0, '127.0.0.1', () => {
    open.push(server);
    resolve(`http://127.0.0.1:${server.address().port}`);
  });
});

// fetch() tidies up "..", so paths that must arrive untouched need a plain request.
const raw = (base, target) => new Promise((resolve, reject) => {
  const { hostname, port } = new URL(base);
  http.get({ hostname, port, path: target }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
});

beforeAll(async () => {
  const upstream = await listen((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      if (req.url.endsWith('/crash')) return req.socket.destroy();
      if (req.url.endsWith('/slow')) return undefined;
      res.writeHead(req.method === 'POST' ? 201 : 200, { 'Content-Type': 'application/json', 'X-Powered-By': 'x', 'Set-Cookie': 'a=b' });
      return res.end('{"ok":true}');
    });
  });
  const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-'));
  fs.writeFileSync(path.join(staticDir, 'index.html'), '<title>UI</title>');
  fs.writeFileSync(path.join(staticDir, 'inventory.json'), '{"paths":{}}');
  const options = {
    model, staticDir, apiDocsDir: staticDir, timeoutMs: 200,
    connection: fixedConnection(model, {
      catalog: { component: 'r1-catalog', apis: { catalog: `${upstream}/base/v4`, quality: 'http://127.0.0.1:1/', permissions: `${upstream}/roles/v5/` } },
      inventory: { apis: { inventory: `${upstream}/inventory/v4` } },
    }),
  };
  ui = await listen(createHandler(options));
  prefixed = await listen(createHandler({ ...options, basePath: '/catalog-ui/' }));
});
afterAll(() => open.forEach((server) => { server.closeAllConnections(); server.close(); }));

test('forwards a request with its token and body, and drops cookies', async () => {
  const response = await fetch(`${ui}/api/permissions/permissionSpecificationSet`, {
    method: 'POST', body: '{"a":1}', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer t', Cookie: 's=1' } });
  expect(response.status).toBe(201);
  expect(response.headers.get('set-cookie')).toBeNull();
  const last = seen.at(-1);
  expect(last).toMatchObject({ method: 'POST', url: '/roles/v5/permissionSpecificationSet', body: '{"a":1}' });
  expect(last.headers.authorization).toBe('Bearer t');
  expect(last.headers.cookie).toBeUndefined();
});

test('encodes ids', async () => {
  await fetch(`${ui}/api/catalog/serviceCatalog/a%3Fb`);
  expect(seen.at(-1).url).toBe('/base/v4/serviceCatalog/a%3Fb');
});

test.each([
  ['/api/catalog/hub', 'POST', 404], ['/api/other/serviceCatalog', 'GET', 404], ['/api/constructor/x', 'GET', 404],
  ['/api/catalog/serviceCatalog/..', 'GET', 400], ['/api/catalog/serviceCatalog/..%2Fhub', 'GET', 400],
  ['/api/catalog/serviceCatalog/a/b', 'GET', 404], ['/api/catalog/serviceCatalog/%', 'GET', 400],
  ['/api/catalog/serviceCatalog', 'DELETE', 405], ['/api/catalog/serviceCatalog/1', 'PUT', 405], ['/api/catalog/api-docs', 'POST', 405],
  ['/api/catalog/service', 'GET', 404], ['/api/catalog/importJob/1', 'PATCH', 405],
])('refuses %s %s', (pathname, method, status) => {
  expect(resolveApiPath(model.apis, pathname, method).status).toBe(status);
});

test('reads each API’s description where the component publishes it, and has a copy', async () => {
  await fetch(`${ui}/api/inventory/api-docs`);
  expect(seen.at(-1).url).toBe('/inventory/v4api-docs');
  await fetch(`${ui}/api/catalog/api-docs`);
  expect(seen.at(-1).url).toBe('/base/v4/api-docs');
  expect(await (await fetch(`${ui}/api/inventory/api-docs-copy`)).json()).toEqual({ paths: {} });
  expect((await fetch(`${ui}/api/catalog/api-docs-copy`)).status).toBe(404);
});

test('names every component that it works with', async () => {
  expect(await (await fetch(`${ui}/config.json`)).json()).toEqual({ components: [{ key: 'catalog', name: 'r1-catalog' }, { key: 'inventory', name: 'inventory' }] });
});

test('refuses a body that is not JSON, which another site could post', async () => {
  const response = await fetch(`${ui}/api/catalog/serviceCatalog`, { method: 'POST', body: '{}', headers: { 'Content-Type': 'text/plain' } });
  expect(response.status).toBe(415);
});

test('explains a crash, a timeout and an unreachable service', async () => {
  expect(await (await fetch(`${ui}/api/catalog/serviceCatalog/crash`)).json()).toMatchObject({ code: '502', reason: 'Connection lost' });
  expect((await fetch(`${ui}/api/catalog/serviceCatalog/slow`)).status).toBe(504);
  expect(await (await fetch(`${ui}/api/quality/serviceLevelObjective`)).json()).toMatchObject({ reason: 'Component unreachable' });
});

test('serves only files from the build', async () => {
  const page = await fetch(ui);
  expect(await page.text()).toContain('UI');
  expect(page.headers.get('content-security-policy')).toContain("default-src 'self'");
  expect(await raw(ui, '/../../../../etc/passwd')).toBe(404);
  expect(await raw(ui, '/..%2f..%2f..%2f..%2fetc%2fpasswd')).toBe(404);
});

test('works under a base path, with the health check outside it', async () => {
  expect((await fetch(`${prefixed}/catalog-ui`)).url).toBe(`${prefixed}/catalog-ui/`);
  expect((await fetch(`${prefixed}/catalog-ui/api/catalog/serviceCatalog`)).status).toBe(200);
  expect((await fetch(`${prefixed}/api/catalog/serviceCatalog`)).status).toBe(404);
  expect((await fetch(`${prefixed}/healthz`)).status).toBe(200);
});
