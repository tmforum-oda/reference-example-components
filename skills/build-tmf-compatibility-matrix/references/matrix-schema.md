# matrix.json

Written by `scripts/classify.py`, reviewed by a person, then read by `implement-dual-version-api` and `generate-dual-version-bdd-tests`. Edit it during the review: change a row's rule, clear `needsReview`, or add a row by hand. The markdown is regenerated from it with `render_matrix.py`.

```jsonc
{
  "api": "TMF620",
  "versions": {"v4": "4.0.0", "v5": "5.0.0"},
  "sources": {
    "v4": {"file": "…swagger.json", "sha256": "…", "title": "…", "basePath": "/tmf-api/productCatalogManagement/v4/", "definitions": 91},
    "v5": {"file": "…oas.yaml", "sha256": "…", "title": "…", "basePath": "/productCatalogManagement/v5/", "schemas": 271}
  },
  "storageSchema": "TMF620-5.0.0",          // the _schema marker on stored documents
  "resources": [                             // the resources in scope, paired across versions
    {"v4": {"path": "catalog", "schema": "Catalog", "create": "Catalog_Create", "update": "Catalog_Update", "operations": ["create", "delete", "list", "patch", "retrieve"]},
     "v5": {"path": "productCatalog", "schema": "ProductCatalog", "create": "ProductCatalog_FVO", "update": "ProductCatalog_MVO", "operations": […]},
     "group": "C",                            // the row-id letter for this resource (absent if it has no rows)
     "paired": "v5 ProductCatalog extends Catalog"},
    // --subtype: a v4 endpoint that is a v5 subtype under another path (TMF639)
    {"v4": {"path": "physicalResource", "schema": "PhysicalResource", …},
     "v5": {"path": "resource", "schema": "PhysicalResource", …},
     "group": "P", "paired": "subtype: v5 /resource with @type PhysicalResource",
     "v5Type": "PhysicalResource"}         // stored with this @type; the v4 endpoint shows only these
  ],
  "unpaired": {"v4": [], "v5": []},          // resources found in one version only
  "rows": [
    {
      "id": "S4", "group": "S",
      "kind": "rename",                       // references/rule-kinds.md
      "pattern": null,                         // common pattern id, for kind common-pattern
      "schema": "Characteristic",             // kind v4-required only: the v4 schema, and
      "attributes": ["name", "value"],         //   the attributes v4 requires and v5 does not
      "resource": "productSpecification",     // or "resources": [...] for a common pattern; null for global rows
      "v4Path": "productSpecCharacteristic[].charSpecRelationship[].id",
      "v5Path": "productSpecCharacteristic[].charSpecRelationship[].parentSpecificationId",
      "v4": "string", "v5": "string",          // short type descriptions
      "toV5": "Rename `id` to `parentSpecificationId`",
      "toV4": "Rename back to `id`",
      "code": null,                            // error code, e.g. TMF620-COMPAT-422-V4ONLY-ATTR
      "warning": null,                         // warning code, e.g. W-V5ONLY-ATTR
      "needsReview": true, "handWritten": false,
      "notes": "rename detected (score 0.90)",
      "events": {…}, "hub": {…}                // kind "event" only
    }
  ],
  "defects": [                               // found in the v5 specification
    {"kind": "discriminator-mapping-incomplete", "schema": "CharacteristicValueSpecification", "missing": ["BooleanCharacteristicValueSpecification", …], "detail": "…"}
  ]
}
```

Paths use `.` between attributes and `[]` after an array, the same as `fields` and filters in the services. A path inside a renamed parent uses the v4 name in `v4Path` and the v5 name in `v5Path`.

A reviewer can add `"decision"` (free text) and `"reviewed": "<date>"` to any row. The generators ignore them, and the markdown shows them as notes.
