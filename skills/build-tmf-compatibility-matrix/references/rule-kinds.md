# Rule kinds

Every row in `matrix.json` has a `kind`. The kind decides what the implementation skill generates for it. The examples are rows of the hand-built TMF620 matrix in `specs/87-productcatalog-tmf620-v4-v5/compatibility-matrix.md` (#87).

| Kind | What changed | v4 → v5 (write) | v5 → v4 (read) | Code | #87 example |
|---|---|---|---|---|---|
| `resource-rename` | The resource has another path or schema name in v5 (paired because the v5 schema extends the v4 one, or by `--pair`) | Store with the v5 `@type`, and the v4 name as `@baseType` if v5 extends it | v4 `@type` and path | — | G1 `/catalog` → `/productCatalog` |
| `type-required` | v5 requires `@type` on every nested object that extends `Extensible` | Fill in a missing `@type` from a table generated from the OAS | Keep it | — | G2 |
| `href` | The base paths differ | Store a version-neutral `/{resource}/{id}` | Rebuild with the v4 base and resource name | — | G4 |
| `format-change` | Only the `format` differs (e.g. `uri` vs plain string) | Seamless | Seamless | — | G5 `@schemaLocation` |
| `create-stricter` | The v5 create body (FVO) requires attributes the v4 create doesn't | The stored document only has to be valid against the resource schema; set server-side defaults | Seamless | — | G6, P5 `priceType` |
| `patch-formats` | v5 PATCH also accepts JSON Patch | v5 service only | — | — | G7 |
| `status-codes` | DELETE answers differ | Both services return 204 | | — | G8 |
| `paging-status` | List answers differ (206 vs 200) | Each service keeps its own | | — | spec "differences left" |
| `event` | The event schemas of each version, paired by name (with resource renames applied) | Every change is published once to every listener, in the listener's version | | — | new: spec §3, rule 12 |
| `v5-only-attr` | Attributes only v5 has (one row per parent; refs gaining `version` or `@referredType` are one global row each) | n/a | Leave out, warn; a v4 PATCH keeps them (array merge by key) | `W-V5ONLY-ATTR` | G9, G10, S9, O5, P2, P3 |
| `v4-only-attr` | Attributes only v4 has | **Refuse**; the migration moves existing values to `MigrationQuarantine` | n/a | `…-422-V4ONLY-ATTR` | P1 `constraint`, S4 `charSpecSeq`, S6, S7, O3 |
| `v4-only-drop` | Set by a reviewer, never by `classify.py`: a `v4-only-attr` row whose attribute carries no data v5 needs, such as `@type`, `@baseType` or `@schemaLocation` on an object that is not Extensible in v5, or a ref's `@referredType` where v5 holds an entity | Accept and drop the value; the migration drops stored values (`dropV4` in `compat.config.json`) | n/a (not shown) | — | new: TMF632 I2, I6, I7, I9, I10, O6 |
| `v4-required` | A nested v4 schema requires attributes that v5 makes optional (one row per schema and resource; `schema` and `attributes` name them). Not checked on the resource itself: its required `id` is set by the server, and `_Create` bodies are request rules | Seamless | An entry without them is left out, with a warning; a v4 PATCH of the list keeps it (`v4Required` in `compat.config.json`) | `W-V4REQUIRED-MISSING` | new: TMF632 I14, O9 (`Characteristic` requires `name` and `value`) |
| `rename` | The same thing under another name (detected from shared attributes and name tokens, or a prefix/suffix change such as `id` → `parentSpecificationId`) | Rename | Rename back | — | S1 `productSpecCharacteristicValue` → `characteristicValueSpecification`, S4 |
| `id-to-ref` | v4 `xId` (string) becomes v5 `x` (a Ref) | `x = {@type: XRef, id}` | `xId = x.id`; other attributes of `x` warn | `W-V5ONLY-ATTR` | K1 `parentId` → `parent` |
| `type-change` | The primitive type changed (string → integer, number → integer) | Convert; refuse values that don't convert | Convert back | `…-422-TYPE`; a filter that doesn't convert is `…-400-FILTER-VALUE` | S3 `valueFrom`/`valueTo`; also `duration.amount` (missed by #87) |
| `enum-change` | The allowed values changed (inline enums and named enum schemas). Renamed values are paired by similarity into `valueMap` | Map renamed values; refuse other values v5 doesn't allow | Map back; leave out other values v4 doesn't allow, with a warning. A v4 filter value is mapped too | `…-422-ENUM`, `W-ENUM` | TMF639 `administrativeState` `shutdown` → `shuttingDown`, `operationalState` `enable` → `enabled` |
| `oneOf-by-content` | v5 allows a choice (`oneOf`, e.g. ref or value) where v4 has one schema | Choose the alternative from `@type`, else from the attributes present | Flatten (a value with `id` becomes a ref, with a warning) | `…-422-AMBIGUOUS`, a warning for values shown as refs | O1 embedded prices |
| `polymorphism` | v5 picks a subtype by `@type`, v4 has one schema (not a Ref) | Choose the subtype from the content | Pass through | `…-422-SUBTYPE` | (S2 is the characteristic-value pattern) |
| `cardinality-change`, `shape-change` | A single value became a list, or an object became a primitive (or the reverse) | Hand-written | Hand-written | `…-422-CARDINALITY`, `…-422-SHAPE` | — |
| `common-pattern` | A v5 common-model change the shared rule library implements, recognised by schema name | See below | | | |

## Common v5 patterns

These come from the TM Forum v5 common model, so the same rule and code are reused for every API.

| Pattern | Recognised by | #87 rows |
|---|---|---|
| `common.relatedParty` (group RP) | v4 `RelatedParty` → v5 `RelatedPartyRefOrPartyRoleRef` (or similar) | R1, R2 |
| `common.relatedEntityWrapper` (RW) | v4 flat ref with `role` → v5 `{role, <entity>}` where the inner attribute carries the id (`RelatedPlaceRefOrValue.place`, `RelatedEntityRefOrValue.entity`) | — (TMF637, TMF638) |
| `common.contactMedium` (CM) | v4 `ContactMedium {mediumType, characteristic}` → v5 polymorphic ContactMedium subtypes | — (TMF632) |
| `common.attachment` (AT) | v4 `AttachmentRefOrValue` → v5 `oneOf [Attachment, AttachmentRef]` | S8, O2 |
| `common.characteristicValue` (CV) | a v5 `Characteristic…` / `CharacteristicValueSpecification` with several subtypes in its discriminator | S2, O4, P4 |

## Flags

- `needsReview: true`: the generator could not be sure, for example a rename found by similarity, or a v4-only attribute that might have a v5 home. A person confirms or changes the row.
- `handWritten: true`: no generator writes this rule. The implementation skill makes a stub with a failing test.

## Not detected (behaviour, not a spec difference)

- **G3: custom subtypes** (`@type` + `@schemaLocation`) keep working in v5. They're stored unchanged.
- Server behaviour that both specs leave open, such as default values (`lifecycleStatus: In design`).

Add these to the reviewed matrix by hand when they matter.
