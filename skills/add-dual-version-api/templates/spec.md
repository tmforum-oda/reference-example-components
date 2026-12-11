# Spec: @@COMPONENT_TITLE@@ exposes @@API@@ v4 and v5 over one v5-format store

@@ISSUE_LINE@@
Made with the dual-version skills (`add-dual-version-api`). The rules every API shares
are in `specs/92-dual-version-openapi-skills/spec.md` §3. This file records what is
specific to @@API@@ and the decisions taken on the way.

## 1. Goal

`charts/@@CHART@@` serves @@API@@ **v4 @@V4@@** (as today) and **v5 @@V5@@** side by side,
over one MongoDB store in the v5 format. Existing v4 clients keep working, a v5 client
sees the same data, and an upgrade from the current chart (@@CHART_VERSION@@) migrates
the stored v4 documents.

## 2. Scope

- In: the CRUD resources of @@API@@ (§4), the v5 `/hub` and events, the startup
  migration, the compatibility counter, the chart switch `component.@@api@@v5.enabled`,
  the BDD suite and the upgrade check on a local Canvas.
- Out (as in #87): import and export jobs, moving federation or the MCP server to v5.

## 3. Current state

- Chart `@@CHART@@` @@CHART_VERSION@@; v4 deployment `@@V4_DEPLOYMENT@@`.
- Published versions (find-tmf-api-versions, @@RETRIEVED@@): v4 @@V4_PUBLISHED@@, v5 @@V5_PUBLISHED@@.
- Rename release: @@RENAME_STATUS@@

## 4. Resources

The resource pairs, from the compatibility matrix (`matrix.json` / `compatibility-matrix.md`
in this folder):

@@RESOURCES@@

## 5. Compatibility rules

The reviewed matrix is the contract: one row per difference, each with its v5→v4 and
v4→v5 rule and the error or warning code. Rows decided by hand and their reasons:

- _(added at the matrix review)_

## 6. Existing data migration

On startup the v4 service converts every stored document without the `_schema` marker.
v4-only attributes go to `MigrationQuarantine`; a document that can't be converted is
left unchanged (v4 serves it, v5 answers `500 @@API@@-V5-500-UNMIGRATED`).

## 7. Chart changes

The v5 deployment and service `<release>-@@SERVICE@@v5`, a second `specification[]`
entry, `component.@@api@@v5.enabled` (default `true`), `@@API@@_V4_API_URL` env vars,
image versions, README sections and a changelog line, and the architecture diagram.

## 8. Acceptance criteria

1. The unit tests pass (compat package, both services, metrics, BDD support).
2. The BDD suite passes on docker-compose and on the local Canvas.
3. The upgrade from @@CHART_VERSION@@ (verify-dual-version-upgrade): ExposedAPI UIDs kept,
   one listener, migration counts match the seed, v4 CTK passes with the data present
   (and the v5 CTK, if one is published).
4. The results are recorded in `tasks.md`.

## 9. Open questions

- _(none yet)_
