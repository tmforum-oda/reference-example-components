'use strict';

// What authorization.js needs to know about an operation. The type of a resource is the name of the
// collection that holds it, which this API shares with the v4 API: Catalog for /productCatalog.

const COLLECTIONS = {
  productCatalog: 'Catalog', category: 'Category', productOffering: 'ProductOffering',
  productOfferingPrice: 'ProductOfferingPrice', productSpecification: 'ProductSpecification',
  importJob: 'ImportJob', exportJob: 'ExportJob'
};

function getResponseType(req) {
  return COLLECTIONS[req.swagger.operationPath[1].split('/')[1]];
}

module.exports = { getResponseType };
