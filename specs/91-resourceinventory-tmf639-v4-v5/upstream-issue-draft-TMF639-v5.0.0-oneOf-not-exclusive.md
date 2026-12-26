# Draft upstream issue: TMF639 v5.0.0: `oneOf` alternatives that don't exclude each other

**Status:** draft, not posted. For the maintainer to raise on the `tmforum-apis/TMF639_*` repository if they agree. Found by `build-tmf-compatibility-matrix`.

---

**Title:** v5.0.0: `oneOf` alternatives that don't exclude each other

## Summary

In `TMF639-Resource_Inventory_Management-v5.0.0.oas.yaml` (SHA-256 `60f1bd928326…`):

| Schema | Detail |
|---|---|
| `PartyRefOrPartyRoleRef` | PartyRefOrPartyRoleRef: the alternatives PartyRef, PartyRoleRef do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `ResourceRefOrValue` | ResourceRefOrValue: the alternatives Resource, ResourceRef do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |
| `ResourceRefOrValue_FVO` | ResourceRefOrValue_FVO: the alternatives Resource_FVO, ResourceRef do not exclude each other, so a JSON Schema validator that ignores the discriminator finds more than one match |

## Impact

A JSON Schema validator that does not apply the OpenAPI `discriminator` (the default in Ajv and the tools built on it) finds that a valid payload matches more than one alternative, and `oneOf` ("exactly one") fails.

## Suggested fix

Use `anyOf`, or constrain `@type` in each alternative (`enum`/`const`).
