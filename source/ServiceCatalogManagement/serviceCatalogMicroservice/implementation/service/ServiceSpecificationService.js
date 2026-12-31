'use strict';

const listResource = require('../utils/listResource').listResource;
const retrieveResource = require('../utils/retrieveResource').retrieveResource;
const {createResource, patchResource, deleteResource} = require('../utils/writeResource');

exports.createServiceSpecification = function(req, res, next) {
  createResource(req, res, 'createServiceSpecification');
};

exports.listServiceSpecification = function(req, res, next) {
  listResource(req, res, next);
};

exports.retrieveServiceSpecification = function(req, res, next) {
  retrieveResource(req, res, next);
};

exports.patchServiceSpecification = function(req, res, next) {
  patchResource(req, res, 'patchServiceSpecification');
};

exports.deleteServiceSpecification = function(req, res, next) {
  deleteResource(req, res, 'deleteServiceSpecification');
};
