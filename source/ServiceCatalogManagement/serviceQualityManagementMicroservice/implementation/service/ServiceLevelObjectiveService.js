'use strict';

const listResource = require('../utils/listResource').listResource;
const retrieveResource = require('../utils/retrieveResource').retrieveResource;
const {createResource, patchResource, deleteResource} = require('../utils/writeResource');

exports.createServiceLevelObjective = function(req, res, next) {
  createResource(req, res, 'createServiceLevelObjective');
};

exports.listServiceLevelObjective = function(req, res, next) {
  listResource(req, res, next);
};

exports.retrieveServiceLevelObjective = function(req, res, next) {
  retrieveResource(req, res, next);
};

exports.patchServiceLevelObjective = function(req, res, next) {
  patchResource(req, res, 'patchServiceLevelObjective');
};

exports.deleteServiceLevelObjective = function(req, res, next) {
  deleteResource(req, res, 'deleteServiceLevelObjective');
};
