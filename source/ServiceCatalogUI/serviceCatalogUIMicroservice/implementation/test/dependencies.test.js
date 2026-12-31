import http from 'node:http';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { createDiscovery, tlsFor } from '../server/dependencies.js';
import { createHandler } from '../server/handler.js';

const NAMES = { catalog: 'servicecatalogmanagement', quality: 'servicequalitymanagement', permissions: 'userrolesandpermissions' };
const open = [];
let info;
let inventory; // what the Canvas information service answers, or a status

const listen = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler).listen(0, '127.0.0.1', () => {
    open.push(server);
    resolve(`http://127.0.0.1:${server.address().port}`);
  });
});
const entry = (dependencyName, url, { componentName = 'ui-servicecatalogui', state = 'active' } = {}) => ({
  state, serviceCharacteristic: Object.entries({ componentName, dependencyName, url }).map(([name, value]) => ({ name, value })),
});
const all = (host = 'https://canvas.test', component = 'sc1-servicecatalogmanagement') => [
  entry(NAMES.catalog, `${host}/${component}/tmf633/v4`), entry(NAMES.quality, `${host}/${component}/tmf657/v4`),
  entry(NAMES.permissions, `${host}/${component}/tmf672/v5`),
];
const discover = (options) => createDiscovery({ infoUrl: `${info}/`, componentName: 'ui-servicecatalogui', names: NAMES, ...options });

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  info = await listen((req, res) => {
    if (typeof inventory === 'number') { res.writeHead(inventory); return res.end(); }
    return res.end(JSON.stringify(req.url === '/service' ? inventory : []));
  });
});
beforeEach(() => { inventory = []; });
afterAll(() => open.forEach((server) => server.close()));

test('connects to the component that the Canvas resolved, and to nothing meant for others', async () => {
  inventory = [
    entry(NAMES.catalog, 'https://canvas.test/other/tmf633/v4', { componentName: 'another-ui' }),
    entry(NAMES.catalog, 'https://canvas.test/old/tmf633/v4', { state: 'inactive' }), ...all(),
  ];
  const { connection, refresh } = discover();
  await refresh();
  expect(connection).toMatchObject({ component: 'sc1-servicecatalogmanagement', problem: null, upstreams: {
    catalog: 'https://canvas.test/sc1-servicecatalogmanagement/tmf633/v4',
    quality: 'https://canvas.test/sc1-servicecatalogmanagement/tmf657/v4',
    permissions: 'https://canvas.test/sc1-servicecatalogmanagement/tmf672/v5',
  } });
});

test('goes through the gateway inside the cluster for a Canvas on localhost only', async () => {
  const localGatewayUrl = 'http://gateway.test:81/';
  const { connection, refresh } = discover({ localGatewayUrl });
  inventory = all('https://localhost');
  await refresh();
  expect(connection.upstreams.catalog).toBe('http://gateway.test:81/sc1-servicecatalogmanagement/tmf633/v4');
  inventory = all();
  await refresh();
  expect(connection.upstreams.catalog).toBe('https://canvas.test/sc1-servicecatalogmanagement/tmf633/v4');
  // Every other certificate is checked
  expect(tlsFor('http://gateway.test:81/x', localGatewayUrl)).toEqual({ rejectUnauthorized: false });
  expect(tlsFor('https://canvas.test/x', localGatewayUrl)).toEqual({});
  expect(tlsFor('https://canvas.test/x')).toEqual({});
});

test('does not mix the APIs of different components', async () => {
  inventory = [...all().slice(0, 2), entry(NAMES.permissions, 'https://canvas.test/pc1-productcatalog/tmf672/v5')];
  const { connection, refresh } = discover();
  await refresh();
  expect(connection).toMatchObject({ component: null, upstreams: {}, problem: expect.stringContaining('sc1-servicecatalogmanagement, pc1-productcatalog') });
});

test('disconnects when access is withdrawn, but not when the Canvas is unreachable', async () => {
  const { connection, refresh } = discover();
  inventory = all();
  await refresh();
  inventory = 500;
  await refresh();
  expect(connection.component).toBe('sc1-servicecatalogmanagement');
  inventory = all().slice(1);
  await refresh();
  expect(connection).toMatchObject({ component: null, upstreams: {}, problem: expect.stringContaining(NAMES.catalog) });
});

test('says so while it is not connected, and stays healthy', async () => {
  const { connection } = discover();
  const ui = await listen(createHandler({ connection, staticDir: '/nowhere' }));
  for (const path of ['/config.json', '/api/catalog/serviceCatalog']) {
    const response = await fetch(ui + path);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ reason: 'Not connected' });
  }
  expect((await fetch(`${ui}/healthz`)).status).toBe(200);
});
