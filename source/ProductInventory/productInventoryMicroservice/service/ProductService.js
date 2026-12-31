'use strict';

const {createResource, patchResource, deleteResource} = require('../utils/writeResource');
const {listResource} = require('../utils/listResource');
const {retrieveResource} = require('../utils/retrieveResource');

//Minimal Service with filtering (equality match only) and attribute selection
//Error Handing Need to define a global error hqndler
//Paging and Range based Iterator to be added
//Notification to be added add listener and implement hub

const util = require('util');
const uuid = require('uuid');

const mongoUtils = require('../utils/mongoUtils');
const swaggerUtils = require('../utils/swaggerUtils');
const notificationUtils = require('../utils/notificationUtils');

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

exports.createProduct = function(req, res, next) {
  createResource(req, res, 'createProduct');
};

exports.deleteProduct = function(req, res, next) {
  deleteResource(req, res, 'deleteProduct');
};

exports.listProduct = function(req, res, next) {
  listResource(req, res);
};

exports.patchProduct = function(req, res, next) {
  patchResource(req, res, 'patchProduct');
};

exports.retrieveProduct = function(req, res, next) {
  retrieveResource(req, res);
};



