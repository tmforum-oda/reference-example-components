import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuth } from './auth.js';
import { createDiscovery, fixedConnection } from './dependencies.js';
import { RESOURCES, createHandler } from './handler.js';
import { createIdentityProvider } from './identityProvider.js';
import { reportState, serveMetrics } from './metrics.js';
import { startTracing } from './tracing.js';

const componentName = process.env.COMPONENT_NAME;

const tracesUrl = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
const tracing = tracesUrl && startTracing({ serviceName: componentName || 'servicecatalogui', url: tracesUrl });

let connection;
let discovery;
if (process.env.CANVAS_INFO_URL) {
  discovery = createDiscovery({
    infoUrl: process.env.CANVAS_INFO_URL,
    componentName,
    // As in the Component resource of the Helm chart.
    names: { catalog: 'servicecatalogmanagement', quality: 'servicequalitymanagement', permissions: 'userrolesandpermissions' },
    localGatewayUrl: process.env.LOCAL_GATEWAY_URL,
  });
  connection = discovery.connection;
} else {
  const release = process.env.CATALOG_RELEASE_NAME || 'r1';
  const component = process.env.CATALOG_COMPONENT_NAME || `${release}-servicecatalogmanagement`;
  connection = fixedConnection(component, {
    catalog: process.env.SERVICE_CATALOG_URL
      || `http://${release}-svcatapi:8080/${component}/tmf-api/serviceCatalogManagement/v4`,
    quality: process.env.SERVICE_QUALITY_URL
      || `http://${release}-svcqualapi:8080/${component}/tmf-api/serviceQualityManagement/v4`,
    permissions: process.env.PERMISSIONS_URL
      || `http://${release}-permissionspecapi:8080/${component}/rolesAndPermissionsManagement/v5`,
  });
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
    clientId: process.env.OIDC_CLIENT_ID || 'service-catalog-ui',
    clientSecret: process.env.OIDC_CLIENT_SECRET,
    publicUrl: process.env.PUBLIC_URL,
    prefix: basePath.replace(/^\/*|\/*$/g, '').replace(/^(?=.)/, '/'),
    componentClientId: process.env.CATALOG_CLIENT_ID,
    requiredRole: process.env.REQUIRED_ROLE,
    connection,
    resources: RESOURCES,
  });
}

const handler = createHandler({
  auth,
  connection,
  basePath,
  staticDir: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist'),
});

reportState({ connection, sessions: () => auth?.sessions() ?? 0 });
const metricsServer = process.env.METRICS_PORT && serveMetrics(Number(process.env.METRICS_PORT), process.env.METRICS_PATH || '/metrics');

const port = Number(process.env.PORT || 8080);
const server = http.createServer(handler);
await discovery?.start();
server.listen(port, () => {
  console.log(`Service catalog UI ${connection.component ? `for ${connection.component} ` : ''}is listening on port ${port}`);
  console.log(issuer ? `  sign-in with ${issuer}` : '  no sign-in');
  if (!discovery) for (const [name, url] of Object.entries(connection.upstreams)) console.log(`  /api/${name} -> ${url}`);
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
