# Source Code Patterns

Reference patterns for generating new ODA Component source code. Reusable template files are bundled in this skill under `templates/source/`.

## Directory Structure

```
source/{ComponentName}/
├── {apiname}-dockerfile                        # Dockerfile for each API microservice
├── roleinitialization-dockerfile               # Dockerfile for role init job
├── {component}initialization-dockerfile        # Dockerfile for component init job
├── openMetricsMicroservice-dockerfile          # Dockerfile for metrics service
├── {apiname}Microservice/
│   └── implementation/
│       ├── index.js                            # Express server entrypoint
│       ├── package.json                        # Node dependencies
│       ├── config.json                         # {"strict_schema": true}
│       ├── index.html_replacement              # Swagger UI customization
│       ├── api/
│       │   └── swagger.yaml                    # OpenAPI spec (downloaded from TMF)
│       ├── controllers/
│       │   └── {Resource}.js                   # Thin controller passthrough
│       ├── service/
│       │   └── {Resource}Service.js            # Business logic with MongoDB CRUD
│       └── utils/                              # Copy all 15 utils from templates/source/utils
├── roleInitializationMicroservice/
│   └── implementation/
│       ├── initialization.js                   
│       └── package.json                        
└── openMetricsMicroservice/
    ├── index.js
    └── package.json
```

---

## Dockerfile Pattern (Node.js API)

```dockerfile
FROM node:16
COPY {apiname}Microservice/implementation/package*.json /src/
WORKDIR /src
RUN npm install
COPY {apiname}Microservice/implementation ./
EXPOSE 8080
CMD ["node", "index.js"]
```

## Dockerfile Pattern (Role Initialization Job)

```dockerfile
FROM node:10.19
COPY roleInitializationMicroservice/implementation/package*.json /src/
WORKDIR /src
RUN npm install
COPY roleInitializationMicroservice/implementation ./
CMD ["node", "initialization.js"]
```

## Dockerfile Pattern (Metrics Service)

```dockerfile
FROM node:10.19
COPY openMetricsMicroservice/package*.json /src/
WORKDIR /src
RUN npm install
COPY openMetricsMicroservice ./
EXPOSE 4000
CMD ["node", "index.js"]
```

---

## Image Registration Pattern (dockerbuild-config.yaml)

Images are not built by a per-component script. Add one entry per image to `dockerbuild-config.yaml` at the repository root, and the *Build Component Images* workflow builds and publishes it:

```yaml
  - name: {componentnamelower}api
    version: 1.0.0
    context: source/{ComponentName}
    dockerfile: {apiname}-dockerfile
    paths:
      - source/{ComponentName}/{apiname}-dockerfile
      - source/{ComponentName}/{apiname}Microservice
  - name: {componentnamelower}-roleinitialization
    version: 1.0.0
    context: source/{ComponentName}
    dockerfile: roleinitialization-dockerfile
    paths:
      - source/{ComponentName}/roleinitialization-dockerfile
      - source/{ComponentName}/roleInitializationMicroservice
  - name: {componentnamelower}initialization
    version: 1.0.0
    context: source/{ComponentName}
    dockerfile: {component}initialization-dockerfile
    paths:
      - source/{ComponentName}/{component}initialization-dockerfile
      - source/{ComponentName}/{component}InitializationMicroservice
  - name: {componentnamelower}metrics
    version: 1.0.0
    context: source/{ComponentName}
    dockerfile: openMetricsMicroservice-dockerfile
    paths:
      - source/{ComponentName}/openMetricsMicroservice-dockerfile
      - source/{ComponentName}/openMetricsMicroservice
```

Build an image locally with `python scripts/images.py build {componentnamelower}api`.

---

## index.js (Express + Swagger entrypoint)

Copy `templates/source/index.js` into every Node.js API microservice and replace `{componentnamelower}`. It loads the swagger spec, puts the component name in front of its base path, and adds in this order: `/healthz`, the request validation, the error handler (a request that fails validation gets a 400), the router, the Swagger UI and the entry point.

Keep the `Swagger-ui is available on` log line: `implement-dual-version-api` finds its place by it.

---

## package.json Pattern

```json
{
  "name": "{component-api-name}",
  "version": "1.0.0",
  "description": "TMF API Reference: {TMFXXX} - {API Name}",
  "main": "index.js",
  "scripts": {
    "prestart": "npm install",
    "start": "node index.js",
    "dev": "nodemon index.js"
  },
  "license": "Apache-2.0",
  "private": true,
  "dependencies": {
    "@opentelemetry/api": "^1.7.0",
    "@opentelemetry/auto-instrumentations-node": "^0.40.0",
    "@opentelemetry/exporter-trace-otlp-proto": "^0.45.1",
    "@opentelemetry/sdk-metrics": "^1.18.1",
    "@opentelemetry/sdk-node": "^0.45.1",
    "@opentelemetry/sdk-trace-node": "^1.18.1",
    "axios": "^1.7.3",
    "body-parser": "^1.15.2",
    "cfenv": "^1.0.3",
    "commander": "^2.6.0",
    "connect": "^3.2.0",
    "dotenv": "^16.3.1",
    "express": "^4.15.3",
    "js-yaml": "^3.3.0",
    "mongodb": "^3.1.1",
    "query-to-mongo": "^0.9.0",
    "request": "^2.88.0",
    "request-promise": "^4.2.2",
    "swagger-tools": "0.10.1",
    "swagger-ui-dist": "^3.17.6",
    "uuid": "^3.3.2"
  },
  "engines": { "node": ">=8.10", "npm": ">=6.0" },
  "devDependencies": { "nodemon": "^3.0.1" }
}
```

---

## Controller Pattern

Each resource in the API swagger spec gets a controller file. Controllers are thin passthroughs to the service layer:

```javascript
// controllers/{Resource}.js
'use strict';
var url = require('url');
var {Resource} = require('../service/{Resource}Service');

module.exports.create{Resource} = function(req, res, next) {
  {Resource}.create{Resource}(req, res, next);
};
module.exports.delete{Resource} = function(req, res, next) {
  {Resource}.delete{Resource}(req, res, next);
};
module.exports.list{Resource} = function(req, res, next) {
  {Resource}.list{Resource}(req, res, next);
};
module.exports.patch{Resource} = function(req, res, next) {
  {Resource}.patch{Resource}(req, res, next);
};
module.exports.retrieve{Resource} = function(req, res, next) {
  {Resource}.retrieve{Resource}(req, res, next);
};
```

Only include CRUD operations that are defined in the swagger spec. For list-only resources, only include `list{Resource}` and `retrieve{Resource}`.

---

## Service Pattern

Each operation is one call to a generic operation in `utils/`. The third argument is the swagger `operationId`, which `validateRequest` and `processAssignmentRules` use.

```javascript
// service/{Resource}Service.js
'use strict';

const listResource = require('../utils/listResource').listResource;
const retrieveResource = require('../utils/retrieveResource').retrieveResource;
const {createResource, patchResource, deleteResource} = require('../utils/writeResource');

exports.create{Resource} = function(req, res, next) {
  createResource(req, res, 'create{Resource}');
};

exports.list{Resource} = function(req, res, next) {
  listResource(req, res, next);
};

exports.retrieve{Resource} = function(req, res, next) {
  retrieveResource(req, res, next);
};

exports.patch{Resource} = function(req, res, next) {
  patchResource(req, res, 'patch{Resource}');
};

exports.delete{Resource} = function(req, res, next) {
  deleteResource(req, res, 'delete{Resource}');
};
```

Leave out the operations that the swagger spec doesn't have. For a resource nested under another one, pass the extra match criteria as the fourth argument of `patchResource`.

---

## Utils (copy from bundled templates)

Copy all utils from `templates/source/utils/` (bundled in this skill) into each new microservice's `utils/` folder. The key utils are:

| File | Purpose |
|------|---------|
| `mongoUtils.js` | MongoDB connection using `MONGODB_HOST`, `MONGODB_PORT`, `MONGODB_DATABASE` env vars |
| `swaggerUtils.js` | Load swagger spec, extract types, manage payload schemas, `getResourceId` |
| `notificationUtils.js` | Publish events, named as in the swagger spec, to hub subscriptions |
| `instrumentationUtil.js` | OpenTelemetry setup for tracing |
| `errorUtils.js` | `TError`/`TErrorEnum` structured error handling |
| `entrypoint.js` | TMF630-compliant API entrypoint listing all operations |
| `operationsUtils.js` | `setBaseProperties`, `traverse`, `addHref`, `processCommonAttributes` |
| `ruleUtils.js` | `validateRequest` against swagger schemas |
| `operations.js` → `rules.js` | `processAssignmentRules` business logic hooks |
| `listResource.js` | Standard list/filter/paginate operation |
| `retrieveResource.js` | Standard single resource retrieval |
| `writeResource.js` | Standard create, patch and delete, which publish the event |
| `downstreamAPI.js` | Call downstream dependent APIs |
| `identityProvider.js` | Read the identity provider's settings from the ConfigMap that the Canvas provides. Nothing here knows which product it is |
| `componentClient.js` | Sign in as the component's own client at the identity provider, and add the token to calls to other components. Every call to another component goes through its `request` |
| `writer.js` | Response writing helpers |

The `MONGODB_HOST` is set to `{ReleaseName}-mongodb` in Kubernetes (the MongoDB service name).

---

## Environment Variables (API Microservices)

| Variable | Description | Example Value |
|----------|-------------|--------------|
| `COMPONENT_NAME` | Full component instance path prefix | `r1-productcatalogmanagement` |
| `RELEASE_NAME` | Helm release name | `r1` |
| `MONGODB_HOST` | MongoDB service name | `r1-mongodb` |
| `MONGODB_PORT` | MongoDB port | `27017` |
| `MONGODB_DATABASE` | Database name | `tmf` |
| `NODE_ENV` | Production mode | `production` |
| `OTL_EXPORTER_CONSOLE_ENABLED` | Enable console tracing | `false` |
| `OTL_EXPORTER_TRACE_PROTO_ENABLED` | Enable OTLP tracing | `true` |
| `OTL_EXPORTER_TRACE_PROTO_COLLECTOR_URL` | OTLP collector URL | `http://...` |

---

## Role Initialization Microservice

Creates an initial `canvasRole` during deployment. Retries every 5 seconds until successful. Supports both TMF669 PartyRole and TMF672 PermissionSpecificationSet via `USE_PERMISSION_SPEC` env var.

```javascript
// roleInitializationMicroservice/implementation/initialization.js
const axios = require('axios');
const delay = ms => new Promise(res => setTimeout(res, ms));
var releaseName = process.env.RELEASE_NAME;
var componentName = process.env.COMPONENT_NAME;
const usePermissionSpec = process.env.USE_PERMISSION_SPEC === 'true';

const createRole = async () => {
  var complete = false;
  while (!complete) {
    try {
      await delay(5000);
      let url, payload;
      if (usePermissionSpec) {
        url = `http://${releaseName}-permissionspecapi:8080/${componentName}/rolesAndPermissionsManagement/v5/permissionSpecificationSet`;
        payload = { "@type": "PermissionSpecificationSet", name: "canvasRole", ... };
      } else {
        url = `http://${releaseName}-partyroleapi:8080/${componentName}/tmf-api/partyRoleManagement/v4/partyRole`;
        payload = { name: "canvasRole" };
      }
      const res = await axios.post(url, payload, {timeout: 10000});
      complete = true;
      // Signal Istio sidecar completion
      await axios.post('http://localhost:15020/quitquitquit');
    } catch(err) {
      console.log("Error creating role, retrying...", err.message);
    }
  }
};
createRole();
```

```json
// roleInitializationMicroservice/implementation/package.json
{ "name": "roleinitialization", "version": "0.1.0", "dependencies": { "axios": "^0.21.1" } }
```

---

## Metrics Microservice (openMetrics)

Simple Express server that listens for event notifications and tracks them as Prometheus counters. Copy `index.js` and `package.json` from `templates/source/openMetricsMicroservice/`. It must serve the metrics at `/{COMPONENT_NAME}/metrics`, because that is the path the component exposes; `/metrics` alone is never scraped through the component.

---

## MCP Server Microservice (Python - Optional)

When the user wants AI agent access to the component's APIs, add an MCP Server following the pattern in `source/ProductCatalog/MCPServerMicroservice/`.

Structure:
```
{componentname}MCPServerMicroservice/
├── {componentname}_mcp_server.py   # FastMCP server with tool definitions
├── {componentname}_api.py          # Async httpx API client
└── pyproject.toml                  # Python dependencies
```

The MCP server uses FastMCP (Anthropic SDK) with Streamable HTTP transport on port 8080 at `/mcp`. It reads `RELEASE_NAME` and `COMPONENT_NAME` env vars to construct API URLs. Add a dockerfile using `python:3.13` base image.

```dockerfile
# {componentname}-mcp-dockerfile
FROM python:3.13
COPY {componentname}MCPServerMicroservice /src/
WORKDIR /src
RUN pip install .
EXPOSE 8080
CMD ["python", "{componentname}_mcp_server.py"]
```

---

## Naming Conventions

Given a component like `TMFC006-ServiceCatalogManagement`:
- Folder name: `source/ServiceCatalogManagement/`
- Primary API microservice folder: `serviceCatalogMicroservice/` (camelCase, lowercase first letter)
- Dockerfile: `servicecat-dockerfile`
- Docker image tag: `{namespace}/servicecatalogapi:1.0`
- Role init dockerfile: `roleinitialization-dockerfile` (same for all components)
- Role init Docker image tag: `{namespace}/roleinitialization:0.1`
- Metrics Docker image tag: `{namespace}/openmetrics:1.0` (same for all components, already published)
- `COMPONENT_NAME` default (for local testing): `r1-{componentnamelower}` e.g. `r1-servicecatalogmanagement`
