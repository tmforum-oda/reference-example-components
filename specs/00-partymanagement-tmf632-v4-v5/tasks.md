# Tasks: TMF632 v4 + v5 side by side (no issue yet)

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

### T3. v5 service
- `implement-dual-version-api` (`make_v5.py`): CRUD on the shared collections, `/hub`
  and events, migration of unmarked documents it meets.

### T4. Chart and images
- `implement-dual-version-api`: the v5 deployment and service, the second
  `specification[]` entry, `component.tmf632v5.enabled`, image versions, README,
  changelog, the regenerated architecture diagram.

## Phase 2: Tests

### T5. BDD suite
- `generate-dual-version-bdd-tests`.
- **Review:** `bdd.config.json` (its `review` list) and the drafted test data.

### T6. Green on docker-compose
- The suite's `docker compose up -d --build --wait`, then every profile.

## Phase 3: Verification

### T7. Local Canvas and upgrade check
- `verify-dual-version-upgrade`: install 1.0.4, seed, upgrade, check, overlap,
  BDD and CTK with the seed present.
- **Review:** each FAIL, explained.

### T8. Ready to contribute (maintainer decision)
- The results table from T7 and the draft write-up. Commit, push, PR and any issue
  comment are the maintainer's.
