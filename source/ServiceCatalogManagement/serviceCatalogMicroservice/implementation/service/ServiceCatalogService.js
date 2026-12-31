'use strict';

const listResource = require('../utils/listResource').listResource;
const retrieveResource = require('../utils/retrieveResource').retrieveResource;
const {createResource, patchResource, deleteResource} = require('../utils/writeResource');

exports.createServiceCatalog = function(req, res, next) {
  createResource(req, res, 'createServiceCatalog');
};

exports.listServiceCatalog = function(req, res, next) {
  listResource(req, res, next);
};

exports.retrieveServiceCatalog = function(req, res, next) {
  retrieveResource(req, res, next);
};

exports.patchServiceCatalog = function(req, res, next) {
  patchResource(req, res, 'patchServiceCatalog');
};

exports.deleteServiceCatalog = function(req, res, next) {
  deleteResource(req, res, 'deleteServiceCatalog');
};
