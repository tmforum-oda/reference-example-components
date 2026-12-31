'use strict';

const authorization = require('../utils/authorization');
const orderOwner = require('../utils/orderOwner');
const {patchResource, deleteResource} = require('../utils/writeResource');

//Minimal Service with filtering (equality match only) and attribute selection
//Error Handing Need to define a global error hqndler
//Paging and Range based Iterator to be added
//Notification to be added add listener and implement hub

const util = require('util');
const uuid = require('uuid');

const mongoUtils = require('../utils/mongoUtils');
const swaggerUtils = require('../utils/swaggerUtils');
const notificationUtils = require('../utils/notificationUtils');

// for list operations
const listResource = require('../utils/listResource').listResource;
const retrieveResource = require('../utils/retrieveResource').retrieveResource;

// for downstream dependent API calls
const { retrieveFromDownstreamAPI, createInDownstreamAPI } = require('../utils/downstreamAPI');

const {sendDoc} = require('../utils/mongoUtils');

const {setBaseProperties, traverse, 
       addHref, processCommonAttributes } = require('../utils/operationsUtils');

const {validateRequest} = require('../utils/ruleUtils');

const {processAssignmentRules} = require('../utils/operations');

const {getPayloadType, getPayloadSchema, getResponseType} = require('../utils/swaggerUtils');

const {updateQueryServiceType, updatePayloadServiceType, cleanPayloadServiceType} = require('../utils/swaggerUtils');

const {TError, TErrorEnum, sendError} = require('../utils/errorUtils');

const MongoClient = require('mongodb').MongoClient;
const assert = require('assert');

/** The order items, with the ones nested inside them. */
const allItems = items => (items || []).flatMap(item => [item, ...allItems(item.productOrderItem)]);

/**
 * Checks that the caller can retrieve the product offerings of the order from the Product Catalog, and
 * completes the references with their name and href. The catalog decides what the caller may see, so
 * this asks with the caller's token. If access is not checked here, the caller is not known, and this
 * component asks as itself.
 * @param {Array} known - the items that the order already has. Their offerings are not checked again.
 */
async function checkOfferings(req, orderItems, known) {
  const callerAuthorization = req.access ? req.headers.authorization : undefined;
  const offeringIds = items => items.filter(item => item.productOffering).map(item => item.productOffering.id);
  const items = allItems(orderItems);
  const knownIds = offeringIds(allItems(known));
  const invalidOfferings = [];
  for (const offeringId of new Set(offeringIds(items))) {
    if (knownIds.includes(offeringId)) continue;
    console.log('checkOfferings :: validating productOffering ' + offeringId + ' against Product Catalog');
    const offering = await retrieveFromDownstreamAPI('downstreamproductcatalog', 'productOffering', offeringId, callerAuthorization);
    if (!offering) {
      invalidOfferings.push(offeringId);
      continue;
    }
    for (const { productOffering } of items) {
      if (!productOffering || productOffering.id !== offeringId) continue;
      if (offering.href) productOffering.href = offering.href;
      if (offering.name) productOffering.name = offering.name;
    }
  }
  if (invalidOfferings.length > 0) {
    // The same answer for both, so that it does not tell whether a hidden offering exists
    throw new TError(TErrorEnum.UNPROCESSABLE_ENTITY,
      'The following product offering(s) were not found in the Product Catalog, or you do not have access to them: ' + invalidOfferings.join(', '));
  }
}

/**
 * Creates a product in the Product Inventory for each order item that adds one, and refers to it in
 * the item. The product has the related parties of the order, so it belongs to the same organization.
 */
async function createProducts(order) {
  for (const item of order.productOrderItem || []) {
    if (item.action !== 'add' || !item.productOffering) continue;
    const product = {
      name: item.productOffering.name || 'Product from order ' + order.id,
      status: 'created',
      isBundle: false,
      isCustomerVisible: true,
      orderDate: order.orderDate,
      startDate: new Date().toISOString(),
      productOffering: {
        id: item.productOffering.id,
        href: item.productOffering.href,
        name: item.productOffering.name
      },
      productOrderItem: [{
        orderItemId: item.id,
        productOrderId: order.id,
        productOrderHref: order.href,
        orderItemAction: item.action
      }],
      productCharacteristic: (item.product && item.product.productCharacteristic) || [],
      relatedParty: order.relatedParty || []
    };

    console.log('createProductOrder :: creating product in Product Inventory for orderItem ' + item.id);
    const created = await createInDownstreamAPI('downstreamproductinventory', 'product', product);
    if (created) {
      console.log('createProductOrder :: product created in inventory with id ' + created.id);
      item.product = Object.assign({}, item.product, { id: created.id, href: created.href, name: created.name || product.name });
    } else {
      console.log('createProductOrder :: warning - no product created in inventory for orderItem ' + item.id);
    }
  }
}

exports.createProductOrder = async function(req, res, next) {
  /**
   * Creates a ProductOrder
   * Validates that the caller can retrieve all referenced product offerings from the Product Catalog,
   * then creates corresponding products in the Product Inventory.
   *
   * productOrder ProductOrder_Create The ProductOrder to be created
   * returns ProductOrder
   **/

  console.log('createProductOrder :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);

  const resourceType = getResponseType(req);
  try {
    let order = await swaggerUtils.getPayload(req);
    await validateRequest(req, 'createProductOrder', order);
    order = await traverse(req, getPayloadSchema(req), order, [], getPayloadType(req));
    order = await processCommonAttributes(req, resourceType, order);
    order = await processAssignmentRules('createProductOrder', order);

    // Before any call to another component. The one to the inventory acts for this component and not for the caller
    const db = await mongoUtils.connect();
    const relatedParty = orderOwner.forNewOrder(req, order.relatedParty);
    if (relatedParty) order.relatedParty = relatedParty;
    order = await authorization.checkPayload(req, db, resourceType, order);
    await checkOfferings(req, order.productOrderItem);

    order.state = 'acknowledged';
    order.orderDate = new Date().toISOString();
    await db.collection(resourceType).insertOne(order);

    await createProducts(order);
    // Only the items: the order processor may have changed the state in the meantime
    await db.collection(resourceType).updateOne({ id: order.id }, { $set: { productOrderItem: order.productOrderItem } });

    sendDoc(res, 201, mongoUtils.withoutInternalAttributes(order));
    notificationUtils.publish(req, order);
  } catch (error) {
    console.log('createProductOrder: error=' + error);
    sendError(res, error instanceof TError ? error : new TError(TErrorEnum.INTERNAL_SERVER_ERROR, 'Internal database error'));
  }
};

exports.deleteProductOrder = function(req, res, next) {
  deleteResource(req, res, 'deleteProductOrder');
};

exports.listProductOrder = function(req, res, next) {
  /**
   * List or find ProductOrder objects
   * This operation list or find ProductOrder entities
   *
   * fields String Comma-separated properties to be provided in response (optional)
   * offset Integer Requested index for start of resources to be provided in response (optional)
   * limit Integer Requested number of resources to be provided in response (optional)
   * returns List
   **/

  console.log('listProductOrder :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  listResource(req, res);

};

exports.patchProductOrder = async function(req, res, next) {
  try {
    // A change replaces the whole list of related parties, so the owner is put back in it
    const change = await swaggerUtils.getPayload(req);
    if (change.relatedParty !== undefined || change.productOrderItem !== undefined) {
      const type = getResponseType(req);
      const db = await mongoUtils.connect();
      const old = await db.collection(type).findOne({ id: swaggerUtils.getResourceId(req) });
      if (old) {
        await authorization.checkStored(req, db, type, old); // says no more about a hidden order than that it is not there
        if (change.relatedParty !== undefined) change.relatedParty = orderOwner.forChangedOrder(req, change.relatedParty, old);
        if (change.productOrderItem !== undefined) {
          await checkOfferings(req, change.productOrderItem, old.productOrderItem);
        }
      }
    }
  } catch (error) {
    console.log('patchProductOrder: error=' + error);
    return sendError(res, error instanceof TError ? error : new TError(TErrorEnum.INTERNAL_SERVER_ERROR, 'Internal database error'));
  }
  patchResource(req, res, 'patchProductOrder');
};

exports.retrieveProductOrder = function(req, res, next) {
  /**
   * Retrieves a ProductOrder by ID
   * This operation retrieves a ProductOrder entity. Attribute selection is enabled for all first level attributes.
   *
   * id String Identifier of the ProductOrder
   * fields String Comma-separated properties to provide in response (optional)
   * returns ProductOrder
   **/

  console.log('retrieveProductOrder :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  retrieveResource(req, res);

};
