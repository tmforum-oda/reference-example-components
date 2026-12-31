# Product Inventory Source Code

This is the Node.js reference implementation of the [TMFC005 Product Inventory Management](https://www.tmforum.org/oda/directory/components-map/core-commerce-management/TMFC005) ODA Component. For deployment instructions see the Helm chart at [../../charts/ProductInventory](/charts/ProductInventory/).

## Repository structure

| Directory / File | Description |
|---|---|
| `productInventoryMicroservice/` | Node.js implementation of the TMF637 Product Inventory Management Open API |
| `roleInitializationMicroservice/` | Bootstraps the initial `canvasRole` on first deploy |
| `productInventoryInitializationMicroservice/` | Registers the metrics microservice as a hub listener on first deploy |
| `openMetricsMicroservice/` | Prometheus/OpenMetrics endpoint that counts business events |
| `productinventory-dockerfile` | Dockerfile for the Product Inventory API microservice |
| `roleinitialization-dockerfile` | Dockerfile for the role initialization job |
| `productinventoryinitialization-dockerfile` | Dockerfile for the Product Inventory initialization job |
| `openMetricsMicroservice-dockerfile` | Dockerfile for the open metrics microservice |

## Architecture overview

The microservices interact as follows:

1. **productInventoryMicroservice** is the main API server. It receives REST calls, stores `Product` documents in MongoDB, and publishes events to all registered listeners via `notificationUtils.publish()` on every create/patch/delete operation.

2. **productInventoryInitializationMicroservice** runs once as a Kubernetes Job on startup. It POSTs to the Product Inventory hub endpoint (`/tmf-api/productInventory/v4/hub`) to register the metrics microservice as a listener. After registration it exits.

3. **openMetricsMicroservice** listens on `/listener` (POST) for events from the Product Inventory API. Each event increments a Prometheus counter (`{release}_productinventory_api_counter`). It also serves metrics at `/{componentName}/metrics` for Prometheus scraping.

4. **roleInitializationMicroservice** runs once as a Kubernetes Job on startup. It POSTs an initial `canvasRole` to either the TMF672 PermissionSpecificationSet API or the TMF669 PartyRole API depending on the `USE_PERMISSION_SPEC` environment variable.

5. **MongoDB** is a shared document store used by the Product Inventory API and the role management microservice.

```
[Client] ──REST──► [productInventoryMicroservice] ──► [MongoDB]
                            │
                            │ publish events
                            ▼
                    [openMetricsMicroservice]
                    (registered via hub at startup by
                     productInventoryInitializationMicroservice)
```

## Main API microservice

`productInventoryMicroservice/` contains:

| File / Folder | Description |
|---|---|
| `index.js` | Entry point — loads `api/swagger.yaml`, wires `swagger-ui`, registers `entrypointUtils.entrypoint` middleware, starts HTTP server on port 8080 |
| `api/swagger.yaml` | TMF637 OpenAPI spec — defines all routes, schemas, and `x-swagger-router-controller` annotations |
| `controllers/Product.js` | Thin passthrough — maps operationIds to `ProductService` |
| `controllers/EventsSubscription.js` | Delegates `registerListener`/`unregisterListener` to `EventsSubscriptionService` |
| `controllers/NotificationListenersClientSide.js` | Delegates all event listener endpoints to `NotificationListenersClientSideService` |
| `service/ProductService.js` | MongoDB CRUD for Product — publishes events on create/patch/delete |
| `service/EventsSubscriptionService.js` | Delegates to `notificationUtils.register` / `notificationUtils.unregister` |
| `service/NotificationListenersClientSideService.js` | Inserts incoming event payloads into MongoDB and re-publishes |
| `utils/` | Shared utility files (see below) |
| `config.json` | `{"strict_schema": true}` |
| `package.json` | npm dependencies |

### Shared utilities (`utils/`)

These files come from the `templates/source/utils/` directory in the `create-oda-component` skill, and the ones for role-based access from the `add-component-access-control` skill:

| File | Purpose |
|---|---|
| `mongoUtils.js` | MongoDB connection and `sendDoc` helper |
| `notificationUtils.js` | `publish`, `register`, `unregister` for hub-based event dispatch |
| `swaggerUtils.js` | Loads `swagger.yaml`, provides `getPayload`, `getPayloadSchema`, `updatePayloadServiceType` |
| `listResource.js` | Generic list (GET collection) with filtering and field selection |
| `retrieveResource.js` | Generic retrieve (GET by id) |
| `operationsUtils.js` | `traverse`, `processCommonAttributes`, `addHref` |
| `operations.js` | `processAssignmentRules` |
| `ruleUtils.js` | `validateRequest` |
| `rules.js` | Schema rule definitions |
| `writeResource.js` | Generic create, patch and delete |
| `authorization.js` | Middleware and checks for role-based access, see below |
| `ownership.js` | Who owns what in this API |
| `accessToken.js` | Validates an access token and reads its roles |
| `rolePermissions.js` | Looks up what a role may do in the TMF672 permission sets |
| `organizationScope.js` | Works out which organization each resource belongs to |
| `entrypoint.js` | Middleware that returns a `_links` document at the API root |
| `errorUtils.js` | `TError`, `TErrorEnum`, `sendError` |
| `writer.js` | HTTP response helpers |
| `downstreamAPI.js` | Helpers for calling dependent APIs |
| `componentClient.js` | Signs in as the component's own client at the identity provider, and adds the token to calls to other components |
| `identityProvider.js` | Reads the identity provider's settings from the ConfigMap that the Canvas provides, and its OpenID Connect discovery document |
| `instrumentationUtil.js` | OpenTelemetry instrumentation setup |

## Role-based access

The Product Inventory API can check every request against the roles in the caller's token. The files are the ones of the `add-component-access-control` skill, and work as in [Service Catalog Management](../ServiceCatalogManagement/README.md#role-based-access). Only `utils/ownership.js` is specific to this API. The chart's `security.authorization.mode` sets `AUTHORIZATION_MODE`: `off` (the default), `log` or `enforce`. The [chart README](../../charts/ProductInventory/README.md#role-based-access) says how to turn it on and what it does not cover yet.

1. **Token.** The signature, issuer, expiry and audience are checked with the issuer's public keys. The Canvas says which claim holds the roles.
2. **Permissions.** Each role is the `involvementRole` of a TMF672 `PermissionSpecificationSet`. A permission has the `function` `Product`, the `action` `Read` or `ReadWrite`, and a characteristic named `organizationId`, with the ids of the organizations the role covers or `*` for all. Without that limit it grants nothing.
3. **Organization.** A product belongs to the organization in its `relatedParty` that has the role `Owner` and the `@referredType` `Organization`. Another party that it names, such as the customer, gets no access from that.

```json
"relatedParty": [{ "id": "vodafone", "name": "Vodafone", "role": "Owner", "@referredType": "Organization" }]
```

| Case | Response |
|---|---|
| No token, or one that is invalid, expired or for another audience | 401 |
| No role that allows the operation | 403 |
| A list | 200 with only the permitted products, and `X-Total-Count` for those |
| A product of another organization | 404 |
| A new product without an owner that the role covers | 403 |
| The keys or the permission sets cannot be read | 503 |

- A product without an owner is visible only to roles for all organizations.
- A reference to another organization's product, in `product` or `productRelationship`, is left out of responses. A PATCH keeps the ones that the caller was not shown, and a request that adds one gets a 400.
- `realizingService` and `realizingResource` refer to other components, which this one cannot ask who owns them. They are shown as they are stored, so do not put a confidential name in them.
- The entry point, at the root of the API, lists only the operations that the caller's roles allow.
- A hub listener receives only the events that the roles of whoever registered it may read.
- The `/listener` operations need no token. They accept an event and do nothing with it.

### Tests

[`tests/access.test.js`](tests/access.test.js) starts the API with a real MongoDB on port 27017, and a stand-in for Keycloak:

```bash
cd tests && npm run install:services && npm test
```

## Building Docker images

The images are published to the `tmforumodacanvas` Docker Hub organization by the
[Build Component Images](../../.github/workflows/build-images.yml) workflow, which reads
[`dockerbuild-config.yaml`](../../dockerbuild-config.yaml):

| Image | Dockerfile |
|-------|------------|
| `tmforumodacanvas/productinventoryapi:1.0.4` | `productinventory-dockerfile` |
| `tmforumodacanvas/productinventorymetrics:1.0.0` | `openMetricsMicroservice-dockerfile` |
| `tmforumodacanvas/productinventoryinitialization:1.0.0` | `productinventoryinitialization-dockerfile` |
| `tmforumodacanvas/productinventory-roleinitialization:1.0.0` | `roleinitialization-dockerfile` |

To publish a change, bump the image's `version` in `dockerbuild-config.yaml` and in the chart's
`values.yaml`. The pull request builds the changed images, and merging it pushes them for
`linux/amd64` and `linux/arm64`. The workflow fails rather than overwrite an existing tag.

To build an image locally (from the repository root):

```bash
python scripts/images.py build productinventoryapi
```

## Running a microservice locally

To run the Product Inventory API locally against a local MongoDB:

```bash
cd productInventoryMicroservice
npm install
MONGODB_HOST=localhost MONGODB_PORT=27017 MONGODB_DATABASE=tmf COMPONENT_NAME=r1-productinventory node index.js
```

The API will be available at `http://localhost:8080/r1-productinventory/tmf-api/productInventory/v4/` with Swagger UI at `/r1-productinventory/tmf-api/productInventory/v4/docs`.

## Extending the component

To add a new resource or operation:

1. Add the path and schema to `api/swagger.yaml`, setting `x-swagger-router-controller` to the controller name.
2. Create or update the controller in `controllers/` (thin passthrough).
3. Create or update the service in `service/` using the MongoDB promise chain pattern.
4. Rebuild the Docker image and push (`docker buildx build ...`).
5. Upgrade the Helm release (`helm upgrade r1 ../../charts/ProductInventory -n components`).
