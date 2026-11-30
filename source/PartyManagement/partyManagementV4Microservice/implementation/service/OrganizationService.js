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

const {createResource, patchResource, deleteResource} = require('../utils/resourceOperations');

const MongoClient = require('mongodb').MongoClient;
const assert = require('assert');

exports.createOrganization = function(req, res, next) {
  console.log('createOrganization :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  return createResource(req, res, 'createOrganization');
};

exports.deleteOrganization = function(req, res, next) {
  console.log('deleteOrganization :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  return deleteResource(req, res, 'deleteOrganization');
};

exports.listOrganization = function(req, res, next) {
  /**
   * List or find Organization objects
   * This operation list or find Organization entities
   *
   * fields String Comma-separated properties to be provided in response (optional)
   * offset Integer Requested index for start of resources to be provided in response (optional)
   * limit Integer Requested number of resources to be provided in response (optional)
   * returns List
   **/

  console.log('listOrganization :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);

  /* matching isRestfulIndex */

  listResource(req, res, next);

};

exports.patchOrganization = function(req, res, next) {
  console.log('patchOrganization :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  return patchResource(req, res, 'patchOrganization');
};

exports.retrieveOrganization = function(req, res, next) {
  /**
   * Retrieves a Organization by ID
   * This operation retrieves a Organization entity.
   *
   * id String Identifier of the Organization
   * fields String Comma-separated properties to provide in response (optional)
   * returns Organization
   **/

  console.log('retrieveOrganization :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);

  /* matching isRestfulShow */

  retrieveResource(req, res, next);

};
