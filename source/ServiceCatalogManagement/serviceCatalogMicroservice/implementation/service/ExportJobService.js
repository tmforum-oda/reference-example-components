'use strict';

const listResource = require('../utils/listResource').listResource;
const retrieveResource = require('../utils/retrieveResource').retrieveResource;
const {createResource, deleteResource} = require('../utils/writeResource');

exports.createExportJob = function(req, res, next) {
  createResource(req, res, 'createExportJob');
};

exports.listExportJob = function(req, res, next) {
  listResource(req, res, next);
};

exports.retrieveExportJob = function(req, res, next) {
  retrieveResource(req, res, next);
};

exports.deleteExportJob = function(req, res, next) {
  deleteResource(req, res, 'deleteExportJob');
};
