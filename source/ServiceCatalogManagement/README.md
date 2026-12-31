# Service Catalog Management Source Code

This is the Node.js reference implementation of the [TMFC006 Service Catalog Management](https://www.tmforum.org/oda/directory/components-map/production/TMFC006) ODA Component. For deployment instructions see the Helm chart at [../../charts/ServiceCatalogManagement](/charts/ServiceCatalogManagement/).

## Repository structure

| Directory / File | Description |
|---|---|
| `serviceCatalogMicroservice/` | Node.js implementation of the TMF633 Service Catalog Management Open API |
| `serviceQualityManagementMicroservice/` | Node.js implementation of the TMF657 Service Quality Management Open API |
| `processFlowMicroservice/` | Node.js implementation of the TMF701 Process Flow Management Open API (optional) |
| `roleInitializationMicroservice/` | Bootstraps the initial `canvasRole` on first deploy |
| `serviceCatalogInitializationMicroservice/` | Registers the metrics microservice as a hub listener on every install and upgrade |
| `openMetricsMicroservice/` | Prometheus/OpenMetrics endpoint that counts business events |
| `MCPServerMicroservice/` | Python/FastMCP server exposing the Service Catalog API as tools for AI agents |
| `tests/` | API and access tests, run against a real MongoDB |
| `tests/VodafoneAndPartner/` | Postman collections that load and remove sample Vodafone and partner catalogs |
| `svcatapi-dockerfile` | Dockerfile for the Service Catalog API microservice |
| `svcqualapi-dockerfile` | Dockerfile for the Service Quality Management API microservice |
| `procflowapi-dockerfile` | Dockerfile for the Process Flow Management API microservice |
| `roleinit-dockerfile` | Dockerfile for the role initialization job |
| `svcatinit-dockerfile` | Dockerfile for the Service Catalog initialization job |
| `openMetricsMicroservice-dockerfile` | Dockerfile for the open metrics microservice |
| `svcatmcp-dockerfile` | Dockerfile for the MCP server microservice |

## Architecture overview

The microservices interact as follows:

1. **serviceCatalogMicroservice** is the main API server. It receives REST calls, stores `ServiceCatalog`, `ServiceCategory`, `ServiceCandidate`, `ServiceSpecification`, `ExportJob`, and `ImportJob` documents in MongoDB, and publishes events to all registered listeners via `notificationUtils.publish()` on every create/patch/delete operation.

2. **serviceQualityManagementMicroservice** provides the TMF657 Service Quality Management API, storing `ServiceLevelObjective` and `ServiceLevelSpecification` documents in MongoDB. It uses the same database as the Service Catalog API, because the specifications there decide who may see a service level.

3. **processFlowMicroservice** (optional) provides the TMF701 Process Flow Management API. Deployed only when `processflow.enabled=true` in the Helm chart.

4. **serviceCatalogInitializationMicroservice** runs as a Kubernetes Job on every Helm install and upgrade. It POSTs to the Service Catalog hub endpoint to register the metrics microservice as a listener. The hub returns the existing listener if there is one, so running it again is safe. After registration it exits.

5. **openMetricsMicroservice** listens on `/listener` (POST) for events from the Service Catalog API. Each event increments a Prometheus counter (`servicecatalogmanagement_api_counter`). It also serves metrics at `/{componentName}/metrics` for Prometheus scraping.

6. **roleInitializationMicroservice** runs once as a Kubernetes Job on startup. It POSTs an initial `canvasRole` to either the TMF672 PermissionSpecificationSet API or the TMF669 PartyRole API depending on the `USE_PERMISSION_SPEC` environment variable.

7. **MCPServerMicroservice** (optional) is a Python/FastMCP server that wraps the TMF633 Service Catalog API. It exposes tools for AI agents to perform CRUD operations on Service Catalog resources. Each tool carries MCP annotations: the `*_get` tools are read-only, the `*_update` and `*_delete` tools are destructive, and the `*_create` tools are non-destructive writes. The `*_update` and `*_delete` descriptions tell the agent to ask the user which resource is meant when it is not clear. This needs `mcp` 1.10.0 or later and below 2. The server passes the caller's `Authorization` header on to the API, so a tool call returns and changes only what the caller's own roles allow.

8. **MongoDB** is a shared document store used by all API microservices.

```
[Client] ──REST──► [serviceCatalogMicroservice] ──► [MongoDB]
                            │
                            │ publish events
                            ▼
                    [openMetricsMicroservice]
                    (registered via hub at startup by
                     serviceCatalogInitializationMicroservice)

[AI Agent] ──MCP──► [MCPServerMicroservice] ──REST──► [serviceCatalogMicroservice]
```

## Main API microservice

`serviceCatalogMicroservice/implementation/` contains:

| File / Folder | Description |
|---|---|
| `index.js` | Entry point — loads `api/swagger.yaml`, wires `swagger-ui`, registers `entrypointUtils.entrypoint` middleware, starts HTTP server on port 8080 |
| `api/swagger.yaml` | TMF633 OpenAPI spec — defines all routes, schemas, and `x-swagger-router-controller` annotations |
| `controllers/ServiceCatalog.js` | Thin passthrough — maps operationIds to `ServiceCatalogService` |
| `controllers/ServiceCategory.js` | Thin passthrough — maps operationIds to `ServiceCategoryService` |
| `controllers/ServiceCandidate.js` | Thin passthrough — maps operationIds to `ServiceCandidateService` |
| `controllers/ServiceSpecification.js` | Thin passthrough — maps operationIds to `ServiceSpecificationService` |
| `controllers/ExportJob.js` | Thin passthrough — maps operationIds to `ExportJobService` |
| `controllers/ImportJob.js` | Thin passthrough — maps operationIds to `ImportJobService` |
| `controllers/EventsSubscription.js` | Delegates `registerListener`/`unregisterListener` to `EventsSubscriptionService` |
| `controllers/NotificationListenersClientSide.js` | Delegates all event listener endpoints to `NotificationListenersClientSideService` |
| `service/` | Business logic — MongoDB CRUD, event publishing for each resource type |
| `utils/` | Shared utility files (see below) |
| `config.json` | `{"strict_schema": true}` |
| `package.json` | npm dependencies |

### Shared utilities (`utils/`)

These files started as copies of the `templates/source/utils/` directory in the `create-oda-component` skill. `authorization.js`, `accessToken.js`, `rolePermissions.js` and `organizationScope.js` were added in this component. `writeResource.js`, `notificationUtils.js`, `listResource.js`, `retrieveResource.js`, `entrypoint.js`, `errorUtils.js` and `operations.js` have changes that the skill's copies do not have, for access control and for this component's rules:

| File | Purpose |
|---|---|
| `mongoUtils.js` | MongoDB connection and `sendDoc` helper |
| `notificationUtils.js` | `publish`, `register`, `unregister` for hub-based event dispatch |
| `swaggerUtils.js` | Loads `swagger.yaml`, provides `getPayload`, `getPayloadSchema`, `updatePayloadServiceType` |
| `listResource.js` | Generic list (GET collection) with filtering and field selection |
| `retrieveResource.js` | Generic retrieve (GET by id) |
| `writeResource.js` | Generic create, patch and delete, which also publish the event |
| `authorization.js` | Middleware and checks for role-based access, see below |
| `accessToken.js` | Validates an access token and reads its roles |
| `rolePermissions.js` | Looks up what a role may do in the TMF672 permission sets |
| `organizationScope.js` | Works out which organization each resource belongs to |
| `operationsUtils.js` | `traverse`, `processCommonAttributes`, `addHref` |
| `operations.js` | `processAssignmentRules` |
| `ruleUtils.js` | `validateRequest` |
| `rules.js` | Schema rule definitions |
| `entrypoint.js` | Middleware that returns a `_links` document at the API root, with the operations that the caller may use |
| `errorUtils.js` | `TError`, `TErrorEnum`, `sendError` |
| `writer.js` | HTTP response helpers |
| `downstreamAPI.js` | Helpers for calling dependent APIs |
| `componentClient.js` | Signs in as the component's own client at the identity provider, and adds the token to calls to other components |
| `identityProvider.js` | Reads the identity provider's settings from the ConfigMap that the Canvas provides, and its OpenID Connect discovery document |
| `instrumentationUtil.js` | OpenTelemetry instrumentation setup |

## Role-based access

The Service Catalog and Service Quality Management APIs can check every request against the roles in the caller's token. Both use the same rules and the same files, so change `utils/` in one service and copy the file to the other. A test compares them. The chart's `security.authorization.mode` sets `AUTHORIZATION_MODE`: `off` (the default), `log` or `enforce`. The [chart README](../../charts/ServiceCatalogManagement/README.md#role-based-access) says how to turn it on and what it does not cover yet.

1. **Token.** The signature, issuer, expiry and audience are checked with the issuer's public keys. The Canvas says which claim holds the roles.
2. **Permissions.** Each role is the `involvementRole` of a TMF672 `PermissionSpecificationSet`. The Canvas creates the role from the set's `name`, so keep the two the same. `function` is a resource's class name and `action` is `Read` or `ReadWrite`. Permissions on catalogs, categories, candidates, specifications, service level specifications and service level objectives need a characteristic named `organizationId`, with the ids of the organizations the role covers or `*` for all. A permission with no limit, or with one the component does not know, grants nothing. Several roles are combined. Answers are kept for 10 seconds.
3. **Organization.** A catalog belongs to the organization in its `relatedParty` that has the role `Owner` and the `@referredType` `Organization`. TMF633 v4 has no `relatedParty` on categories and candidates, so they belong to the organization of the catalog that contains them, and so do the specifications of those candidates. A specification can also name its own owner. TMF657 v4 has no `relatedParty` at all, so a service level specification belongs to the organizations of the service specifications that list it in `serviceLevelSpecification`, and its objectives belong to the same ones.

```json
"relatedParty": [{ "id": "example-partner", "name": "Example Partner Ltd", "role": "Owner", "@referredType": "Organization" }]
```

| Case | Response |
|---|---|
| No token, or one that is invalid, expired or for another audience | 401 |
| No role that allows the operation | 403 |
| A list | 200 with only the permitted resources, and `X-Total-Count` for those |
| A resource of another organization | 404 |
| A change to a resource that another organization's catalog also contains | 403 |
| A reference to a resource the caller cannot see | 400 |
| The keys or the permission sets cannot be read | 503 |

- The entry point, at the root of the API, lists only the operations that the caller's roles allow, so a role that can only read sees only GET operations. The hub is listed for roles that can change something, although a role that can only read may also register a listener. The listener operations are not listed. Without a token the entry point lists no operations, and an invalid token gets a 401. In the modes `off` and `log` it lists everything.
- References to another organization's resources are left out of responses. A PATCH keeps the ones that the caller was not shown.
- A resource created before it is linked to a catalog belongs to the organization of the role that created it. The database keeps this in `_organization`, which is never returned. A role for several organizations must say which one it means, through a parent category or `relatedParty`. A service level cannot say so, so such a role gets a 400 when it creates one. A role for all organizations can create it, and only such roles see it until a specification uses it.
- A resource that belongs to no organization, and anything from a downstream catalog, is only visible to roles for all organizations.
- A hub listener receives only the events that the roles of whoever registered it may read. Listeners registered while access was not enforced receive nothing until they are registered again.
- The TMF672 API that holds the permission sets checks the same tokens. Its rules are below.
- Import and export jobs belong to no organization. Permissions on them take no limit, and show every job.

### Who may read and change the permission sets

The TMF672 API (`permissionspecapi`, whose source is in [`ProductCatalog`](../ProductCatalog/permissionSpecificationSetMicroservice/implementation/)) has the same three modes.

- Only the role in the chart's `security.authorization.administratorRole` can change them, because whoever can change permission sets can give any role any access.
- Everyone can read the permission sets of their own roles. A list has only those sets, and any other set answers 404.
- A role can read all of them with a permission that has the `function` `PermissionSpecificationSet` and the action `Read`. `ReadWrite` allows no more than that. These permissions take no limit: one that has a limit grants nothing.
- With `enforce`, the Component declares this role and the Canvas role as static roles, because the job that creates the Canvas role has no token.
- The entry point lists every operation for the administrator role, and only the GET operations for other roles. Otherwise it follows the same rules as the ones of the other two APIs.
- Registering a listener needs no token, because the Canvas registers one without it. Listeners are told the id, name and role of the set that changed, and not its permissions.
- The Service Catalog and Service Quality Management APIs read the permission sets of the caller's roles from this API with the caller's own token, like other applications such as the [user interface](../ServiceCatalogUI/). An event has no token of the listener. To decide who receives it, they read the listener's sets with a token of the component's own client. This API lets that client's service account read every set and change none, without a role.
- `/healthz` needs no token. It is for the startup probe and shows no data.

Other components use the same image. Without `AUTHORIZATION_MODE` it needs no token, as before.

The [access control test data](tests/AccessControl/) has users and catalogs for each of these cases, and a check that signs in as each user.

## Building Docker images

The images are published to the `tmforumodacanvas` Docker Hub organization by the
[Build Component Images](../../.github/workflows/build-images.yml) workflow, which reads
[`dockerbuild-config.yaml`](../../dockerbuild-config.yaml):

| Image | Dockerfile |
|-------|------------|
| `tmforumodacanvas/servicecatalogapi:1.0.6` | `svcatapi-dockerfile` |
| `tmforumodacanvas/servicequalityapi:1.0.4` | `svcqualapi-dockerfile` |
| `tmforumodacanvas/processflowapi:1.0.3` | `procflowapi-dockerfile` |
| `tmforumodacanvas/servicecatalogmetrics:1.0.1` | `openMetricsMicroservice-dockerfile` |
| `tmforumodacanvas/servicecatalogmcp:1.0.2` | `svcatmcp-dockerfile` |
| `tmforumodacanvas/servicecataloginitialization:1.0.1` | `svcatinit-dockerfile` |
| `tmforumodacanvas/servicecatalogmanagement-roleinitialization:1.0.0` | `roleinit-dockerfile` |

To publish a change, bump the image's `version` in `dockerbuild-config.yaml` and in the chart's
`values.yaml`. The pull request builds the changed images, and merging it pushes them for
`linux/amd64` and `linux/arm64`. The workflow fails rather than overwrite an existing tag.

To build an image locally (from the repository root):

```bash
python scripts/images.py build servicecatalogapi
```

## Running a microservice locally

To run the Service Catalog API locally against a local MongoDB:

```bash
cd serviceCatalogMicroservice/implementation
npm install
MONGODB_HOST=localhost MONGODB_PORT=27017 MONGODB_DATABASE=tmf COMPONENT_NAME=r1-servicecatalogmanagement node index.js
```

The API will be available at `http://localhost:8080/r1-servicecatalogmanagement/tmf-api/serviceCatalog/v4/` with Swagger UI at `/r1-servicecatalogmanagement/tmf-api/serviceCatalog/v4/docs`.

## Running the tests

The API tests in [`tests/`](tests/) start the microservices locally and call them with a real MongoDB. See its README for the commands and for the TM Forum conformance test kits.

## Extending the component

To add a new resource or operation:

1. Add the path and schema to `api/swagger.yaml`, setting `x-swagger-router-controller` to the controller name.
2. Create or update the controller in `controllers/` (thin passthrough).
3. Create or update the service in `service/`, calling the generic operations in `utils/`.
4. Rebuild the Docker image and push (`docker buildx build ...`).
5. Upgrade the Helm release (`helm upgrade r1 ../../charts/ServiceCatalogManagement -n components`).
