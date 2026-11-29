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

### Upgrading to chart 1.0.4

Chart 1.0.4 renames the TMF632 v4 API deployment and service from `<release>-partymanagementapi` to `<release>-partymanagementapiv4`. This gets them ready for TMF632 v5, which will run beside v4 as `<release>-partymanagementapiv5`. The ExposedAPI keeps its name, so the Canvas updates its route rather than recreating it.

- The upgrade replaces the v4 deployment rather than rolling it, so the v4 API is briefly unavailable while the new pod starts.
- The initialization Job is now `<release>-partymgmtinit`, and it reads the v4 API URL from `TMF632_V4_API_URL`, which the chart sets. A Job's pod template can't be changed, so the upgrade replaces the Job and it runs again. The v4 API (image 1.0.1) returns an existing listener when the same callback registers again, so the metrics microservice still gets each event once.
- Image 1.0.1 also fixes `PATCH /individual/{id}` and `PATCH /organization/{id}`. They returned 500, and stored the change under a new `id` and a wrong `href`, so the resource could no longer be read by its old id. PATCH now keeps the `id` and `href`, returns the updated resource, and returns 404 for an unknown id. A resource that an earlier PATCH re-keyed keeps its new `id`.
- Anything outside the chart that calls the v4 service by its old name has to use `<release>-partymanagementapiv4`, or better, the ExposedAPI URL.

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
| `api.image` | `tmforumodacanvas/partymanagementapi:1.0.1` | Docker image for the Party Management API microservice |
| `api.otlp.console.enabled` | `false` | Log OpenTelemetry traces to console |
| `api.otlp.protobuffCollector.enabled` | `true` | Send OpenTelemetry traces to the OTLP collector |
| `api.otlp.protobuffCollector.url` | `http://observability-opentelemetry-collector...` | OTLP collector endpoint URL |
| `metrics.image` | `tmforumodacanvas/partymanagementmetrics:1.0.0` | Docker image for the open metrics microservice |
| `permissionspec.enabled` | `true` | Use TMF672 PermissionSpecificationSet API (set `false` for TMF669 PartyRole) |
| `permissionspec.image` | `tmforumodacanvas/permissionspecapi:1.0.0` | Docker image for the TMF672 role management microservice |
| `partyrole.image` | `tmforumodacanvas/partyroleapi:1.0.0` | Docker image for the TMF669 role management microservice |
