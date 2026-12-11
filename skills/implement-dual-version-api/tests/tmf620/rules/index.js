'use strict';

// TMF620 v4 <-> v5 rules, one per row of the compatibility matrix that the shape walk
// does not cover. The order within a resource is the order they run in.

const r = require('../lib/rules');

const CV_BASE = 'CharacteristicValueSpecification';
const RANGE = ['valueFrom', 'valueTo'];                                   // S3
const relatedParty = r.relatedParty();                                     // R1, R2
const attachment = r.attachment({ at: 'attachment[]' });                   // S8, O2
const valueUseValues = r.characteristicValues({                            // O4, P4
  at: 'prodSpecCharValueUse[]', attr: 'productSpecCharacteristicValue', base: CV_BASE, range: RANGE
});
const valueUseIds = r.ensureId({ at: 'prodSpecCharValueUse[]' });

module.exports = {
  catalog: [
    r.rootType({ v5Type: 'ProductCatalog', v4Type: 'Catalog' }),          // G1
    relatedParty
  ],
  category: [
    r.idToRef({ v4Attr: 'parentId', v5Attr: 'parent', refType: 'CategoryRef', hrefResource: 'category', label: 'parent category' })   // K1
  ],
  productSpecification: [
    relatedParty,
    r.rename({ at: 'productSpecCharacteristic[]', v4: 'productSpecCharacteristicValue', v5: 'characteristicValueSpecification' }),    // S1
    r.rename({ at: 'productSpecCharacteristic[]', v4: 'productSpecCharRelationship', v5: 'charSpecRelationship' }),                    // S4
    r.rename({ at: 'productSpecCharacteristic[].productSpecCharRelationship|charSpecRelationship[]', v4: 'id', v5: 'parentSpecificationId' }),
    r.rename({ at: 'productSpecCharacteristic[].productSpecCharRelationship|charSpecRelationship[]', v4: 'href', v5: 'parentSpecificationHref' }),
    r.ensureId({ at: 'productSpecCharacteristic[]' }),                                                                                  // S9
    r.characteristicValues({                                                                                                            // S2, S3
      at: 'productSpecCharacteristic[]', attr: 'productSpecCharacteristicValue|characteristicValueSpecification', base: CV_BASE, range: RANGE
    }),
    attachment
  ],
  productOffering: [
    r.embeddedRefs({ attr: 'productOfferingPrice', valueType: 'ProductOfferingPrice', refType: 'ProductOfferingPriceRef', warning: 'W-EMBEDDED-POP' }),   // O1
    valueUseIds,
    valueUseValues,
    attachment
  ],
  productOfferingPrice: [
    valueUseIds,
    valueUseValues
  ]
};
