'use strict';

// Who owns what in this component. The access checks read this file, and nothing else about the
// API. If several APIs of the component share a database, give each the same copy.
//
// The owner is the relatedParty with this role and the @referredType "Organization".
const OWNER_ROLE = 'Owner';

// One entry for each resource that belongs to an organization:
//
//   root        true for a resource that must name its owner in relatedParty. It has no parents.
//   owner       true for a resource that can name its owner, and otherwise follows its parents.
//   parents     what a resource belongs to when it does not say so itself:
//                 { type: 'Catalog', listedIn: 'category' }    the Catalog lists this one in its "category"
//                 { type: 'Category', refersTo: 'parentId' }   this one names the Category in its "parentId"
//   references  every attribute that refers to another resource in this file, as
//               attribute: 'Type'. References that the caller may not see are left out of
//               answers, and refused in requests. Every link in "parents" must be here too.
//
//               An attribute of the items in a list is 'list.attribute': 'Type'.
//
// Leave out resources that belong to nobody, such as import jobs: permissions on them take no
// limit, and show every one.
//
// Resources of this API:
  // @@RESOURCES@@
const OWNERSHIP = {
};

if (Object.keys(OWNERSHIP).length === 0) throw new Error('utils/ownership.js is not filled in');

module.exports = { OWNERSHIP, OWNER_ROLE };
