'use strict';

// Who owns what in this component. The access checks read this file, and nothing else about the
// API. The TMF620 v4, TMF620 v5 and TMF671 APIs share a database, so each has the same copy.
//
// The resources are the MongoDB collections, and the attributes are the ones of the stored
// documents, which are in the TMF620 v5 format. So a permission's "function" is Catalog for both
// the catalog of v4 and the productCatalog of v5.
//
// The owner is the related party with this role and the @referredType "Organization".
const OWNER_ROLE = 'Owner';

// A Catalog names its owner. Everything else belongs to the owners of what contains it:
//
//   Catalog > Category (and its sub-categories) > ProductOffering > ProductSpecification
//                                                                 > ProductOfferingPrice (and the prices in a bundle)
//
// A ProductSpecification can also name an owner itself. "references" are the attributes that refer
// to another resource here: a reference that the caller may not see is left out of answers, and
// refused in requests. A bundle or a relationship does not make its target belong to anyone.
//
// Promotion (TMF671) and the import and export jobs are not here, because nothing in them says whose they are:
// permissions on them take no limit, and show every one.
const OWNERSHIP = {
  Catalog: {
    root: true,
    references: { category: 'Category' }
  },
  Category: {
    parents: [
      { type: 'Catalog', listedIn: 'category' },
      { type: 'Category', listedIn: 'subCategory' },
      { type: 'Category', refersTo: 'parent' }
    ],
    references: { parent: 'Category', subCategory: 'Category', productOffering: 'ProductOffering' }
  },
  ProductOffering: {
    parents: [
      { type: 'Category', listedIn: 'productOffering' },
      { type: 'Category', refersTo: 'category' }
    ],
    references: {
      category: 'Category',
      productSpecification: 'ProductSpecification',
      productOfferingPrice: 'ProductOfferingPrice',
      bundledProductOffering: 'ProductOffering',
      productOfferingRelationship: 'ProductOffering',
      'prodSpecCharValueUse.productSpecification': 'ProductSpecification'
    }
  },
  ProductSpecification: {
    owner: true,
    parents: [{ type: 'ProductOffering', listedIn: 'productSpecification' }],
    references: {
      category: 'Category',
      bundledProductSpecification: 'ProductSpecification',
      productSpecificationRelationship: 'ProductSpecification'
    }
  },
  ProductOfferingPrice: {
    parents: [
      { type: 'ProductOffering', listedIn: 'productOfferingPrice' },
      { type: 'ProductOfferingPrice', listedIn: 'bundledPopRelationship' }
    ],
    references: {
      bundledPopRelationship: 'ProductOfferingPrice',
      popRelationship: 'ProductOfferingPrice',
      'prodSpecCharValueUse.productSpecification': 'ProductSpecification'
    }
  }
};

module.exports = { OWNERSHIP, OWNER_ROLE };
