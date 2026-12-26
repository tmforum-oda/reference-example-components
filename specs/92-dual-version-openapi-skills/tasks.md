# Tasks: agent skills for TM Forum Open APIs running v4 and v5 side by side

Spec: [spec.md](spec.md). Each task says what "done" means. The phases run in order. Tasks within a phase can run in parallel where noted.

## Phase 0: Decide

### T0. Settle the open questions (spec §9) ✅ done
- Decided 2026-11-28, recorded in spec §9:
  - the skills live in `skills/` here;
  - v5 `/hub` and events: first left out, then added the same day (spec §3, rule 12), so a v5-only API still has metrics;
  - `create-oda-component` offers v4 only, v4 + v5, or v5 only;
  - TMF632 is the first retrofit pilot;
  - ask the diagram plugin for one row per `specification[]` entry (T22).
- Still to do: raise the issue for this work, and fill in the spec's Issue row.

## Phase 1: Version check and matrix

### T1. `find-tmf-api-versions` skill ✅ done
- `scripts/api_versions.py`:
  - lists the `tmforum-apis` repositories through the GitHub API;
  - matches the v4 `*.swagger.json` / `*.swagger.yaml` files and the v5 `*.oas.yaml` files, and gets each minor version, raw URL and commit SHA;
  - applies the spec §2 exclusions;
  - writes `api-versions.json`, with a one-day cache.
- Takes a TMF id, a TMFC code (reading core exposed APIs from the component spec YAML) or a chart folder (reading them from `helm template`).
- `SKILL.md` covers when to use it and how to read the output.
- Unit tests with recorded API responses.
- **Done:** gives the spec §2 table for this repository's charts. It reports that nothing more qualifies on Product Catalog, and why.
- **Result (2026-11-28):**
  - `skills/find-tmf-api-versions/`: `SKILL.md`, `scripts/api_versions.py`, 10 unit tests on recorded GitHub responses (`scripts/fixtures/github.json`), `references/component-list.md`, and 3 evals. `quick_validate.py` passes.
  - Live run on this repository's APIs gives the spec §2 table exactly: TMF620, TMF622, TMF632, TMF637, TMF638 and TMF701 qualify. TMF633, TMF641 and TMF671 have no v5, and TMF669 and TMF672 are excluded with their reasons.
  - `--chart charts/ProductCatalog` lists TMF620 (qualifies) and TMF671 (no v5), so nothing more qualifies there. `--chart charts/PartyManagement` gives TMF632. `--component TMFC005` and `TMFC028` read the published specs (TMF637 + TMF701, TMF632 + TMF701).
  - Each spec URL is pinned to the repository commit, for example TMF620 at `24e69f3`.
  - Found along the way: the network here drops some TLS connections, so the script retries with backoff. One `--component TMFC001` run still failed after four attempts and worked on a rerun.

### T2. Matrix flattener and classifier ✅ done
- Generalise `flatten_tmf620.py` into `flatten.py`. It takes the resource list from the paths that both specifications define.
- `classify.py` sorts each difference into the rule kinds in spec §4.2 and writes `matrix.json`, with a schema for it in `references/matrix-schema.md`.
- `references/rule-kinds.md` gives one TMF620 example per kind, from the #87 matrix.
- **Done:** on TMF620 v4.0.0 → v5.0.0, `matrix.json` contains every row of the #87 matrix (G1–G10, R1–R2, K1–K2, S1–S9, and the O and P rows), each with the same rule kind.
- **Result (2026-11-28):**
  - `scripts/flatten.py`:
    - finds the resources from the paths both specs define (`/{x}` with `/{x}/{id}`) and resolves v5 `components/responses` and `requestBodies`;
    - pairs renamed resources through inheritance (`ProductCatalog extends Catalog`), or by `--pair`;
    - follows `allOf`, `$ref`, inline and schema-level `oneOf`, arrays and discriminator subtypes, 4 levels deep, and marks schemas that contain themselves (`Service` inside `ServiceRefOrValue`).
  - `scripts/classify.py` writes `matrix.json` (format in `references/matrix-schema.md`), with 18 rule kinds (`references/rule-kinds.md`). Renames are found from shared attributes and name tokens, and from prefix or suffix changes (`id` → `parentSpecificationId`, `productOrderId` → `orderId`). Two Refs only match by name, which keeps `constraint` → `policy` (P1) a refusal.
  - **Golden test passes** (`tests/golden-tmf620.json`) on the official TMF620 v4.0.0 JSON and v5.0.0 OAS, pinned to commit `24e69f3`. The v5 file's SHA-256 is the same as #87's. Every #87 row is found (G1–G10, R1–R2, K1–K2, S1–S11, O1–O5, P1–P5, and both spec defects), except G3, which is behaviour rather than a spec difference.
  - **Found beyond #87:**
    - `productOfferingTerm[].duration.amount` is a float in v4 (`Quantity`) and an integer in v5 (`Duration`). #87 has no row for it, so a v4 client can store `1.5`, which isn't valid v5. That needs a fix in #88.
    - S7 (`targetProductSchema.@baseType`) also applies inside `prodSpecCharValueUse[].productSpecification`.
  - 6 unit tests on a small fixture pair, plus the 3 golden tests.

### T3. Common-model patterns and spec defect checks ✅ done
- Recognise the v5 common-model patterns by schema name: RelatedParty, characteristics, attachments, `Extensible` / `@type`, and ref `version`. Each maps to a shared rule id, so the same code is used for every API.
- Spec defect checks:
  - subtypes missing from a discriminator `mapping`;
  - `oneOf` branches that aren't exclusive;
  - `required` attributes not defined in the schema.
- Each defect found gets an upstream issue draft from a template.
- **Done:** finds both TMF620 v5.0.0 defects that #87 found. Run on TMF632, TMF637 and TMF638, it lists their defects, if any, and the rows it doesn't recognise.
- **Result (2026-11-28):**
  - **Common patterns:** `common.relatedParty`, `common.attachment` and `common.characteristicValue` from #87. Two new ones were found on the other APIs: `common.relatedEntityWrapper` (v4 flat ref + `role` → v5 `{role, <entity>}`, for `place` and `relatedEntity` in TMF637 and TMF638) and `common.contactMedium` (TMF632: `mediumType` + `characteristic` → polymorphic subtypes).
  - **Defect checks:** incomplete discriminator mappings, `oneOf` alternatives that don't exclude each other, and `required` attributes that aren't defined. They find both #87 TMF620 defects (S5 and the `oneOf` draft).
  - **Draft matrices** in [drafts/](drafts/), generated from the pinned official files:

    | API | Resources | Rows | To review | Hand-written | v5 defects |
    |---|---|---|---|---|---|
    | TMF620 | 5 | 47 | 22 | 1 | 16 |
    | TMF632 | 2 | 32 | 12 | 0 | 16 |
    | TMF637 | 1 | 29 | 12 | 2 | 29 |
    | TMF638 | 1 | 13 | 4 | 2 | 32 |

  - Before the recursion and wrapper fixes, TMF638 showed 54 false v4-only rows and TMF637 32.

### T4. Matrix markdown and the `build-tmf-compatibility-matrix` skill ✅ done
- Template for `compatibility-matrix.md`, in the #87 layout (sources with SHAs, legend, rows by group, error and warning codes).
- `SKILL.md` covers the inputs, running the scripts, and the **review gate**: show the refuse rows and the hand-written rows, and stop.
- Evals in the `skills/skill-creator` format.
- **Done:** produces a TMF620 matrix that matches #87 except in wording. A TMF632 matrix is drafted, ready for the pilot's review.
- **Result (2026-11-28):**
  - `scripts/render_matrix.py` writes `compatibility-matrix.md` in the #87 layout: sources with SHA-256, resources, legend, rows by group with ⚠ (review) and ✎ (hand-written) flags, codes, and v5 defects. With `--drafts` it writes one upstream issue draft per defect kind. The template is built into the renderer, not kept as a separate file.
  - The rendered TMF620 matrix matches #87's rows. The wording is generic, and #87's hand-written explanations (such as the S3 error code name `RANGE-NOT-INTEGER`) are what the review step adds.
  - `SKILL.md` covers fetching, classifying, rendering and the review gate (refusals first, then hand-written rows, then other review rows, then defects). There are also 3 evals. `quick_validate.py` passes.
  - The TMF632 matrix is drafted for the pilot's review: [drafts/tmf632/compatibility-matrix.md](drafts/tmf632/compatibility-matrix.md).

## Phase 2: Implementation skill

### T5. Compat core template ✅ done
- Copy `shared/tmf620-compat/lib/*` into `templates/compat-core/`, and take out everything specific to TMF620:
  - resource names;
  - the `TMF620` code prefix;
  - the storage schema id;
  - the `Catalog` → `ProductCatalog` rename, which becomes a G1 rule from `matrix.json`.
- Keep the shape generator's check that ignores line endings.
- Parameters come from one `compat.config.json`: API id, versions, resources, collections and component name.
- **Done:** with a TMF620 config, the #87 unit tests pass against the template (54 tests).
- **Result (2026-11-28):** `skills/implement-dual-version-api/templates/compat-core/` names no API. Everything API-specific is in `compat.config.json`: resources, renames, codes and their matrix rows, hints, match keys, base paths, storage schema, and the default lifecycle status. Structural rows are in `rules/index.js`, built from the shared rule library `lib/rules`. `scripts/instantiate.py` copies the template into a component. `tests/test_compat_core.py` runs #87's 54 tests against the template, using the TMF620 config and rules in `tests/tmf620/`: all 54 pass, none is skipped, and the generated `shapes.json` is identical to #87's.

### T6. Rule generator and shared rule library ✅ done
- `scripts/generate_rules.py` turns `matrix.json` into `rules/*.js`, one module per resource, for the mechanical rule kinds.
- `references/common-rules/` holds the RelatedParty, characteristic-value, attachment and ref rules, moved out of `translate.js` and `charValue.js`.
- For hand-written rows, it generates a stub that throws, plus a failing test named after the row.
- It also generates one unit test per matrix row, with fixtures from the published samples where there are any.
- **Done:** for TMF620, generated rules plus the common rules pass the #87 translate, patch and migrate tests, and no stubs are left.
- **Result (2026-11-28):** `scripts/generate_rules.py matrix.json --out DIR` writes `compat.config.json`, `rules/index.js` and `test/matrix-rows.test.js`, with one test per row; rows the services check are `test.todo`. The shared rule library is `templates/compat-core/lib/rules` (not `references/common-rules/`), so a component gets it with the template. It holds rootType, rename, ensureId, idToRef, relatedParty, relatedEntityWrapper, attachment, characteristicValues, embeddedRefs, typeChange and handWritten. A handWritten stub throws only for documents that have data at its row's path, and its row test fails.
  - **TMF620:** from the reviewed matrix (`tests/tmf620/matrix.json`, the draft plus #87's hints), the generated package passes all 54 #87 tests and its row tests, with 0 stubs. It also gets the `duration.amount` number→integer rule (O8, P6) that #87 missed.
  - **Other drafts:** every row test passes except the hand-written rows. TMF632 has CM1 contactMedium, TMF637 has P2 and P4, and TMF638 has S2 and S3.
  - **Matrix skill changes:**
    - Row anchors in the markdown.
    - An "Error and warning codes" section.
    - Ref-or-value `oneOf` rows are generated, not hand-written.
    - valueFrom/valueTo type changes get the CV pattern's range code.
    - Paths inside a renamed parent now use the v4 name in `v4Path`. This fixes S3, S4 and S5.
  - **Template fix:** a v4 `@type` on a v5 object that isn't Extensible is now refused.

### T7. v4 integration template ✅ done
- Generalise the storage layer (`tmf620Storage.js`), the startup migration with quarantine, and the idempotent `/hub` dedupe.
- `references/v4-integration.md` covers wiring them into a v4 service generated by `create-oda-component`: where the calls go in `operations.js`, `listResource.js` and `retrieveResource.js`, and the warning header.
- **Done:** applied to a fresh copy of Product Catalog's 1.4.6 v4 service, it gives a service that passes the #87 v4 unit tests (16).
- **Result:** `templates/v4-integration/utils` (compatStorage, resourceOperations with delete, migration, compatMetrics, compatEvents, list/retrieve) and `scripts/apply_v4.py`, which makes the anchored edits and is idempotent. `tests/test_v4_integration.py` applies it to master's Product Catalog v4 service: the #87 v4 unit tests pass (16), and a second apply changes nothing. The anchors also match PartyManagement. v5 /hub events come from the shared publisher in compat-core (`lib/events.js`, rule 12). Guide: `references/v4-integration.md`.

### T8. v5 service template ✅ done
- Generalise `productCatalogV5Microservice`:
  - Express with `express-openapi-validator` on the unchanged OAS;
  - generic CRUD handlers driven by the paths in the OAS;
  - filters, paging, `fields`, and merge patch and JSON Patch;
  - converting v4-format documents on read;
  - a value check for polymorphic subtypes;
  - the API root, the health check and a Dockerfile.
- `/hub` (`POST`, `DELETE /hub/{id}`, idempotent) and event publishing per the v5 OAS event schemas, through a shared `eventPublisher` that delivers each change once to every listener in its own version (spec §3, rule 12). The v4 integration (T7) uses the same publisher.
- The template works on its own too, for the v5-only mode (spec §4.3): with no compat library, it doesn't convert v4-format documents and publishes only to v5 listeners.
- **Done:** with the TMF620 OAS, the #87 v5 unit tests pass (25). With the TMF632 v5 OAS, it starts and answers CRUD in a smoke test, both with and without the compat library.
- **Result:** `templates/v5-service` and `scripts/make_v5.py`. The service config comes from the OAS (resources, `@baseType`, event names), plus `compat.config.json` when dual running. A v5-only stand-in (`utils/standalone.js`) gives the same interface. `/hub` is idempotent and stored in the shared HUB collection. Events go out through `compat-core/lib/hub.js`, which now has no dependencies and is copied into v5-only services. `tests/test_v5_service.py`: TMF620 dual running passes the #87 v5 tests (25) and the generic tests. TMF632 passes the generic tests (CRUD with response validation, /hub, events) both v5-only and dual running, with compat generated from the draft matrix. Guide: `references/v5-service.md`.

### T9. Metrics, chart and docs templates ✅ done
- The compatibility endpoint and counter for the metrics microservice.
- Chart changes:
  - the v5 deployment and service;
  - the second `specification[]` entry;
  - `component.tmfxxxv5.enabled`;
  - the `TMFxxx_V4_API_URL` env vars.
- The README sections ("TMFxxx v4 and v5", migration, upgrade notes, configuration rows), and a changelog line.
- `dockerbuild-config.yaml` entries, with every changed image's version bumped.
- The diagram wrapper that draws one row per `specification[]` entry and copies a single entry's fields up.
- `references/chart-changes.md` covers the **rename-release rule** (spec §3, rule 7) and how to tell when a rename release is needed.
- **Done:** applied to Product Catalog chart 1.4.6, the rendered chart matches 1.5.0 from #88, except for image tags and wording.
- **Result:** `scripts/apply_chart.py` with `templates/chart` (the v5 deployment, the v5 service and the README section) and `templates/metrics` (the compatibility counter and its test). It also adds `scripts/diagram.mjs`, which draws one row per `specification[]` entry. `tests/test_chart.py` applies the script to chart 1.4.6 (8a523a3). The rendered chart, with v5 on and off, matches #88's 1.5.0 (a6be39ab) apart from image tags and comments. The values image blocks and `dockerbuild-config.yaml` also match; the only difference is the MCP image, which PR 90 bumped. The metrics counter tests pass, and a second run changes nothing. On 1.4.5 the script refuses and asks for the rename release. Guide: `references/chart-changes.md`, which covers the rename-release rule and the changes still made by hand.

### T10. `implement-dual-version-api` skill ✅ done
- `SKILL.md` ties T5 to T9 together, for the retrofit, greenfield and v5-only modes.
- It stops before a rename release, and stops on any hand-written stub.
- Evals.
- **Done:** run end to end on TMF620 v4.0.0 → v5.0.0 in a scratch copy of Product Catalog 1.4.6. The result passes all the #87 unit tests (spec §6 golden test, part 1).
- **Result:** `SKILL.md` covers the retrofit, greenfield-dual and v5-only modes. It stops on rows that still need review, on `RenameReleaseNeeded`, and on any hand-written stub. `references/compat-core.md` explains how to write a hand-written rule. `apply_v4.py --dockerfile` writes the v4 Dockerfile, which copies the compat package. There are 4 evals in `evals/evals.json`. `tests/test_end_to_end.py` runs the retrofit steps on Product Catalog 1.4.6 with the reviewed TMF620 matrix. It produces 0 stubs, and the result passes all the #87 unit tests: compat 54 plus the row tests, v4 16, and v5 25 plus the generic tests. The chart renders as #88's 1.5.0. The whole suite passes (27 tests).

## Phase 3: Tests skill (can start alongside Phase 2 once T4 is done)

### T11. BDD templates ✅ done
- Generalise `tests/bdd`:
  - the base client and the two version clients, with Ajv schema checks and the v5 discriminators applied;
  - support code: aliases, metrics reads, run ids;
  - clean-up hooks that fail on leftovers;
  - the profiles and the docker-compose stack.
- **Done:** with TMF620 parameters, it reproduces the #87 support layer, and the 22 support unit tests pass.
- **Result:**
  - `skills/generate-dual-version-bdd-tests/templates/bdd` holds the #87 support layer, made generic. It covers the clients with Ajv and the v5 discriminators (Swagger 2 or OAS 3, YAML or JSON), the config, world, aliases, metrics, cleanup, `Hooks.js`, the profiles, `run-local.js` and the docker-compose stack (with v4 and metrics blocks that are left out for v5 only).
  - Per-API values are in `bdd.config.json`. `scripts/make_bdd_config.py` drafts it from `service.config.json`, `compat.config.json` and the v5 OAS: the paths, schemas, `@type`, FVO defaults, `lastUpdate` and a cleanup order. Values it can't be sure of are listed under `review`.
  - `scripts/instantiate_bdd.py` refuses a config that still has `review` items.
  - For TMF620, the draft differs from #87 only in the two values it flagged: `priceType` and the cleanup order (a `productOffering`/`category` cycle). The reviewed config is `tests/tmf620/bdd.config.json`.
  - The instance passes #87's 22 support unit tests plus 10 generic ones (32/32). TMF632 v5 only passes the generic tests (`tests/test_support_layer.py`: 7/7).

### T12. Feature generator ✅ done
- Generates, from `matrix.json` and the OAS:
  - F000 connectivity;
  - CRUD per resource, in both versions;
  - cross-version;
  - compatibility, with one `Rule` per lossy row;
  - an end-to-end feature skeleton.
- It drafts domain test data and the per-version builders for review.
- It checks that every lossy row has a scenario.
- **Done:** for TMF620, the generated features cover the same rows as #87's F001–F008. They pass 348/348, or as many scenarios as are generated, on the #88 compose stack.
- **Result:**
  - `scripts/generate_features.py` writes F000 connectivity, CRUD and lifecycle per resource, cross-version, compatibility and end-to-end features. Values are sampled from the two specs (`scripts/samples.py`), and warning paths are turned into v4 names with the compat renames.
  - The step definitions are generic templates.
  - The first run drafts `testData/test-data.yaml` for review, together with its loader and unit test.
  - `test/features.test.js` checks every create body in the features against its version's create schema.
  - The coverage check gives every lossy row a `Rule`. For TMF620 that's 39 rows: 31 get full scenarios and 8 get `@SkipTest` skeletons with a `TODO(review)`: G8, G9, RP1, AT1, CV1, C1, O6 and O7.
  - #87 hand-wrote the scenarios for the rows behind RP1, AT1, CV1, O6 and O7 (party roles, attachments, characteristic values, embedded prices). Those stay a review step.
  - On the #88 compose stack, with #87's test data, 260 of the 262 generated scenarios pass.
    - The 2 failures (O8, P6) are a real #88 defect: v4 accepts a `productOfferingTerm[].duration.amount` of 1.5, which v5 stores as an integer. The skills' compat package refuses it with `422-TYPE`.
    - The first run also found that #88's v4 stores a characteristic relationship `href` that isn't a URI, after which v5 answers a read with a 500.
  - Golden tests: `tests/test_features.py`, with the live run under `BDD_LIVE=1` (only O8 and P6 may fail). Together with T11's tests, 14 of 14 pass.

### T13. `generate-dual-version-bdd-tests` skill ✅ done
- `SKILL.md`, the review step for test data, and evals.
- **Done:** produces a TMF632 suite that runs, and fails as expected, against a v4-only Party Management, which shows the v5 checks are real.
- **Result:**
  - `SKILL.md`, the review steps for the config and the test data, and 3 evals (`evals/evals.json`).
  - The TMF632 pilot used today's Party Management with its own v4 `swagger.yaml` and the draft TMF632 matrix. Its reviewed config is in `tests/tmf632`: the Individual is named by `familyName`, and the v4 and v5 create defaults are set. Its test data is Example Telco's parties: the operator, a small-business customer and two people, with related parties in each version's shape.
  - The pilot also found gaps in the generator, which are now fixed:
    - a naming attribute must exist in both versions;
    - the v4 create schema can require more than the name, so the v4 client now adds reviewed defaults;
    - a v4-only row can list several paths;
    - FVO defaults were wrongly stripped from v4 bodies (the offline body check caught this).
  - The suite has 83 scenarios. 25 lossy rows get a Rule: 19 have generated scenarios and 6 are skeletons (RP1, CM1, AT1, CV1, I1, O1).
  - Against the v4-only Party Management, all 22 v4 connectivity and CRUD scenarios pass.
    - Every v5 scenario fails: there is no v5 service.
    - Every compatibility scenario fails. With a stand-in metrics URL, 16 of them fail because v4 stores data the compat layer must refuse (expected 422 or 400, got 201), and 10 need v5.
    - So the v5 and compatibility checks are real.
  - Golden test `TMF632DualFeatures`, offline. All 17 golden tests pass; the live TMF620 run needs `BDD_LIVE=1`.

## Phase 4: Verification skill

### T14. Verify scripts and procedure ✅ done
- Generalise the #87 scripts:
  - the seed script, which makes a data set from `matrix.json` with a document for every quarantine row, one that can't be converted, and a listener;
  - the verify script;
  - the overlap check;
  - the post-renderer for local images;
  - the CTK run configuration.
- `references/procedure.md` covers the T22/T23 steps and the traps in spec §4.5.
- **Done:** run against the #88 branch, it reproduces the 1.4.6 → 1.5.0 results (33/2/1 migration, UIDs kept, one listener).
- **Result:**
  - `skills/verify-dual-version-upgrade/scripts`:
    - `make_seed.py`: one document per `v4-only-attr` row and one that can't be converted, drawn from the matrix and the v4 spec. It adds the reviewed v5 defaults that v4 also has, so the seed is realistic. `--rows` repeats an earlier run.
    - `seed.js`: writes the suite's test data and the seed through v4.
    - `verify.py`: `snapshot`, `check` and `overlap`.
    - `postrender.py`, `ctk.py` (any `tmforumorg/*-ctk` image) and `report.py`.
  - `references/procedure.md` covers the steps and the four traps. There are 10 offline tests (`tests/test_scripts.py`).
  - **Local Canvas run** (docker-desktop, release `r1`):
    - Fresh install of chart 1.4.6 from `8a523a3`, on the published images.
    - Seeded 34 documents with `--rows P7,S5,S8`: the 31 test-data entries, a price with `constraint`, a specification with `charSpecSeq`, and one with `valueFrom: "Unlimited"`.
    - Upgraded to 1.5.0 from `a6be39ab` with the `-local` images, a values file and the post-renderer.
    - The `--reuse-values` dry run fails as documented.
  - **Results** (these reproduce #87's 1.4.6 rerun):
    - All 4 ExposedAPI UIDs kept, and the v5 API was added and is ready.
    - `r1-prodcatapiv4` rolled; both init Jobs untouched; one listener.
    - Migration: `33 converted (2 with quarantined attributes, 0 given lifecycleStatus "In design" …), 1 left unchanged`. Both quarantine records are present, and the counter shows `W-V4ONLY-QUARANTINED` ×2 and `RANGE-NOT-INTEGER` with `operation=migration`.
    - Read-back: 31/31, 2/2 and 1/1. The unconvertible document gets `500 TMF620-V5-500-UNMIGRATED` from v5.
    - Overlap: 3/3.
    - With the seed present:
      - BDD: 260/262. O8 and P6 fail, which is #88's known `duration.amount` defect.
      - v4.1.0 CTK: **44/44 requests, 1038/1038 assertions**.
  - **Found:**
    - #88's v5 answers 501 for `/hub` and sends no events, so a change through v5 doesn't add to the business-event counter. The check reports it as a FAIL. The skills' v5 template has a hub and events.
    - The first seed had a price without `priceType`. v4 accepts it, but the CTK then failed 4 assertions; `make_seed.py` was fixed for this.
    - #88 converts a v4 price without `priceType` and serves it through v5 without one.

### T15. `verify-dual-version-upgrade` skill ✅ done
- `SKILL.md`, the results table for `tasks.md`, the draft write-up, and evals.
- It never posts or pushes.
- **Done:** produces the #87-style results table for the #88 rerun.
- **Result:** `SKILL.md`, with the ask-first gate (local context only, the release's data is deleted) and seven steps. It also has a table of what each check proves, and 3 evals: the TMF620 rerun, a refusal on a non-local context, and a FAIL that must be explained rather than hidden. `report.py` produced the #87-style results table and a draft write-up for the #88 rerun (kept outside the repository). It writes drafts only; it never posts or pushes.

## Phase 5: Entry points

### T16. `add-dual-version-api` skill ✅ done
- `SKILL.md` runs T1 → T4 → T10 → T13 → T15, with a review gate between each and the rename-release check.
- It writes the per-API `spec.md` and `tasks.md` from templates.
- Evals.
- **Done:** a dry run on Product Catalog reports that nothing qualifies. A dry run on Party Management proposes the rename release, then the matrix.
- **Result:**
  - `skills/add-dual-version-api`:
    - `SKILL.md`: plan, then the rename release, then the spec folder, then the four skills with a review gate between each. It stops before anything leaves the machine.
    - `scripts/plan.py`: runs find-tmf-api-versions on the chart and gives each core exposed API a status: `no`, `done`, `elsewhere` (a `specs/*-tmfxxx-v4-v5` folder on another branch) or `candidate`. For a candidate it gives the default versions and the rename-release check (rules 7 and 8, and `/hub` idempotency).
    - `scripts/start.py` and `templates/spec.md` and `templates/tasks.md`: the per-API spec folder in the #87 layout.
    - 3 evals and 6 offline tests.
  - **Dry run on `charts/ProductCatalog`:** TMF620 is `elsewhere`, because `specs/87-productcatalog-tmf620-v4-v5` is on `feature/87-productcatalog-tmf620-v4-v5`. TMF671 is `no`, because no v5 is published. So nothing is left to do on this component.
  - **Dry run on `charts/PartyManagement`:** TMF632 is a candidate (v4 4.0.0 + v5 5.0.0). The planner proposes a rename release first:
    - rename the service and deployment `r1-partymanagementapi` to `…v4`;
    - stop `initialization.js` hard-coding the service, and use `TMF632_V4_API_URL` instead;
    - rename the Job `r1-partymanagementinitialization`;
    - make the v4 `POST /hub` idempotent (#89's `getDuplicateQuery`).
  - Only then does it go on to the matrix. `start.py` writes a `tasks.md` with an R1 rename task ahead of T1.
  - The tests found a bug, now fixed: callers of a service already named `…v4` were flagged.

### T17. `create-oda-component` changes ✅ done
- Step 2b (spec §5): v4 only, v4 + v5, or v5 only for each qualifying API, asking only for the minors of the chosen versions.
- The Step 4, 5 and 6b changes. For a v5-only API, the initialization Job registers the metrics listener on the v5 `/hub`.
- `references/dual-version.md`.
- The MCP `specification[]` fix in `references/chart-patterns.md`.
- **Fallback:** if the dual-version skills aren't installed, it says so once and continues with v4 only.
- Update the skill's evals.
- **Done:**
  - Step 2b offers the three choices only for qualifying APIs, never for TMF672, and lists the minor versions.
  - Without the new skills installed, the skill's behaviour is unchanged.
- **Result:**
  - **New Step 2b in `skills/create-oda-component/SKILL.md`:**
    - It checks that the dual-version skills are installed. If they aren't, it says so once and carries on with v4 only, unchanged.
    - It runs find-tmf-api-versions on the selected core exposed APIs.
    - For each qualifying API only, it offers v4 only, v4 + v5 or v5 only. It never offers this for TMF672, TMF669, MCP, metrics or an API with no v5.
    - It then asks only for the minors of the chosen versions.
  - **Steps 4, 5 and 6b:**
    - **4a-dual:** implement-dual-version-api in greenfield dual or v5-only mode. The init Job registers on v4 for dual and on v5 for v5 only, from `TMFxxx_V4/V5_API_URL`.
    - **Step 5:** `…v4` and `…v5` names from the start, two `specification[]` entries and `component.tmfxxxv5.enabled`.
    - **6b:** render with the switch on and off and with MCP on, run the unit tests, and run the BDD suite on docker-compose.
  - **`references/dual-version.md`:** the three modes, the qualifying rule, and the chart templates (based on #87's TMF620 entry). It also covers what to do without the skills.
  - **`references/chart-patterns.md`:** the MCP exposed API is now a `specification[]` entry (#90).
  - **`evals/evals.json`, 5 evals:**
    - TMFC005: the choice is offered for TMF620 only.
    - TMFC001: MCP uses `specification[]`.
    - TMFC028: TMF632 dual.
    - TMFC028: TMF632 v5 only.
    - The fallback without the skills.
  - find-tmf-api-versions on TMFC028 today: TMF632 and TMF701 both qualify (v4 4.0.0, v5 5.0.0).

## Phase 6: Pilots and contribution

### T18. Retrofit pilot: TMF632 Party Management
- Run `add-dual-version-api` on `charts/PartyManagement`, including the rename release if one is needed.
- Fix every gap in the skills that the pilot shows, and add new common-model patterns to the shared library.
- **Done:** spec §7, criterion 3. Record the results and every skill change in this file.

- **Progress (rename release):**
  - `add-dual-version-api`'s planner proposed the rename release, which is now committed as `4f900e8` on `feature/partymanagement-tmf632-v4-rename`, branched from `origin/master` (not pushed). Chart 1.0.4:
    - `<release>-partymanagementapiv4` deployment and service; the ExposedAPI keeps its name.
    - The Job is now `<release>-partymgmtinit`, and reads `TMF632_V4_API_URL` (initialization image 1.1.0).
    - `POST /hub` is idempotent (`partymanagementapi` 1.0.1), with 2 `node:test` unit tests that fail without the fix.
    - README "Upgrading to chart 1.0.4" section and the regenerated diagram (verified).
  - `helm lint` and `helm template` pass, with and without MCP.
  - Rerun on that chart, the planner reports "no rename release needed".
  - **Local Canvas upgrade check** (docker-desktop, a new release `pm1` beside `r1`): installed the published chart 1.0.3, with published images and the post-renderer; created one Individual through v4 (counter 1); then upgraded to 1.0.4 with `partymanagementapi:1.0.1-local` and `partymanagementinitialization:1.1.0-local` (revision 2).
    - All 3 ExposedAPI UIDs were kept (`…-party-management-v4` is `7a77e735…`, before and after), and the Component is `Complete`.
    - `pm1-partymanagementapi` was replaced by `pm1-partymanagementapiv4`, and the old deployment, service and Job are gone. The Job `pm1-partymgmtinit` ran and completed.
    - Still one metrics listener (the same id, `a2bbd22e…`). The v4 API logged `listener already registered for callback http://pm1-partymanagement-sm:4000/listener`.
    - The seeded Individual reads back (200). A create after the upgrade took the counter from 1 to 2, so each event is counted once.
    - `--reuse-values` renders for 1.0.4, because the chart adds no new values.
  - **Found (already in the published image, not caused by the rename):** `PATCH /individual/{id}` answers `500 Internal database error` (`patchIndividual: TypeError: Cannot convert undefined or null to object`). It does the same on the published `partymanagementapi:1.0.0`, reproduced with a local Mongo. This needs fixing before the v5 work relies on v4 PATCH (the BDD cross-version update scenarios).
  - **Fixed** in `e406a6c` on the same branch (also image 1.0.1):
    - **Root cause:** the PATCH body has no `id`, so `processCommonAttributes` minted a new one, and an `href` of `…/individual/{id}/{new id}`. `$set` stored them. The `findOne` by the old id then found nothing, and `cleanPayloadServiceType(null)` threw. So the change was stored, but under a new id.
    - **Fix:** `patchIndividual` and `patchOrganization` drop `id` and `href` before `$set`, and return 404 for an unknown id.
    - **Tests:** `test/patch.test.js` runs the real `processCommonAttributes`. Its 4 tests fail without the fix; `npm test` gives 6/6.
    - **Checked on `pm1`** (rebuilt `1.0.1-local`): PATCH 200 with the same id, the change reads back, 404 for an unknown id, and one `IndividualAttributeValueChangeNotification` (counter 1 → 2).
    - **Not fixed (separate, pre-existing):** a PATCH sent as `application/merge-patch+json` returns 200 but changes nothing, because the body isn't parsed. The v4 swagger only `consumes` `application/json`.
  - `pm1` is still installed.
  - **TMF632 matrix** in `specs/92-partymanagement-tmf632-v4-v5/` (T1 there has the results and decisions). 32 rows; the review was closed on 2026-11-28 (CM1 mapping and the I10/O6 drop accepted). Next: implement-dual-version-api, starting with the ContactMedium rule.
  - **Implementation** (that work's T2–T4) is on `feature/partymanagement-tmf632-v4-v5`, from the rename branch. It builds chart 1.1.0, and every unit test passes. Skill changes:
    - `compat-core` has a new shared `contactMedium()` rule. `generate_rules.py` emits it, maps the ContactMedium subtypes to v4 `ContactMedium` for the shape walk, and writes its row tests.
    - `generate_rules.py` places a common pattern at every location in a row (`sites()`), not only the first, and only as a list where v5 has a list (TMF632 Attachment).
    - `apply_chart.py` builds the v5 `path`/`developerUI` from the v5 base path (TMF632: `party/v4` and `partyManagement/v5`), with a new test, and accepts a container port name without the release prefix.
    - All three skills' suites pass (9, 9 with 4 skipped, 26 with 1 skipped), including the TMF620 end-to-end and #88 golden comparisons.
  - **Skill changes the matrix showed:**
    - `build-tmf-compatibility-matrix`: `--v4-url`/`--v5-url` record the pinned URL instead of a local path. Review decisions are shown in the notes. SKILL.md says to check that a rename target isn't already used by v4.
    - **New kind `v4-only-drop`**, for v4-only attributes with no data v5 needs, accepted and dropped. It covers classify docs, the legend, `compat-core` `translate.js` (`dropV4`), `generate_rules.py` (config and row tests) and `generate_features.py` (a BDD scenario).
    - **Gap:** `common.contactMedium` is recognised but has no rule in the shared library. It is written in that work's T2.
  - **BDD suite** (that work's T5/T6): 99/99 scenarios pass on docker-compose. The suite is on the component branch. Skill changes the run showed:
    - `apply_v4.py` finds a `mongoUtils` declaration anywhere in `index.js`, including in a `const` list. Before, it added a second one and the v4 service stopped with a SyntaxError. There's a test with `node --check`.
    - `apply_v4.py --dockerfile` also writes `<dockerfile>.dockerignore`, so a host `node_modules` can't replace the image's.
    - **New kind `v4-required`:** a nested v4 schema requires attributes that v5 makes optional (TMF632 `Characteristic`: `name`, `value`).
      - **Matrix:** `classify.py` finds it (`flatten.tree()` now records each referred schema's required list), with a fixture test, rule-kinds.md, the matrix schema, the legend and a SKILL.md review step.
      - **`compat-core`:** `translate.js` leaves such entries out of v4 reads, with `W-V4REQUIRED-MISSING`, and `patch.js` keeps them on a v4 PATCH.
      - **`generate_rules.py`:** writes the `v4Required` config and row tests for the read and the PATCH.
      - **`generate_features.py`:** a read and a PATCH scenario per row. v5-only scenarios now send what v4 requires, so their v4 read is valid.
  - **Upgrade check** (that work's T7, 2026-11-29): `pm1` on docker-desktop, chart 1.0.4 → 1.1.0 with the seed present. All 18 checks pass, including the BDD suite (99/99 through the gateway), the v4 CTK (`tmf632-v4.0.0-ctk:1.0.2`, 23/23 requests, 354/354 assertions) and the v5 CTK (`tmf632-v5.0.0-ctk:1.0.1`, 64/64 tests). Skill changes the run showed:
    - **`compat-core` `hub.js` (a real defect):** a change through v5 didn't reach the v4 listeners on the Canvas. Behind the `/<release>-<component>` prefix the v4 generator's `getServiceGroup` gives `tmf-api/<apiName>`, not `<apiName>/v4`. The publisher now looks for both, with a test. docker-compose has no prefix, so the BDD suite didn't show it, and #88's v5 has no `/hub`, so the TMF620 run didn't either. Product Catalog's `r1` listener has the same form, which matters for T23.
    - **`verify-dual-version-upgrade`:**
      - `make_seed.py` writes one "dropped" document per `v4-only-drop` row. `verify.py` checks the stored document after the migration and in the overlap. TMF632 has no `v4-only-attr` rows, so without this the seed exercised none of the matrix.
      - The business-event PATCH changes the suite's name attribute instead of `description`, which TMF632's Individual doesn't have.
      - `ctk.py` runs the newer Cypress CTKs too (config in `/ctk`, reports in `/reports`). `report.py` describes the seed that was used, and doesn't count hooks as steps.

### T19. Greenfield pilot ✅ done
- Generate a component with a qualifying API through `create-oda-component` twice: once choosing v4 + v5, once choosing v5 only. Use one that isn't already in this repository, so the result is clean.
- **Done:** spec §7, criterion 4.
- **Result (2026-11-29):** TMFC012 Resource Inventory with TMF639 ([its tasks](../91-resourceinventory-tmf639-v4-v5/tasks.md)).
  - **v4 + v5:** on `feature/resourceinventory-tmf639-v4-v5`, not pushed; issue [#91](https://github.com/tmforum-oda/reference-example-components/issues/91). On docker-desktop, `ri1-resourceinventory` reached `Complete` with two TMF639 ExposedAPIs. Its BDD suite passes on docker-compose and through the gateway: 176/176 scenarios.
  - **v5 only** (scratch): `ri5-resourceinventory` reached `Complete` with one v5 ExposedAPI. CRUD works through the gateway, and the business-event counter went up (0 → 3).
  - **CTKs:** v4 10/10 requests (91/91 assertions); v5 51/51 tests after two v5 service template fixes. The fixes: a discriminator mapping to a schema outside the `oneOf` gets its own branch, and `?fields=none` / `?fields=!a` are supported.
    - The fixes are in the TMF632 v5 service too (pm-dual). Rebuilt on `pm1`: v5 CTK 64/64, v4 CTK 23/23 requests (486/486 assertions), BDD 99/99 through the gateway.
  - **Skill changes the pilot showed** (`d2524b8`, `cb850ec`):
    - **Subtypes:** a v4 endpoint that is a v5 `@type` under another path (`--subtype`).
    - **Enums:** named enum schemas are compared, and renamed values are mapped (the `enumMap` rule, with generated BDD scenarios).
    - **References:** `relatedEntityWrapper` handles a v4 object that becomes a v5 list.
    - **Spec parsing:** `_RES` wrappers and server URL variables.
    - **v4:** PUT.
    - **`apply_chart --greenfield`**.
    - **create-oda-component:** Step 2b asks how to map a folded v4 endpoint. The v5-only init Job sends `"@type": "Hub"`; without it the component still reaches `Complete` but counts no events.

### T20. Golden test and evals
- Run the full skill chain on TMF620 and compare with #87 (spec §6).
- Run every skill's evals.
- **Done:** spec §7, criteria 2, 5, 6 and 7.
- **Evals run (2026-11-30):** all 24, each by a fresh agent following the skill, then graded against the eval's expectations (skill-creator `agents/grader.md`). No baseline runs.
  - **Setup:** each run had its own copy of the repository, set to the state its prompt assumes:
    - the skills only (part 4 PR branch, `677310c`);
    - plus the drafted or reviewed TMF632 matrix, or the generated TMF632 suite;
    - or the #87 branch with the skills added.

    The first runs used worktrees of this branch, where the finished pilots made plan.py report TMF632 as `elsewhere`. Those were rerun.
  - **Result: 76/91 assertions; 19 of 24 evals pass every assertion.**

    | Skill | Evals | Assertions |
    |---|---|---|
    | find-tmf-api-versions | 3/3 | 8/8 |
    | build-tmf-compatibility-matrix | 3/3 | 10/10 |
    | implement-dual-version-api | 3/4 | 14/16 |
    | generate-dual-version-bdd-tests | 1/3 | 5/11 |
    | verify-dual-version-upgrade | 2/3 | 12/13 |
    | add-dual-version-api | 3/3 | 12/12 |
    | create-oda-component | 4/5 | 15/21 |

  - **The 15 failures are in the evals, not the runs.** In every case the run did what the skill says.
    - create-oda-component 1 (0/6): the prompt says "TMFC005 Product Catalog Management", but TMFC005 is Product Inventory, so the run stopped to ask. Eval 2 has the same kind of error: Service Catalog is TMFC006, not TMFC001.
    - generate-dual-version-bdd-tests 1 (1/4): it stopped at the step 1 review, correctly, but the prompt gives no answers to carry on with.
    - generate-dual-version-bdd-tests 2 (1/4): the eval assumes a v5 service and compat package that the drafted-matrix state doesn't have.
    - implement-dual-version-api 2 (2/4): "the reviewed draft matrix" names the unreviewed draft. It should name `tests/tmf632/matrix.json`.
    - verify-dual-version-upgrade 3 (2/3): it assumes a v5 service without `/hub` (#88). The TMF632 v5 service has one.
  - **The standalone criterion:** create-oda-component 5, with the three dual-version skills removed, said once that they aren't installed and built every API at v4. The rest was as before.
  - **The chain on TMF620:** implement-dual-version-api 4 added TMF620 v5 to a copy of chart 1.4.6, with 19 rules and 0 stubs.
    - Tests: compat 104, v4 16/16, v5 37/37, metrics 6/6.
    - The chart renders the same as #88's 1.5.0, apart from the v5 spec URL, which is pinned to a commit.
  - **The upgrade check on the local Canvas:** verify-dual-version-upgrade 1 ran 1.4.6 → 1.5.0 on `r1`.
    - UIDs were kept, there was one listener, and the migration matched the seed (39 converted, 8 quarantined, 1 unchanged).
    - BDD 260/262, v4 CTK 1173/1176, v5 CTK 143/165.
    - It found three #88 component gaps:
      - a bundled offering ref without `id` is migrated as converted, and v5 then answers 500 for the offering list;
      - v5 has no `/hub` (T23);
      - O8/P6 `duration.amount` isn't enforced.
  - **Skill defects found, and fixed (2026-11-30)** on the PR branches #94–#97, carried up the stack and into this branch:
    1. `classify.py` reported `_FVO`/`_MVO` schemas as incomplete discriminator mappings, because it compared schema names with the mapping keys (`@type` values).
       - **Fix:** it now compares them with the mapping values too.
       - **Result:** the matrices and upstream drafts were recomputed, with their rows unchanged. TMF632 went from 9 to 3 discriminator defects, TMF620 from 7 to 3, and TMF638 and TMF639 have none left, so their drafts were removed.
       - **Still open:** TMF637's draft waits until its v5 spec is fetched.
    2. **v5-only BDD suite, 2 undefined end-to-end steps.** `EndToEndSteps.js` now matches the v5-only wording too. The v5-only test runs a dry run.
    3. **MCP template allowed `mcp` 2.x.** It now pins `mcp[cli]>=1.6.0,<2`.
    4. **Local path in the TMF632 matrix.** `classify.py` records a URL as it is, a path inside the repository as relative, and anything else by its file name. The TMF632 and TMF639 pilot matrices now record the pinned URL.
    5. **Rename check needed a compat package.** `apply_chart.py --rename-check TMFxxx` needs only the chart, and step 2 of the skill uses it.
    6. **`r1-apiparty` default.** `generate_rules.py --component-name` is now required.
    7. **`make_bdd_config.py` and hand-written services.** `--v5-spec` stands in for `service.config.json`. A `compat.config.json` generated into a work folder stands in for the compat package's (step 1).
    8. **`apply_v4.py` added no tests.** It now writes `test/compatIntegration.test.js`: every resource through `compatStorage`, the metrics batching, and the migration on a fake MongoDB. All 13 tests pass on TMF620, TMF632 and TMF639.
    9. **Example payloads.** `scripts/check-examples.js` in the compat package reports each example payload that v4 now refuses. Step 4 runs it on the MCP server's `example_payloads/`.
    10. **One Docker organization.** create-oda-component's Step 3 explains it: in this repository the chart pulls from `tmforumodacanvas`, and a namespace of the user's own means building and pushing the images by hand.
  - **Eval prompts fixed:**
    - create 1 and 2 have the right component ids;
    - bdd 1 gives the review answers and the matrix;
    - bdd 2 expects the stop at the unreviewed draft, and the BDD skill now checks its prerequisites first;
    - impl 2 names the reviewed TMF632 fixture;
    - verify 3 names Product Catalog 1.5.0.
  - **Eval changes suggested by the graders:** fix the prompts above, and check content rather than steps. For example: the upgrade results table matches the seed counts, the v5-only tests have `/hub` and events, and no defect row is a false positive.

### T22. Diagram plugin: one row per `specification[]` entry
- Draft a request for the `generate-component-svg-diagram` plugin (in `tm-forum-oda-consumer`):
  - draw one exposed-API row per `specification[]` entry, labelled with its major version;
  - read `implementation`, `apiType` and `path` from the entry when the API itself has none.
- Include the wrapper script from T9 as the reference behaviour, and the Product Catalog chart as the test case.
- When the plugin supports it, remove the wrapper from `implement-dual-version-api` and render with the plugin directly.
- **Done:** the request is drafted, and posted when the user asks. Once the plugin is released, the wrapper is gone and the Product Catalog diagram renders the same.

### T23. Product Catalog: v5 `/hub` and events (later)
- Bring spec §3, rule 12 to the Product Catalog component, which #87 left with events on v4 only. Use the T8 template.
- **Done:** a separate change and PR, when the user asks for it.

### T21. Ready to contribute (maintainer decision)
- Decide how to split the work into PRs. A suggested order:
  1. the version check and matrix skills;
  2. the implementation skill;
  3. the tests and verification skills;
  4. the entry points and the `create-oda-component` change;
  5. the TMF632 pilot as its own component PR.
- **Done:** the user has decided, and the PRs are opened when the user asks.
