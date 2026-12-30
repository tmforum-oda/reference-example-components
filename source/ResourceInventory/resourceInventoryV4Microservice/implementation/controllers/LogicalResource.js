'use strict';

var url = require('url');

var LogicalResource = require('../service/LogicalResourceService');

module.exports.listLogicalResource = function listLogicalResource (req, res, next) {
  LogicalResource.listLogicalResource(req, res, next);
};

module.exports.createLogicalResource = function createLogicalResource (req, res, next) {
  LogicalResource.createLogicalResource(req, res, next);
};

module.exports.retrieveLogicalResource = function retrieveLogicalResource (req, res, next) {
  LogicalResource.retrieveLogicalResource(req, res, next);
};

module.exports.updateLogicalResource = function updateLogicalResource (req, res, next) {
  LogicalResource.updateLogicalResource(req, res, next);
};

module.exports.patchLogicalResource = function patchLogicalResource (req, res, next) {
  LogicalResource.patchLogicalResource(req, res, next);
};

module.exports.deleteLogicalResource = function deleteLogicalResource (req, res, next) {
  LogicalResource.deleteLogicalResource(req, res, next);
};
