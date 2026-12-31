# Example Party Management component

This is an example implementation of a [TM Forum Party Management](https://www.tmforum.org/oda/directory/components-map/party-management/TMFC028) component (TMFC028).

This folder is the Helm Chart package which you distribute or host in a Helm Chart Repository. The source code is available at [../../source/PartyManagement](/source/PartyManagement/). The source README contains all the implementation documentation.

## Architecture

![PartyManagement component architecture](PartyManagement-architecture.svg)

The diagram is generated from the Helm chart with the optional features switched on (the TMF672 security API). The dependent APIs are on the left and the exposed APIs are on the right, colour-coded by function (core, management, security). The microservices deployed by the chart are shown in the box.

## Functionality

### Core function

In its **core function** it implements:
* The *mandatory* TMF632 Party Management Open API, providing CRUD operations for `Individual` and `Organization` resources plus a hub endpoint for event subscriptions.

### Management function

In its **management function** it implements:
* An open metrics endpoint that counts business events (Individual and Organization create/update/delete). The Prometheus query to graph organization creation events is:
  ```
  rate(r1_partymanagement_api_counter{NotificationEvent="OrganizationCreateEvent"}[5m])
  ```

* Outbound Open Telemetry events. Configure in `values.yaml`:
  ```yaml
  api:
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

### Calling other components

The component calls the APIs that it depends on as itself, and not as the person whose request it is handling. The Canvas creates a client for every component at the identity provider, and its [credentials operator](https://github.com/tmforum-oda/oda-canvas/tree/main/source/operators/TMFOP004-Credentials-Management) writes that client's id and secret to the Secret `<release name>-<component name>-secret`. The component signs in with them, and adds the token to its calls.

1. Install the credentials operator. It has its own Helm chart.
2. The token endpoint comes from the Canvas too. Some providers need a scope for each called API, see [Settings for your identity provider](../../docs/identity-provider.md). Check that the called component accepts the issuer of these tokens, because some providers name the address where the component signed in.
3. In the identity provider, give the service account of this component's client a role on the client of the component that it calls. That role needs a permission set in the other component. With the Canvas's Keycloak-based dependency operator, giving the role also connects the two components.

The other component decides what this component may do, and does not see who the person is, so this component must check what the person may ask for. Without a token endpoint or the Secret, calls have no token, and a component that checks tokens refuses them. The Secret can be created later: the pods do not need a restart.

## Microservices

The implementation consists of 5 microservices:

* **partyManagementMicroservice** — implements the TMF632 Party Management Open API (Individual and Organization resources).
* **permissionSpecificationSetMicroservice** / **partyRoleMicroservice** — role management microservice (TMF672 or TMF669, conditional on `permissionspec.enabled`).
* **roleInitializationMicroservice** — bootstraps the initial `canvasRole` PermissionSpecificationSet/PartyRole. Deployed as a Kubernetes Job that runs once on initialisation.
* **openMetricsMicroservice** — implements the open metrics API, counts business events published by the Party Management API.
* **partyManagementInitializationMicroservice** — registers the metrics microservice as a listener on the Party Management hub. Deployed as a Kubernetes Job that runs once on initialisation.
* **MongoDB** — shared document store for all microservices.

## Installation

Install this component (assuming `kubectl` is connected to a Kubernetes cluster with an operational ODA Canvas):

```
helm install r1 .\partymanagement -n components
```

Verify the deployment:

```
kubectl get components -n components
```

Expected output (DEPLOYMENT_STATUS cycles through interim states during deploy):

```
NAME                  DEPLOYMENT_STATUS
r1-partymanagement    Complete
```

If the deployment fails, refer to the [Troubleshooting Guide](https://github.com/tmforum-oda/oda-ca-docs/tree/master/Troubleshooting-Guide).

## Configuration

You can configure the component by editing `values.yaml` or using `--set` on the command line.

To use the TMF669 Party Role API instead of TMF672:

```
helm install r1 .\partymanagement --set permissionspec.enabled=false -n components
```

### Configuration reference

| Variable Name | Default | Explanation |
|---|---|---|
| `mongodb.port` | `27017` | Port for the MongoDB instance (host derived from release name) |
| `mongodb.database` | `tmf` | Database name |
| `api.image` | `tmforumodacanvas/partymanagementapi:1.0.2` | Docker image for the Party Management API microservice |
| `api.otlp.console.enabled` | `false` | Log OpenTelemetry traces to console |
| `api.otlp.protobuffCollector.enabled` | `true` | Send OpenTelemetry traces to the OTLP collector |
| `api.otlp.protobuffCollector.url` | `http://observability-opentelemetry-collector...` | OTLP collector endpoint URL |
| `metrics.image` | `tmforumodacanvas/partymanagementmetrics:1.0.0` | Docker image for the open metrics microservice |
| `permissionspec.enabled` | `true` | Use TMF672 PermissionSpecificationSet API (set `false` for TMF669 PartyRole) |
| `permissionspec.image` | `tmforumodacanvas/permissionspecapi:1.0.0` | Docker image for the TMF672 role management microservice |
| `partyrole.image` | `tmforumodacanvas/partyroleapi:1.0.0` | Docker image for the TMF669 role management microservice |
| `security.componentClient.tokenUrl`, `scope` | empty | Override what the Canvas says about the identity provider. See [Settings for your identity provider](../../docs/identity-provider.md) |
| `security.componentClient.scopes` | `{}` | Override the scope of an API that the component calls, by the name of the dependent API |
| `security.componentClient.secretName` | `<release name>-<component name>-secret` | Secret with `client_id` and `client_secret` of the component's own client |
