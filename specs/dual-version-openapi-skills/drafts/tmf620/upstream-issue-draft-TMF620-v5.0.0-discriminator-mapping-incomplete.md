# Draft upstream issue: TMF620 v5.0.0: subtypes missing from the discriminator mapping

**Status:** draft, not posted. For the maintainer to raise on the `tmforum-apis/TMF620_*` repository if they agree. Found by `build-tmf-compatibility-matrix`.

---

**Title:** v5.0.0: subtypes missing from the discriminator mapping

## Summary

In `TMF620-Product_Catalog_Management-v5.0.0.oas.yaml` (SHA-256 `a84bc2e456b6…`):

| Schema | Detail |
|---|---|
| `Catalog_FVO` | Catalog_FVO has a discriminator mapping that leaves out 1 subtype(s) that extend it |
| `Catalog_MVO` | Catalog_MVO has a discriminator mapping that leaves out 1 subtype(s) that extend it |
| `CharacteristicValueSpecification` | CharacteristicValueSpecification has a discriminator mapping that leaves out 4 subtype(s) that extend it |
| `CharacteristicValueSpecification_FVO` | CharacteristicValueSpecification_FVO has a discriminator mapping that leaves out 14 subtype(s) that extend it |
| `CharacteristicValueSpecification_MVO` | CharacteristicValueSpecification_MVO has a discriminator mapping that leaves out 14 subtype(s) that extend it |
| `ProductOfferingRef_FVO` | ProductOfferingRef_FVO has a discriminator mapping that leaves out 1 subtype(s) that extend it |
| `ProductOfferingRef_MVO` | ProductOfferingRef_MVO has a discriminator mapping that leaves out 1 subtype(s) that extend it |

## Impact

A validator that applies the mapping treats it as a closed list, so a valid payload using one of the missing subtypes may be refused, and code generators leave the subtypes out.

## Suggested fix

Add the missing subtypes to each `discriminator.mapping`.
