### @@API@@ v4 and v5

The component exposes @@API@@ v@@V4_VERSION@@ and v@@V5_VERSION@@ as two versions of one API (`@@EXPOSED@@`, @@API@@), so the Canvas creates two ExposedAPIs:

| ExposedAPI | Path | Microservice |
|---|---|---|
| `<release>-@@COMPONENT@@-@@EXPOSED@@-v4` | `/<release>-@@COMPONENT@@@@V4_PATH@@` | `<release>-@@V4_NAME@@` |
| `<release>-@@COMPONENT@@-@@EXPOSED@@-v5` | `/<release>-@@COMPONENT@@@@V5_PATH@@` | `<release>-@@V5_NAME@@` |

Both read and write the same MongoDB, and every document is stored in the v5 format. So a resource created through one version can be read, changed and deleted through the other, with the same id. The v4 service translates at its persistence boundary. The v5 service stores and returns v5 documents as they are. Each change is sent once to every `/hub` listener, in the listener's own version, whichever API made it.

The two versions don't hold exactly the same information. The [compatibility matrix](@@MATRIX_URL@@) lists every difference and what the v4 API does about it:

* **v5-only data read through v4** is left out or shown as a reference. The response carries an `X-TMF-Compatibility-Warning` header that names the resource, the attributes and the matrix row. A v4 PATCH keeps the v5-only data it couldn't see.
* **v4 requests that v5 can't hold** are refused with a TMF `Error`. Its `code` is `@@API@@-COMPAT-<status>-<rule>`, and its `message` names the resource, the attribute, the reason and what to do instead. The status is `422` for a v4-only attribute, `409` when a v4 PATCH would delete v5 data, and `400` for a filter that can't be converted.
* **Existing v4 data** is migrated to the v5 format once, when the v4 service starts. Running the migration again does nothing.
  * v4-only attributes that v5 can't hold are moved, with their values, to a `MigrationQuarantine` collection for review.
  * Documents that can't be converted are left as they are and logged. v4 still serves them, and v5 answers `500 @@API@@-V5-500-UNMIGRATED` for them, saying why.
  * A document written in the v4 format after the migration (for example, by the previous v4 pod during a rolling upgrade) is converted by the v5 API the first time it reads it.

v5 is on by default. To expose v4 only, set `component.@@SWITCH@@.enabled=false`. Documents are still stored in the v5 format:

```
helm install <release name> <chart> --set component.@@SWITCH@@.enabled=false -n components
```

When upgrading from an earlier chart, don't use `--reuse-values`. It keeps only the old values, which have no `component.@@SWITCH@@` or `@@V5_VALUES@@`, so the chart fails to render. Use your own values file, or `--reset-then-reuse-values` (Helm 3.14 or later). The v4 ExposedAPI keeps its name, so the Canvas doesn't recreate it.

