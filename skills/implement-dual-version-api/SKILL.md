---
name: implement-dual-version-api
description: >
  Make an ODA Component serve a TM Forum Open API at v4 and v5 side by side on one store, from a reviewed compatibility matrix. It generates the v4 ⇄ v5 translation package with the startup migration, puts the existing v4 service on v5 storage, adds a v5 service with /hub and events, and changes the Helm chart, metrics counter, README and image builds. Use this after build-tmf-compatibility-matrix, when the user wants "TMF632 v4 and v5 in PartyManagement", "add the v5 API next to v4", "dual-running v4/v5", "upgrade our component to v5 without breaking v4 clients", or a v5-only API for a new component, and when add-dual-version-api or create-oda-component reach the implementation step. It stops before a rename release and on every hand-written stub.
---

# Implement a dual-version API

This skill turns a **reviewed** `matrix.json` (from `build-tmf-compatibility-matrix`) into running code. It uses templates and scripts, not hand-written code, so every API gets the same behaviour as TMF620 in #87 and #88. The decisions behind that behaviour are in `specs/92-dual-version-openapi-skills/spec.md` §3, which lists 12 rules. The most important are:

- one store, in the v5 format;
- no silent data loss;
- error codes `TMFxxx-COMPAT-<status>-<rule>`;
- migration on startup;
- `…v4`/`…v5` naming;
- every change reaches every `/hub` listener once, in the listener's own version.

## Modes

| Mode | When | What you get |
| --- | --- | --- |
| **Retrofit** | The component already serves v4 (`add-dual-version-api`). | compat package, v4 on v5 storage, v5 service, chart 1.(n+1).0 |
| **Greenfield, dual** | `create-oda-component` Step 2b, with "v4 + v5" chosen. | The same as retrofit. The migration runs on an empty database, so it does nothing. The names are `…v4`/`…v5` from the start. |
| **Greenfield, v5 only** | `create-oda-component`, with "v5 only" chosen. | Only the v5 service (`make_v5.py` without `--compat`): no matrix, compat package, migration or counter. `create-oda-component` writes its chart with one `specification[]` entry. |

Only offer this skill for an API that exists at both v4 and v5. `find-tmf-api-versions` says which do. TMF672, for example, has no v4.

## Before you start: check, then stop if needed

1. **The matrix is reviewed.** Every row in `matrix.json` must have `needsReview: false`. If any row doesn't, go back to `build-tmf-compatibility-matrix`, step 4.
2. **Rename release (retrofit only).** Run `python S/apply_chart.py --chart charts/<C> --rename-check TMFxxx`. It needs only the chart, so it works before the compat package exists. Exit code 2 (`RenameReleaseNeeded`) means the v4 implementation isn't yet called `…v4`.
   - **Stop.** Propose the separate rename release described in `references/chart-changes.md`, and do it as its own change and PR first.
   - Don't combine it with this work.
3. **The specs.** Use the v4 file the component runs (`…/implementation/api/swagger.yaml`) and the official v5 OAS. `find-tmf-api-versions` gives the URL of the v5 OAS, pinned to a commit.
4. **Access control.** Look for `utils/authorization.js` in the component's services. If there is one, tell the user before you start: the v4 merge in step 4 is partly by hand, and the v5 service needs the same checks before it is exposed (`references/v4-integration.md` and `references/v5-service.md`). Never copy a template over a file that calls `authorization`.

## Steps (retrofit and greenfield dual)

Run the steps from the repository root. In the commands:
- `S` is `skills/implement-dual-version-api/scripts`;
- `<C>` is the component's source folder name;
- `<api>` is in lower case, for example `tmf632`.

1. **Rename the v4 source (retrofit, rule 7).**
   - `git mv` the v4 service folder to `<x>V4Microservice` and its Dockerfile to `<x>-v4-dockerfile`.
   - Fix every reference to the old names, for example in tests and READMEs. Step 6 fixes the one in `dockerbuild-config.yaml`.

2. **Generate the rules.**

   ```powershell
   python S/generate_rules.py <spec folder>/matrix.json --out <work>/gen --component-name r1-<component.name in values.yaml> --v4 <v4 spec> --v5 <v5 spec> --matrix-url <url of compatibility-matrix.md> --spec-paths v4=../../<x>V4Microservice/implementation/api/swagger.yaml,v5=../../<x>V5Microservice/implementation/api/<v5 file>
   ```

   The script prints `N hand-written stubs`.
   - **If N > 0, stop here.** Each stub is a `TODO(handWritten)` in `rules/index.js`, with a failing test in `test/matrix-rows.test.js`.
   - Show the user the stubs, and write each rule with them. Use the helpers in `lib/rules` (`references/compat-core.md` explains them).
   - Never edit `lib/`: a fix there goes into `templates/compat-core`, so every API gets it.
   - Continue only when the row tests pass.

3. **Make the compat package.**

   ```powershell
   python S/instantiate.py --config <work>/gen/compat.config.json --rules <work>/gen/rules --tests <work>/gen/test --out source/<C>/shared/<api>-compat
   ```

   Then, in that folder, run `npm install`, `npm run generate` and `npm test`. Every test must pass, including `test/events.test.js`.
   - Until step 5 copies the v5 OAS into the v5 service, set `COMPAT_V4_SPEC` and `COMPAT_V5_SPEC` to the two spec files for these commands.

4. **Put v4 on v5 storage** (`references/v4-integration.md`):

   ```powershell
   python S/apply_v4.py --service source/<C>/<x>V4Microservice/implementation --compat source/<C>/shared/<api>-compat --dockerfile source/<C>/<x>-v4-dockerfile
   ```

   If it says that the service checks access, merge the files it names as the reference page describes, then run it again. If it reports `anchor not found`, make that one edit by hand, as the reference page describes, then run it again. Then run `npm install` and `npm test` in the service.
   - `npm test` runs `test/compatIntegration.test.js`, which the script writes: every resource through the persistence boundary, and the startup migration. It writes the file again on every run, so add tests with the API's own data (for example a document the migration quarantines) in other files under `test/`.
   - **Example payloads.** Examples written for v4 before it stored v5 can carry v4-only attributes, which v4 now refuses with 422. Check every set the component has, for example the MCP server's `example_payloads/`, in the compat package folder:

     ```powershell
     node scripts/check-examples.js ../../<MCP folder>/example_payloads
     ```

     For each `REFUSED` example, take the reported attributes out of it, and out of any MCP tool description that offers them, then bump that image's version. Examples kept inside code rather than in JSON files aren't checked: search them for the attributes of the matrix's `v4-only-attr` rows.

5. **Add the v5 service** (`references/v5-service.md`):

   ```powershell
   python S/make_v5.py --spec <v5 spec> --out source/<C>/<x>V5Microservice/implementation --compat source/<C>/shared/<api>-compat --dockerfile source/<C>/<x>-v5-dockerfile
   ```

   If it prints a WARNING about access checks, add them before step 6 exposes v5. Then run `npm install` and `npm test`. The generic tests cover CRUD for every resource (with response validation), `/hub`, and events in both versions.

6. **Change the chart, metrics and image builds** (`references/chart-changes.md`):

   ```powershell
   python S/apply_chart.py --chart charts/<C> --compat source/<C>/shared/<api>-compat --v5-spec-url <v5 OAS URL> --metrics source/<C>/openMetricsMicroservice --dockerbuild dockerbuild-config.yaml --v5-service-dir <x>V5Microservice --v5-dockerfile <x>-v5-dockerfile --v4-rename <x>Microservice=<x>V4Microservice --v4-rename <x>-dockerfile=<x>-v4-dockerfile
   ```

   In greenfield dual, add `--greenfield` and leave out `--v4-rename`: the chart and images keep their first version. The chart README must exist first, so the script can insert its section.

   Then make the README edits that stay by hand (listed in the reference page), and run `npm test` in the metrics microservice.

7. **Redraw the architecture diagram**, with one row per version:

   ```powershell
   node S/diagram.mjs --chart charts/<C> --out charts/<C>/<C>-architecture.svg --set component.MCPServer.enabled=true --set component.dependentAPIs.enabled=true
   ```

8. **Check, then hand over.**
   - Run `helm template` with v5 on and with v5 off.
   - Re-run every `npm test`.
   - Tell the user:
     - the files changed;
     - the image versions bumped;
     - the stubs written by hand;
     - the example payloads changed, or that `check-examples.js` found none to change;
     - anything done by hand after `anchor not found`.
   - Next, `generate-dual-version-bdd-tests` writes the Cucumber suite, and `verify-dual-version-upgrade` checks the upgrade on a cluster.

## v5-only steps

1. Run `make_v5.py --spec <v5 spec> --out source/<C>/<x>V5Microservice/implementation --api TMFxxx --dockerfile source/<C>/<x>-v5-dockerfile`.
   - Add `--api-name` if the OAS server URL doesn't name the API.
   - Add `--resources` to serve only some resources.
2. Run `npm install` and `npm test`.
3. `create-oda-component` writes the chart. It names the deployment `<release>-<x>v5`, gives the API one `specification[]` entry, and makes the initialization Job register the metrics listener on v5 (rule 12).

## What not to do

- **Don't hand-edit generated files** (`lib/`, `generated/`, `rules/index.js` outside the stubs, `service.config.json`). Change the matrix or the template, then generate again.
- **Don't change the official OAS files.** The v5 service adapts them in memory (`utils/spec.js`).
- **Don't push, open PRs or post upstream drafts** without the user's OK.

## Checking the skill itself

`tests/` holds the golden tests: run `python -m unittest discover -s tests -p "test_*.py"`. They cover:
- the compat package against #87's 54 tests;
- v4 integration against 16 tests;
- the v5 service against #87's 25 tests, plus TMF632 v5-only and dual;
- the chart against #88's 1.5.0;
- `test_end_to_end.py`, which runs the whole retrofit on a copy of Product Catalog 1.4.6.

For TMF632, set `TMF632_V4` and `TMF632_V5` to the spec files. The other specs come from git.
