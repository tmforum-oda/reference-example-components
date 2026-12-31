# The v5 service

`scripts/make_v5.py` writes a component's v5 service from `templates/v5-service`. It is an
Express app on the **unchanged official v5 OAS**:

- `express-openapi-validator` validates requests, and responses unless `OAS_VALIDATE_RESPONSES=false`.
- Generic handlers serve each resource's CRUD operations.
- `/hub` is implemented, and events go to the listeners of both versions.

```powershell
python skills/implement-dual-version-api/scripts/make_v5.py --spec <v5 OAS> --out source/<Component>/<x>V5Microservice/implementation --compat source/<Component>/shared/<api>-compat --dockerfile source/<Component>/<x>-v5-dockerfile
```

Leave out `--compat` for **v5 only** (spec §4.3), and give `--api TMFxxx` instead.
`--resources A,B` limits the service to some resources. `--tests` copies the API's own
tests into `test/`.

## Modes

| | Dual running (`--compat`) | v5 only |
| --- | --- | --- |
| Resources, base path, `_schema` marker | from the compat package's `compat.config.json`, so both services agree | every OAS path that has `create`, `list` and `retrieve` operations |
| Storage | the v4 service's collections. Documents without the `_schema` marker are converted when they are read (rolling upgrades). | its own collections, named after the v5 resource |
| Characteristic value check (common pattern CV) | `compat.checkV5Value`, with code `<API>-V5-400-CHARVALUE-TYPE` | none (the OAS validator checks the base schema only) |
| Events | to v4 and v5 listeners, each in its own version | to v5 listeners |
| Compatibility metric | migrations, via `METRICS_COMPATIBILITY_URL` | none |

Both modes store hrefs to the component's own resources version-neutral (`/<key>/<id>`).
So adding the v4 API to a v5-only component later needs no data change.

## What is generated

- **`service.config.json`:**
  - The API, version, base path and resources (`{V5Def: {key, collection, segment, baseType?}}`).
  - The v5 event names, taken from the OAS listener operations.
  - `baseType` is the schema the resource extends (for example, ProductCatalog → Catalog), and is set as `@baseType` on create.
  - A resource whose schema has no `lifecycleStatus` or `lastUpdate` gets `false` for that attribute, so the service doesn't add it.
- **`utils/compat.js`:** the compat package, or the v5-only `utils/standalone.js`. Both give the handlers the same interface.
- **`utils/hub.js`:** a copy of `templates/compat-core/lib/hub.js`, the event publisher with no other dependencies.
- **`utils/spec.js`:** adapts the OAS in memory:
  - Drops the examples, whose reused `id`s break Ajv.
  - Applies the discriminators of `oneOf`s.
  - Allows TMF630 commas in query values.
- **`test/service.test.js` and `test/sample.js`:** the generic tests. For every resource they run create, retrieve, list, patch and delete, with a minimal body built from its `_FVO` schema. They also cover `/hub` idempotency and delete, the events each listener gets, and 501 without a database.

## /hub and events (rule 12)

- **Registering:**
  - `POST /hub` stores the listener in the shared `HUB` collection, with `_apiVersion: 'v5'` and `_serviceGroup: '<apiName>/v5'`.
  - Registering the same callback and query again returns the existing listener.
  - `DELETE /hub/{id}` removes a v5 listener.
- **Publishing:**
  - After a create, patch or delete, the service publishes the change once to every listener, in that listener's version.
  - v5 events are named from the OAS (`<V5Def>CreateEvent`, …). A change the OAS has no event for is not sent.
  - v4 listeners get the events that the v4 service sends, with the document translated to v4: the v4 generator's names (`<V4Def>CreationNotification`, …), or the v4 specification's (`<V4Def>CreateEvent`, …) when `events.v4` is in `compat.config.json`.
- **Delivery:** events are sent after the response, and a listener that fails doesn't affect the others or the request.
- **Listener filters:** a v5 listener can register with `query: "eventType=A,B"` to receive only some events.

## Environment

| Variable | Default | |
| --- | --- | --- |
| `COMPONENT_NAME` | `defaultComponentName` | the first segment of the base path |
| `MONGODB_URL` or `MONGODB_HOST`/`MONGODB_PORT`, `MONGODB_DATABASE` | `localhost:27017`, `tmf` | the same database as the v4 service when dual running |
| `OAS_VALIDATE_RESPONSES` | on | |
| `METRICS_COMPATIBILITY_URL` | — | dual running: the migration counter |
| `OTL_EXPORTER_TRACE_PROTO_ENABLED` | on | OpenTelemetry tracing |

## Not implemented

These answer 501, with the reason:
- the listener endpoints (`/listener/...`), which a client implements;
- JSON Patch Query;
- the operations of resources outside `service.config.json` (for example, TMF620 import and export jobs).

## Checking it

`tests/test_v5_service.py` covers both modes:
- the TMF620 dual-running service against #87's 25 v5 tests plus the generic tests;
- TMF632 v5-only and dual running against the generic tests, where the dual instance's compat package is generated from the draft matrix.

## Access control

The v5 service has no access checks of its own. If another service of the component has
`utils/authorization.js`, `make_v5.py` prints a warning: both APIs serve the same store, so an
unchecked v5 API undoes the checks on v4. Before the chart exposes v5:

- add the same checks to the v5 service: the token and role check before the handlers, the
  organization limits on list, retrieve, create, patch and delete, the entry point, and the
  listeners' limits (`add-component-access-control` describes each one);
- give its deployment the same `AUTHORIZATION_*` settings as v4, and its Service the same type;
- run the access tests against both versions.

Until then, leave `component.<tmfxxx>v5.enabled` at `false`, and tell the user why.
