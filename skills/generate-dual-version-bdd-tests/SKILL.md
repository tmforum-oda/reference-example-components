---
name: generate-dual-version-bdd-tests
description: >
  Write the Cucumber.js BDD suite for a TM Forum Open API that an ODA Component serves at v4 and v5 side by side (or at v5 only), in the layout of the Product Catalog TMF620 suite (#87): two test clients that check every response against their own version's OAS, version-neutral test data, connectivity, CRUD per resource, cross-version, one compatibility Rule per lossy matrix row, and an end-to-end feature, plus hooks, profiles and a docker-compose stack. Use this after implement-dual-version-api, when the user asks for "BDD tests for TMF632 v4 and v5", "Cucumber tests for the dual-running API", "tests that prove v4 and v5 agree", "a test per compatibility matrix row", or when add-dual-version-api or create-oda-component reach the test step. It stops for the review of the drafted config and test data.
---

# Generate the dual-version BDD suite

This skill writes `source/<C>/tests/bdd` for one API. The support code and step definitions come from `templates/bdd`, the same for every API; the features are generated from the API's specifications and its reviewed `matrix.json`; what only a person can know (default values, realistic test data, the scenarios of rows the generator can't write) is drafted and then reviewed with the user.

Run it after `implement-dual-version-api`: it reads the v5 service's `service.config.json` and the compat package's `compat.config.json` (for services written by hand, see step 1).

## Before you start: check, then stop if needed

1. **The matrix is reviewed.** No row in `matrix.json` may have `needsReview: true`, because the compatibility Rules test the review's decisions. If any row does, stop and go back to `build-tmf-compatibility-matrix`, step 4. Don't decide a row yourself.
2. **The services exist.**
   - Dual version needs the compat package and the v5 service.
   - v5 only needs the v5 service.
   - If they're missing, stop: `implement-dual-version-api` comes first. Name what is missing, and write nothing under `tests/bdd`.

## Steps

In the commands, `S` is `skills/generate-dual-version-bdd-tests/scripts`, `<C>` the component's source folder and `<x>` the services' prefix (`productCatalog`).

1. **Draft the suite config.**

   ```powershell
   python S/make_bdd_config.py --v5-service source/<C>/<x>V5Microservice/implementation --compat source/<C>/shared/<api>-compat --out source/<C>/tests/bdd
   ```

   Leave out `--compat` for a v5-only API. Add `--metrics-env` if the component already has a variable for the metrics URL (`PRODCAT_METRICS_URL` for Product Catalog).

   **Services written by hand** (Product Catalog's TMF620, #87) don't have these two files.
   - **No `service.config.json`:** add `--v5-spec <the v5 OAS the service runs>`, and `--api TMFxxx` for a v5-only API.
   - **No `compat.config.json`:** generate one from the reviewed matrix into a folder at the compat package's depth, so its relative spec paths resolve. Then give that folder as `--compat`:

     ```powershell
     python skills/implement-dual-version-api/scripts/generate_rules.py <spec folder>/matrix.json --out source/<C>/shared/bdd-compat-config --component-name r1-<component.name> --spec-paths v4=../../<x>V4Microservice/implementation/api/swagger.yaml,v5=../../<x>V5Microservice/implementation/api/<v5 file>
     ```

     Only `compat.config.json` is read. Delete the folder once `bdd.config.json` is reviewed.

   The script lists what it could not be sure of under `review` in `bdd.config.json`:
   - a required v5 attribute with no known default (TMF620's `priceType`);
   - a resource without `name` (TMF632's `Individual`), and the attribute the suite names it by instead;
   - resources that refer to each other, where the cleanup order is a choice.

   **Stop and review each item with the user.** Change the file, then delete the `review` list.

2. **Write the support layer.**

   ```powershell
   python S/instantiate_bdd.py --config source/<C>/tests/bdd/bdd.config.json --out source/<C>/tests/bdd --v4-dockerfile <x>-v4-dockerfile --v5-dockerfile <x>-v5-dockerfile --metrics-dockerfile openMetricsMicroservice-dockerfile
   ```

   It refuses a config that still has `review` items. It writes `clients/`, `support/`, `features/step-definition/`, `cucumber.js`, `package.json`, `docker-compose.yaml`, `scripts/run-local.js` and two generic unit tests. Never edit these files in the component: a fix goes into `templates/bdd`, then run this step again with `--force`.

3. **Generate the features, and draft the test data.**

   ```powershell
   python S/generate_features.py --suite source/<C>/tests/bdd --matrix <spec folder>/matrix.json --compat source/<C>/shared/<api>-compat
   ```

   The first run drafts `testData/test-data.yaml` (two plain entries per resource), with `testData/index.js` and a unit test. It prints the compatibility coverage:
   - every lossy row (a code or a warning, a rename, an id that became a reference) gets a `Rule`;
   - rows of a kind the generator knows (`v4-only-attr`, `v5-only-attr`, `type-change`, `rename`, `id-to-ref`) get full scenarios built from the two specifications;
   - the others get a `@SkipTest` skeleton with a `TODO(review)` that quotes what the row does.

   An exit code of 1 means a lossy row has no scenario: report it, don't hide it.

4. **Review the test data with the user.** Replace the draft with realistic data for the API's domain, for example an example telco's parties, catalogue or inventory, with references between entries (`"{{id:<kind>/<key>}}"`) and the v4 and v5 shapes where they differ (`testData/index.js` explains the format). Then run `generate_features.py --force`: the CRUD and cross-version examples use the reviewed keys.

5. **Write the skeleton scenarios** with the user, one row at a time, in the compatibility feature. Remove `@SkipTest` and the `TODO(review)` when a row has its scenarios. Keep the row id at the start of each scenario name: the coverage check reads it.

6. **Check.**
   - `npm install`, then `npm run test:unit`: the support code, the test data, and every create body in the features against its version's create schema.
   - `npx cucumber-js --profile all --dry-run`: no undefined steps.
   - `npm run local:up`, `npm run test:local`, `npm run local:down`: the suite against the docker-compose stack. Every scenario that isn't `@SkipTest` must pass.

7. **Hand over.** Tell the user the number of scenarios per feature, the rows still skeletons, and what you changed in the test data. Next, `verify-dual-version-upgrade` runs the suite on a Canvas, before and after the upgrade.

## What not to do

- **Don't weaken a check to make a scenario pass.** A failure is a finding about the implementation, the matrix or the test data: find out which, and say so.
- **Don't edit the generated support files** or the generated parts of a feature by hand; change the generator, the templates, the matrix or the test data and generate again. Skeleton scenarios, once written, are yours: generate with `--force` only after copying them out, or don't regenerate the compatibility feature.
- **Don't push, open PRs or post anything** without the user's OK.

## Checking the skill itself

`tests/` holds the golden tests: `python -m unittest discover -s tests -p "test_*.py"`.
- `test_support_layer.py`: the TMF620 instance passes #87's 22 support unit tests and the generic ones; TMF632 v5-only passes the generic tests.
- `test_features.py`: the TMF620 features cover every lossy row of the reviewed matrix, the dry run has no undefined steps, and every create body is valid. With `BDD_LIVE=1` and the #88 compose stack running, the generated scenarios run against it.

For TMF632, set `TMF632_V4` and `TMF632_V5` to the spec files. The TMF620 specs come from git.
