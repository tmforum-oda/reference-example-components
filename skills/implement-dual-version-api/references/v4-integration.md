# v4 integration: a generated v4 service on v5 storage

With dual running (and when upgrading a v4-only component), the existing v4 service keeps
its OAS, its routes and its generated code. Only its **persistence boundary** changes: it
writes v5 documents to the shared MongoDB collections and reads them back as v4, through the
API's compat package (`source/<Component>/shared/<api>-compat`, made by `instantiate.py`).

`scripts/apply_v4.py` makes every change below. Run it, then read this page to check the
result or to make a change by hand when the script reports `anchor not found`.

```powershell
python skills/implement-dual-version-api/scripts/apply_v4.py --service source/<Component>/<x>Microservice/implementation --compat source/<Component>/shared/<api>-compat
```

Use `--dry-run` to list the files without writing them. The script is idempotent: when you
run it on a service it has already changed, it changes nothing. If any anchor is missing,
it writes nothing at all.

## What it changes

| File | Change | Why |
| --- | --- | --- |
| `utils/compatStorage.js` (new) | Translates v4 to v5 on write and v5 to v4 on read. Builds the `X-TMF-Compatibility-Warning` header and the `TMFxxx-COMPAT-<status>-<rule>` errors. Maps filters and `fields`. | The one place where v4 meets v5 storage. |
| `utils/resourceOperations.js` (new) | `createResource`, `patchResource` and `deleteResource` for every dual-version resource. | The generated handlers write the payload as it arrives; these translate it first. |
| `utils/listResource.js`, `utils/retrieveResource.js` (replaced) | Map v4 filter and `fields` names to v5 paths, and return each stored document as v4, with warnings. | Reads see v5 documents written by either API. |
| `utils/migration.js` (new) | At startup, converts documents that have no `_schema` marker. Moves what v5 can't hold to `MigrationQuarantine`. | Upgrades data written before dual running. |
| `utils/compatEvents.js` (new) | Publishes each v4-made change to the **v5** `/hub` listeners, through `createPublisher` with `versions: ['v5']`. | v4 listeners are still notified by `notificationUtils`, so each listener gets every event once, in its own version (rule 12). |
| `utils/compatMetrics.js` (new) | Counts refusals, warnings and migrations, by rule code, for the metrics microservice. | The compatibility dashboard. |
| `service/<V4Def>Service.js` | The bodies of `create<V4Def>`, `patch<V4Def>` and `delete<V4Def>` become one call each to `resourceOperations`, plus its `require`. | Only for the resources in `compat.config.json`. Other resources stay as generated. |
| `utils/mongoUtils.js` | An `else` for range operators on date filters (`$gt`, `$lt`, …): compares them as ISO strings. | The generator only handles `=` on dates. v5 stores dates as strings. Skipped if the generator version has no date filter, or already has this fix. |
| `utils/notificationUtils.js` | `/hub` registration returns the existing listener when the same callback, query and service group are already registered. | Init jobs re-run. Both services share the HUB collection. Already present in Product Catalog (#90). |
| `compat.config.json` (in the compat package) | `events.v4`: the event names in the v4 specification. | Only when the service names its events from its specification (`getEventType`). The v5 service then sends v4 listeners the same names. |
| `index.js` | Calls `migrateOnStartup` after the server starts, unless `<API>_MIGRATE_ON_STARTUP=false`. | |
| `package.json` | Adds `"<api>-compat": "file:../../shared/<api>-compat"` and a `test` script. | |
| `test/compatIntegration.test.js` (new) | Every resource of the compat package through `compatStorage` (marker, subtype `@type`, legacy documents, PATCH), the metrics batching, and the migration on a fake MongoDB. | `npm test` checks the integration with no API-specific data. Written again on every run: keep the API's own tests in other files. |

Environment variables: `COMPONENT_NAME` (for hrefs and base paths), `<API>_MIGRATE_ON_STARTUP`,
`PUBLISH_V5_EVENTS` (`false` stops v5 events from the v4 service), and
`METRICS_COMPATIBILITY_URL` (the metrics microservice's compatibility endpoint, T9).

## A service with access control

A service with `utils/authorization.js` checks the caller's token and limits what each role
sees. `listResource.js`, `retrieveResource.js` and the write operations apply those limits,
so replacing them with the templates would open the data to every role. `apply_v4.py` stops
and names the files until each one requires both `./authorization` and `./compatStorage`.

Merge them by hand, starting from the **template** and adding the calls that the service's
present file makes:

| File | Calls to keep |
| --- | --- |
| `listResource.js` | `visibleTo`, `limitCriteria` around the mapped query, `countDocuments` with the limited criteria (never the collection's total), `redact`, and no downstream resources for a limited caller |
| `retrieveResource.js` | `visibleTo`, `limitCriteria`, `redact`, 404 for what the caller may not see |
| `resourceOperations.js` (from `writeResource.js`) | `checkPayload` on create, patch and PUT, `checkStored` before patch, PUT and delete, `redact` on the answer |

Things to work out with the user, not to guess:

- **Names.** The checks now read documents stored as v5. Collections, and attributes such as
  `relatedParty` and its `@referredType`, can have other names or shapes in v5. Check every one
  that `organizationScope.js` reads against `matrix.json`.
- **Internal attributes.** `_organization` and `_access` must survive the migration and every
  translation, and never reach a client.
- **Events.** `notificationUtils.js` limits which v4 listeners hear of a change. The events
  sent through `compatEvents.js` need the same limit for v5 listeners.

Then run the script again, and the component's access tests, all of them, with the mode set to
`enforce`. Don't go on while one fails, and don't change a test to make it pass.

## Doing it by hand

If `apply_v4.py` stops with `anchor not found in <file>: <what>`, the service was edited
after generation. If the service has `utils/authorization.js`, follow the section above instead for the files it
lists. Otherwise copy `templates/v4-integration/utils/*` into `utils/`, replacing
`@@COMPAT_PACKAGE@@` with the compat package's name. Then make the change in the table
above for the file it names, and run the script again: it skips each change that is
already made (it looks for `resourceOperations`, `sameListener`, `migrateOnStartup` and the
`implement-dual-version-api` marker).

The Docker build needs the compat package in its context. The image is built from
`source/<Component>/`, with the shared folder copied in before `npm install`. T9's
`dockerbuild-config.yaml` entry sets this up.

## Checking it

- `tests/test_v4_integration.py` applies the script to a fresh copy of Product Catalog's
  generated v4 service and runs #87's v4 unit tests (`tests/tmf620-v4`: storage, migration,
  metrics), and the generated `test/compatIntegration.test.js`. It also checks the anchors on
  PartyManagement's v4 service.
- In a component, the BDD features (T11–T13) exercise the running service: writes through
  v4 read back through v5, refusals with their codes, warnings, migration, and events
  delivered once per listener.
