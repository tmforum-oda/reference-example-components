import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../ui.config.json' with { type: 'json' };
import { createAuth } from './auth.js';
import { createDiscovery, fixedConnection } from './dependencies.js';
import { createHandler } from './handler.js';
import { createIdentityProvider } from './identityProvider.js';
import { reportState, serveMetrics } from './metrics.js';
import { modelOf } from './model.js';
import { startTracing } from './tracing.js';

const model = modelOf(config);
const componentName = process.env.COMPONENT_NAME;

const tracesUrl = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
const tracing = tracesUrl && startTracing({ serviceName: componentName || config.component, url: tracesUrl });

let connection;
let discovery;
if (process.env.CANVAS_INFO_URL) {
  discovery = createDiscovery({ model, infoUrl: process.env.CANVAS_INFO_URL, componentName, localGatewayUrl: process.env.LOCAL_GATEWAY_URL });
  connection = discovery.connection;
} else {
  connection = fixedConnection(model, JSON.parse(process.env.UPSTREAMS || '{}'));
}

const basePath = process.env.BASE_PATH || '';
const issuer = process.env.OIDC_ISSUER;

// Without an issuer there is no sign-in, and the interface passes on the Authorization header it receives.
let auth;
if (issuer) {
  if (!process.env.PUBLIC_URL) throw new Error('PUBLIC_URL is required when OIDC_ISSUER is set');
  auth = createAuth({
    provider: createIdentityProvider({
      issuer,
      internalUrl: process.env.OIDC_INTERNAL_URL,
      endpoints: {
        authorization: process.env.OIDC_AUTHORIZATION_ENDPOINT,
        token: process.env.OIDC_TOKEN_ENDPOINT,
        endSession: process.env.OIDC_END_SESSION_ENDPOINT,
      },
      rolesClaim: process.env.ROLES_CLAIM,
      settingsDir: process.env.IDENTITY_DIR || '/var/run/config/identity',
    }),
    scope: process.env.OIDC_SCOPE,
    prompt: process.env.OIDC_PROMPT,
    clientId: process.env.OIDC_CLIENT_ID || config.component,
    clientSecret: process.env.OIDC_CLIENT_SECRET,
    publicUrl: process.env.PUBLIC_URL,
    prefix: basePath.replace(/^\/*|\/*$/g, '').replace(/^(?=.)/, '/'),
    requiredRole: process.env.REQUIRED_ROLE,
    cookieName: config.component,
    model,
    connection,
  });
}

const here = path.dirname(fileURLToPath(import.meta.url));
const handler = createHandler({
  auth, model, connection, basePath, staticDir: path.join(here, '..', 'dist'), apiDocsDir: path.join(here, '..', 'api-docs'),
});

reportState({ connection, sessions: () => auth?.sessions() ?? 0 });
const metricsServer = process.env.METRICS_PORT && serveMetrics(Number(process.env.METRICS_PORT), process.env.METRICS_PATH || '/metrics');

const port = Number(process.env.PORT || 8080);
const server = http.createServer(handler);
await discovery?.start();
server.listen(port, () => {
  console.log(`${config.title} is listening on port ${port}, ${issuer ? `with sign-in at ${issuer}` : 'without sign-in'}`);
  if (discovery) return;
  for (const { component, problem, upstreams } of Object.values(connection.parts)) {
    console.log(problem || `Works with ${component}`);
    for (const [name, url] of Object.entries(upstreams)) console.log(`  /api/${name} -> ${url}`);
  }
});

// Node as PID 1 ignores SIGTERM unless it is handled, which would delay pod shutdown.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    metricsServer?.close();
    server.close(async () => {
      await tracing?.shutdown().catch((error) => console.error(`The last traces were not sent: ${error.message}`));
      process.exit(0);
    });
    server.closeIdleConnections();
  });
}
