'use strict';

var url = require('url');

var PhysicalResource = require('../service/PhysicalResourceService');

module.exports.listPhysicalResource = function listPhysicalResource (req, res, next) {
  PhysicalResource.listPhysicalResource(req, res, next);
};

module.exports.createPhysicalResource = function createPhysicalResource (req, res, next) {
  PhysicalResource.createPhysicalResource(req, res, next);
};

module.exports.retrievePhysicalResource = function retrievePhysicalResource (req, res, next) {
  PhysicalResource.retrievePhysicalResource(req, res, next);
};

module.exports.patchPhysicalResource = function patchPhysicalResource (req, res, next) {
  PhysicalResource.patchPhysicalResource(req, res, next);
};

module.exports.deletePhysicalResource = function deletePhysicalResource (req, res, next) {
  PhysicalResource.deletePhysicalResource(req, res, next);
};
