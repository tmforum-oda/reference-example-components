# ProductOrderCaptureAndValidation Source Code

This is the Node.js reference implementation of the [TMFC002 — Product Order Capture And Validation](https://www.tmforum.org/oda/directory/components-map/core-commerce-management/TMFC002) ODA Component. For deployment instructions and configuration options, see the [Helm chart folder](../../charts/ProductOrderCaptureAndValidation/).

## Repository Structure

| Directory / File | Description |
|---|---|
| `productOrderingMicroservice/` | Node.js implementation of the TMF622 Product Ordering Management Open API |
| `roleInitializationMicroservice/` | Bootstraps the initial role (PermissionSpecificationSet or PartyRole) on first deploy |
| `productOrderInitializationMicroservice/` | Registers the metrics microservice as an event listener on first deploy |
| `productOrderProcessorMicroservice/` | Background processor that continuously fulfills Product Orders from `acknowledged` to `completed` state |
| `openMetricsMicroservice/` | Prometheus/OpenMetrics endpoint that counts TMF622 business events |
| `productordering-dockerfile` | Dockerfile for the TMF622 Product Ordering API microservice |
| `roleinitialization-dockerfile` | Dockerfile for the role initialization Job |
| `productorderinitialization-dockerfile` | Dockerfile for the product order initialization Job |
| `productorderprocessor-dockerfile` | Dockerfile for the product order processor microservice |
| `openMetricsMicroservice-dockerfile` | Dockerfile for the open metrics microservice |

## Architecture Overview

The microservices interact as follows:

- The **productOrderingMicroservice** is the core API. It stores ProductOrder and CancelProductOrder resources in MongoDB. On order creation, it optionally validates product offerings against a downstream TMF620 Product Catalog API and creates product instances in a downstream TMF637 Product Inventory API. It publishes TMF622 business events to all registered listeners via the hub endpoint.
- The **productOrderInitializationMicroservice** runs as a one-shot Kubernetes Job on first deploy. It registers the open metrics microservice as a hub listener at `http://{componentName}-sm:4000/listener`.
- The **productOrderProcessorMicroservice** is a background processor that continuously polls MongoDB for orders in the `acknowledged` state and transitions them through `inProgress` to `completed`. It runs as a long-lived deployment with 1 or more replicas. Uses MongoDB atomic operations to ensure each order is processed exactly once, even when multiple processor replicas are running. Processing takes approximately 10 seconds per order with a 5-second polling interval.
- The **openMetricsMicroservice** receives event POSTs from the hub and increments a Prometheus counter labelled by event type. It also exposes two gauge metrics that report the current count of orders in specific states: pending orders (acknowledged state) and completed orders (completed state). These metrics are scraped by the Canvas observability stack.
- The **roleInitializationMicroservice** runs as a one-shot Kubernetes Job on first deploy. It creates the initial `canvasRole` PermissionSpecificationSet (TMF672) or PartyRole (TMF669) needed by the Canvas for access control.
- The downstream integration with TMF620 (Product Catalog) and TMF637 (Product Inventory) is handled by `utils/downstreamAPI.js`, which discovers API URLs at runtime via the Canvas Info Service Inventory.

## productOrderingMicroservice Deep-Dive

The main API microservice lives in `productOrderingMicroservice/implementation/`.

| File / Folder | Description |
|---|---|
| `index.js` | Entry point — loads the TMF622 swagger spec, wires swagger-tools middleware (validator, router, swagger UI), starts HTTP server on port 8080 |
| `api/swagger.json` | TMF622 Product Ordering Management OpenAPI v4.0.0 spec — defines all routes and schemas |
| `controllers/ProductOrder.js` | Thin passthrough — maps TMF622 ProductOrder operationIds to `ProductOrderService` |
| `controllers/CancelProductOrder.js` | Thin passthrough — maps CancelProductOrder operationIds to `CancelProductOrderService` |
| `controllers/EventsSubscription.js` | Thin passthrough — maps hub register/unregister to `EventsSubscriptionService` |
| `controllers/NotificationListenersClientSide.js` | Thin passthrough — maps all 8 notification listener endpoints to `NotificationListenersClientSideService` |
| `service/ProductOrderService.js` | **Core business logic** — order validation against downstream Product Catalog, product creation in downstream Product Inventory, MongoDB CRUD, event publishing |
| `service/CancelProductOrderService.js` | MongoDB CRUD for CancelProductOrder resources |
| `service/EventsSubscriptionService.js` | Delegates hub register/unregister to `notificationUtils` |
| `service/NotificationListenersClientSideService.js` | Stub implementations for incoming notification listener endpoints |
| `utils/downstreamAPI.js` | Extended downstream API client — supports multiple named dependency URLs (parameterised by `dependencyName`) and both GET and POST operations |
| `utils/componentClient.js` | Signs in as the component's own client at the identity provider, and adds the token to the calls to the inventory. The calls to the catalog have the caller's token when access is checked |
| `utils/identityProvider.js` | Reads the identity provider's settings from the ConfigMap that the Canvas provides, and its OpenID Connect discovery document |
| `utils/authorization.js`, `accessToken.js`, `rolePermissions.js`, `organizationScope.js` | Role-based access, see below |
| `utils/ownership.js` | Who owns what in this API |
| `utils/orderOwner.js` | Sets the owner of an order from the caller's role |
| `utils/writeResource.js` | Generic create, patch and delete |
| `utils/listResource.js` | Local-only list query (no downstream federation for orders) |
| `utils/retrieveResource.js` | Local-only retrieve by ID (no downstream federation for orders) |
| `utils/notificationUtils.js` | Hub subscription management and event dispatch to registered listeners |
| `utils/mongoUtils.js` | MongoDB connection and query helpers |
| `utils/swaggerUtils.js` | Swagger doc parsing and payload/type utilities |
| `utils/operationsUtils.js` | Common attribute processing (id, href, lastUpdate, @type) |
| `utils/errorUtils.js` | TError class and sendError helper |
| `utils/operations.js` | Assignment rules for resource state transitions |
| `utils/ruleUtils.js` | Request validation against declarative rules |
| `utils/rules.js` | Validation rule definitions for TMF resource types |
| `utils/entrypoint.js` | API root handler — returns JSON `_links` document |
| `utils/instrumentationUtil.js` | OpenTelemetry SDK setup (OTLP trace exporter) |
| `utils/writer.js` | Response writer utility |
| `config.json` | Runtime config — `{"strict_schema": true}` enables strict body validation |
| `package.json` | npm dependencies (swagger-tools, mongodb, axios, connect, etc.) |
| `index.html_replacement` | Swagger UI customisation — sets the default API spec URL to the TMF622 docs endpoint |

### Key Business Logic: Order Validation and Inventory Creation

`service/ProductOrderService.js` implements the TMFC002-specific flow on `createProductOrder`:

1. Extracts all `productOrderItem[].productOffering.id` values from the request, including those of nested items.
2. Calls `retrieveFromDownstreamAPI('downstreamproductcatalog', 'productOffering', id, callerAuthorization)` for each — returns HTTP 422 if any offering is not found, or the caller cannot see it. A change to an order (`patchProductOrder`) does the same for the offerings that it adds.
3. Sets `state: 'acknowledged'` and `orderDate` on the order, then persists it to MongoDB.
4. For each order item with `action: 'add'`, calls `createInDownstreamAPI('downstreamproductinventory', 'product', productPayload)` to create the product instance.
5. Publishes a `ProductOrderCreateEvent` event to registered listeners.

The two downstream dependency names (`downstreamproductcatalog` and `downstreamproductinventory`) are declared in the Component CRD and resolved at runtime by the Canvas into actual URLs, which are discovered via the Canvas Info Service Inventory API.

## Role-based access

The TMF622 API can check every request against the roles in the caller's token. The files are the ones of the `add-component-access-control` skill. Only `utils/ownership.js` and `utils/orderOwner.js` are specific to this API. The chart's `security.authorization.mode` sets `AUTHORIZATION_MODE`: `off` (the default), `log` or `enforce`. The [chart README](../../charts/ProductOrderCaptureAndValidation/README.md#role-based-access) says how to turn it on and what it does not cover yet.

1. **Token.** The signature, issuer, expiry and audience are checked with the issuer's public keys. The Canvas says which claim holds the roles.
2. **Permissions.** Each role is the `involvementRole` of a TMF672 `PermissionSpecificationSet`. A permission has the `function` `ProductOrder` or `CancelProductOrder`, the `action` `Read` or `ReadWrite`, and a characteristic named `organizationId`, with the ids of the organizations the role covers or `*` for all. Without that limit it grants nothing.
3. **Organization.** An order belongs to the organization in its `relatedParty` that has the role `Owner` and the `@referredType` `Organization`. A cancellation belongs to the owner of its `productOrder`. Another party that they name, such as the customer, gets no access from that.

4. **Owner.** The component sets the owner of a new order, from the one organization that the caller's role covers. A request does not need to name it, and cannot name another. A caller whose roles cover several organizations, or all of them, cannot place an order. The owner never changes after that. The organization's id comes from the permission set, which holds no name, so the owner has none.

5. **Offerings.** A caller can order exactly the offerings that the Product Catalog lets that caller retrieve, also those of another organization. The component asks the catalog with the caller's own token. The catalog has its own roles and permission sets, so the caller needs a role there too, and a token that is also meant for that component.

A request names the customer, with the role `Customer`:

```json
"relatedParty": [{ "id": "CUST-1001", "name": "Priya Shah", "role": "Customer", "@referredType": "Individual" }]
```

The component stores this, and gives the product that it creates the same related parties:

```json
"relatedParty": [
  { "id": "CUST-1001", "name": "Priya Shah", "role": "Customer", "@referredType": "Individual" },
  { "id": "vodafone", "role": "Owner", "@referredType": "Organization" }
]
```

The component does not require a customer. If it does not check access, it stores the related parties as they are sent.

| Case | Response |
|---|---|
| No token, or one that is invalid, expired or for another audience | 401 |
| No role that allows the operation | 403 |
| A list | 200 with only the permitted orders, and `X-Total-Count` for those |
| An order of another organization | 404 |
| A new or changed order that names another owner | 403 |
| A new order from a caller whose roles do not cover exactly one organization | 403, before the catalog or the inventory is called |
| A new order, or a change that adds an item, with an offering that does not exist or that the caller cannot retrieve | 422, the same for both |
| The same, with a token that is not valid for the Product Catalog | 403 |
| The keys or the permission sets cannot be read, or the Product Catalog does not answer | 503 |

**Calls to the inventory** carry a token of the component's own client, and not the caller's. So do calls to the catalog when access is not checked (`off` or `log`), because the caller is not known then. That client needs a role in each of them:

| Component | Permission |
|---|---|
| Product Catalog | `Read` on `ProductOffering`, used only with `off` or `log`. With `enforce` the role still connects the two components, if the Canvas uses Keycloak for that |
| Product Inventory | `ReadWrite` on `Product` |

### Tests

[`tests/access.test.js`](tests/access.test.js) and [`tests/orders.test.js`](tests/orders.test.js) start the API with a real MongoDB on port 27017, and stand-ins for Keycloak, the catalog and the inventory. [`tests/openid-connect.test.js`](tests/openid-connect.test.js) also starts the TMF672 API, and runs both with three kinds of OpenID Connect provider: like Entra ID, like RFC 9068 describes, and like Keycloak. Install the packages of both APIs first:

```bash
(cd ../ProductCatalog/permissionSpecificationSetMicroservice/implementation && npm install)
(cd productOrderingMicroservice/implementation && npm install)
cd tests && npm test
```

## Building Docker Images

The images are published to the `tmforumodacanvas` Docker Hub organization by the
[Build Component Images](../../.github/workflows/build-images.yml) workflow, which reads
[`dockerbuild-config.yaml`](../../dockerbuild-config.yaml):

| Image | Dockerfile |
|-------|------------|
| `tmforumodacanvas/productorderingapi:1.0.4` | `productordering-dockerfile` |
| `tmforumodacanvas/productordercaptureandvalidationmetrics:1.0.0` | `openMetricsMicroservice-dockerfile` |
| `tmforumodacanvas/productorderprocessor:1.0.0` | `productorderprocessor-dockerfile` |
| `tmforumodacanvas/productorderinitialization:1.0.0` | `productorderinitialization-dockerfile` |
| `tmforumodacanvas/productordercaptureandvalidation-roleinitialization:1.0.0` | `roleinitialization-dockerfile` |

To publish a change, bump the image's `version` in `dockerbuild-config.yaml` and in the chart's
`values.yaml`. The pull request builds the changed images, and merging it pushes them for
`linux/amd64` and `linux/arm64`. The workflow fails rather than overwrite an existing tag.

To build an image locally (from the repository root):

```bash
python scripts/images.py build productorderingapi
```

## Running Locally

To run the productOrderingMicroservice locally for development and testing:

1. Start a local MongoDB instance (e.g. via Docker):
   ```bash
   docker run -d -p 27017:27017 mongo:5.0.1
   ```

2. Install dependencies and start the server:
   ```bash
   cd productOrderingMicroservice/implementation
   npm install
   MONGODB_HOST=localhost MONGODB_PORT=27017 MONGODB_DATABASE=tmf COMPONENT_NAME=r1-productordercaptureandvalidation node index.js
   ```

3. The API will be available at `http://localhost:8080/r1-productordercaptureandvalidation/tmf-api/productOrderingManagement/v4/`

The Swagger UI is available at the `/docs` sub-path. When `CANVAS_INFO_HOST_PORT` is not set, the downstream API integration is skipped gracefully — orders are still accepted and stored, but no catalog validation or inventory creation occurs.
