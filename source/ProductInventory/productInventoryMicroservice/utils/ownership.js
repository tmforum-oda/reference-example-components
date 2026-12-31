'use strict';

// Who owns what in this component. The access checks read this file, and nothing else about the API.
//
// The owner is the relatedParty with this role and the @referredType "Organization". Another party
// that a product names, such as its customer, gets no access from that.
const OWNER_ROLE = 'Owner';

// "root" is a resource that must name its owner. "references" are the attributes that refer to
// another resource here: a reference that the caller may not see is left out of answers, and
// refused in requests. realizingService and realizingResource refer to other components, which
// this one cannot ask who owns them, so they are shown as they are stored.
const OWNERSHIP = {
  Product: {
    root: true,
    references: {
      product: 'Product',                         // the products in a bundle
      'productRelationship.product': 'Product'    // the product of each relationship
    }
  }
};

module.exports = { OWNERSHIP, OWNER_ROLE };
