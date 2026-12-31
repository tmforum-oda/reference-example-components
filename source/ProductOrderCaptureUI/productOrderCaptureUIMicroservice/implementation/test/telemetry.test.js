import http from 'node:http';
import { InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { fixedConnection } from '../server/dependencies.js';
import { createHandler } from '../server/handler.js';
import { reportState, serveMetrics } from '../server/metrics.js';
import { modelOf } from '../server/model.js';
import { startTracing } from '../server/tracing.js';
import { CONFIG } from './fixture.js';

vi.mock('../ui.config.json', async () => ({ default: (await import('./fixture.js')).CONFIG }));

const spans = new InMemorySpanExporter();
const open = [];
const seen = [];
let ui;
let metrics;

const listening = (server) => new Promise((resolve) => {
  open.push(server);
  const done = () => resolve(`http://127.0.0.1:${server.address().port}`);
  if (server.listening) done(); else server.once('listening', done);
});

beforeAll(async () => {
  const model = modelOf(CONFIG);
  startTracing({ serviceName: 'ui', processor: new SimpleSpanProcessor({ exporter: spans }) });
  const upstream = await listening(http.createServer((req, res) => {
    seen.push(req.headers);
    res.writeHead(req.url.endsWith('/secret-id') ? 403 : 200);
    res.end('[]');
  }).listen(0));
  const connection = fixedConnection(model, { catalog: { apis: { catalog: upstream, quality: 'http://127.0.0.1:1', permissions: upstream } } });
  ui = await listening(http.createServer(createHandler({ model, connection, staticDir: '/nowhere', basePath: '/ui' })).listen(0));
  reportState({ connection, sessions: () => 3 });
  metrics = await listening(serveMetrics(0, '/ui/metrics'));
});
beforeEach(() => { spans.reset(); seen.length = 0; });
afterAll(() => open.forEach((server) => { server.closeAllConnections(); server.close(); }));

const finished = async (count) => {
  await expect.poll(() => spans.getFinishedSpans().length).toBe(count);
  return Object.fromEntries(spans.getFinishedSpans().map((span) => [span.name, span]));
};

test('continues one trace into the component, and starts it whatever the gateway decided', async () => {
  await fetch(`${ui}/ui/api/catalog/serviceCatalog/secret-id?code=secret-code`, { headers: { 'X-B3-TraceId': 'a'.repeat(32), 'X-B3-SpanId': 'b'.repeat(16), 'X-B3-Sampled': '0' } });
  const byName = await finished(2);
  const server = byName['GET /api/catalog/serviceCatalog/{id}'].spanContext();
  const call = byName['GET catalog serviceCatalog'];
  expect(call.spanContext().traceId).toBe(server.traceId);
  expect(call.attributes['http.response.status_code']).toBe(403);
  expect(seen[0]).toMatchObject({ 'x-b3-traceid': server.traceId, 'x-b3-spanid': call.spanContext().spanId, 'x-b3-sampled': '1' });
  expect(JSON.stringify(spans.getFinishedSpans().map(({ name, attributes }) => [name, attributes]))).not.toContain('secret');
});

test('does not trace pages and health checks', async () => {
  await fetch(`${ui}/healthz`);
  await fetch(`${ui}/ui/`);
  await fetch(`${ui}/ui/api/quality/serviceLevelObjective`); // has no answer
  expect(Object.keys(await finished(2)).sort()).toEqual(['GET /api/quality/serviceLevelObjective', 'GET quality serviceLevelObjective']);
});

test('publishes metrics on their own port', async () => {
  const text = await (await fetch(`${metrics}/ui/metrics`)).text();
  expect(text).toContain('testui_connected{component="catalog"} 1');
  expect(text).toContain('testui_connected{component="inventory"} 0');
  expect(text).toContain('testui_sessions 3');
  expect(text).toContain('testui_refused_calls_total{by="component",api="catalog"} 1');
  expect(text).toMatch(/testui_api_call_duration_seconds_count\{api="quality",method="GET",status="0"\} 1/);
  expect((await fetch(`${metrics}/`)).status).toBe(404);
  expect((await fetch(`${ui}/ui/metrics`)).status).toBe(404);
});
