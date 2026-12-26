# Draft upstream issue: TMF632 v5.0.0: subtypes missing from the discriminator mapping

**Status:** draft, not posted. For the maintainer to raise on the `tmforum-apis/TMF632_*` repository if they agree. Found by `build-tmf-compatibility-matrix`.

---

**Title:** v5.0.0: subtypes missing from the discriminator mapping

## Summary

In `TMF632-Party_Management-v5.0.0.oas.yaml` (SHA-256 `629e0236773c…`):

| Schema | Detail |
|---|---|
| `Characteristic` | Characteristic has a discriminator mapping that leaves out 1 subtype(s) that extend it |
| `Characteristic_FVO` | Characteristic_FVO has a discriminator mapping that leaves out 11 subtype(s) that extend it |
| `Characteristic_MVO` | Characteristic_MVO has a discriminator mapping that leaves out 11 subtype(s) that extend it |
| `ContactMedium_FVO` | ContactMedium_FVO has a discriminator mapping that leaves out 5 subtype(s) that extend it |
| `ContactMedium_MVO` | ContactMedium_MVO has a discriminator mapping that leaves out 5 subtype(s) that extend it |
| `PartyRole_FVO` | PartyRole_FVO has a discriminator mapping that leaves out 4 subtype(s) that extend it |
| `PartyRole_MVO` | PartyRole_MVO has a discriminator mapping that leaves out 4 subtype(s) that extend it |
| `Party_FVO` | Party_FVO has a discriminator mapping that leaves out 2 subtype(s) that extend it |
| `Party_MVO` | Party_MVO has a discriminator mapping that leaves out 2 subtype(s) that extend it |

## Impact

A validator that applies the mapping treats it as a closed list, so a valid payload using one of the missing subtypes may be refused, and code generators leave the subtypes out.

## Suggested fix

Add the missing subtypes to each `discriminator.mapping`.
