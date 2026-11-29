# Resource Inventory Source Code

This is the Node.js reference implementation of the [TMFC012 Resource Inventory](https://www.tmforum.org/oda/directory/components-map/production/TMFC012) ODA Component. It exposes TMF639 Resource Inventory Management v4.0.0 and v5.0.0 side by side, on one store. For deployment instructions see the Helm chart at [../../charts/ResourceInventory](/charts/ResourceInventory/).

It was generated with the `create-oda-component` skill (T19 of the dual-version skills): the TMF639 v4 microservice from the PartyManagement patterns, then `implement-dual-version-api` for the v5 microservice and the compatibility layer, and `generate-dual-version-bdd-tests` for the tests.

## Repository structure

| Directory / File | Description |
|---|---|
| `resourceInventoryV4Microservice/` | TMF639 v4.0.0 (`/resource`, `/physicalResource`, `/logicalResource`) |
| `resourceInventoryV5Microservice/` | TMF639 v5.0.0 (`/resource`) |
| `shared/tmf639-compat/` | The v4 ⇄ v5 translation, generated from the compatibility matrix |
| `openMetricsMicroservice/` | Counts business events and compatibility outcomes |
| `resourceInventoryInitializationMicroservice/` | Registers the metrics microservice as a hub listener on first deploy |
| `roleInitializationMicroservice/` | Bootstraps the initial `canvasRole` on first deploy |
| `resourceInventoryMCPServerMicroservice/` | MCP server (Python) with `resource_get`, `resource_create`, `resource_update` and `resource_delete` tools |
| `tests/bdd/` | Cucumber suite: both versions, cross-version and every compatibility boundary |
| `*-dockerfile` | One Dockerfile per image |

## v4 and v5 on one store

Documents are stored once, in the TMF639 v5 format. The v5 microservice reads and writes them as they are; the v4 microservice translates each request and response with `shared/tmf639-compat` at its storage boundary. The translation rules come from the reviewed compatibility matrix, [specs/00-resourceinventory-tmf639-v4-v5/compatibility-matrix.md](../../specs/00-resourceinventory-tmf639-v4-v5/compatibility-matrix.md). The main points:

- **Subtypes.** v4 `/physicalResource` and `/logicalResource` are v5 `/resource` with `@type` `PhysicalResource` and `LogicalResource`. All three share one collection; v4 `/resource` lists every resource.
- **Renamed states.** `administrativeState` `shutdown` is v5 `shuttingDown`; `operationalState` `enable`/`disable` are v5 `enabled`/`disabled`. Each version reads and filters in its own values.
- **Wrapped references.** v4 `relatedParty`, `place` and `resourceRelationship` hold the reference directly; v5 wraps it (`partyOrPartyRole`, `place`, `resource`). v4 `place` is one object and v5 `place` a list: v4 shows the first place and warns about the others.
- **Refused through v4 (422):** `resourceStatus` (v5 splits it into X.731 states) and attachment content (v5 attachments are references only).
- **Left out of v4 reads, with a warning header:** v5-only attributes such as `lifecycleState`, `validFor` and `externalIdentifier`, and a `resourceSpecification` without the `href` v4 requires. A v4 update keeps them.

Each code and warning is counted by `openMetricsMicroservice` (`<release>_resourceinventory_tmf639_compatibility_total`), and business events by `<release>_resourceinventory_api_counter`.

### Known limits

- Characteristics inside a v4 `resourceRelationship` are stored without the `@type` v5 needs.
- A v5 `ResourceFunction` or `SoftwareResource` read through v4 `/resource` is shown as a base `Resource`.
- A v5 characteristic without `valueType` reads through v4 without one.
- The v4 `href` of a resource created through v5 points at v4 `/resource`, even for a `PhysicalResource`.
- There is no migration of v4 documents from separate collections: this component started on the v5-format store.

## Architecture overview

```
[v4 client] ──► [resourceInventoryV4Microservice] ──tmf639-compat──┐
                                                                   ├──► [MongoDB, v5 format]
[v5 client] ──► [resourceInventoryV5Microservice] ─────────────────┘
                        │ events (each listener gets its own version's event)
                        ▼
                [openMetricsMicroservice] ◄── compatibility outcomes (v4)
```

## Building Docker images

The images are published to the `tmforumodacanvas` Docker Hub organization by the
[Build Component Images](../../.github/workflows/build-images.yml) workflow, which reads
[`dockerbuild-config.yaml`](../../dockerbuild-config.yaml):

| Image | Dockerfile |
|-------|------------|
| `tmforumodacanvas/resourceinventoryapi:1.0.0` | `resourceinventory-v4-dockerfile` |
| `tmforumodacanvas/resourceinventoryapiv5:1.0.0` | `resourceinventory-v5-dockerfile` |
| `tmforumodacanvas/resourceinventorymetrics:1.0.0` | `openMetricsMicroservice-dockerfile` |
| `tmforumodacanvas/resourceinventoryinitialization:1.0.0` | `resourceinventoryinitialization-dockerfile` |
| `tmforumodacanvas/resourceinventory-roleinitialization:1.0.0` | `roleinitialization-dockerfile` |
| `tmforumodacanvas/resourceinventorymcp:1.0.0` | `resourceinventory-mcp-dockerfile` |

To build an image locally (from the repository root):

```bash
python scripts/images.py build resourceinventoryapi
```

## Tests

```bash
cd shared/tmf639-compat && npm test            # the translation rules, one test per matrix row
cd tests/bdd && npm run local:up && npm run test:local   # the BDD suite on docker-compose
```

The BDD suite's test data (`tests/bdd/testData/test-data.yaml`) is an example telco's access network: a street cabinet, an edge router and its line card, a phone number and a service VLAN.
