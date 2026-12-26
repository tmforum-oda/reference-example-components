# Tasks: TMF632 v4 + v5 side by side (issue #92, retrofit pilot T18)

Spec: [spec.md](spec.md). Each task names the skill that does it. **Review** marks a
gate: stop and go through the result with the maintainer before the next task.

## Phase 0: Ground truth

### T0. Versions and the rename check
- `find-tmf-api-versions` and `add-dual-version-api/scripts/plan.py` on `charts/PartyManagement`.
- **Result:** v4 4.0.0 + v5 5.0.0. The rename release is chart 1.0.4 on `feature/partymanagement-tmf632-v4-rename` (`4f900e8`, plus the v4 PATCH fix `e406a6c`), which isn't merged yet. On that chart the planner reports "no rename release needed". This work builds on it.


### T1. Compatibility matrix
- `build-tmf-compatibility-matrix` from the v4 4.0.0 and v5 5.0.0 specifications.
- **Review:** every row marked `needsReview`, the hand-written rows, and the defects
  found in the specifications (drafted as upstream issues, not posted).
- **Progress (2026-11-28):**
  - **Inputs:** classified from the component's own `swagger.yaml` against the v5.0.0 OAS pinned to `11c6a0ec`. The swagger differs from the published v4.0.0 only in descriptions, and it lacks 4 definitions that no path uses.
  - **Classifier output:** 2 resources (individual, organization), 32 rows, 12 to review, 16 v5 spec defects (2 drafts).
  - **Decided in review:**
    - **Renames:** `externalReference[].name` → `id` and `externalReferenceType` → `externalIdentifierType` (I3, I4, O2, O3), so only `owner` is v5-only.
    - **Accepted and dropped** (the new kind `v4-only-drop`): the `@` attributes on `disability[]`, `languageAbility[]`, `otherName[]` and `skill[]` (I2, I6, I7, I9), which aren't Extensible in v5.
    - **Confirmed:** `fullName` → `name` (I13), and G4.
  - **Dropped:** `taxDefinition[].@referredType` (I10, O6). It was first chosen as a rename to `@type`, but v4 `TaxDefinition` already has `@type`, so the maintainer confirmed a drop instead.
  - **CM1 ContactMedium:** the mapping in the row is accepted, including v4 `mediumType` values such as `mobile` reading back as `phone`. It stays hand-written until T2 adds a ContactMedium rule to the shared library.
  - **Review closed (2026-11-28):** no rows are left to review. The upstream drafts are not posted.
  - **Dry run** (scratchpad, nothing in the component): `generate_rules.py` and `instantiate.py` on this matrix give 36 tests: 28 pass, 7 todo, and 1 fails, the CM1 stub.

## Phase 1: Implementation

### T2. Compat package and v4 service on v5 storage
- `implement-dual-version-api`: the rule generator, `shared/tmf632-compat`, the v4
  service's persistence boundary, the startup migration and the compatibility counter.
- **Review:** the generated rules for the hand-written rows; the unit tests pass.
- **Result (2026-11-28):** on `feature/partymanagement-tmf632-v4-v5`, branched from the rename release (`e406a6c`).
  - **Source rename:** `partyManagementMicroservice` → `partyManagementV4Microservice`, and `partymanagement-dockerfile` → `partymanagement-v4-dockerfile`.
  - **Rules:** 19 rules, 0 hand-written stubs. CM1 uses the new shared `r.contactMedium()` rule (in `templates/compat-core`), not a stub.
  - **`shared/tmf632-compat`:** 36 tests; 29 pass, 0 fail, and 7 are todo rows that need no rule.
  - **`apply_v4.py`:** changed 13 files, with no `anchor not found`.
  - **v4 service:** 6/6. `test/patch.test.js` was rewritten for the shared `patchResource`. It keeps the 1.0.4 guarantee: id and href kept, one event, 404 for an unknown id.

### T3. v5 service
- `implement-dual-version-api` (`make_v5.py`): CRUD on the shared collections, `/hub`
  and events, migration of unmarked documents it meets.
- **Result:** `partyManagementV5Microservice` serves Individual and Organization at `/tmf-api/partyManagement/v5`. 6/6 tests: CRUD validated against the OAS, `/hub` idempotency, and events in both versions.

### T4. Chart and images
- `implement-dual-version-api`: the v5 deployment and service, the second
  `specification[]` entry, `component.tmf632v5.enabled`, image versions, README,
  changelog, the regenerated architecture diagram.
- **Result:** chart 1.1.0, with images `partymanagementapi` 1.1.0, `partymanagementapiv5` 1.0.0 and `partymanagementmetrics` 1.1.0. The metrics tests pass 6/6.
  - `helm lint` passes, and `helm template` renders with v5 on, off and with MCP. With v5 off there is one `specification[]` entry and no v5 deployment.
  - The init Job still registers on v4 (`TMF632_V4_API_URL`).
  - **By hand:** README configuration rows, the microservice list (6), the `kubectl get exposedapis` check, the metrics paragraph, the "Upgrading to chart 1.1.0" section, the TMF632 differences list, and the source README tables. The example PromQL query named `OrganizationCreateEvent`, but v4 listeners get `OrganizationCreationNotification`; fixed.
  - **Skill fixes this step showed:**
    - `apply_chart.py` built the v5 `path` by swapping `v4` for `v5`, which gave `/tmf-api/party/v5`; it now uses the v5 base path.
    - It required a release-prefixed container port name; Party Management's is `pmapi`.
    - `generate_rules.py` placed only the first Attachment location, as a list.
  - The diagram has a row for each of TMF632 v4 and v5.

## Phase 2: Tests

### T5. BDD suite
- `generate-dual-version-bdd-tests`.
- **Review:** `bdd.config.json` (its `review` list) and the drafted test data.
- **Result:** `source/PartyManagement/tests/bdd`, with 99 scenarios in 6 features:

  | Feature | Scenarios |
  |---|---|
  | F000 Connectivity | 16 |
  | F001 Individual CRUD | 14 |
  | F002 Organization CRUD | 14 |
  | F003 Cross-version interoperability | 12 |
  | F004 Compatibility boundaries | 42 |
  | F005 End to end | 1 |

  - **Config** accepted as drafted (2026-11-28): `familyName` names an Individual, and the defaults start with `bdd-`.
  - **Test data:** an example telco, replacing the draft. Organizations `example-telco` and `northwind-reseller` (a reseller of the first, through `organizationParentRelationship`); Individuals `alice-customer` and `bob-reseller-contact` (an employee of the reseller, through `relatedParty`). Each entry gives v4 and v5 shapes where they differ (CM1, I3/I4/O2/O3, I13, RP1). Contact details use reserved ranges.
  - **Written in review:** the scenarios of the six rows the generator leaves as skeletons (RP1, CM1, AT1, CV1, I1, O1).

### T6. Green on docker-compose
- The suite's `docker compose up -d --build --wait`, then every profile.
- **Result (2026-11-29):** 99/99 scenarios and 646/646 steps pass. The suite's unit tests pass 14/14. The v4 and v5 service tests and the metrics tests each pass 6/6, and the compat package passes 31 with 7 todo.
- **Found on the way:**
  1. **The v4 service didn't start:** `index.js` declared `mongoUtils` twice. `apply_v4.py` added a declaration because it missed the one in Party Management's `const fs = ..., mongoUtils = ...` list. Fixed in the skill and re-applied.
  2. **The v4 image had a broken compat package:** it copied the host's `node_modules`, whose `tmf632-compat` link points at a host path. `apply_v4.py --dockerfile` now writes `partymanagement-v4-dockerfile.dockerignore`. Only local builds were affected; CI builds from a clean checkout.
  3. **A gap in the matrix (I8, O5 failed):** v4 `Characteristic` requires `name` and `value`, and v5 requires neither. A v5 characteristic without a value made the v4 read invalid.
     - **Decision (2026-11-29):** a v4 read leaves such an entry out with `W-V4REQUIRED-MISSING`, and a v4 PATCH of the list keeps it.
     - **Matrix:** new rows I14 and O9, of the new kind `v4-required`.
     - **Scenarios:** the generated v5-only scenarios (I8, O5) now send the attributes v4 requires, and each new row has a read and a PATCH scenario.
     - **Checked for other gaps:** no other schema has this problem. RelatedParty's required `id` and `@referredType` are covered by RP1, and the resources' own required attributes are request rules.

## Phase 3: Verification

### T7. Local Canvas and upgrade check
- `verify-dual-version-upgrade`: install 1.0.4, seed, upgrade, check, overlap,
  BDD and CTK with the seed present.
- **Review:** each FAIL, explained.
- **Result (2026-11-29):** every check passes, on release `pm1` on docker-desktop. The draft write-up is `upgrade-write-up-draft.md` (not posted). The seed is still in `pm1`: `helm uninstall pm1 -n components` removes it.
- **FAILs on the first run, explained:**
  1. **Business events: a component defect.** A change through v5 didn't reach the v4 listeners, the metrics listener among them, because of the listener `_serviceGroup` mismatch described in the first note below. Fixed in the skill and regenerated here; the table is the second run, from a clean 1.0.4 install.
  2. **Business events: a gap in the check.** Its v4 PATCH sent `description`, which Individual doesn't have (400). Fixed in the check.

**Upgrade PartyManagement chart 1.0.4 → 1.1.0 on the local Canvas** (TMF632)

| Check | Result | Detail |
| --- | --- | --- |
| helm upgrade | ✅ | partymanagement-1.0.4 rev 1 -> partymanagement-1.1.0 rev 2 (deployed) |
| ExposedAPI UIDs kept | ✅ | 3/3 kept |
| new ExposedAPIs ready | ✅ | pm1-partymanagement-party-management-v5 (ready) |
| all ExposedAPIs ready | ✅ | 4 ready |
| deployments | – | rolled: pm1-metricsapi, pm1-partymanagementapiv4; added: pm1-partymanagementapiv5; removed: none |
| Jobs | – | pm1-partymgmtinit untouched; pm1-roleinitialization untouched |
| listeners | ✅ | 2 before, 2 after; http://pm1-partymanagement-sm:4000/listener; http://idlistkey.canvas:5000/listener |
| migration log line | ✅ | pm1-partymanagementapiv4-799dc85df9-mx685: TMF632 migration done: 10 converted (0 with quarantined attributes), 0 left unchanged, 0 skipped  (seed expects 10 converted, 0 quarantined, 0 left unchanged) |
| MigrationQuarantine records | ✅ | 0/0 records |
| compatibility counter (migration) | ✅ | no migration series |
| read back: converted | ✅ | 4/4 |
| read back: dropped | ✅ | 6/6 |
| business events | ✅ | v4 PATCH 200: counter 0 -> 1; v5 PATCH 200: -> 2 |
| overlap: converted individual | ✅ | v5 GET 200; stored converted |
| overlap: dropped individual | ✅ | v5 GET 200; stored converted; dropped value gone |
| BDD suite through the Canvas gateway, seed present | ✅ | 99/99 scenarios (646 steps) |
| v4 CTK, seed present | ✅ | 23/23 requests, 354/354 assertions |
| v5 CTK, seed present | ✅ | 64/64 tests |

- Fixed on the way (first run): a change through v5 didn't reach the v4 listeners, the metrics listener among them. Behind the Canvas's /<release>-<component> prefix the v4 service gives its listeners _serviceGroup 'tmf-api/party', and the v5 publisher looked for 'party/v4'. docker-compose has no prefix, so the BDD suite didn't show it. Fixed in the skill's compat-core hub.js; the run above is with the fix.
- The seed has nothing to quarantine and nothing unconvertible: the reviewed TMF632 matrix has no v4-only-attr row and no string-to-number type change. It has one 'dropped' document per v4-only-drop row (I2, I6, I7, I9, I10, O6); the check reads the stored document after the migration, and the dropped values are gone.
- Chart 1.0.4's images (partymanagementapi:1.0.1, partymanagementinitialization:1.1.0) aren't published yet, because its PR is open, so the previous chart ran with images built from 4f900e8, tagged -local.
- Trap met: helm upgrade --reuse-values fails with 'nil pointer evaluating interface {}.enabled' at .Values.component.tmf632v5.enabled. The upgrade used a values file.
- Rerun (2026-11-29) after the v5 template fixes from the TMF639 pilot (a discriminator subtype outside the oneOf, and ?fields=none / !field), with the v5 image rebuilt on pm1: v5 CTK 64/64 tests, v4 CTK 23/23 requests and 486/486 assertions, BDD 99/99 scenarios through the gateway. The v4 assertion count is higher than in the first run because the lists now hold more parties, from the BDD runs; every assertion passed.
- CTKs: tmforumorg/tmf632-v4.0.0-ctk:1.0.2 (Newman) and tmforumorg/tmf632-v5.0.0-ctk:1.0.1 (Cypress, with its example payloads).

### T8. Ready to contribute (maintainer decision)
- The results table from T7 and the draft write-up. Commit, push, PR and any issue
  comment are the maintainer's.
