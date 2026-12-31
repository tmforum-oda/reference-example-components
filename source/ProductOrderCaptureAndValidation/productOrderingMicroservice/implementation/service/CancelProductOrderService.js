'use strict';

const {createResource} = require('../utils/writeResource');

//Minimal Service with filtering (equality match only) and attribute selection
//Error Handing Need to define a global error hqndler
//Paging and Range based Iterator to be added
//Notification to be added add listener and implement hub

const util = require('util');
const uuid = require('uuid');

const mongoUtils = require('../utils/mongoUtils');
const swaggerUtils = require('../utils/swaggerUtils');
const notificationUtils = require('../utils/notificationUtils');

// for list operations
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

exports.createCancelProductOrder = function(req, res, next) {
  createResource(req, res, 'createCancelProductOrder');
};

exports.listCancelProductOrder = function(req, res, next) {
  /**
   * List or find CancelProductOrder objects
   * This operation list or find CancelProductOrder entities
   *
   * fields String Comma-separated properties to be provided in response (optional)
   * offset Integer Requested index for start of resources to be provided in response (optional)
   * limit Integer Requested number of resources to be provided in response (optional)
   * returns List
   **/

  console.log('listCancelProductOrder :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  listResource(req, res);

};

exports.retrieveCancelProductOrder = function(req, res, next) {
  /**
   * Retrieves a CancelProductOrder by ID
   * This operation retrieves a CancelProductOrder entity. Attribute selection is enabled for all first level attributes.
   *
   * id String Identifier of the CancelProductOrder
   * fields String Comma-separated properties to provide in response (optional)
   * returns CancelProductOrder
   **/

  console.log('retrieveCancelProductOrder :: ' + req.method + ' ' + req.url + ' ' + req.headers.host);
  retrieveResource(req, res);

};
