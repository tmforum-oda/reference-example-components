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

exports.createPhysicalResource = function(req, res, next) {
  console.log('createPhysicalResource :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  return createResource(req, res, 'createPhysicalResource');
};

exports.deletePhysicalResource = function(req, res, next) {
  console.log('deletePhysicalResource :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  return deleteResource(req, res, 'deletePhysicalResource');
};

exports.listPhysicalResource = function(req, res, next) {
  /**
   * List or find PhysicalResource objects
   * This operation list or find PhysicalResource entities
   *
   * fields String Comma-separated properties to be provided in response (optional)
   * offset Integer Requested index for start of resources to be provided in response (optional)
   * limit Integer Requested number of resources to be provided in response (optional)
   * returns List
   **/

  console.log('listPhysicalResource :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);

  /* matching isRestfulIndex */

  listResource(req, res, next);

};

exports.patchPhysicalResource = function(req, res, next) {
  console.log('patchPhysicalResource :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  return patchResource(req, res, 'patchPhysicalResource');
};

exports.retrievePhysicalResource = function(req, res, next) {
  /**
   * Retrieves a PhysicalResource by ID
   * This operation retrieves a PhysicalResource entity.
   *
   * id String Identifier of the PhysicalResource
   * fields String Comma-separated properties to provide in response (optional)
   * returns PhysicalResource
   **/

  console.log('retrievePhysicalResource :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);

  /* matching isRestfulShow */

  retrieveResource(req, res, next);

};
