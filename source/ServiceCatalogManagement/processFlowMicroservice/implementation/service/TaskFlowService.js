'use strict';

const mongoUtils = require('../utils/mongoUtils');
const {sendDoc} = require('../utils/mongoUtils');
const {patchResource, withoutInternalAttributes} = require('../utils/writeResource');
const {TError, TErrorEnum, sendError} = require('../utils/errorUtils');

const resourceType = 'TaskFlow';

// TMF701 has no operation to create a TaskFlow: they belong to a ProcessFlow. The id of
// that ProcessFlow is not an attribute of the resource, so it is stored as _processFlowId.
function parent(req) {
  return { _processFlowId: String(req.swagger.params.processFlowId.value) };
}

function internalError(res, operation, error) {
  console.log(operation + ': error=' + error);
  sendError(res, new TError(TErrorEnum.INTERNAL_SERVER_ERROR, 'Internal database error'));
}

exports.listTaskFlow = async function(req, res, next) {
  try {
    const query = mongoUtils.getMongoQuery(req);
    const db = await mongoUtils.connect();
    const docs = await db.collection(resourceType)
      .find(Object.assign(query.criteria, parent(req)), query.options).toArray();
    sendDoc(res, 200, docs.map(withoutInternalAttributes));
  } catch (error) {
    internalError(res, 'listTaskFlow', error);
  }
};

exports.retrieveTaskFlow = async function(req, res, next) {
  try {
    const query = mongoUtils.getMongoQuery(req);
    const criteria = Object.assign({ id: String(req.swagger.params.id.value) }, parent(req));
    const db = await mongoUtils.connect();
    const doc = await db.collection(resourceType).findOne(criteria, query.options);
    if (!doc) return sendError(res, new TError(TErrorEnum.RESOURCE_NOT_FOUND, 'No resource with given id found'));
    sendDoc(res, 200, withoutInternalAttributes(doc));
  } catch (error) {
    internalError(res, 'retrieveTaskFlow', error);
  }
};

exports.patchTaskFlow = function(req, res, next) {
  patchResource(req, res, 'patchTaskFlow', parent(req));
};
