# Draft upstream issue: TMF637 v5.0.0: `oneOf` alternatives that don't exclude each other

**Status:** draft, not posted. For the maintainer to raise on the `tmforum-apis/TMF637_*` repository if they agree. Found by `build-tmf-compatibility-matrix`.

---

**Title:** v5.0.0: `oneOf` alternatives that don't exclude each other

## Summary

In `TMF637-ProductInventory-v5.0.0.oas.yaml` (SHA-256 `e3904d078826…`):

| Schema | Detail |
|---|---|
| `AttachmentRefOrValue` | AttachmentRefOrValue: the alternatives Attachment, AttachmentRef do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `AttachmentRefOrValue_FVO` | AttachmentRefOrValue_FVO: the alternatives Attachment_FVO, AttachmentRef_FVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `AttachmentRefOrValue_MVO` | AttachmentRefOrValue_MVO: the alternatives Attachment_MVO, AttachmentRef_MVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `GeographicLocationRefOrValue` | GeographicLocationRefOrValue: the alternatives GeographicLocation, GeographicLocationRef do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `GeographicLocationRefOrValue_FVO` | GeographicLocationRefOrValue_FVO: the alternatives GeographicLocation_FVO, GeographicLocationRef_FVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `GeographicLocationRefOrValue_MVO` | GeographicLocationRefOrValue_MVO: the alternatives GeographicLocation_MVO, GeographicLocationRef_MVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `IntentRefOrValue` | IntentRefOrValue: the alternatives IntentRef, Intent do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `IntentRefOrValue_FVO` | IntentRefOrValue_FVO: the alternatives IntentRef_FVO, Intent_FVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `IntentRefOrValue_MVO` | IntentRefOrValue_MVO: the alternatives IntentRef_MVO, Intent_MVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `PartyOrPartyRole` | PartyOrPartyRole: the alternatives PartyRef, PartyRoleRef, Individual, Organization, PartyRole, Supplier, BusinessPartner, Consumer, Producer do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `PartyOrPartyRole_FVO` | PartyOrPartyRole_FVO: the alternatives PartyRef_FVO, PartyRoleRef_FVO, Individual_FVO, Organization_FVO, PartyRole_FVO, Supplier_FVO, BusinessPartner_FVO, Consumer_FVO, Producer_FVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `PartyOrPartyRole_MVO` | PartyOrPartyRole_MVO: the alternatives PartyRef_MVO, PartyRoleRef_MVO, Individual_MVO, Organization_MVO, PartyRole_MVO, Supplier_MVO, BusinessPartner_MVO, Consumer_MVO, Producer_MVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `PartyRefOrPartyRoleRef` | PartyRefOrPartyRoleRef: the alternatives PartyRef, PartyRoleRef do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `PartyRefOrPartyRoleRef_FVO` | PartyRefOrPartyRoleRef_FVO: the alternatives PartyRef_FVO, PartyRoleRef_FVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `PartyRefOrPartyRoleRef_MVO` | PartyRefOrPartyRoleRef_MVO: the alternatives PartyRef_MVO, PartyRoleRef_MVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `PlaceRefOrValue` | PlaceRefOrValue: the alternatives GeographicLocation, GeographicSite, GeographicAddress, PlaceRef do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `PlaceRefOrValue_FVO` | PlaceRefOrValue_FVO: the alternatives GeographicLocation_FVO, GeographicSite_FVO, GeographicAddress_FVO, PlaceRef_FVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `PlaceRefOrValue_MVO` | PlaceRefOrValue_MVO: the alternatives GeographicLocation_MVO, GeographicSite_MVO, GeographicAddress_MVO, PlaceRef_MVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `ProductRefOrValue` | ProductRefOrValue: the alternatives Product, ProductRef do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `ProductRefOrValue_FVO` | ProductRefOrValue_FVO: the alternatives Product_FVO, ProductRef_FVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `ProductRefOrValue_MVO` | ProductRefOrValue_MVO: the alternatives Product_MVO, ProductRef_MVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |

## Impact

A JSON Schema validator that does not apply the OpenAPI `discriminator` (the default in Ajv and the tools built on it) finds that a valid payload matches more than one alternative, and `oneOf` ("exactly one") fails.

## Suggested fix

Use `anyOf`, or constrain `@type` in each alternative (`enum`/`const`).
