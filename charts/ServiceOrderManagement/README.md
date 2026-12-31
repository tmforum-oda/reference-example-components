# Example ServiceOrderManagement component

A reference example implementation of [TMFC007 - Service Order Management](https://www.tmforum.org/oda/open-digital-architecture/oda-component-directory/).

## Architecture

![ServiceOrderManagement component architecture](ServiceOrderManagement-architecture.svg)

The diagram is generated from the Helm chart with the optional features switched on (the MCP server, the dependent APIs and the TMF672 security API). The dependent APIs are on the left and the exposed APIs are on the right, colour-coded by function (core, management, security). The microservices deployed by the chart are shown in the box.

## Functionality

### Core function

The component implements the TMF641 Service Ordering Management API which enables:
- Creating and managing service orders for Customer-Facing-Service (CFS) delivery
- Tracking service order lifecycle states (acknowledged, inProgress, completed, failed, etc.)
- Requesting service order cancellations via the CancelServiceOrder resource
- Registering event listeners via the hub endpoint for real-time notifications

**Mandatory exposed API:**
- **TMF641 Service Ordering Management** — `serviceOrder` and `cancelServiceOrder` resources

Install with defaults:
```
helm install <release name> oda-components/serviceordermanagement -n components
```

### Management function

The component exposes a Prometheus/OpenMetrics endpoint on port 4000 that counts business events published by the Service Ordering API (serviceOrderCreateEvent, serviceOrderStateChangeEvent, serviceOrderDeleteEvent, etc.).

Open Telemetry tracing is also supported. Enable the protobuf collector in `values.yaml`:
```yaml
api:
  otlp:
    protobuffCollector:
      enabled: true
      url: http://observability-opentelemetry-collector.monitoring.svc.cluster.local:4318/v1/traces
```

### Security function

The component conditionally deploys either TMF672 PermissionSpecificationSet API (`permissionspec.enabled: true`, default) or TMF669 PartyRole API (`permissionspec.enabled: false`).

### Calling other components

The component calls the APIs that it depends on as itself, and not as the person whose request it is handling. The Canvas creates a client for every component at the identity provider, and its [credentials operator](https://github.com/tmforum-oda/oda-canvas/tree/main/source/operators/TMFOP004-Credentials-Management) writes that client's id and secret to the Secret `<release name>-<component name>-secret`. The component signs in with them, and adds the token to its calls.

1. Install the credentials operator. It has its own Helm chart.
2. The token endpoint comes from the Canvas too. Some providers need a scope for each called API, see [Settings for your identity provider](../../docs/identity-provider.md). Check that the called component accepts the issuer of these tokens, because some providers name the address where the component signed in.
3. In the identity provider, give the service account of this component's client a role on the client of the component that it calls. That role needs a permission set in the other component. With the Canvas's Keycloak-based dependency operator, giving the role also connects the two components.

The other component decides what this component may do, and does not see who the person is, so this component must check what the person may ask for. Without a token endpoint or the Secret, calls have no token, and a component that checks tokens refuses them. The Secret can be created later: the pods do not need a restart.

## Microservices

- **serviceOrderManagementMicroservice** — Node.js implementation of TMF641 Service Ordering Management API; stores service orders in MongoDB and publishes events to registered listeners
- **serviceOrderManagementInitializationMicroservice** — One-time job that registers the metrics microservice as an event listener on the hub endpoint
- **roleInitializationMicroservice** — One-time job that creates the initial role in the permission/partyrole API on startup
- **openMetricsMicroservice** — Prometheus/OpenMetrics endpoint that counts business events from the Service Ordering API
- **serviceOrderManagementMCPServerMicroservice** — Python/FastMCP server providing AI agent access to service order and cancel service order resources (optional, enable with `component.MCPServer.enabled: true`)

## Installation

```bash
helm install r1 .\serviceordermanagement -n components
```

Verify deployment:
```bash
kubectl get components -n components
```

Expected output:
```
NAME                             TYPE        DEPLOYMENT_STATUS
r1-serviceordermanagement        Component   Complete
```

## Configuration

| Variable Name | Default | Explanation |
|---|---|---|
| `mongodb.port` | `27017` | MongoDB port |
| `mongodb.database` | `tmf` | MongoDB database name |
| `api.image` | `tmforumodacanvas/serviceorderapi:1.0.3` | Docker image for the TMF641 API microservice |
| `api.otlp.console.enabled` | `false` | Enable OTLP console exporter for tracing |
| `api.otlp.protobuffCollector.enabled` | `true` | Enable OTLP protobuf collector for tracing |
| `api.otlp.protobuffCollector.url` | `http://...` | URL of the OTLP protobuf collector |
| `metrics.image` | `tmforumodacanvas/serviceordermanagementmetrics:1.0.0` | Docker image for the metrics microservice |
| `permissionspec.enabled` | `true` | Use TMF672 PermissionSpecificationSet API (true) or TMF669 PartyRole API (false) |
| `component.MCPServer.enabled` | `false` | Deploy the MCP server for AI agent access |
| `component.dependentAPIs.enabled` | `false` | Enable dependent API declarations in the Component CRD |
| `security.componentClient.tokenUrl`, `scope` | empty | Override what the Canvas says about the identity provider. See [Settings for your identity provider](../../docs/identity-provider.md) |
| `security.componentClient.scopes` | `{}` | Override the scope of an API that the component calls, by the name of the dependent API |
| `security.componentClient.secretName` | `<release name>-<component name>-secret` | Secret with `client_id` and `client_secret` of the component's own client |
