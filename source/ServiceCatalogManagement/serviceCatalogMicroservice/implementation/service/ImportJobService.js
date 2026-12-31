'use strict';

const listResource = require('../utils/listResource').listResource;
const retrieveResource = require('../utils/retrieveResource').retrieveResource;
const {createResource, deleteResource} = require('../utils/writeResource');

exports.createImportJob = function(req, res, next) {
  createResource(req, res, 'createImportJob');
};

exports.listImportJob = function(req, res, next) {
  listResource(req, res, next);
};

exports.retrieveImportJob = function(req, res, next) {
  retrieveResource(req, res, next);
};

exports.deleteImportJob = function(req, res, next) {
  deleteResource(req, res, 'deleteImportJob');
};
