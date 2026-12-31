'use strict';

// Who owns what in Service Catalog Management (TMF633 and TMF657). Both APIs share the database,
// so both have a copy of this file.
//
//   ServiceCatalog > ServiceCategory (and its sub-categories) > ServiceCandidate > ServiceSpecification
//     > ServiceLevelSpecification > ServiceLevelObjective
//
// TMF633 v4 has relatedParty on ServiceCatalog and ServiceSpecification only, and TMF657 v4 has none.
const OWNER_ROLE = 'Owner';

const OWNERSHIP = {
  ServiceCatalog: {
    root: true,
    references: { category: 'ServiceCategory' }
  },
  ServiceCategory: {
    parents: [
      { type: 'ServiceCatalog', listedIn: 'category' },
      { type: 'ServiceCategory', listedIn: 'category' },
      { type: 'ServiceCategory', refersTo: 'parentId' }
    ],
    references: { category: 'ServiceCategory', serviceCandidate: 'ServiceCandidate', parentId: 'ServiceCategory' }
  },
  ServiceCandidate: {
    parents: [
      { type: 'ServiceCategory', listedIn: 'serviceCandidate' },
      { type: 'ServiceCategory', refersTo: 'category' }
    ],
    references: { category: 'ServiceCategory', serviceSpecification: 'ServiceSpecification' }
  },
  ServiceSpecification: {
    owner: true,
    parents: [{ type: 'ServiceCandidate', listedIn: 'serviceSpecification' }],
    references: { serviceSpecRelationship: 'ServiceSpecification', serviceLevelSpecification: 'ServiceLevelSpecification' }
  },
  ServiceLevelSpecification: {
    parents: [{ type: 'ServiceSpecification', listedIn: 'serviceLevelSpecification' }],
    references: { relatedServiceLevelObjective: 'ServiceLevelObjective' }
  },
  ServiceLevelObjective: {
    parents: [{ type: 'ServiceLevelSpecification', listedIn: 'relatedServiceLevelObjective' }]
  }
};

module.exports = { OWNERSHIP, OWNER_ROLE };
