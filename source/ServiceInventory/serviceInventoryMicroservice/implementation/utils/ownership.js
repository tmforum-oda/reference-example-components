'use strict';

// Who owns what in this component. The access checks read this file, and nothing else about the API.
//
// The owner is the relatedParty with this role and the @referredType "Organization". Another party
// that a service names, such as its customer, gets no access from that.
const OWNER_ROLE = 'Owner';

// "root" is a resource that must name its owner. A service in this version of the API has no
// attribute that refers to another service. serviceSpecification refers to another component.
const OWNERSHIP = {
  Service: { root: true }
};

module.exports = { OWNERSHIP, OWNER_ROLE };
