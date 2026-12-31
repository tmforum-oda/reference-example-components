'use strict';

const {createResource, patchResource, deleteResource} = require('../utils/writeResource');

//Minimal Service with filtering (equality match only) and attribute selection
//Error Handling Need to define a global error handler
//Paging and Range based Iterator to be added
//Notification to be added add listener and implement hub

const util = require('util');
const uuid = require('uuid');

const mongoUtils = require('../utils/mongoUtils');
const swaggerUtils = require('../utils/swaggerUtils');
const notificationUtils = require('../utils/notificationUtils');

// for list operations (including downstream API)
const listResource = require('../utils/listResource').listResource;
const retrieveResource = require('../utils/retrieveResource').retrieveResource;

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

exports.createService = function(req, res, next) {
  createResource(req, res, 'createService');
};

exports.deleteService = function(req, res, next) {
  deleteResource(req, res, 'deleteService');
};

exports.listService = async function(req, res, next) {
  /**
   * List or find Service objects
   * This operation list or find Service entities
   *
   * fields String Comma-separated properties to be provided in response (optional)
   * offset Integer Requested index for start of resources to be provided in response (optional)
   * limit Integer Requested number of resources to be provided in response (optional)
   * returns List
   **/

  console.log('listService :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  listResource(req, res);

};

exports.patchService = function(req, res, next) {
  patchResource(req, res, 'patchService');
};

exports.retrieveService = function(req, res, next) {
  /**
   * Retrieves a Service by ID
   * This operation retrieves a Service entity. Attribute selection is enabled for all first level attributes.
   *
   * id String Identifier of the Service
   * fields String Comma-separated properties to provide in response (optional)
   * returns Service
   **/

  console.log('retrieveService :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  retrieveResource(req, res);

};

exports.registerListener = function(req, res, next) {
  /**
   * Register a listener
   * Sets the communication endpoint address the service instance must use to deliver
   * information about its health state, execution state, failures and metrics.
   *
   * data EventSubscriptionInput Data containing the callback endpoint to deliver the information
   * returns EventSubscription
   **/

  console.log('registerListener :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);

  /* matching tmfHub & isRestfulCreate */
  notificationUtils.register(req, res, next);

};

exports.unregisterListener = function(req, res, next) {
  /**
   * Unregister a listener
   * Resets the communication endpoint address the service instance must use to deliver
   * information about its health state, execution state, failures and metrics.
   *
   * id String The id of the registered listener
   * no response value expected for this operation
   **/

  console.log('unregisterListener :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);

  /* matching tmfHub & isRestfulDestroy */
  notificationUtils.unregister(req, res, next);

};

exports.listenToServiceCreateEvent = function(req, res, next) {
  /**
   * Client listener for entity ServiceCreateEvent
   **/
  console.log('listenToServiceCreateEvent :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  const internalError =  new TError(TErrorEnum.INTERNAL_SERVER_ERROR, "Unable to process event");
  sendDoc(res, 201, {});
};

exports.listenToServiceAttributeValueChangeEvent = function(req, res, next) {
  /**
   * Client listener for entity ServiceAttributeValueChangeEvent
   **/
  console.log('listenToServiceAttributeValueChangeEvent :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  const internalError =  new TError(TErrorEnum.INTERNAL_SERVER_ERROR, "Unable to process event");
  sendDoc(res, 201, {});
};

exports.listenToServiceStateChangeEvent = function(req, res, next) {
  /**
   * Client listener for entity ServiceStateChangeEvent
   **/
  console.log('listenToServiceStateChangeEvent :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  const internalError =  new TError(TErrorEnum.INTERNAL_SERVER_ERROR, "Unable to process event");
  sendDoc(res, 201, {});
};

exports.listenToServiceDeleteEvent = function(req, res, next) {
  /**
   * Client listener for entity ServiceDeleteEvent
   **/
  console.log('listenToServiceDeleteEvent :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  const internalError =  new TError(TErrorEnum.INTERNAL_SERVER_ERROR, "Unable to process event");
  sendDoc(res, 201, {});
};
