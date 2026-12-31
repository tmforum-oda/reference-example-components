'use strict';

// Create, patch and delete for the five TMF620 resources, on TMF620 v5 storage (issue #87).
// Shared by CatalogService, CategoryService, ProductOfferingService,
// ProductOfferingPriceService and ProductSpecificationService.

const mongoUtils = require('./mongoUtils');
const swaggerUtils = require('./swaggerUtils');
const notificationUtils = require('./notificationUtils');
const storage = require('./tmf620Storage');
const authorization = require('./authorization');
const {limitedChange} = require('./limitedChange');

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

// An error of the access checks is for the caller; any other is an internal one
function fail(res, operationId, error, internalError) {
  if (error instanceof TError) return sendError(res, error);
  console.log(operationId + ": error=" + error);
  sendError(res, internalError);
}

const viewOf = resource => stored => storage.toV4View(resource, stored).doc;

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
  let doc = converted.doc;
  if (serviceType !== undefined) doc._serviceType = serviceType;

  try {
    const db = await mongoUtils.connect();
    // The rules are about the stored format, so this comes after the translation from v4
    doc = await authorization.checkPayload(req, db, resourceType, doc);
    await db.collection(resourceType).insertOne(doc);
  } catch (error) {
    return fail(res, operationId, error, internalError);
  }

  const view = storage.toV4View(resource, doc);
  view.warnings = converted.warnings.concat(view.warnings);
  respond(res, 201, resource, 'create', view);
  notificationUtils.publish(req, doc, undefined, viewOf(resource));
}

async function patchResource(req, res, operationId) {
  const resourceType = getResponseType(req);
  const resource = storage.resourceOf(resourceType);
  const requestSchema = getPayloadSchema(req);
  const internalError = new TError(TErrorEnum.INTERNAL_SERVER_ERROR, "Unable to update resource");

  const id = String(req.swagger.params.id.value);
  const query = swaggerUtils.updateQueryServiceType({id: id}, req, 'id');

  let payload;
  try {
    payload = await swaggerUtils.getPayload(req);
    payload = await validateRequest(req, operationId, payload);
    payload = await traverse(req, requestSchema, payload, [], getPayloadType(req));
  } catch (error) {
    console.log(operationId + " error=" + error);
    return sendError(res, error);
  }

  let db, stored, shown;
  try {
    db = await mongoUtils.connect();
    stored = await db.collection(resourceType).findOne(query);
    if (!stored) throw new TError(TErrorEnum.RESOURCE_NOT_FOUND, "No resource with given id");
    await authorization.checkStored(req, db, resourceType, stored);
    [shown] = await authorization.redact(db, resourceType, [stored], await authorization.visibleTo(req, db));
  } catch (error) {
    return fail(res, operationId, error, internalError);
  }

  const patched = storage.patchStorage(resource, shown, payload);
  if (patched.problems.length) {
    return storage.sendProblems(res, patched.problems, resource, id, 'patch');
  }
  let doc = patched.doc;
  doc.id = stored.id;
  if (stored._serviceType !== undefined) doc._serviceType = stored._serviceType;
  if (stored._organization !== undefined) doc._organization = stored._organization;

  let answer;
  try {
    doc = await limitedChange(req, db, resourceType, stored, shown, doc);
    await db.collection(resourceType).replaceOne(query, doc, {upsert: false});
    [answer] = await authorization.redact(db, resourceType, [doc], await authorization.visibleTo(req, db));
  } catch (error) {
    return fail(res, operationId, error, internalError);
  }

  const view = storage.toV4View(resource, answer);
  view.warnings = (patched.warnings || []).concat(view.warnings);
  respond(res, 200, resource, 'patch', view);
  notificationUtils.publish(req, doc, stored, viewOf(resource));
}

async function deleteResource(req, res, operationId) {
  const resourceType = getResponseType(req);
  const resource = storage.resourceOf(resourceType);
  const internalError = new TError(TErrorEnum.INTERNAL_SERVER_ERROR, "Internal database error");
  const query = swaggerUtils.updateQueryServiceType({id: String(req.swagger.params.id.value)}, req, 'id');

  let stored;
  try {
    const db = await mongoUtils.connect();
    stored = await db.collection(resourceType).findOne(query);
    if (stored) await authorization.checkStored(req, db, resourceType, stored);
    const result = stored ? await db.collection(resourceType).deleteOne(query) : undefined;
    if (!result || result.result.n !== 1) throw new TError(TErrorEnum.RESOURCE_NOT_FOUND, "No resource with given id found");
  } catch (error) {
    return fail(res, operationId, error, internalError);
  }
  sendDoc(res, 204, {});
  notificationUtils.publish(req, stored, undefined, viewOf(resource));
}

module.exports = { createResource, patchResource, deleteResource };
