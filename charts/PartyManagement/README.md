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

### TMF632 v4 and v5

The component exposes TMF632 v4.0.0 and v5.0.0 as two versions of one API (`party-management`, TMF632), so the Canvas creates two ExposedAPIs:

| ExposedAPI | Path | Microservice |
|---|---|---|
| `<release>-partymanagement-party-management-v4` | `/<release>-partymanagement/tmf-api/party/v4` | `<release>-partymanagementapiv4` |
| `<release>-partymanagement-party-management-v5` | `/<release>-partymanagement/tmf-api/partyManagement/v5` | `<release>-partymanagementapiv5` |

Both read and write the same MongoDB, and every document is stored in the v5 format. So a resource created through one version can be read, changed and deleted through the other, with the same id. The v4 service translates at its persistence boundary. The v5 service stores and returns v5 documents as they are. Each change is sent once to every `/hub` listener, in the listener's own version, whichever API made it.

The two versions don't hold exactly the same information. The [compatibility matrix](https://github.com/tmforum-oda/reference-example-components/blob/master/specs/00-partymanagement-tmf632-v4-v5/compatibility-matrix.md) lists every difference and what the v4 API does about it:

* **v5-only data read through v4** is left out or shown as a reference. The response carries an `X-TMF-Compatibility-Warning` header that names the resource, the attributes and the matrix row. A v4 PATCH keeps the v5-only data it couldn't see.
* **v4 requests that v5 can't hold** are refused with a TMF `Error`. Its `code` is `TMF632-COMPAT-<status>-<rule>`, and its `message` names the resource, the attribute, the reason and what to do instead. The status is `422` for a v4-only attribute, `409` when a v4 PATCH would delete v5 data, and `400` for a filter that can't be converted.
* **Existing v4 data** is migrated to the v5 format once, when the v4 service starts. Running the migration again does nothing.
  * v4-only attributes that v5 can't hold are moved, with their values, to a `MigrationQuarantine` collection for review.
  * Documents that can't be converted are left as they are and logged. v4 still serves them, and v5 answers `500 TMF632-V5-500-UNMIGRATED` for them, saying why.
  * A document written in the v4 format after the migration (for example, by the previous v4 pod during a rolling upgrade) is converted by the v5 API the first time it reads it.

The TMF632 differences a v4 client is most likely to notice:

* **Contact media** become v5 subtypes chosen from `mediumType`: `EmailContactMedium`, `PhoneContactMedium`, `FaxContactMedium`, `GeographicAddressContactMedium` or `SocialContactMedium`. The `characteristic` attributes move into the subtype. v5 has no `mediumType`, so a v4 read gives `email`, `phone`, `fax`, `postal` or `social`: a contact medium sent as `mobile` reads back as `phone`, and the write response carries a `W-CONTACTMEDIUM-TYPE` warning. A contact medium whose `characteristic` has attributes of two media (for example `emailAddress` and `phoneNumber`) is refused with `422 TMF632-COMPAT-422-CONTACTMEDIUM-TYPE`.
* **`fullName`** is v5 `name`, and **`externalReference`** entries are v5 `ExternalIdentifier`s: `name` is `id`, and `externalReferenceType` is `externalIdentifierType`.
* **`@type`, `@baseType` and `@schemaLocation`** on `disability`, `languageAbility`, `otherName` and `skill` entries, and `@referredType` on a tax exemption's `taxDefinition`, are accepted and not stored. v5 has nowhere to put them.
* **Characteristics without a `name` or `value`:** v4 requires both, and v5 neither. A v4 read leaves out a characteristic a v5 client stored without them, and the response carries a `W-V4REQUIRED-MISSING` warning. A v4 PATCH of `partyCharacteristic` keeps it, after the entries the patch sends.

v5 is on by default. To expose v4 only, set `component.tmf632v5.enabled=false`. Documents are still stored in the v5 format:

```
helm install <release name> <chart> --set component.tmf632v5.enabled=false -n components
```

When upgrading from an earlier chart, don't use `--reuse-values`. It keeps only the old values, which have no `component.tmf632v5` or `apiv5`, so the chart fails to render. Use your own values file, or `--reset-then-reuse-values` (Helm 3.14 or later). The v4 ExposedAPI keeps its name, so the Canvas doesn't recreate it.

### Management function

In its **management function** it implements:
* An open metrics endpoint that counts business events (Individual and Organization create/update/delete). The Prometheus query to graph organization creation events is:
  ```
  rate(r1_partymanagement_api_counter{NotificationEvent="OrganizationCreationNotification"}[5m])
  ```
  The listener is registered on the v4 API, so it gets the v4 event names (`…CreationNotification`, `…AttributeValueChangeNotification`, `…StateChangeNotification`, `…RemoveNotification`), whichever version made the change, and each change is counted once.
* A TMF632 compatibility counter, `r1_partymanagement_tmf632_compatibility_total`, which counts the compatibility warnings and errors of both APIs by code. For example, the v4 requests refused because v5 can't hold them:
  ```
  sum by (code) (rate(r1_partymanagement_tmf632_compatibility_total{code=~"TMF632-COMPAT-.*"}[5m]))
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

The implementation consists of 6 microservices:

* **partyManagementV4Microservice** — implements the TMF632 Party Management Open API v4 (Individual and Organization resources), on the v5-format store.
* **partyManagementV5Microservice** — implements the TMF632 Party Management Open API v5, with `/hub` and events. Deployed when `component.tmf632v5.enabled` is true.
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

Check that the Canvas made an ExposedAPI for each TMF632 version (the v5 one only when `component.tmf632v5.enabled` is true):

```
kubectl get exposedapis -n components
```

```
NAME                                        API_ENDPOINT                                                     IMPLEMENTATION_READY
r1-partymanagement-metrics                  https://<host>/r1-partymanagement/metrics                        true
r1-partymanagement-party-management-v4      https://<host>/r1-partymanagement/tmf-api/party/v4               true
r1-partymanagement-party-management-v5      https://<host>/r1-partymanagement/tmf-api/partyManagement/v5     true
r1-partymanagement-userrolesandpermissions-v5   https://<host>/r1-partymanagement/rolesAndPermissionsManagement/v5   true
```

If the deployment fails, refer to the [Troubleshooting Guide](https://github.com/tmforum-oda/oda-ca-docs/tree/master/Troubleshooting-Guide).

### Upgrading to chart 1.1.0

Chart 1.1.0 adds TMF632 v5 beside v4 (see [TMF632 v4 and v5](#tmf632-v4-and-v5)).

- **From 1.0.4:** when the new v4 pod (image 1.1.0) starts, it migrates the existing documents to the v5 format. The v5 deployment and its ExposedAPI are new; the v4 ExposedAPI keeps its name and UID.
- **Straight from 1.0.3 or earlier:** the 1.0.4 changes below also apply: the v4 deployment and service are renamed, and the initialization Job is replaced and runs again.
- Don't use `--reuse-values` (see above).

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
| `component.tmf632v5.enabled` | `true` | Deploy the TMF632 v5 API beside v4. `false`: v4 only (data is still stored in the v5 format) |
| `api.image` | `tmforumodacanvas/partymanagementapi:1.1.0` | Docker image for the Party Management TMF632 v4 API microservice |
| `api.otlp.console.enabled` | `false` | Log OpenTelemetry traces to console |
| `api.otlp.protobuffCollector.enabled` | `true` | Send OpenTelemetry traces to the OTLP collector |
| `api.otlp.protobuffCollector.url` | `http://observability-opentelemetry-collector...` | OTLP collector endpoint URL |
| `apiv5.image` | `tmforumodacanvas/partymanagementapiv5:1.0.0` | Docker image for the Party Management TMF632 v5 API microservice |
| `apiv5.otlp.*` | as `api.otlp.*` | OpenTelemetry settings for the v5 API |
| `metrics.image` | `tmforumodacanvas/partymanagementmetrics:1.1.0` | Docker image for the open metrics microservice |
| `permissionspec.enabled` | `true` | Use TMF672 PermissionSpecificationSet API (set `false` for TMF669 PartyRole) |
| `permissionspec.image` | `tmforumodacanvas/permissionspecapi:1.0.0` | Docker image for the TMF672 role management microservice |
| `partyrole.image` | `tmforumodacanvas/partyroleapi:1.0.0` | Docker image for the TMF669 role management microservice |
