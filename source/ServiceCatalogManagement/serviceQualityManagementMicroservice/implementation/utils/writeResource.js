'use strict';

const mongoUtils = require('../utils/mongoUtils');
const notificationUtils = require('../utils/notificationUtils');
const swaggerUtils = require('../utils/swaggerUtils');
const authorization = require('../utils/authorization');
const {sendDoc, withoutInternalAttributes} = require('../utils/mongoUtils');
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
    payload = await authorization.checkPayload(req, db, resourceType, payload);
    await db.collection(resourceType).insertOne(payload);
    sendDoc(res, 201, withoutInternalAttributes(payload));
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
    let payload = await readPayload(req, operation);

    // The id and href never change, so processCommonAttributes, which generates them, is not used here
    const properties = (getTypeDefinition(resourceType) || {}).properties || {};
    if (properties.lastUpdate !== undefined) payload.lastUpdate = (new Date()).toISOString();

    const db = await mongoUtils.connect();
    const old = await db.collection(resourceType).findOne(query);
    if (!old) throw notFound();
    await authorization.checkStored(req, db, resourceType, old);
    payload = await authorization.checkPayload(req, db, resourceType, payload, old);

    let doc = old;
    if (Object.keys(payload).length > 0) {
      const result = await db.collection(resourceType).findOneAndUpdate(query, { $set: payload }, { returnOriginal: false });
      if (!result.value) throw notFound();
      doc = result.value;
    }
    const [shown] = await authorization.redact(db, resourceType, [doc], await authorization.visibleTo(req, db));
    sendDoc(res, 200, withoutInternalAttributes(shown));
    notificationUtils.publish(req, doc, old);
  } catch (error) {
    fail(res, operation, error);
  }
}

async function deleteResource(req, res, operation) {
  try {
    const resourceType = getResponseType(req);
    const db = await mongoUtils.connect();
    const query = { id: swaggerUtils.getResourceId(req) };
    const old = await db.collection(resourceType).findOne(query);
    if (!old) throw notFound();
    await authorization.checkStored(req, db, resourceType, old);
    const result = await db.collection(resourceType).findOneAndDelete(query);
    if (!result.value) throw notFound();
    res.statusCode = 204;
    res.end();
    notificationUtils.publish(req, result.value);
  } catch (error) {
    fail(res, operation, error);
  }
}

module.exports = { createResource, patchResource, deleteResource };
