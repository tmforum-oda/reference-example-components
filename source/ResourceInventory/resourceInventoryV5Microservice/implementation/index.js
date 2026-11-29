'use strict';

// The v5 API of this component (implement-dual-version-api). With dual running it
// shares the component's MongoDB with the v4 API, and documents are stored in the v5
// format; v5-only, it has the database to itself.

if (process.env.OTL_EXPORTER_TRACE_PROTO_ENABLED !== 'false' || process.env.OTL_EXPORTER_CONSOLE_ENABLED === 'true') {
  require('./utils/instrumentationUtil');
}

const http = require('http');
const { createApp } = require('./app');
const { config, basePathFor } = require('./utils/config');
const { mongoStore } = require('./utils/store');
const compat = require('./utils/compat');

const port = process.env.PORT || 8080;
const componentName = process.env.COMPONENT_NAME || config.defaultComponentName; // default for local testing
const validateResponses = process.env.OAS_VALIDATE_RESPONSES !== 'false';

const started = Date.now();
const store = mongoStore();
// Compatibility counter (spec 7.3): the v5 API reports the documents it migrates
const reporter = compat.createReporter({ url: process.env.METRICS_COMPATIBILITY_URL });
const app = createApp({ componentName, validateResponses, store, reporter });
const basePath = basePathFor(componentName);

http.createServer(app).listen(port, () => {
  console.log(`${config.api} v${config.version} API for ${componentName} listening on port ${port} (ready in ${Date.now() - started} ms)`);
  console.log(`  API:        http://localhost:${port}${basePath}`);
  console.log(`  Swagger UI: http://localhost:${port}${basePath}/docs`);
  console.log(`  Database:   ${store.describe()}${compat.DUAL ? ' (shared with the v4 API)' : ''}`);
  console.log(`  Response validation: ${validateResponses ? 'on' : 'off'}`);
});
