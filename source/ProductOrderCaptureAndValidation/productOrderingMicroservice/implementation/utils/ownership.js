'use strict';

// Who owns what in this component. The access checks read this file, and nothing else about the API.
//
// The owner is the relatedParty with this role and the @referredType "Organization". Another party
// that an order names, such as its customer, gets no access from that.
const OWNER_ROLE = 'Owner';

// "root" is a resource that must name its owner. The caller does not choose the one of an order: orderOwner.js sets it. "parents" are what a resource belongs to when it
// cannot say so itself: a cancellation belongs to the owner of the order that it cancels.
// "references" are the attributes that refer to another resource here: a reference that the caller
// may not see is left out of answers, and refused in requests. The products and the product
// offerings of an order are in other components, which this one cannot ask who owns them, so they
// are shown as they are stored.
const OWNERSHIP = {
  ProductOrder: {
    root: true
  },
  CancelProductOrder: {
    parents: [{ type: 'ProductOrder', refersTo: 'productOrder' }],
    references: { productOrder: 'ProductOrder' }
  }
};

module.exports = { OWNERSHIP, OWNER_ROLE };
