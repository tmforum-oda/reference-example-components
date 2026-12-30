'use strict';

//Minimal Service with filtering (equality match only) and attribute selection
//Error Handing Need to define a global error handler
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

const {createResource, patchResource, updateResource, deleteResource} = require('../utils/resourceOperations');

const MongoClient = require('mongodb').MongoClient;
const assert = require('assert');

exports.createLogicalResource = function(req, res, next) {
  console.log('createLogicalResource :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  return createResource(req, res, 'createLogicalResource');
};

exports.deleteLogicalResource = function(req, res, next) {
  console.log('deleteLogicalResource :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  return deleteResource(req, res, 'deleteLogicalResource');
};

exports.listLogicalResource = function(req, res, next) {
  /**
   * List or find LogicalResource objects
   * This operation list or find LogicalResource entities
   *
   * fields String Comma-separated properties to be provided in response (optional)
   * offset Integer Requested index for start of resources to be provided in response (optional)
   * limit Integer Requested number of resources to be provided in response (optional)
   * returns List
   **/

  console.log('listLogicalResource :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);

  /* matching isRestfulIndex */

  listResource(req, res, next);

};

exports.patchLogicalResource = function(req, res, next) {
  console.log('patchLogicalResource :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  return patchResource(req, res, 'patchLogicalResource');
};

exports.retrieveLogicalResource = function(req, res, next) {
  /**
   * Retrieves a LogicalResource by ID
   * This operation retrieves a LogicalResource entity.
   *
   * id String Identifier of the LogicalResource
   * fields String Comma-separated properties to provide in response (optional)
   * returns LogicalResource
   **/

  console.log('retrieveLogicalResource :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);

  /* matching isRestfulShow */

  retrieveResource(req, res, next);

};

exports.updateLogicalResource = function(req, res, next) {
  console.log('updateLogicalResource :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  return updateResource(req, res, 'updateLogicalResource');
};
