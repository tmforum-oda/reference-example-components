# Draft upstream issue: TMF620 v5.0.0: `oneOf` alternatives that don't exclude each other

**Status:** draft, not posted. For the maintainer to raise on the `tmforum-apis/TMF620_*` repository if they agree. Found by `build-tmf-compatibility-matrix`.

---

**Title:** v5.0.0: `oneOf` alternatives that don't exclude each other

## Summary

In `TMF620-Product_Catalog_Management-v5.0.0.oas.yaml` (SHA-256 `a84bc2e456b6…`):

| Schema | Detail |
|---|---|
| `AttachmentRefOrValue` | AttachmentRefOrValue: the alternatives Attachment, AttachmentRef do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `AttachmentRefOrValue_FVO` | AttachmentRefOrValue_FVO: the alternatives Attachment_FVO, AttachmentRef_FVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `AttachmentRefOrValue_MVO` | AttachmentRefOrValue_MVO: the alternatives Attachment_MVO, AttachmentRef_MVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `PartyRefOrPartyRoleRef` | PartyRefOrPartyRoleRef: the alternatives PartyRef, PartyRoleRef do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `PartyRefOrPartyRoleRef_FVO` | PartyRefOrPartyRoleRef_FVO: the alternatives PartyRef_FVO, PartyRoleRef_FVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `PartyRefOrPartyRoleRef_MVO` | PartyRefOrPartyRoleRef_MVO: the alternatives PartyRef_MVO, PartyRoleRef_MVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `ProductOfferingPriceRefOrValue` | ProductOfferingPriceRefOrValue: the alternatives ProductOfferingPrice, ProductOfferingPriceRef do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `ProductOfferingPriceRefOrValue_FVO` | ProductOfferingPriceRefOrValue_FVO: the alternatives ProductOfferingPrice_FVO, ProductOfferingPriceRef_FVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `ProductOfferingPriceRefOrValue_MVO` | ProductOfferingPriceRefOrValue_MVO: the alternatives ProductOfferingPrice_MVO, ProductOfferingPriceRef_MVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |

## Impact

A JSON Schema validator that does not apply the OpenAPI `discriminator` (the default in Ajv and the tools built on it) finds that a valid payload matches more than one alternative, and `oneOf` ("exactly one") fails.

## Suggested fix

Use `anyOf`, or constrain `@type` in each alternative (`enum`/`const`).
