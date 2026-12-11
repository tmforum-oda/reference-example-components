# Chart, metrics and image changes

`scripts/apply_chart.py` makes the chart, metrics and image-build changes for dual running, as chart 1.5.0 of Product Catalog did (#88).

```powershell
python skills/implement-dual-version-api/scripts/apply_chart.py --chart charts/<Component> --compat source/<Component>/shared/<api>-compat --v5-spec-url <v5 OAS raw URL> --metrics source/<Component>/openMetricsMicroservice --dockerbuild dockerbuild-config.yaml --v5-service-dir <x>V5Microservice --v5-dockerfile <x>-v5-dockerfile --v4-rename <x>Microservice=<x>V4Microservice --v4-rename <x>-dockerfile=<x>-v4-dockerfile
```

Before you run it:

- **The compat package must load**: run `npm install` and `npm run generate` in it first. The script reads the error codes, warning codes and resources from the package.
- **`--v5-spec-url`**: use the raw URL that `find-tmf-api-versions` reported for the v5 OAS.
- **`--v4-rename`**: give it only when the v4 source folder and Dockerfile were renamed to `…V4…` (rule 7).

Use `--dry-run` to list the files without writing them. The script changes nothing if an anchor is missing or the rename release hasn't been done. Run on a chart it has already changed, it changes nothing.

## The rename-release rule (spec §3, rule 7)

With dual running, the deployments and services are `<release>-<api>v4` and `<release>-<api>v5`. If the existing v4 implementation isn't already called `…v4`, the script stops with `RenameReleaseNeeded`. **Make a separate, earlier chart release first**, as Product Catalog 1.4.6 did (#89). It should do the following:

1. **Rename the v4 Deployment and Service to `<release>-<api>v4`.** Update the container port name, the selector, `implementation:` in the Component, and every env var or URL that names the old Service.
   - A renamed Deployment is **replaced, not rolled**, so v4 is unavailable for a short time. Say this in the release notes.
2. **Make v4 `/hub` registration idempotent.** `apply_v4.py` does this (the `notificationUtils.js` edit), and it can ship in the rename release.
3. **Rename the initialization Job if its pod template changes** (for example, a new env var). A Job's pod template can't be changed, so an upgrade fails unless the Job has a new name. Because of step 2, running the Job again is safe.
4. **Point internal URLs at env vars the chart sets** (`TMFxxx_V4_API_URL`, rule 8), so that later renames need only a chart change.

**How to tell whether you need a rename release:** look at the `implementation:` of the API's exposed API in the Component template.
- If it ends in `v4`, you don't need one.
- If it doesn't, you do.

In a **greenfield** component (`create-oda-component`), name everything `…v4` and `…v5` from the start, so you never need one.

Run `apply_chart.py` there with `--greenfield`. The chart and every image stay at their first version (no Chart.yaml bump, no changelog line), and the README section leaves out what only an upgrade needs: the migration of existing v4 data and the `--reuse-values` warning.

## What the script changes

| File | Change |
| --- | --- |
| `templates/component-*.yaml` | **The API's exposed API gets one `specification[]` entry per version.** Each entry has `version`, `apiType`, `implementation`, `path`, `developerUI` and `port`. The v5 entry is behind `component.<api>v5.enabled`. The Canvas creates one ExposedAPI per entry, named `…-v4` and `…-v5`, so the v4 ExposedAPI keeps its name and UID. The gateway policy stays on the API and applies to both entries. |
| v4 Deployment | Adds `METRICS_COMPATIBILITY_URL`, which points at the metrics Service (port 4000) `/compatibility`. |
| `deployment-…v5.yaml`, `service-…v5.yaml` (new) | Generated from `templates/chart`, behind the switch. The v5 deployment uses the same MongoDB settings, has OpenTelemetry settings of its own under `<key>v5.otlp`, and a startup probe on the v5 API root. |
| `values.yaml` | Adds `component.<api>v5.enabled: true` and a `<key>v5` block (image `<repo>v5:1.0.0`, versionLabel and otlp, copied from the v4 block). Bumps the v4 and metrics images one minor version. |
| `Chart.yaml` | Bumps the version one minor version, with a changelog line (`--changelog`). |
| `README.md` | Adds the "TMFxxx v4 and v5" section (`templates/chart/readme-section.md`) before "### Management function". |
| metrics `compatibility.js` + test, `index.js`, `package.json` | The counter `<component>_<api>_compatibility_total{code,kind,resource,operation}` (rule 9), with this API's codes and resources as the only allowed label values. Adds `POST /compatibility`, and `node --test` as the test script. |
| `dockerbuild-config.yaml` | Bumps the v4 image one minor version and adds the compat package to its paths. Adds the `<image>v5` entry at 1.0.0, and bumps the metrics image one minor version. |

## By hand (check every time)

- **README:**
  - Add the configuration-table rows for `component.<api>v5.enabled` and `<key>v5.image`.
  - Update the microservice list and count.
  - Add the `kubectl get exposedapis` check.
  - Add the metrics paragraph, with an example PromQL query.
  - Add the upgrade note for the component's own history (for example, "upgrading straight from 1.4.5").
- **Dockerfiles:**
  - The v5 Dockerfile comes from `make_v5.py --dockerfile`.
  - The v4 Dockerfile must copy the compat package to the same relative path as in the repository (`shared/<api>-compat`: `package.json`, `index.js`, `compat.config.json`, `lib/`, `rules/`, `generated/`) before `npm install`.
- **Initialization Job (rule 12):**
  - With v4 and v5, it keeps registering the metrics listener on v4.
  - With v5 only, it registers on v5.
- **The architecture diagram:** draw it with `scripts/diagram.mjs`, which gives one row per `specification[]` entry:

  ```powershell
  node skills/implement-dual-version-api/scripts/diagram.mjs --chart charts/<Component> --out charts/<Component>/<Component>-architecture.svg --set component.MCPServer.enabled=true --set component.dependentAPIs.enabled=true
  ```

  The diagram plugin (`generate-component-svg-diagram`) reads `implementation` from the exposed API itself, and merges rows that have the same TMF id. The wrapper splits the API into one row per version, and labels each row "TMFxxx <name> v4" or "… v5". It renders through the plugin's own modules, which it finds under `~/.claude/plugins` or through `DIAGRAM_PLUGIN_SCRIPTS`.

## Checking it

`tests/test_chart.py` applies the script to Product Catalog chart 1.4.6 (commit 8a523a3) and compares the result with #88's hand-made 1.5.0 (a6be39ab):

- **Rendered chart:** the same with v5 on and with v5 off, apart from image tags and comments.
- **`values.yaml`:** the same image blocks.
- **`dockerbuild-config.yaml`:** the same, apart from the MCP image, which PR 90 bumped.
- **Metrics:** the counter passes its tests.
- **Rename-release rule:** on 1.4.5 the script refuses and asks for the rename release.
- **Diagram:** the wrapper draws one row per version.
