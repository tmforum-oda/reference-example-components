'use strict';

const listResource = require('../utils/listResource').listResource;
const retrieveResource = require('../utils/retrieveResource').retrieveResource;
const {createResource, patchResource, deleteResource} = require('../utils/writeResource');

exports.createServiceCategory = function(req, res, next) {
  createResource(req, res, 'createServiceCategory');
};

exports.listServiceCategory = function(req, res, next) {
  listResource(req, res, next);
};

exports.retrieveServiceCategory = function(req, res, next) {
  retrieveResource(req, res, next);
};

exports.patchServiceCategory = function(req, res, next) {
  patchResource(req, res, 'patchServiceCategory');
};

exports.deleteServiceCategory = function(req, res, next) {
  deleteResource(req, res, 'deleteServiceCategory');
};
