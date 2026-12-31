'use strict';

const listResource = require('../utils/listResource').listResource;
const retrieveResource = require('../utils/retrieveResource').retrieveResource;
const {createResource, patchResource, deleteResource} = require('../utils/writeResource');

exports.createServiceLevelSpecification = function(req, res, next) {
  createResource(req, res, 'createServiceLevelSpecification');
};

exports.listServiceLevelSpecification = function(req, res, next) {
  listResource(req, res, next);
};

exports.retrieveServiceLevelSpecification = function(req, res, next) {
  retrieveResource(req, res, next);
};

exports.patchServiceLevelSpecification = function(req, res, next) {
  patchResource(req, res, 'patchServiceLevelSpecification');
};

exports.deleteServiceLevelSpecification = function(req, res, next) {
  deleteResource(req, res, 'deleteServiceLevelSpecification');
};
