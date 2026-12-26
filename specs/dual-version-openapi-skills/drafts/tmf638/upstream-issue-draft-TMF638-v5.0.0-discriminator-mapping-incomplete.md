# Draft upstream issue: TMF638 v5.0.0: subtypes missing from the discriminator mapping

**Status:** draft, not posted. For the maintainer to raise on the `tmforum-apis/TMF638_*` repository if they agree. Found by `build-tmf-compatibility-matrix`.

---

**Title:** v5.0.0: subtypes missing from the discriminator mapping

## Summary

In `TMF638-Service_Inventory_Management-v5.0.0.oas.yaml` (SHA-256 `faec2d4b3e55…`):

| Schema | Detail |
|---|---|
| `Characteristic_FVO` | Characteristic_FVO has a discriminator mapping that leaves out 10 subtype(s) that extend it |
| `Characteristic_MVO` | Characteristic_MVO has a discriminator mapping that leaves out 10 subtype(s) that extend it |
| `PartyRole_FVO` | PartyRole_FVO has a discriminator mapping that leaves out 4 subtype(s) that extend it |
| `PartyRole_MVO` | PartyRole_MVO has a discriminator mapping that leaves out 4 subtype(s) that extend it |
| `Party_FVO` | Party_FVO has a discriminator mapping that leaves out 2 subtype(s) that extend it |
| `Party_MVO` | Party_MVO has a discriminator mapping that leaves out 2 subtype(s) that extend it |
| `Place_FVO` | Place_FVO has a discriminator mapping that leaves out 3 subtype(s) that extend it |
| `Place_MVO` | Place_MVO has a discriminator mapping that leaves out 3 subtype(s) that extend it |

## Impact

A validator that applies the mapping treats it as a closed list, so a valid payload using one of the missing subtypes may be refused, and code generators leave the subtypes out.

## Suggested fix

Add the missing subtypes to each `discriminator.mapping`.
