'use strict';

// Create, patch and delete for the dual-version resources, on v5 storage. Shared by
// their generated services (implement-dual-version-api; first built for TMF620 in #87).
// Each change is published to the v4 listeners by notificationUtils, as before, and to
// the v5 listeners by the shared event publisher (spec §3, rule 12).

const mongoUtils = require('./mongoUtils');
const swaggerUtils = require('./swaggerUtils');
const notificationUtils = require('./notificationUtils');
const storage = require('./compatStorage');
const events = require('./compatEvents');

const {sendDoc} = require('./mongoUtils');
const {traverse, processCommonAttributes} = require('./operationsUtils');
const {validateRequest} = require('./ruleUtils');
const {processAssignmentRules} = require('./operations');
const {getPayloadType, getPayloadSchema, getResponseType, cleanPayloadServiceType} = require('./swaggerUtils');
const {TError, TErrorEnum, sendError} = require('./errorUtils');

function respond(res, code, resource, operation, view) {
  const warnings = storage.warningCollector(resource, operation);
  warnings.add(view.warnings, view.doc.id);
  warnings.apply(res);
  sendDoc(res, code, cleanPayloadServiceType(view.doc));
}

async function createResource(req, res, operationId) {
  const resourceType = getResponseType(req);
  const resource = storage.resourceOf(resourceType);
  const requestSchema = getPayloadSchema(req);
  const internalError = new TError(TErrorEnum.INTERNAL_SERVER_ERROR, "Internal database error");

  let payload;
  try {
    payload = await swaggerUtils.getPayload(req);
    payload = await validateRequest(req, operationId, payload);
    payload = await traverse(req, requestSchema, payload, [], getPayloadType(req));
    payload = await processCommonAttributes(req, resourceType, payload);
    payload = await processAssignmentRules(operationId, payload);
  } catch (error) {
    console.log(operationId + ": error=" + error.toString());
    return sendError(res, error);
  }

  const serviceType = swaggerUtils.updatePayloadServiceType({}, req, '')._serviceType;
  const converted = storage.toStorage(resource, payload);
  if (converted.problems.length) {
    return storage.sendProblems(res, converted.problems, resource, payload.id, 'create');
  }
  const doc = converted.doc;
  if (serviceType !== undefined) doc._serviceType = serviceType;

  try {
    const db = await mongoUtils.connect();
    await db.collection(storage.collectionOf(resourceType)).insertOne(doc);
  } catch (error) {
    console.log(operationId + ": error=" + error);
    return sendError(res, internalError);
  }

  const view = storage.toV4View(resource, doc);
  view.warnings = converted.warnings.concat(view.warnings);
  respond(res, 201, resource, 'create', view);
  notificationUtils.publish(req, cleanPayloadServiceType(Object.assign({}, view.doc)));
  events.publish({ resource, change: 'create', doc });
}

// PUT (TMF639 v4 updateLogicalResource): a v4 client replaces what it can see. It is
// applied as a merge patch of the body plus null for every attribute the v4 view has and
// the body leaves out, so attributes only v5 can see are kept (spec §3, rule 4).
function replaceAsPatch(view, body) {
  const patch = Object.assign({}, body);
  for (const k of Object.keys(view)) {
    if (!(k in patch) && ['id', 'href', '@type', '@baseType', '@schemaLocation'].indexOf(k) < 0) patch[k] = null;
  }
  delete patch.id;
  delete patch.href;
  return patch;
}

async function patchResource(req, res, operationId, replace) {
  const resourceType = getResponseType(req);
  const resource = storage.resourceOf(resourceType);
  const requestSchema = getPayloadSchema(req);
  const internalError = new TError(TErrorEnum.INTERNAL_SERVER_ERROR, "Unable to update resource");

  const id = String(req.swagger.params.id.value);
  const query = Object.assign(swaggerUtils.updateQueryServiceType({id: id}, req, 'id'), storage.typeCriteria(resource));

  let payload;
  try {
    payload = await swaggerUtils.getPayload(req);
    payload = await validateRequest(req, operationId, payload);
    payload = await traverse(req, requestSchema, payload, [], getPayloadType(req));
  } catch (error) {
    console.log(operationId + " error=" + error);
    return sendError(res, error);
  }

  let db, stored;
  try {
    db = await mongoUtils.connect();
    stored = await db.collection(storage.collectionOf(resourceType)).findOne(query);
  } catch (error) {
    console.log(operationId + " error=" + error);
    return sendError(res, internalError);
  }
  if (!stored) {
    return sendError(res, new TError(TErrorEnum.RESOURCE_NOT_FOUND, "No resource with given id"));
  }

  if (replace) payload = replaceAsPatch(storage.toV4View(resource, stored).doc, payload);
  const patched = storage.patchStorage(resource, stored, payload);
  if (patched.problems.length) {
    return storage.sendProblems(res, patched.problems, resource, id, 'patch');
  }
  const doc = patched.doc;
  doc.id = stored.id;
  if (stored._serviceType !== undefined) doc._serviceType = stored._serviceType;

  try {
    await db.collection(storage.collectionOf(resourceType)).replaceOne(query, doc, {upsert: false});
  } catch (error) {
    console.log(operationId + " error=" + error);
    return sendError(res, internalError);
  }

  const view = storage.toV4View(resource, doc);
  view.warnings = (patched.warnings || []).concat(view.warnings);
  respond(res, 200, resource, 'patch', view);
  const old = storage.toV4View(resource, stored).doc;
  notificationUtils.publish(req, cleanPayloadServiceType(Object.assign({}, view.doc)), cleanPayloadServiceType(old));
  events.publish({ resource, change: 'update', doc, old: stored });
}

async function deleteResource(req, res, operationId) {
  const resourceType = getResponseType(req);
  const resource = storage.resourceOf(resourceType);
  const internalError = new TError(TErrorEnum.INTERNAL_SERVER_ERROR, "Internal database error");
  const id = String(req.swagger.params.id.value);
  const query = Object.assign(swaggerUtils.updateQueryServiceType({id: id}, req, 'id'), storage.typeCriteria(resource));

  let db, stored;
  try {
    db = await mongoUtils.connect();
    stored = await db.collection(storage.collectionOf(resourceType)).findOne(query);
    if (!stored) {
      return sendError(res, new TError(TErrorEnum.RESOURCE_NOT_FOUND, "No resource with given id found"));
    }
    await db.collection(storage.collectionOf(resourceType)).deleteOne(query);
  } catch (error) {
    console.log(operationId + " error=" + error);
    return sendError(res, internalError);
  }
  sendDoc(res, 204, {});
  notificationUtils.publish(req, cleanPayloadServiceType(storage.toV4View(resource, stored).doc));
  if (storage.isV5(stored)) events.publish({ resource, change: 'delete', doc: stored });
}

async function updateResource(req, res, operationId) {
  return patchResource(req, res, operationId, true);
}

module.exports = { createResource, patchResource, updateResource, deleteResource, replaceAsPatch };
