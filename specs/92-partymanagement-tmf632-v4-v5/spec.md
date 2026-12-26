# Spec: Party Management exposes TMF632 v4 and v5 over one v5-format store

Issue: none yet.
Made with the dual-version skills (`add-dual-version-api`). The rules every API shares
are in `specs/92-dual-version-openapi-skills/spec.md` §3. This file records what is
specific to TMF632 and the decisions taken on the way.

## 1. Goal

`charts/PartyManagement` serves TMF632 **v4 4.0.0** (as today) and **v5 5.0.0** side by side,
over one MongoDB store in the v5 format. Existing v4 clients keep working, a v5 client
sees the same data, and an upgrade from the current chart (1.0.4) migrates
the stored v4 documents.

## 2. Scope

- In: the CRUD resources of TMF632 (§4), the v5 `/hub` and events, the startup
  migration, the compatibility counter, the chart switch `component.tmf632v5.enabled`,
  the BDD suite and the upgrade check on a local Canvas.
- Out (as in #87): import and export jobs, moving federation or the MCP server to v5.

## 3. Current state

- Chart `PartyManagement` 1.0.4; v4 deployment `r1-partymanagementapiv4`.
- Published versions (find-tmf-api-versions, today): v4 4.0.0, v5 5.0.0.
- Rename release: not needed: the v4 names already follow rule 7.

## 4. Resources

The resource pairs, from the compatibility matrix (`matrix.json` / `compatibility-matrix.md`
in this folder):

_(filled in from the matrix at T1)_

## 5. Compatibility rules

The reviewed matrix is the contract: one row per difference, each with its v5→v4 and
v4→v5 rule and the error or warning code. Rows decided by hand and their reasons:

- _(added at the matrix review)_

## 6. Existing data migration

On startup the v4 service converts every stored document without the `_schema` marker.
v4-only attributes go to `MigrationQuarantine`; a document that can't be converted is
left unchanged (v4 serves it, v5 answers `500 TMF632-V5-500-UNMIGRATED`).

## 7. Chart changes

The v5 deployment and service `<release>-partymanagementapiv4v5`, a second `specification[]`
entry, `component.tmf632v5.enabled` (default `true`), `TMF632_V4_API_URL` env vars,
image versions, README sections and a changelog line, and the architecture diagram.

## 8. Acceptance criteria

1. The unit tests pass (compat package, both services, metrics, BDD support).
2. The BDD suite passes on docker-compose and on the local Canvas.
3. The upgrade from 1.0.4 (verify-dual-version-upgrade): ExposedAPI UIDs kept,
   one listener, migration counts match the seed, v4 CTK passes with the data present
   (and the v5 CTK, if one is published).
4. The results are recorded in `tasks.md`.

## 9. Open questions

- _(none yet)_
