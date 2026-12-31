'use strict';

const mongoUtils = require('../utils/mongoUtils');
const notificationUtils = require('../utils/notificationUtils');
const swaggerUtils = require('../utils/swaggerUtils');
const {sendDoc} = require('../utils/mongoUtils');
const {traverse, processCommonAttributes} = require('../utils/operationsUtils');
const {validateRequest} = require('../utils/ruleUtils');
const {processAssignmentRules} = require('../utils/operations');
const {getPayloadType, getPayloadSchema, getResponseType, getTypeDefinition} = require('../utils/swaggerUtils');
const {TError, TErrorEnum, sendError} = require('../utils/errorUtils');

/**
 * The create, patch and delete operations for any supported resource, alongside
 * listResource and retrieveResource. Each one publishes the matching event to the
 * listeners registered on the hub.
 */

// Always answer the request: an error that is not a TError is an internal one.
function fail(res, operation, error) {
  if (error instanceof TError) return sendError(res, error);
  console.log(operation + ': error=' + error);
  sendError(res, new TError(TErrorEnum.INTERNAL_SERVER_ERROR, 'Internal database error'));
}

function notFound() {
  return new TError(TErrorEnum.RESOURCE_NOT_FOUND, 'No resource with given id found');
}

async function readPayload(req, operation) {
  const payload = await swaggerUtils.getPayload(req);
  await validateRequest(req, operation, payload);
  return traverse(req, getPayloadSchema(req), payload, [], getPayloadType(req));
}

async function createResource(req, res, operation) {
  try {
    const resourceType = getResponseType(req);
    let payload = await readPayload(req, operation);
    payload = await processCommonAttributes(req, resourceType, payload);
    payload = await processAssignmentRules(operation, payload);
    const db = await mongoUtils.connect();
    await db.collection(resourceType).insertOne(payload);
    sendDoc(res, 201, payload);
    notificationUtils.publish(req, payload);
  } catch (error) {
    fail(res, operation, error);
  }
}

/**
 * @param {Object} criteria - extra match criteria, for a resource nested under another one
 */
async function patchResource(req, res, operation, criteria) {
  try {
    const resourceType = getResponseType(req);
    const query = Object.assign({ id: swaggerUtils.getResourceId(req) }, criteria);
    const payload = await readPayload(req, operation);

    // The id and href never change, so processCommonAttributes, which generates them, is not used here
    const properties = (getTypeDefinition(resourceType) || {}).properties || {};
    if (properties.lastUpdate !== undefined) payload.lastUpdate = (new Date()).toISOString();

    const db = await mongoUtils.connect();
    const old = await db.collection(resourceType).findOne(query);
    if (!old) throw notFound();

    let doc = old;
    if (Object.keys(payload).length > 0) {
      const result = await db.collection(resourceType).findOneAndUpdate(query, { $set: payload }, { returnOriginal: false });
      if (!result.value) throw notFound();
      doc = result.value;
    }
    doc = withoutInternalAttributes(doc);
    sendDoc(res, 200, doc);
    notificationUtils.publish(req, doc, withoutInternalAttributes(old));
  } catch (error) {
    fail(res, operation, error);
  }
}

async function deleteResource(req, res, operation) {
  try {
    const resourceType = getResponseType(req);
    const db = await mongoUtils.connect();
    const result = await db.collection(resourceType).findOneAndDelete({ id: swaggerUtils.getResourceId(req) });
    if (!result.value) throw notFound();
    res.statusCode = 204;
    res.end();
    notificationUtils.publish(req, withoutInternalAttributes(result.value));
  } catch (error) {
    fail(res, operation, error);
  }
}

// Attributes that start with an underscore are for the database only
function withoutInternalAttributes(doc) {
  return Object.keys(doc).filter(key => !key.startsWith('_'))
    .reduce((clean, key) => Object.assign(clean, { [key]: doc[key] }), {});
}

module.exports = { createResource, patchResource, deleteResource, withoutInternalAttributes };
