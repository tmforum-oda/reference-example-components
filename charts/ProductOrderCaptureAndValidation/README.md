# Example Product Order Capture And Validation component

This is an example implementation of a [TM Forum Product Order Capture And Validation](https://www.tmforum.org/oda/directory/components-map/core-commerce-management/TMFC002) component.

This folder is the Helm Chart package which you distribute or host in a Helm Chart Repository. This README describes the functionality of the component. The source code is available at [../source/ProductOrderCaptureAndValidation](/source/ProductOrderCaptureAndValidation/). The source file readme contains all the implementation documentation.

## Architecture

![ProductOrderCaptureAndValidation component architecture](ProductOrderCaptureAndValidation-architecture.svg)

The diagram is generated from the Helm chart with the optional features switched on (the dependent APIs and the TMF672 security API). The dependent APIs are on the left and the exposed APIs are on the right, colour-coded by function (core, management, security). The microservices deployed by the chart are shown in the box.

## Functionality

### Core function

In its **core function** it implements:
* The *mandatory* TMF622 Product Ordering Management Open API.
* A *dependent* integration with one or more downstream TMF620 Product Catalog Management Open APIs to validate that product offerings referenced in an order actually exist, and that the user may see them.
* A *dependent* integration with one or more downstream TMF637 Product Inventory Management Open APIs to create product instances once an order is accepted.

When an order is submitted (POST `/productOrder`), the component:
1. Validates each `productOrderItem.productOffering.id` against the downstream Product Catalog. With [role-based access](#role-based-access), the user must be able to retrieve the offering there.
2. If all offerings are valid, sets the order state to `acknowledged` and persists it.
3. For each order item with `action: add`, creates the corresponding product in the downstream Product Inventory.

The dependent API integrations are enabled by default (both TMF620 and TMF637 are mandatory for this component). To disable them (e.g. for standalone testing without downstream systems), set `component.dependentAPIs.enabled=false`:

```
helm install <release name> oda-components/productordercaptureandvalidation --set component.dependentAPIs.enabled=false -n components
```

### Management function

In its **management function** it implements:
* An *optional* metrics API supporting the open metrics standard (formerly the prometheus de-facto standard). This metrics endpoint provides business metrics about Product Ordering operations including:
  - **Event counter**: Tracks the rate of all notification events published from the component (e.g., ProductOrder creation, cancellation, state changes)
  - **Pending orders gauge**: Reports the current count of orders in `acknowledged` state (waiting to be processed)
  - **Completed orders gauge**: Reports the current count of orders in `completed` state (processing finished)

The reference Canvas includes a Prometheus observability service that can scrape the metrics API. Example queries:

```
# Rate of ProductOrder creation events over the last 5 minutes
rate(r1-productordercaptureandvalidation_api_counter{NotificationEvent="ProductOrderCreateEvent"}[5m])

# Current number of pending (acknowledged) orders
r1-productordercaptureandvalidation_pending_orders

# Current number of completed orders
r1-productordercaptureandvalidation_completed_orders
```

* Outbound Open Telemetry events. The component also generates Open-Telemetry events that can either be logged to the console using `otlp.console.enabled:true` or sent to an Open-Telemetry protobuffCollector. You can set this in the `values.yaml` file as follows:

```yaml
  otlp:
    console:
      enabled: false
    protobuffCollector:
      enabled: true
      url: http://observability-opentelemetry-collector.monitoring.svc.cluster.local:4318/v1/traces
```

### Security function

In its **security function** it implements:
* The *optional* TMF672 User Roles and Permissions or the TMF669 Party Role Management Open API for dynamically managed roles. The default is to use TMF672 (TMF669 will be deprecated in the future). The API to use is set in the values file `permissionspec.enabled=true`.

### Role-based access

The TMF622 API and the TMF672 API can check the token of every caller, and limit each caller to the orders of the organizations that their role covers. This is **off by default**, so existing installations keep working. It needs the TMF672 API (`permissionspec.enabled=true`).

```
helm upgrade <release name> oda-components/productordercaptureandvalidation -n components \
  --set security.authorization.mode=enforce
```

It works with any identity provider that supports OpenID Connect and issues its access tokens as JWTs, with the settings that the Canvas provides. See [Settings for your identity provider](#settings-for-your-identity-provider).

1. Give the orders that you have already an owner: a `relatedParty` with the role `Owner` and the `@referredType` `Organization`. Until then, only a role for all organizations sees them. With the checks on, the component sets the owner of each new order itself, from the one organization that the role of the user covers. A role for all organizations can read orders, and cannot place one. A cancellation belongs to the owner of the order that it cancels.
2. Create a permission set for each role in the component's TMF672 API, limited by `organizationId`. While the mode is not `enforce`, this needs no token. The [source README](../../source/ProductOrderCaptureAndValidation/README.md#role-based-access) has the format and the rules.
3. If callers already use the API, install with `mode=log` first. The APIs then write what they would refuse to their logs, and refuse nothing.
4. Give everyone who places orders a role in the Product Catalog that can read the offerings that they may order, if it checks tokens too. Their tokens must also contain that component in `aud`. The component looks up each offering with the user's own token, so users can order exactly the offerings that they can retrieve, whoever owns them. `mode=log` does not report the offerings that this would refuse.
5. Change to `mode=enforce`.
6. In the identity provider, give the role `permissionsAdministrator` on the component's client to whoever manages the permission sets. If the component was already installed, add the role to the client yourself first: the Canvas's component operator does not pass on roles that an upgrade adds.

#### Settings for your identity provider

The component knows only OpenID Connect, and gets the provider's details from a ConfigMap that the Canvas writes. Until it exists, every request with a token gets a 503. [Settings for your identity provider](../../docs/identity-provider.md) lists the settings, how to override them, and the values for Entra ID.

**Orders look up offerings with the user's own token**, so that token must be valid for the Product Catalog too. A token from Entra ID has one audience. Both components must therefore accept the same `audience`, or else every order gets a 403.

With `mode=enforce`, the chart also makes its Services `ClusterIP` instead of `NodePort`, because a NodePort lets callers go around the gateway. To turn the checks off again, set the mode to `off`, after deleting the permission set of the Canvas role: the job that creates it runs again.

**Events.** A listener receives only the events that the roles of whoever registered it may read. The component looks these roles up for each event, with a token of its own, as [Calling other components](#calling-other-components) describes. Until the Canvas's credentials operator has created the Secret, registered listeners receive nothing. Requests and the component's own metrics do not depend on it.

**What is not protected yet.** Do not rely on `enforce` alone where callers are not trusted:

* The component writes to the inventory as itself. It checks that the caller may create the order, and not that the caller may create products there.
* The order processor works directly on the component's database. It has no API, and changes only the state of an order.
* Anyone who can reach the TMF672 API can register a listener, because the Canvas does so without a token. Listeners learn which role changed, but not what it may do.
* The metrics endpoint needs no token. It shows how many events and orders there are, and nothing about them.
* MongoDB has no password, so anything inside the cluster can read it, including the permission sets.
* The TMF669 API (`permissionspec.enabled=false`) has no checks. The chart refuses to turn the checks on with it.

### Calling other components

The component writes to the Product Inventory as itself, and not as the person whose request it is handling. It reads the Product Catalog with that person's token when `security.authorization.mode` is `enforce`, because the catalog decides which offerings that person may see. In the other modes it reads the catalog as itself too. The Canvas creates a client for every component at the identity provider, and its [credentials operator](https://github.com/tmforum-oda/oda-canvas/tree/main/source/operators/TMFOP004-Credentials-Management) writes that client's id and secret to the Secret `<release name>-<component name>-secret`. The component signs in with them, and adds the token to those calls.

1. Install the credentials operator. It has its own Helm chart.
2. The token endpoint comes from the Canvas too. Some providers need a scope for each called API, see [Settings for your identity provider](#settings-for-your-identity-provider). Check that the called component accepts the issuer of these tokens, because some providers name the address where the component signed in.
3. In the identity provider, give the service account of this component's client a role on the client of the component that it calls. That role needs a permission set in the other component. With the Canvas's Keycloak-based dependency operator, giving the role also connects the two components.

For these calls, the other component decides what this component may do, and does not see who the person is, so this component must check what the person may ask for. Without a token endpoint or the Secret, calls have no token, and a component that checks tokens refuses them. The Secret can be created later: the pods do not need a restart.

## Microservices

The implementation consists of 7 microservices:

* **productOrderingMicroservice** — implements the TMF622 Product Ordering Management Open API. Stores ProductOrder and CancelProductOrder resources in MongoDB, validates orders against a downstream Product Catalog, creates products in a downstream Product Inventory, and publishes events to registered listeners.
* **roleInitializationMicroservice** — bootstraps the initial PermissionSpecificationSet (TMF672) or PartyRole (TMF669) on first deploy. Deployed as a Kubernetes Job that runs once.
* **productOrderInitializationMicroservice** — registers the metrics microservice as a listener for product ordering business events. Deployed as a Kubernetes Job that runs once.
* **productOrderProcessorMicroservice** — background processor that continuously fulfills Product Orders. Polls MongoDB every 5 seconds for orders in `acknowledged` state, transitions them to `inProgress` and processes them asynchronously (~10 seconds per order), then marks them as `completed`. Uses atomic MongoDB operations to ensure each order is processed exactly once across multiple processor replicas.
* **openMetricsMicroservice** — implements the Prometheus/OpenMetrics endpoint that counts TMF622 business events received via the hub.
* **MongoDB** — a simple MongoDB deployment used as the backing store for all API resources.
* **Role management microservice** — implements either the TMF672 User Roles and Permissions API (default) or the TMF669 Party Role Management API.

## Installation

Install this component (assuming the kubectl config is connected to a Kubernetes cluster with an operational ODA Canvas) using:

```
helm install r1 .\productordercaptureandvalidation -n components
```

You can test the component has deployed successfully using:

```
kubectl get components -n components
```

You should get an output like:

```
NAME                                    DEPLOYMENT_STATUS
r1-productordercaptureandvalidation     Complete
```

The `DEPLOYMENT_STATUS` will cycle through a number of interim states as part of the deployment. If the deployment fails, refer to the [Troubleshooting-Guide](https://github.com/tmforum-oda/oda-ca-docs/tree/master/Troubleshooting-Guide).

To disable the downstream Product Catalog and Product Inventory dependent API integrations (e.g. for standalone testing):

```
helm install r1 .\productordercaptureandvalidation --set component.dependentAPIs.enabled=false -n components
```

## Configuration

You can configure the following aspects of the component by changing the values in `values.yaml`, or by using `--set` on the command line.

| Variable Name | Default | Explanation |
|---|---|---|
| `mongodb.port` | `27017` | The port to connect to the MongoDB instance. The host is derived from the release name. |
| `mongodb.database` | `tmf` | The database name to connect to in MongoDB. |
| `api.image` | `tmforumodacanvas/productorderingapi:1.0.4` | The image for the TMF622 Product Ordering API microservice. |
| `api.otlp.console.enabled` | `false` | Whether OpenTelemetry traces are logged to the console instead of being sent to the collector. |
| `api.otlp.protobuffCollector.enabled` | `true` | Whether OpenTelemetry traces are sent to the OTL Collector. Does not apply if `api.otlp.console.enabled` is `true`. |
| `api.otlp.protobuffCollector.url` | `http://observability-opentelemetry-collector.monitoring.svc.cluster.local:4318/v1/traces` | The URL of the OTL Collector endpoint. |
| `processor.image` | `tmforumodacanvas/productorderprocessor:1.0.0` | The image for the product order processor microservice. |
| `processor.replicas` | `1` | The number of processor replicas to deploy. Uses MongoDB atomic operations to ensure orders are processed exactly once across multiple replicas. |
| `metrics.image` | `tmforumodacanvas/productordercaptureandvalidationmetrics:1.0.0` | The image for the OpenMetrics microservice. |
| `permissionspec.enabled` | `true` | When `true`, deploys the TMF672 Permission Specification Set API. When `false`, deploys the TMF669 Party Role API. |
| `permissionspec.image` | `tmforumodacanvas/permissionspecapi:1.0.5` | The image for the TMF672 Permission Specification Set microservice. |
| `partyrole.image` | `tmforumodacanvas/partyroleapi:1.0.0` | The image for the TMF669 Party Role microservice (used when `permissionspec.enabled=false`). |
| `component.dependentAPIs.enabled` | `true` | When `true`, declares the TMF620 and TMF637 dependent APIs in the Component CRD so the Canvas can wire up downstream connections. Both are mandatory for order validation and inventory creation. |
| `component.dependentAPIs.rejectUnauthorizedCertificates` | `false` | When `true`, the API microservice will reject self-signed TLS certificates from downstream APIs. |
| `security.authorization.mode` | `off` | Role-based access: `off`, `log` or `enforce` |
| `security.authorization.configMapName` | `<release name>-<component name>-identity` | The ConfigMap with the identity provider's settings, which the Canvas's identity operator writes |
| `security.authorization.issuer`, `discoveryUrl`, `jwksUrl`, `rolesClaim`, `audience` | empty | Override one key of that ConfigMap. See [Settings for your identity provider](#settings-for-your-identity-provider) |
| `security.authorization.administratorRole` | `permissionsAdministrator` | The only role that may change the permission sets. It can always read them all |
| `security.componentClient.tokenUrl`, `scope` | empty | Override one key of that ConfigMap |
| `security.componentClient.scopes` | `{}` | Override the scope of an API that the component calls, by the name of the dependent API: `downstreamproductcatalog`, `downstreamproductinventory` |
| `security.componentClient.secretName` | `<release name>-<component name>-secret` | Secret with `client_id` and `client_secret` of the component's own client |
| `canvasinfo.host` | `info.canvas.svc.cluster.local` | The Canvas Info service hostname used to discover dependent API URLs at runtime. |
| `canvasinfo.basepath` | `/` | The base path for the Canvas Info Service Inventory API. |
