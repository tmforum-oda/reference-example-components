# Draft upstream issue: TMF639 v5.0.0: subtypes missing from the discriminator mapping

**Status:** draft, not posted. For the maintainer to raise on the `tmforum-apis/TMF639_*` repository if they agree. Found by `build-tmf-compatibility-matrix`.

---

**Title:** v5.0.0: subtypes missing from the discriminator mapping

## Summary

In `TMF639-Resource_Inventory_Management-v5.0.0.oas.yaml` (SHA-256 `60f1bd928326…`):

| Schema | Detail |
|---|---|
| `Characteristic_FVO` | Characteristic_FVO has a discriminator mapping that leaves out 10 subtype(s) that extend it |
| `LogicalResource_FVO` | LogicalResource_FVO has a discriminator mapping that leaves out 2 subtype(s) that extend it |
| `Resource_FVO` | Resource_FVO has a discriminator mapping that leaves out 2 subtype(s) that extend it |

## Impact

A validator that applies the mapping treats it as a closed list, so a valid payload using one of the missing subtypes may be refused, and code generators leave the subtypes out.

## Suggested fix

Add the missing subtypes to each `discriminator.mapping`.
