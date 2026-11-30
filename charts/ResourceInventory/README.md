# Example Resource Inventory component

This is an example implementation of a [TM Forum Resource Inventory](https://www.tmforum.org/oda/directory/components-map/production/TMFC012) component (TMFC012).

This folder is the Helm Chart package which you distribute or host in a Helm Chart Repository. The source code is available at [../../source/ResourceInventory](/source/ResourceInventory/). The source README contains all the implementation documentation.

## Functionality

### Core function

In its **core function** it implements:
* The *mandatory* TMF639 Resource Inventory Management Open API, providing CRUD operations for `Resource`, `PhysicalResource` and `LogicalResource` plus a hub endpoint for event subscriptions. Version 4.0.0 and version 5.0.0 run side by side on the same data (see below).
* An *optional* MCP server (`component.MCPServer.enabled: true`) that lets an AI agent list, read, create, update and delete resources. It calls TMF639 v5 when `component.tmf639v5.enabled` is true, otherwise v4.

It *optionally* depends on the TMF634 Resource Catalog Management API (`component.dependentAPIs.enabled: true`), which the Canvas then resolves.

### TMF639 v4 and v5

The component exposes TMF639 v4.0.0 and v5.0.0 as two versions of one API (`resource-inventory-management`, TMF639), so the Canvas creates two ExposedAPIs:

| ExposedAPI | Path | Microservice |
|---|---|---|
| `<release>-resourceinventory-resource-inventory-management-v4` | `/<release>-resourceinventory/tmf-api/resourceInventoryManagement/v4` | `<release>-resourceinventoryapiv4` |
| `<release>-resourceinventory-resource-inventory-management-v5` | `/<release>-resourceinventory/tmf-api/resourceInventory/v5` | `<release>-resourceinventoryapiv5` |

Both read and write the same MongoDB, and every document is stored in the v5 format. So a resource created through one version can be read, changed and deleted through the other, with the same id. The v4 service translates at its persistence boundary. The v5 service stores and returns v5 documents as they are. Each change is sent once to every `/hub` listener, in the listener's own version, whichever API made it.

The two versions don't hold exactly the same information. The [compatibility matrix](https://github.com/tmforum-oda/reference-example-components/blob/master/specs/91-resourceinventory-tmf639-v4-v5/compatibility-matrix.md) lists every difference and what the v4 API does about it:

* **v5-only data read through v4** is left out or shown as a reference. The response carries an `X-TMF-Compatibility-Warning` header that names the resource, the attributes and the matrix row. A v4 PATCH keeps the v5-only data it couldn't see.
* **v4 requests that v5 can't hold** are refused with a TMF `Error`. Its `code` is `TMF639-COMPAT-<status>-<rule>`, and its `message` names the resource, the attribute, the reason and what to do instead. The status is `422` for a v4-only attribute, `409` when a v4 PATCH would delete v5 data, and `400` for a filter that can't be converted.

v5 is on by default. To expose v4 only, set `component.tmf639v5.enabled=false`. Documents are still stored in the v5 format:

```
helm install <release name> <chart> --set component.tmf639v5.enabled=false -n components
```

### Management function

In its **management function** it implements:
* An open metrics endpoint that counts business events (resource create, change and delete events). The Prometheus query to graph resource creation events is:
  ```
  rate(r1_resourceinventory_api_counter{NotificationEvent="ResourceCreationNotification"}[5m])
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

The implementation consists of these microservices:

* **resourceInventoryV4Microservice** — implements TMF639 v4.0.0 (`/resource`, `/physicalResource`, `/logicalResource`). It stores documents in the v5 format and translates at its storage boundary.
* **resourceInventoryV5Microservice** — implements TMF639 v5.0.0 (`/resource`, with `PhysicalResource` and `LogicalResource` as `@type`). Behind `component.tmf639v5.enabled`.
* **openMetricsMicroservice** — counts business events and v4/v5 compatibility outcomes.
* **resourceInventoryInitializationMicroservice** — registers the metrics microservice as a listener on the hub. A Kubernetes Job that runs once.
* **permissionSpecificationSetMicroservice** / **partyRoleMicroservice** — role management (TMF672 or TMF669, conditional on `permissionspec.enabled`).
* **roleInitializationMicroservice** — bootstraps the initial `canvasRole`. A Kubernetes Job that runs once.
* **resourceInventoryMCPServerMicroservice** — the optional MCP server.
* **MongoDB** — the document store.

## Installation

Install this component (assuming `kubectl` is connected to a Kubernetes cluster with an operational ODA Canvas):

```
helm install r1 .\resourceinventory -n components
```

Verify the deployment:

```
kubectl get components -n components
```

Expected output (DEPLOYMENT_STATUS cycles through interim states during deploy):

```
NAME                   DEPLOYMENT_STATUS
r1-resourceinventory   Complete
```

If the deployment fails, refer to the [Troubleshooting Guide](https://github.com/tmforum-oda/oda-ca-docs/tree/master/Troubleshooting-Guide).

## Configuration

You can configure the component by editing `values.yaml` or using `--set` on the command line.

To run TMF639 v4 only:

```
helm install r1 .\resourceinventory --set component.tmf639v5.enabled=false -n components
```

To add the MCP server and the TMF634 dependency:

```
helm install r1 .\resourceinventory --set component.MCPServer.enabled=true --set component.dependentAPIs.enabled=true -n components
```

### Configuration reference

| Variable Name | Default | Explanation |
|---|---|---|
| `component.tmf639v5.enabled` | `true` | Deploy TMF639 v5 alongside v4 (`false`: v4 only, still on the v5-format store) |
| `component.MCPServer.enabled` | `false` | Deploy the MCP server |
| `component.dependentAPIs.enabled` | `false` | Declare the TMF634 Resource Catalog dependency |
| `mongodb.port` | `27017` | Port for the MongoDB instance (host derived from release name) |
| `mongodb.database` | `tmf` | Database name |
| `api.image` | `tmforumodacanvas/resourceinventoryapi:1.0.0` | Docker image for the TMF639 v4 microservice |
| `apiv5.image` | `tmforumodacanvas/resourceinventoryapiv5:1.0.0` | Docker image for the TMF639 v5 microservice |
| `api.otlp.protobuffCollector.url` | `http://observability-opentelemetry-collector...` | OTLP collector endpoint URL |
| `metrics.image` | `tmforumodacanvas/resourceinventorymetrics:1.0.0` | Docker image for the open metrics microservice |
| `mcp.image` | `tmforumodacanvas/resourceinventorymcp:1.0.0` | Docker image for the MCP server |
| `permissionspec.enabled` | `true` | Use TMF672 PermissionSpecificationSet API (set `false` for TMF669 PartyRole) |
