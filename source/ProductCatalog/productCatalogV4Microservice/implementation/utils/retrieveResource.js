const retrieveFromDownstreamAPI = require('../utils/downstreamAPI').retrieveFromDownstreamAPI;

const mongoUtils = require('../utils/mongoUtils');
const swaggerUtils = require('../utils/swaggerUtils');
const {getResponseType} = require('../utils/swaggerUtils');
const {sendDoc} = require('../utils/mongoUtils');
const authorization = require('../utils/authorization');
const {cleanPayloadServiceType} = require('../utils/swaggerUtils');
const {TError, TErrorEnum, sendError} = require('../utils/errorUtils');
const storage = require('../utils/tmf620Storage');


/**
 * This provides the list operation for any supported resource.
 * It queries resources from the Mongo databasze and appends the results from downstream APIs.
 * @param {*} req - The request object
 * @param {*} res - The response object
 * @returns The list of resources using the SendDoc function
 * @throws {TError} - If an error is encountered
 * @throws {Error} - If an error is encountered
 */
  
async function retrieveResource(req, res) {

  /* matching isRestfulShow */

  var id = String(req.swagger.params.id.value);

  const resourceType = getResponseType(req);
  const resource = storage.resourceOf(resourceType);

  // v4 field names -> TMF620 v5 storage names (issue #87)
  var mongoReq = req;
  var v4Fields;
  if (resource) {
    const mapped = storage.mapQuery(resource, storage.parseQueryString(req._parsedUrl && req._parsedUrl.query));
    if (mapped.problems.length) {
      return storage.sendProblems(res, mapped.problems, resource, id, 'filter');
    }
    v4Fields = mapped.v4Fields;
    mongoReq = Object.create(req, { _parsedUrl: { value: Object.assign({}, req._parsedUrl, { query: storage.stringifyQuery(mapped.query) }) } });
  }

  var query = mongoUtils.getMongoQuery(mongoReq);
  query.criteria.id = id

  query = swaggerUtils.updateQueryServiceType(query, req,'id');

  const internalError =  new TError(TErrorEnum.INTERNAL_SERVER_ERROR, "Internal database error");

  try {
    const db = await mongoUtils.connect();
    const visible = await authorization.visibleTo(req, db);
    const criteria = authorization.limitCriteria(resourceType, query.criteria, visible);
    let doc = await db.collection(resourceType).findOne(criteria, query.options);

    if (doc) {
      // The rules are about the stored format, so this comes before the translation to v4
      [doc] = await authorization.redact(db, resourceType, [doc], visible);
      if (resource) {
        const view = storage.toV4View(resource, doc);
        const warnings = storage.warningCollector(resource, 'read');
        warnings.add(view.warnings, view.doc.id);
        warnings.apply(res);
        doc = storage.projectView(view.doc, v4Fields);
      }
      const cleanedDoc = cleanPayloadServiceType(doc);
      sendDoc(res, 200, cleanedDoc);
    } else if (authorization.isLimited(req)) {
      // The owner of a downstream resource is not known here, so a limited caller does not get it
      sendError(res, new TError(TErrorEnum.RESOURCE_NOT_FOUND, "No resource with given id found"));
    } else {

      // query downstream APIs for this resource
      const apiError =  new TError(TErrorEnum.INTERNAL_SERVER_ERROR, "Internal error calling downstream API");
      try {
        doc = await retrieveFromDownstreamAPI(resourceType, id)
        if (doc) {
          const cleanedDoc = cleanPayloadServiceType(doc);
          sendDoc(res, 200, cleanedDoc);
        } else {
          sendError(res, new TError(TErrorEnum.RESOURCE_NOT_FOUND, "No resource with given id found"));
        }

      } catch (error) {
        console.log("retrieveResource: downstream API error=" + error);
        sendError(res, apiError);
      }

      
    }
  } catch (error) {
    if (error instanceof TError) return sendError(res, error);
    console.log("retrieveResource: error=" + error);
    sendError(res, internalError);
  }

}

module.exports = { retrieveResource };
