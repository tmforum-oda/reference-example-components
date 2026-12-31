import http from 'node:http';
import client from 'prom-client';
import config from '../ui.config.json' with { type: 'json' };

// What the Canvas collects from this server. Labels only have a few fixed values: never a person, an id or a path.
const registry = new client.Registry();
const prefix = config.component.replace(/[^a-z\d]/gi, '_');
const metric = (Type, name, help, labelNames = [], options = {}) => new Type({ name: `${prefix}_${name}`, help, labelNames, registers: [registry], ...options });

export const signIns = metric(client.Counter, 'sign_ins_total', 'Sign-ins, by result', ['result']);
export const refusedCalls = metric(client.Counter, 'refused_calls_total',
  'Calls that a role or token did not allow, by who refused them and the API they were for', ['by', 'api']);
export const callDuration = metric(client.Histogram, 'api_call_duration_seconds',
  'How long the components\' APIs took to answer. Status 0 means no answer', ['api', 'method', 'status']);

/** Reports the state of the server at the time that Prometheus asks. */
export function reportState({ connection, sessions }) {
  metric(client.Gauge, 'connected', 'Whether the dependent APIs of a component are resolved', ['component'], {
    collect() { for (const [component, { problem }] of Object.entries(connection.parts)) this.set({ component }, problem ? 0 : 1); },
  });
  metric(client.Gauge, 'sessions', 'People who are signed in', [], { collect() { this.set(sessions()); } });
  client.collectDefaultMetrics({ register: registry });
}

/** Serves the metrics on a port of their own, which the interface's route on the gateway does not reach. */
export function serveMetrics(port, path) {
  return http.createServer(async (req, res) => {
    if (req.url.split('?')[0] !== path) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': registry.contentType });
    return res.end(await registry.metrics());
  }).listen(port);
}
