# Draft upstream issue: TMF632 v5.0.0: `oneOf` alternatives that don't exclude each other

**Status:** draft, not posted. For the maintainer to raise on the `tmforum-apis/TMF632_*` repository if they agree. Found by `build-tmf-compatibility-matrix`.

---

**Title:** v5.0.0: `oneOf` alternatives that don't exclude each other

## Summary

In `TMF632-Party_Management-v5.0.0.oas.yaml` (SHA-256 `629e0236773c…`):

| Schema | Detail |
|---|---|
| `AttachmentRefOrValue` | AttachmentRefOrValue: the alternatives Attachment, AttachmentRef do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `AttachmentRefOrValue_FVO` | AttachmentRefOrValue_FVO: the alternatives Attachment_FVO, AttachmentRef_FVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `AttachmentRefOrValue_MVO` | AttachmentRefOrValue_MVO: the alternatives Attachment_MVO, AttachmentRef_MVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `PartyOrPartyRole` | PartyOrPartyRole: the alternatives PartyRef, PartyRoleRef, Individual, Organization, PartyRole, Supplier, BusinessPartner, Consumer, Producer do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `PartyOrPartyRole_FVO` | PartyOrPartyRole_FVO: the alternatives PartyRef_FVO, PartyRoleRef_FVO, Individual_FVO, Organization_FVO, PartyRole_FVO, Supplier_FVO, BusinessPartner_FVO, Consumer_FVO, Producer_FVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `PartyOrPartyRole_MVO` | PartyOrPartyRole_MVO: the alternatives PartyRef_MVO, PartyRoleRef_MVO, Individual_MVO, Organization_MVO, PartyRole_MVO, Supplier_MVO, BusinessPartner_MVO, Consumer_MVO, Producer_MVO do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `PartyRefOrPartyRoleRef` | PartyRefOrPartyRoleRef: the alternatives PartyRef, PartyRoleRef do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |

## Impact

A JSON Schema validator that does not apply the OpenAPI `discriminator` (the default in Ajv and the tools built on it) finds that a valid payload matches more than one alternative, and `oneOf` ("exactly one") fails.

## Suggested fix

Use `anyOf`, or constrain `@type` in each alternative (`enum`/`const`).
