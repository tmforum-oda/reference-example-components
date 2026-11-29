# Tasks: @@API@@ v4 + v5 side by side (@@ISSUE@@)

Spec: [spec.md](spec.md). Each task names the skill that does it. **Review** marks a
gate: stop and go through the result with the maintainer before the next task.

## Phase 0: Ground truth

### T0. Versions and the rename check
- `find-tmf-api-versions` and `add-dual-version-api/scripts/plan.py` on `charts/@@CHART@@`.
- **Result:** v4 @@V4@@ + v5 @@V5@@. Rename release: @@RENAME_STATUS@@

@@RENAME_TASK@@
### T1. Compatibility matrix
- `build-tmf-compatibility-matrix` from the v4 @@V4@@ and v5 @@V5@@ specifications.
- **Review:** every row marked `needsReview`, the hand-written rows, and the defects
  found in the specifications (drafted as upstream issues, not posted).

## Phase 1: Implementation

### T2. Compat package and v4 service on v5 storage
- `implement-dual-version-api`: the rule generator, `shared/@@api@@-compat`, the v4
  service's persistence boundary, the startup migration and the compatibility counter.
- **Review:** the generated rules for the hand-written rows; the unit tests pass.

### T3. v5 service
- `implement-dual-version-api` (`make_v5.py`): CRUD on the shared collections, `/hub`
  and events, migration of unmarked documents it meets.

### T4. Chart and images
- `implement-dual-version-api`: the v5 deployment and service, the second
  `specification[]` entry, `component.@@api@@v5.enabled`, image versions, README,
  changelog, the regenerated architecture diagram.

## Phase 2: Tests

### T5. BDD suite
- `generate-dual-version-bdd-tests`.
- **Review:** `bdd.config.json` (its `review` list) and the drafted test data.

### T6. Green on docker-compose
- The suite's `docker compose up -d --build --wait`, then every profile.

## Phase 3: Verification

### T7. Local Canvas and upgrade check
- `verify-dual-version-upgrade`: install @@CHART_VERSION@@, seed, upgrade, check, overlap,
  BDD and CTK with the seed present.
- **Review:** each FAIL, explained.

### T8. Ready to contribute (maintainer decision)
- The results table from T7 and the draft write-up. Commit, push, PR and any issue
  comment are the maintainer's.
