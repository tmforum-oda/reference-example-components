# Example Service Catalog Management component

This is an example implementation of a [TM Forum Service Catalog Management](https://www.tmforum.org/oda/directory/components-map/production/TMFC006) component (TMFC006).

This folder is the Helm Chart package which you distribute or host in a Helm Chart Repository. The source code is available at [../../source/ServiceCatalogManagement](/source/ServiceCatalogManagement/). The source README contains all the implementation documentation.

## Architecture

![ServiceCatalogManagement component architecture](ServiceCatalogManagement-architecture.svg)

The diagram is generated from the Helm chart with the optional features switched on (the MCP server, the dependent APIs, the process flow API and the TMF672 security API). The dependent APIs are on the left and the exposed APIs are on the right, colour-coded by function (core, management, security). The microservices deployed by the chart are shown in the box.

## Functionality

### Core function

In its **core function** it implements:
* The *mandatory* TMF633 Service Catalog Management Open API, providing CRUD operations for `ServiceCatalog`, `ServiceCategory`, `ServiceCandidate`, and `ServiceSpecification` resources plus a hub endpoint for event subscriptions.
* The *mandatory* TMF657 Service Quality Management Open API.
* The *optional* TMF701 Process Flow Management Open API (disabled by default).

To enable Process Flow Management:

```
helm install <release name> oda-components/servicecatalogmanagement --set processflow.enabled=true -n components
```

The Service Catalog component includes a Model Context Protocol (MCP) server that exposes the Service Catalog API as a *tool* towards an AI Agent. This feature is **enabled by default**. You can disable it by setting `component.MCPServer.enabled=false`:

```
helm install <release name> oda-components/servicecatalogmanagement --set component.MCPServer.enabled=false -n components
```

### Management function

In its **management function** it implements:
* An open metrics endpoint that counts business events (ServiceCatalog, ServiceCategory, ServiceCandidate, ServiceSpecification create/update/delete). The Prometheus query to graph service catalog creation events is:
  ```
  rate(servicecatalogmanagement_api_counter{NotificationEvent="ServiceCatalogCreateEvent"}[5m])
  ```
  Prometheus from the Canvas observability stack collects it when the Canvas API operator is set to `ServiceMonitor`. The operator creates the ServiceMonitor with the component, so changing that setting has no effect on a component that is already installed.

* Outbound Open Telemetry events. Configure in `values.yaml`:
  ```yaml
  svcatapi:
    otlp:
      console:
        enabled: false
      protobuffCollector:
        enabled: true
        url: http://observability-opentelemetry-collector.monitoring.svc.cluster.local:4318/v1/traces
  ```

### Security function

In its **security function** it implements:
* The *default* TMF672 User Roles and Permissions API (`permissionspec.enabled: true`) for dynamically managed roles.
* The *alternative* TMF669 Party Role Management API (set `permissionspec.enabled: false`).

### Role-based access

The Service Catalog API, its MCP server, the Service Quality Management API and the TMF672 API can limit each caller to the catalogs of the organizations that their role covers. This is **off by default**, so existing installations keep working. It needs the TMF672 API (`permissionspec.enabled=true`).

```
helm upgrade <release name> oda-components/servicecatalogmanagement -n components \
  --set security.authorization.mode=log
```

1. Give each catalog an owner: a `relatedParty` with the role `Owner` and the `@referredType` `Organization`.
2. Create a permission set for each role in the component's TMF672 API, limited by `organizationId`. Until step 4 this needs no token. The [source README](../../source/ServiceCatalogManagement/README.md#role-based-access) has the format and the rules.
3. Install with `mode=log`. The APIs then write what they would allow or refuse to their logs, and refuse nothing.
4. Change to `mode=enforce`.
5. In the identity provider, give the role `permissionsAdministrator` on the component's client to whoever manages the permission sets. From now on, only they can change them, and everyone else can read only the sets of their own roles, unless a role has a permission on `PermissionSpecificationSet`. If the component was already installed, add the role to the client yourself first: the Component declares it, but the Canvas's component operator does not pass on roles that an upgrade adds.

To try this out with ready-made roles, users and catalogs, use the [access control test data](../../source/ServiceCatalogManagement/tests/AccessControl/README.md).

The component works with any identity provider that supports OpenID Connect and issues its access tokens as JWTs. The Canvas provides the settings, so the chart needs none. See [Settings for your identity provider](../../docs/identity-provider.md).

With `mode=enforce`, the chart also makes its Services `ClusterIP` instead of `NodePort`, because a NodePort lets callers go around the gateway and reach MongoDB directly.

**Events.** A listener receives only the events that the roles of whoever registered it may read. The component looks these roles up for each event, with a token of its own, as [Calling other components](#calling-other-components) describes. Until the Canvas's credentials operator has created the Secret, registered listeners receive nothing. Requests and the component's own metrics do not depend on it.

**What is not protected yet.** Do not rely on `enforce` alone where callers are not trusted:

* Anyone who can reach the TMF672 API can register a listener, because the Canvas does so without a token. Listeners learn which role changed, but not what it may do.
* The TMF701 Process Flow Management API, which is off by default, does not check tokens.
* MongoDB has no password, so anything inside the cluster can read it, including the permission sets.

### Calling other components

The component calls the APIs that it depends on as itself, and not as the person whose request it is handling. The Canvas creates a client for every component at the identity provider, and its [credentials operator](https://github.com/tmforum-oda/oda-canvas/tree/main/source/operators/TMFOP004-Credentials-Management) writes that client's id and secret to the Secret `<release name>-<component name>-secret`. The component signs in with them, and adds the token to its calls.

1. Install the credentials operator. It has its own Helm chart.
2. The token endpoint comes from the Canvas too. Some providers need a scope for each called API, see [Settings for your identity provider](../../docs/identity-provider.md). Check that the called component accepts the issuer of these tokens, because some providers name the address where the component signed in.
3. In the identity provider, give the service account of this component's client a role on the client of the component that it calls. That role needs a permission set in the other component. With the Canvas's Keycloak-based dependency operator, giving the role also connects the two components.

The other component decides what this component may do, and does not see who the person is, so this component must check what the person may ask for. Without a token endpoint or the Secret, calls have no token, and a component that checks tokens refuses them. The Secret can be created later: the pods do not need a restart.

## Microservices

The implementation consists of 7 microservices:

* **serviceCatalogMicroservice** — implements the TMF633 Service Catalog Management Open API (ServiceCatalog, ServiceCategory, ServiceCandidate, ServiceSpecification resources).
* **serviceQualityManagementMicroservice** — implements the TMF657 Service Quality Management Open API.
* **processFlowMicroservice** — implements the TMF701 Process Flow Management Open API (conditional on `processflow.enabled`).
* **permissionSpecificationSetMicroservice** / **partyRoleMicroservice** — role management microservice (TMF672 or TMF669, conditional on `permissionspec.enabled`).
* **roleInitializationMicroservice** — bootstraps the initial `canvasRole` PermissionSpecificationSet/PartyRole. Deployed as a Kubernetes Job that runs once on initialisation.
* **openMetricsMicroservice** — implements the open metrics API, counts business events published by the Service Catalog API.
* **serviceCatalogInitializationMicroservice** — registers the metrics microservice as a listener on the Service Catalog hub. Deployed as a Kubernetes Job that runs on every install and upgrade.
* **MCPServerMicroservice** — MCP server providing AI agent access to the TMF633 Service Catalog API tools (conditional on `component.MCPServer.enabled`).
* **MongoDB** — shared document store for all microservices.

## Installation

Install this component (assuming `kubectl` is connected to a Kubernetes cluster with an operational ODA Canvas):

```
helm install r1 .\servicecatalogmanagement -n components
```

Verify the deployment:

```
kubectl get components -n components
```

Expected output (DEPLOYMENT_STATUS cycles through interim states during deploy):

```
NAME                            DEPLOYMENT_STATUS
r1-servicecatalogmanagement     Complete
```

If the deployment fails, refer to the [Troubleshooting Guide](https://github.com/tmforum-oda/oda-ca-docs/tree/master/Troubleshooting-Guide).

## Configuration

You can configure the component by editing `values.yaml` or using `--set` on the command line.

To use the TMF669 Party Role API instead of TMF672:

```
helm install r1 .\servicecatalogmanagement --set permissionspec.enabled=false -n components
```

### Configuration reference

| Variable Name | Default | Explanation |
|---|---|---|
| `mongodb.port` | `27017` | Port for the MongoDB instance (host derived from release name) |
| `mongodb.database` | `tmf` | Database name |
| `svcatapi.image` | `tmforumodacanvas/servicecatalogapi:1.0.6` | Docker image for the Service Catalog API microservice |
| `svcatapi.otlp.console.enabled` | `false` | Log OpenTelemetry traces to console |
| `svcatapi.otlp.protobuffCollector.enabled` | `true` | Send OpenTelemetry traces to the OTLP collector |
| `svcatapi.otlp.protobuffCollector.url` | `http://observability-opentelemetry-collector...` | OTLP collector endpoint URL |
| `svcqualapi.image` | `tmforumodacanvas/servicequalityapi:1.0.4` | Docker image for the Service Quality Management API microservice |
| `processflow.enabled` | `false` | Deploy the TMF701 Process Flow Management API microservice |
| `processflow.image` | `tmforumodacanvas/processflowapi:1.0.3` | Docker image for the Process Flow API microservice |
| `component.MCPServer.enabled` | `true` | Deploy the MCP server for AI agent access to the Service Catalog API |
| `mcp.image` | `tmforumodacanvas/servicecatalogmcp:1.0.2` | Docker image for the MCP server microservice |
| `metrics.image` | `tmforumodacanvas/servicecatalogmetrics:1.0.1` | Docker image for the open metrics microservice |
| `permissionspec.enabled` | `true` | Use TMF672 PermissionSpecificationSet API (set `false` for TMF669 PartyRole) |
| `permissionspec.image` | `tmforumodacanvas/permissionspecapi:1.0.5` | Docker image for the TMF672 role management microservice |
| `security.authorization.mode` | `off` | Role-based access: `off`, `log` or `enforce` |
| `security.authorization.configMapName` | `<release name>-<component name>-identity` | The ConfigMap with the identity provider's settings, which the Canvas's identity operator writes |
| `security.authorization.issuer`, `discoveryUrl`, `jwksUrl`, `rolesClaim`, `audience` | empty | Override one key of that ConfigMap. See [Settings for your identity provider](../../docs/identity-provider.md) |
| `security.authorization.administratorRole` | `permissionsAdministrator` | The only role that may change the permission sets. It can always read them all |
| `security.componentClient.tokenUrl`, `scope` | empty | Override what the Canvas says about the identity provider. See [Settings for your identity provider](../../docs/identity-provider.md) |
| `security.componentClient.scopes` | `{}` | Override the scope of an API that the component calls, by the name of the dependent API |
| `security.componentClient.secretName` | `<release name>-<component name>-secret` | Secret with `client_id` and `client_secret` of the component's own client |
| `partyrole.image` | `tmforumodacanvas/partyroleapi:1.0.1` | Docker image for the TMF669 role management microservice |
